import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { parseNseFiiDiiResponse, type FiiDiiFlowData } from '../../src/lib/fiiDiiParser.ts';
import {
  buildStockHistoryFromYahoo,
  buildUnifiedMarketIndices,
  GLOBAL_AND_INDIA_INDEX_SLOTS,
  parseNseIndexCloseCsv,
  parseYahooChartQuote,
  yahooQuoteToMarketInput,
  type NiftyFuturesProxy,
  type NseIndexCloseRow,
  type ParsedYahooQuote,
  type YahooChartRawPayload,
} from '../../src/lib/marketFeedEngine.ts';
import { resolveQuerySymbol, type LiveSmartApiQuoteInput } from '../../src/lib/quoteResolver.ts';
import {
  buildMarketSessionResponseMeta,
  getMarketSessionSnapshot,
  isSnapshotPostCloseSynced,
} from '../../src/lib/marketHours.ts';
import { getRecentIstTradingDates } from '../../src/lib/screenerEngine.ts';
import { getFoCache } from './optionsRoutes.ts';
import {
  fetchNseJson,
  fetchNseLiveIndices,
  fetchNseLiveMarketQuoteInput,
} from './nseLiveClient.ts';
import type { MarketIndex, StockHistoryData } from '../../src/types/market.ts';
import {
  getWritableCacheDir,
  isServerlessRuntime,
  resolveReadableCacheFile,
} from './cachePaths.ts';

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

const NSE_CSV_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'text/csv,text/plain,*/*',
  Referer: 'https://www.nseindia.com/',
};

const SAFE_SYMBOL_RE = /^[A-Z0-9&-]{1,24}$/;
const SAFE_YAHOO_RE = /^[\^A-Z0-9=&.-]{1,32}$/;

const INDEX_CACHE_TTL_MS = 10_000;
const NSE_INDEX_CSV_TTL_MS = 15 * 60 * 1000;
const QUOTE_ITEM_TTL_MS = 10_000;
const HISTORY_CACHE_TTL_MS = 120_000;

interface CachedEntry<T> {
  value: T;
  expiresAt: number;
}

let nseIndexCsvCache: CachedEntry<{ rows: NseIndexCloseRow[]; date: string | null }> | null = null;
let nseIndexCsvInFlight: Promise<{ rows: NseIndexCloseRow[]; date: string | null }> | null = null;

let indicesCache: CachedEntry<{ indices: MarketIndex[]; nseIndexDate: string | null; fetchedAt: string }> | null = null;
let indicesInFlight: Promise<{ indices: MarketIndex[]; nseIndexDate: string | null; fetchedAt: string }> | null = null;

const quoteCache = new Map<string, CachedEntry<ParsedYahooQuote>>();
const historyCache = new Map<string, CachedEntry<StockHistoryData>>();

const INDICES_CACHE_FILE = path.join(getWritableCacheDir('market'), 'indices.json');
const CLOSING_QUOTES_FILE = path.join(getWritableCacheDir('market'), 'closing-quotes.json');

interface ClosingQuotesStore {
  sessionDate: string;
  quotes: Record<string, { quote: LiveSmartApiQuoteInput; fetchedAt: string }>;
}

let closingQuotesStore: ClosingQuotesStore | null = null;
let closingQuotesLoaded = false;

function loadClosingQuotesStore(): ClosingQuotesStore | null {
  if (closingQuotesLoaded) return closingQuotesStore;
  closingQuotesLoaded = true;
  try {
    const readable = resolveReadableCacheFile('market', 'closing-quotes.json');
    if (!fs.existsSync(readable)) return null;
    const raw = JSON.parse(fs.readFileSync(readable, 'utf8')) as Partial<ClosingQuotesStore>;
    if (raw && typeof raw.sessionDate === 'string' && raw.quotes && typeof raw.quotes === 'object') {
      closingQuotesStore = { sessionDate: raw.sessionDate, quotes: raw.quotes };
      return closingQuotesStore;
    }
  } catch {
    // Ignore corrupt closing quote cache
  }
  return null;
}

function saveClosingQuotesStore(store: ClosingQuotesStore): void {
  closingQuotesStore = store;
  try {
    fs.mkdirSync(path.dirname(CLOSING_QUOTES_FILE), { recursive: true });
    fs.writeFileSync(CLOSING_QUOTES_FILE, JSON.stringify(store), 'utf8');
  } catch {
    // Non-fatal
  }
}

function readIndicesDisk(): { indices: MarketIndex[]; nseIndexDate: string | null; fetchedAt: string } | null {
  try {
    const readable = resolveReadableCacheFile('market', 'indices.json');
    if (!fs.existsSync(readable)) return null;
    const raw = JSON.parse(fs.readFileSync(readable, 'utf8')) as {
      indices?: MarketIndex[];
      nseIndexDate?: string | null;
      fetchedAt?: string;
    };
    if (!raw || !Array.isArray(raw.indices) || raw.indices.length === 0) return null;
    return {
      indices: raw.indices,
      nseIndexDate: raw.nseIndexDate ?? null,
      fetchedAt: typeof raw.fetchedAt === 'string' ? raw.fetchedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function writeIndicesDisk(data: { indices: MarketIndex[]; nseIndexDate: string | null; fetchedAt: string }): void {
  if (data.indices.length === 0) return;
  try {
    fs.mkdirSync(path.dirname(INDICES_CACHE_FILE), { recursive: true });
    fs.writeFileSync(INDICES_CACHE_FILE, JSON.stringify(data), 'utf8');
  } catch {
    // Non-fatal
  }
}

function withSoftTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

export async function fetchYahooChartRaw(
  yahooSymbol: string,
  range: '5d' | '3mo' | '1y',
  interval: '1d'
): Promise<YahooChartRawPayload | null> {
  if (!SAFE_YAHOO_RE.test(yahooSymbol)) return null;
  // Strictly hardcoded official Yahoo Finance host (prevents SSRF).
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooSymbol
  )}?range=${range}&interval=${interval}`;
  try {
    const resp = await fetch(url, {
      headers: YAHOO_HEADERS,
      signal: AbortSignal.timeout(isServerlessRuntime() ? 4500 : 7000),
    });
    if (!resp.ok) return null;
    return (await resp.json()) as YahooChartRawPayload;
  } catch {
    return null;
  }
}

async function fetchNseIndexCloseRows(): Promise<{ rows: NseIndexCloseRow[]; date: string | null }> {
  if (nseIndexCsvCache && Date.now() < nseIndexCsvCache.expiresAt) {
    return nseIndexCsvCache.value;
  }
  if (nseIndexCsvInFlight) return nseIndexCsvInFlight;

  const p = (async () => {
    const serverless = isServerlessRuntime();
    const candidates = getRecentIstTradingDates(new Date(), serverless ? 4 : 8);
    const timeoutMs = serverless ? 2600 : 6000;

    for (let i = 0; i < candidates.length; i += 4) {
      const batch = candidates.slice(i, i + 4);
      const fetched = await Promise.all(
        batch.map(async (c) => {
          const url = `https://nsearchives.nseindia.com/content/indices/ind_close_all_${c.nseDdMmYyyy}.csv`;
          try {
            const resp = await fetch(url, {
              headers: NSE_CSV_HEADERS,
              signal: AbortSignal.timeout(timeoutMs),
            });
            if (!resp.ok) return null;
            const text = await resp.text();
            if (!text || text.trimStart().startsWith('<')) return null;
            const rows = parseNseIndexCloseCsv(text);
            if (rows.length > 5) {
              return { rows, date: rows[0]?.indexDate ?? c.iso };
            }
          } catch {
            // Try next candidate
          }
          return null;
        })
      );
      const hit = fetched.find((x): x is { rows: NseIndexCloseRow[]; date: string } => x !== null);
      if (hit) {
        nseIndexCsvCache = { value: hit, expiresAt: Date.now() + NSE_INDEX_CSV_TTL_MS };
        return hit;
      }
    }
    return nseIndexCsvCache?.value ?? { rows: [], date: null };
  })();

  nseIndexCsvInFlight = p;
  try {
    return await p;
  } finally {
    if (nseIndexCsvInFlight === p) nseIndexCsvInFlight = null;
  }
}

async function getNiftyFuturesFromFo(): Promise<NiftyFuturesProxy | null> {
  try {
    const fo = await getFoCache(false);
    if (!fo) return null;
    const niftyFuts = fo.rows
      .filter((r) => r.symbol === 'NIFTY' && r.instrumentType === 'IDF' && (r.close > 0 || r.settlePrice > 0))
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
    const front = niftyFuts[0];
    if (!front) return null;
    const price = front.volume === 0 && front.settlePrice > 0 ? front.settlePrice : front.close > 0 ? front.close : front.settlePrice;
    const prev = front.prevClose > 0 ? front.prevClose : price;
    const change = Math.round((price - prev) * 100) / 100;
    const changePct = prev > 0 ? Math.round((change / prev) * 10000) / 100 : 0;
    return {
      price,
      prevClose: prev,
      change,
      changePct,
      tradeDate: front.tradeDate || fo.tradeDate,
    };
  } catch {
    return null;
  }
}

export async function getUnifiedMarketIndicesPayload(): Promise<{
  indices: MarketIndex[];
  nseIndexDate: string | null;
  fetchedAt: string;
}> {
  const session = getMarketSessionSnapshot();
  if (!session.isMarketHours) {
    const existing = indicesCache?.value ?? readIndicesDisk();
    if (existing && existing.indices.length > 0) {
      if (isSnapshotPostCloseSynced(existing.fetchedAt, session.lastTradingDateIso)) {
        indicesCache = { value: existing, expiresAt: Date.now() + 60_000 };
        return existing;
      }
    }
  } else if (indicesCache && Date.now() < indicesCache.expiresAt) {
    return indicesCache.value;
  }
  if (indicesInFlight) return indicesInFlight;

  const p = (async () => {
    const yahooTargets = GLOBAL_AND_INDIA_INDEX_SLOTS.map((s) => s.yahooSymbol).filter(
      (s): s is string => Boolean(s)
    );
    const nseSoftCap = isServerlessRuntime() ? 3200 : 8000;

    const [nseLiveMap, nseIdxRes, niftyFutures, yahooEntries] = await Promise.all([
      withSoftTimeout(fetchNseLiveIndices(), nseSoftCap, null),
      withSoftTimeout(fetchNseIndexCloseRows(), nseSoftCap, { rows: [], date: null }),
      withSoftTimeout(getNiftyFuturesFromFo(), nseSoftCap, null),
      Promise.all(
        yahooTargets.map(async (ySym) => {
          const cached = quoteCache.get(ySym);
          if (cached && Date.now() < cached.expiresAt) {
            return [ySym, cached.value] as const;
          }
          const raw = await fetchYahooChartRaw(ySym, '5d', '1d');
          const parsed = raw ? parseYahooChartQuote(raw) : null;
          if (parsed) {
            quoteCache.set(ySym, { value: parsed, expiresAt: Date.now() + QUOTE_ITEM_TTL_MS });
          }
          return [ySym, parsed] as const;
        })
      ),
    ]);

    const yahooBySymbol: Record<string, ParsedYahooQuote> = {};
    for (const [ySym, val] of yahooEntries) {
      if (val) yahooBySymbol[ySym] = val;
    }

    const indices = buildUnifiedMarketIndices({
      nseLiveByName: nseLiveMap ?? undefined,
      yahooBySymbol,
      nseIndexRows: nseIdxRes.rows,
      niftyFutures,
    });

    if (indices.length === 0) {
      const diskFallback = indicesCache?.value ?? readIndicesDisk();
      if (diskFallback && diskFallback.indices.length > 0) {
        return diskFallback;
      }
    }

    const payload = {
      indices,
      nseIndexDate: nseIdxRes.date,
      fetchedAt: new Date().toISOString(),
    };
    if (indices.length > 0) {
      writeIndicesDisk(payload);
    }
    indicesCache = {
      value: payload,
      expiresAt: Date.now() + (indices.length > 0 ? INDEX_CACHE_TTL_MS : 3000),
    };
    return payload;
  })();

  indicesInFlight = p;
  try {
    return await p;
  } finally {
    if (indicesInFlight === p) indicesInFlight = null;
  }
}

const INDEX_SPOT_YAHOO_MAP: Record<string, string> = {
  NIFTY: '^NSEI',
  BANKNIFTY: '^NSEBANK',
  FINNIFTY: 'NIFTY_FIN_SERVICE.NS',
  MIDCPNIFTY: 'NIFTY_MID_SELECT.NS',
  NIFTYNXT50: '^NSMIDCP',
};

/**
 * Fetches latest real delayed quote for an NSE/BSE equity or F&O index symbol.
 */
export async function fetchDelayedQuoteForSymbol(
  rawSymbol: string,
  exchangeHint?: 'NSE' | 'BSE'
): Promise<{ parsed: ParsedYahooQuote; exchange: 'NSE' | 'BSE' } | null> {
  const upper = rawSymbol.trim().toUpperCase();
  if (!SAFE_SYMBOL_RE.test(upper)) return null;

  const resolved = resolveQuerySymbol(upper);
  const candidates: Array<{ ySym: string; ex: 'NSE' | 'BSE' }> = [];

  if (INDEX_SPOT_YAHOO_MAP[resolved]) {
    candidates.push({ ySym: INDEX_SPOT_YAHOO_MAP[resolved], ex: 'NSE' });
  } else if (exchangeHint === 'BSE') {
    candidates.push({ ySym: `${resolved}.BO`, ex: 'BSE' });
    candidates.push({ ySym: `${resolved}.NS`, ex: 'NSE' });
  } else {
    candidates.push({ ySym: `${resolved}.NS`, ex: 'NSE' });
    candidates.push({ ySym: `${resolved}.BO`, ex: 'BSE' });
  }

  for (const cand of candidates) {
    const cached = quoteCache.get(cand.ySym);
    if (cached && Date.now() < cached.expiresAt) {
      return { parsed: cached.value, exchange: cand.ex };
    }
    const raw = await fetchYahooChartRaw(cand.ySym, '5d', '1d');
    const parsed = raw ? parseYahooChartQuote(raw) : null;
    if (parsed && parsed.price > 0) {
      quoteCache.set(cand.ySym, { value: parsed, expiresAt: Date.now() + QUOTE_ITEM_TTL_MS });
      return { parsed, exchange: cand.ex };
    }
  }
  return null;
}

/**
 * Queries official NSE Live feed first for Indian equities/indices, falling back
 * smoothly to delayed Yahoo Finance quotes if NSE throttles or rejects an individual symbol.
 */
export async function fetchBestMarketQuoteForSymbol(
  rawSymbol: string
): Promise<LiveSmartApiQuoteInput | null> {
  const upper = rawSymbol.trim().toUpperCase();
  if (!SAFE_SYMBOL_RE.test(upper)) return null;
  const resolved = resolveQuerySymbol(upper);
  const nseCap = isServerlessRuntime() ? 2200 : 7000;

  if (INDEX_SPOT_YAHOO_MAP[resolved]) {
    const nseMap = await withSoftTimeout(fetchNseLiveIndices(), nseCap, null);
    const nseName =
      resolved === 'NIFTY'
        ? 'NIFTY 50'
        : resolved === 'BANKNIFTY'
        ? 'NIFTY BANK'
        : resolved === 'FINNIFTY'
        ? 'NIFTY FIN SERVICE'
        : resolved === 'MIDCPNIFTY'
        ? 'NIFTY MID SELECT'
        : resolved === 'NIFTYNXT50'
        ? 'NIFTY NEXT 50'
        : '';
    const idxHit = nseName && nseMap ? nseMap[nseName] : undefined;
    if (idxHit && idxHit.value > 0) {
      return {
        ltp: idxHit.value,
        changePct: idxHit.changePct,
        prevClose: idxHit.prevClose,
        open: idxHit.open,
        high: idxHit.high,
        low: idxHit.low,
        feedTime: idxHit.tradeDate || undefined,
        exchange: 'NSE',
        provider: 'nse-live',
      };
    }
  } else {
    const nseEq = await withSoftTimeout(fetchNseLiveMarketQuoteInput(resolved), nseCap, null);
    if (nseEq && nseEq.ltp > 0) {
      return nseEq;
    }
  }

  const delayed = await fetchDelayedQuoteForSymbol(resolved).catch(() => null);
  return delayed ? yahooQuoteToMarketInput(delayed.parsed, delayed.exchange) : null;
}

const batchMarketQuotesSchema = z.object({
  symbols: z.array(z.string().trim().min(1).max(24)).min(1).max(30),
});

export const marketRouter = express.Router();

marketRouter.get('/session', (_req: Request, res: Response) => {
  const session = getMarketSessionSnapshot();
  const existingIdx = indicesCache?.value ?? readIndicesDisk();
  const closingSyncDone =
    !session.isMarketHours &&
    Boolean(existingIdx && isSnapshotPostCloseSynced(existingIdx.fetchedAt, session.lastTradingDateIso));
  res.json({
    session: buildMarketSessionResponseMeta(session, closingSyncDone),
    serverTime: new Date().toISOString(),
  });
});

marketRouter.get('/indices', async (_req: Request, res: Response) => {
  try {
    const session = getMarketSessionSnapshot();
    const data = await getUnifiedMarketIndicesPayload();
    if (data.indices.length === 0) {
      res.status(503).json({ error: 'Market index feeds are temporarily unavailable.' });
      return;
    }
    const closingSyncDone =
      !session.isMarketHours &&
      isSnapshotPostCloseSynced(data.fetchedAt, session.lastTradingDateIso);
    res.json({
      ...data,
      source: 'market-feed',
      marketSession: buildMarketSessionResponseMeta(session, closingSyncDone),
    });
  } catch {
    res.status(502).json({ error: 'Unable to reach market index endpoints.' });
  }
});

marketRouter.post('/quotes', async (req: Request, res: Response) => {
  const parsedBody = batchMarketQuotesSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({ error: 'Provide between 1 and 30 valid NSE/BSE symbols.' });
    return;
  }

  try {
    const session = getMarketSessionSnapshot();
    const unique = Array.from(
      new Set(
        parsedBody.data.symbols
          .map((s) => s.trim().toUpperCase())
          .filter((s) => SAFE_SYMBOL_RE.test(s))
      )
    );
    const quotes: Record<string, LiveSmartApiQuoteInput> = {};

    if (!session.isMarketHours) {
      const loaded = loadClosingQuotesStore();
      const store: ClosingQuotesStore =
        loaded && loaded.sessionDate === session.lastTradingDateIso
          ? loaded
          : { sessionDate: session.lastTradingDateIso, quotes: {} };

      const toFetch: string[] = [];
      for (const sym of unique) {
        const alias = resolveQuerySymbol(sym);
        const hit = store.quotes[sym] ?? store.quotes[alias];
        if (hit && isSnapshotPostCloseSynced(hit.fetchedAt, session.lastTradingDateIso)) {
          quotes[sym] = hit.quote;
          if (alias !== sym) quotes[alias] = hit.quote;
        } else {
          toFetch.push(sym);
        }
      }

      if (toFetch.length > 0) {
        const nowIso = new Date().toISOString();
        let updated = false;
        for (let i = 0; i < toFetch.length; i += 6) {
          const wave = toFetch.slice(i, i + 6);
          const hits = await Promise.all(
            wave.map(async (sym) => {
              const quote = await fetchBestMarketQuoteForSymbol(sym);
              return [sym, quote] as const;
            })
          );
          for (const [sym, quote] of hits) {
            if (!quote) continue;
            quotes[sym] = quote;
            store.quotes[sym] = { quote, fetchedAt: nowIso };
            const alias = resolveQuerySymbol(sym);
            if (alias !== sym) {
              quotes[alias] = quote;
              store.quotes[alias] = { quote, fetchedAt: nowIso };
            }
            updated = true;
          }
        }
        if (updated) {
          saveClosingQuotesStore(store);
        }
      }

      res.json({
        quotes,
        fetchedAt: new Date().toISOString(),
        source: 'market-feed',
        marketSession: buildMarketSessionResponseMeta(session, true),
      });
      return;
    }

    // Live trading hours (09:00–15:30 IST): fetch fresh quotes with short TTL cache
    for (let i = 0; i < unique.length; i += 6) {
      const wave = unique.slice(i, i + 6);
      const hits = await Promise.all(
        wave.map(async (sym) => {
          const quote = await fetchBestMarketQuoteForSymbol(sym);
          return [sym, quote] as const;
        })
      );
      for (const [sym, quote] of hits) {
        if (!quote) continue;
        quotes[sym] = quote;
        const alias = resolveQuerySymbol(sym);
        if (alias !== sym) {
          quotes[alias] = quote;
        }
      }
    }

    res.json({
      quotes,
      fetchedAt: new Date().toISOString(),
      source: 'market-feed',
      marketSession: buildMarketSessionResponseMeta(session, false),
    });
  } catch {
    res.status(502).json({ error: 'Unable to load real market quotes right now.' });
  }
});

marketRouter.get('/history/:symbol', async (req: Request, res: Response) => {
  const rawSym = String(req.params.symbol ?? '').trim().toUpperCase();
  if (!SAFE_SYMBOL_RE.test(rawSym)) {
    res.status(400).json({ error: 'Provide a valid NSE/BSE stock symbol.' });
    return;
  }

  const resolved = resolveQuerySymbol(rawSym);
  const eventDateIso =
    typeof req.query.eventDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.eventDate.trim())
      ? req.query.eventDate.trim()
      : undefined;
  const eventLabel =
    typeof req.query.eventLabel === 'string' ? req.query.eventLabel.trim().slice(0, 48) : undefined;

  const cacheKey = `${resolved}::${eventDateIso ?? ''}`;
  const cached = historyCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    res.json({ history: { ...cached.value, symbol: rawSym } });
    return;
  }

  try {
    const candidates = [`${resolved}.NS`, `${resolved}.BO`];
    for (const ySym of candidates) {
      const payload = await fetchYahooChartRaw(ySym, '3mo', '1d');
      if (!payload) continue;
      const history = buildStockHistoryFromYahoo({
        symbol: rawSym,
        resolvedSymbol: resolved,
        payload,
        eventDateIso,
        eventLabel,
      });
      if (history && history.candles.length >= 5) {
        historyCache.set(cacheKey, {
          value: history,
          expiresAt: Date.now() + HISTORY_CACHE_TTL_MS,
        });
        res.json({ history });
        return;
      }
    }

    res.status(404).json({ error: `Historical OHLC data is currently unavailable for ${rawSym}.` });
  } catch {
    res.status(502).json({ error: 'Unable to fetch historical OHLC data right now.' });
  }
});

// ---------------------------------------------------------------------------
// Live Official NSE FII/FPI & DII Provisional Institutional Flows
// ---------------------------------------------------------------------------
const FII_DII_CACHE_DIR = getWritableCacheDir('market');
const FII_DII_CACHE_FILE = path.join(FII_DII_CACHE_DIR, 'fii-dii.json');
const FII_DII_TTL_MS = 10 * 60 * 1000;

let fiiDiiMemCache: FiiDiiFlowData | null = null;
let fiiDiiInflight: Promise<FiiDiiFlowData | null> | null = null;

function readFiiDiiDisk(): FiiDiiFlowData | null {
  try {
    const readable = resolveReadableCacheFile('market', 'fii-dii.json');
    if (!fs.existsSync(readable)) return null;
    const raw = JSON.parse(fs.readFileSync(readable, 'utf8')) as FiiDiiFlowData;
    if (!raw || !raw.fii || !raw.dii || !raw.date) return null;
    return raw;
  } catch {
    return null;
  }
}

function writeFiiDiiDisk(data: FiiDiiFlowData): void {
  try {
    fs.mkdirSync(FII_DII_CACHE_DIR, { recursive: true });
    fs.writeFileSync(FII_DII_CACHE_FILE, JSON.stringify(data), 'utf8');
  } catch {
    // Non-fatal
  }
}

function isFiiDiiFresh(data: FiiDiiFlowData | null): boolean {
  if (!data) return false;
  const age = Date.now() - Date.parse(data.updatedAt);
  return Number.isFinite(age) && age >= 0 && age < FII_DII_TTL_MS;
}

async function fetchLiveNseFiiDii(): Promise<FiiDiiFlowData | null> {
  let json: unknown = await fetchNseJson('/api/fiidiiTradeReact', isServerlessRuntime() ? 2500 : 6000);
  if (!json) {
    try {
      const resp = await fetch('https://www.nseindia.com/api/fiidiiTradeReact', {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'application/json, text/plain, */*',
          Referer: 'https://www.nseindia.com/reports/fii-dii',
        },
        signal: AbortSignal.timeout(isServerlessRuntime() ? 3000 : 7000),
      });
      if (resp.ok) {
        const text = await resp.text();
        if (text && !text.trimStart().startsWith('<')) {
          json = JSON.parse(text) as unknown;
        }
      }
    } catch {
      // Fall back to disk cache below
    }
  }
  if (!json) return null;
  const parsed = parseNseFiiDiiResponse(json, new Date().toISOString());
  if (parsed) {
    fiiDiiMemCache = parsed;
    writeFiiDiiDisk(parsed);
  }
  return parsed;
}

marketRouter.get('/fii-dii', async (req: Request, res: Response) => {
  const force = req.query.refresh === '1';
  if (!force) {
    if (isFiiDiiFresh(fiiDiiMemCache)) {
      res.json({ ...fiiDiiMemCache, cached: true, stale: false });
      return;
    }
    const disk = readFiiDiiDisk();
    if (isFiiDiiFresh(disk)) {
      fiiDiiMemCache = disk;
      res.json({ ...disk, cached: true, stale: false });
      return;
    }
  }

  try {
    if (!fiiDiiInflight) {
      fiiDiiInflight = fetchLiveNseFiiDii().finally(() => {
        fiiDiiInflight = null;
      });
    }
    const live = await fiiDiiInflight;
    if (live) {
      res.json({ ...live, cached: false, stale: false });
      return;
    }
  } catch {
    // Fall back only to last verified official NSE snapshot (never demo numbers)
  }

  const fallback = fiiDiiMemCache ?? readFiiDiiDisk();
  if (fallback) {
    res.json({ ...fallback, cached: true, stale: true });
    return;
  }

  res.status(503).json({
    error: 'Live NSE FII/DII data is temporarily unavailable.',
  });
});
