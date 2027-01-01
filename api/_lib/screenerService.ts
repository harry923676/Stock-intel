import fs from 'node:fs';
import path from 'node:path';
import {
  computeUniverseBreadth,
  computeUniverseCounts,
  getRecentIstTradingDates,
  mergeExchangeData,
  parseBseBhavCsv,
  parseNseBhavCsv,
  parseNseMasterCsv,
  type BseBhavRow,
  type NseBhavRow,
  type NseMasterRow,
  type ScreenerStatus,
  type ScreenerStock,
} from '../../src/lib/screenerEngine.ts';
import {
  getWritableCacheDir,
  isServerlessRuntime,
  resolveReadableCacheFile,
} from './cachePaths.ts';

const SCREENER_CACHE_TTL_MS = 30 * 60 * 1000;
const SCREENER_CACHE_DIR = getWritableCacheDir('screener');
const SCREENER_SNAPSHOT_FILE = path.join(SCREENER_CACHE_DIR, 'snapshot.json');

const EXCHANGE_FETCH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'text/csv,text/plain,*/*',
};

export interface ScreenerCache {
  stocks: ScreenerStock[];
  byKey: Map<string, ScreenerStock>;
  status: ScreenerStatus;
  expiresAt: number;
}

interface PersistedScreenerSnapshot {
  stocks: ScreenerStock[];
  status: ScreenerStatus;
}

let screenerCache: ScreenerCache | null = null;
let screenerInFlight: Promise<ScreenerCache> | null = null;

function buildByKeyAndMeta(stocks: ScreenerStock[]): {
  byKey: Map<string, ScreenerStock>;
  seriesSet: Set<string>;
  groupSet: Set<string>;
} {
  const byKey = new Map<string, ScreenerStock>();
  const seriesSet = new Set<string>();
  const groupSet = new Set<string>();

  for (const s of stocks) {
    if (s.symbol && !byKey.has(s.symbol.toUpperCase())) {
      byKey.set(s.symbol.toUpperCase(), s);
    }
    if (s.bseCode) byKey.set(s.bseCode.toUpperCase(), s);
    if (s.bseSymbol && !byKey.has(s.bseSymbol.toUpperCase())) {
      byKey.set(s.bseSymbol.toUpperCase(), s);
    }
    if (s.isin) byKey.set(s.isin.toUpperCase(), s);
    if (s.nseSeries) seriesSet.add(s.nseSeries);
    if (s.bseGroup) groupSet.add(s.bseGroup);
  }
  return { byKey, seriesSet, groupSet };
}

function readScreenerSnapshot(): ScreenerCache | null {
  try {
    const readable = resolveReadableCacheFile('screener', 'snapshot.json');
    if (!fs.existsSync(readable)) return null;
    const raw = JSON.parse(fs.readFileSync(readable, 'utf8')) as PersistedScreenerSnapshot;
    if (!raw || !Array.isArray(raw.stocks) || raw.stocks.length === 0 || !raw.status) {
      return null;
    }
    const { byKey } = buildByKeyAndMeta(raw.stocks);
    return {
      stocks: raw.stocks,
      byKey,
      status: {
        ...raw.status,
        ready: true,
      },
      // Re-attempt live exchange fetch after a short grace period on warm containers
      expiresAt: Date.now() + 2 * 60 * 1000,
    };
  } catch {
    return null;
  }
}

function writeScreenerSnapshot(stocks: ScreenerStock[], status: ScreenerStatus): void {
  if (stocks.length === 0) return;
  try {
    // Store the most liquid / mainboard stocks (capped to keep snapshot compact < 1MB)
    const compact = [...stocks]
      .sort((a, b) => (b.turnoverCr ?? 0) - (a.turnoverCr ?? 0))
      .slice(0, 2200);
    fs.mkdirSync(SCREENER_CACHE_DIR, { recursive: true });
    const payload: PersistedScreenerSnapshot = {
      stocks: compact,
      status,
    };
    fs.writeFileSync(SCREENER_SNAPSHOT_FILE, JSON.stringify(payload), 'utf8');
  } catch {
    // Non-fatal in read-only runtimes
  }
}

async function fetchTextWithTimeout(url: string, timeoutMs = 8000): Promise<string | null> {
  try {
    const resp = await fetch(url, {
      headers: EXCHANGE_FETCH_HEADERS,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!resp.ok) return null;
    const text = await resp.text();
    if (!text || text.trimStart().startsWith('<')) return null;
    return text;
  } catch {
    return null;
  }
}

async function loadNseData(): Promise<{
  master: NseMasterRow[];
  bhav: NseBhavRow[];
  date: string | null;
  error?: string;
}> {
  const serverless = isServerlessRuntime();
  const maxDates = serverless ? 4 : 8;
  const reqTimeoutMs = serverless ? 3500 : 6000;
  const candidates = getRecentIstTradingDates(new Date(), maxDates);

  const masterPromise = fetchTextWithTimeout(
    'https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv',
    serverless ? 3500 : 7000
  );

  let bhav: NseBhavRow[] = [];
  let nseDate: string | null = null;

  for (let i = 0; i < candidates.length && bhav.length === 0; i += 4) {
    const batch = candidates.slice(i, i + 4);
    const fetched = await Promise.all(
      batch.map(async (c) => {
        const csv = await fetchTextWithTimeout(
          `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${c.nseDdMmYyyy}.csv`,
          reqTimeoutMs
        );
        if (!csv) return null;
        const parsed = parseNseBhavCsv(csv);
        return parsed.length > 500
          ? { parsed, date: parsed[0]?.tradeDate || c.iso }
          : null;
      })
    );
    const hit = fetched.find((x): x is { parsed: NseBhavRow[]; date: string } => x !== null);
    if (hit) {
      bhav = hit.parsed;
      nseDate = hit.date;
    }
  }

  const masterCsv = await masterPromise;
  const master = masterCsv ? parseNseMasterCsv(masterCsv) : [];

  if (bhav.length === 0) {
    return {
      master,
      bhav: [],
      date: null,
      error: 'Unable to fetch recent NSE bhavdata archive.',
    };
  }
  return { master, bhav, date: nseDate };
}

async function loadBseData(): Promise<{
  bhav: BseBhavRow[];
  date: string | null;
  error?: string;
}> {
  const serverless = isServerlessRuntime();
  const maxDates = serverless ? 4 : 8;
  const reqTimeoutMs = serverless ? 3500 : 6000;
  const candidates = getRecentIstTradingDates(new Date(), maxDates);

  for (let i = 0; i < candidates.length; i += 4) {
    const batch = candidates.slice(i, i + 4);
    const fetched = await Promise.all(
      batch.map(async (c) => {
        const csv = await fetchTextWithTimeout(
          `https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_${c.bseYyMmDd}_F_0000.CSV`,
          reqTimeoutMs
        );
        if (!csv) return null;
        const parsed = parseBseBhavCsv(csv);
        return parsed.length > 500
          ? { parsed, date: parsed[0]?.tradeDate || c.iso }
          : null;
      })
    );
    const hit = fetched.find((x): x is { parsed: BseBhavRow[]; date: string } => x !== null);
    if (hit) {
      return { bhav: hit.parsed, date: hit.date };
    }
  }
  return {
    bhav: [],
    date: null,
    error: 'Unable to fetch recent BSE UDiFF bhavcopy archive.',
  };
}

export function getLoadedScreenerStats(): { ready: boolean; total: number } {
  return {
    ready: Boolean(screenerCache?.status.ready),
    total: screenerCache?.status.counts.total ?? 0,
  };
}

export async function getScreenerCache(forceRefresh = false): Promise<ScreenerCache> {
  if (!forceRefresh && screenerCache && Date.now() < screenerCache.expiresAt) {
    return screenerCache;
  }
  if (!forceRefresh && screenerInFlight) {
    return screenerInFlight;
  }

  const loadPromise = (async () => {
    const [nse, bse] = await Promise.all([loadNseData(), loadBseData()]);
    const stocks = mergeExchangeData(nse.master, nse.bhav, bse.bhav);

    if (stocks.length === 0) {
      if (screenerCache && screenerCache.stocks.length > 0) {
        return {
          ...screenerCache,
          expiresAt: Date.now() + 2 * 60 * 1000,
        };
      }
      const diskSnap = readScreenerSnapshot();
      if (diskSnap) {
        screenerCache = diskSnap;
        return diskSnap;
      }
    }

    const { byKey, seriesSet, groupSet } = buildByKeyAndMeta(stocks);
    const counts = computeUniverseCounts(stocks);
    const breadth = computeUniverseBreadth(stocks, nse.date || bse.date);
    const fetchedAt = new Date().toISOString();
    const status: ScreenerStatus = {
      ready: stocks.length > 0,
      nseDate: nse.date,
      bseDate: bse.date,
      fetchedAt,
      sourceNote:
        stocks.length > 0
          ? 'Official EOD exchange archives (NSE Equity Master + Bhavdata & BSE UDiFF Bhavcopy). Live broker ticks overlay when connected.'
          : 'Official NSE & BSE exchange archives are temporarily unreachable from this deployment.',
      counts,
      breadth,
      availableSeries: Array.from(seriesSet).sort(),
      availableGroups: Array.from(groupSet).sort(),
      nseError: nse.error,
      bseError: bse.error,
    };

    if (stocks.length > 0) {
      writeScreenerSnapshot(stocks, status);
    }

    const cache: ScreenerCache = {
      stocks,
      byKey,
      status,
      expiresAt: Date.now() + (stocks.length > 0 ? SCREENER_CACHE_TTL_MS : 60 * 1000),
    };
    screenerCache = cache;
    return cache;
  })();

  screenerInFlight = loadPromise;
  try {
    return await loadPromise;
  } finally {
    if (screenerInFlight === loadPromise) {
      screenerInFlight = null;
    }
  }
}
