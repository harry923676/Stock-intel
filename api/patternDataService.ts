import fs from 'node:fs';
import path from 'node:path';
import { resolveQuerySymbol } from '../src/lib/quoteResolver.ts';
import { sanitizeAndAdjustCandles } from '../src/lib/patternSwings.ts';
import { runStockPatternAnalysis } from '../src/lib/patternScoring.ts';
import { computeFullIndicators } from '../src/lib/patternIndicators.ts';
import type {
  AdjustedOhlcvCandle,
  DetectedPatternRecord,
  Nifty500Constituent,
  PatternAlertItem,
  PatternAlertTriggerType,
  PatternScannerConfig,
  ScanJobStatus,
  StockMarketDataRecord,
  UniverseScanSummary,
} from '../src/types/patterns.ts';
import { DEFAULT_PATTERN_SCANNER_CONFIG } from '../src/types/patterns.ts';
import type { ScreenerStock } from '../src/lib/screenerEngine.ts';

const CACHE_DIR = path.resolve(process.cwd(), '.cache', 'pattern-scanner');
const CANDLES_DIR = path.join(CACHE_DIR, 'candles');
const CONSTITUENTS_FILE = path.join(CACHE_DIR, 'nifty500-constituents.json');
const LATEST_SCAN_FILE = path.join(CACHE_DIR, 'latest-scan.json');
const ALERTS_FILE = path.join(CACHE_DIR, 'alerts.json');

const EXCHANGE_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'text/csv,text/plain,application/json,*/*',
  Referer: 'https://www.niftyindices.com/',
};

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

const SAFE_SYMBOL_RE = /^[A-Z0-9&._-]{1,32}$/;

function ensureCacheDirs(): void {
  try {
    fs.mkdirSync(CANDLES_DIR, { recursive: true });
  } catch {
    // Non-fatal in read-only environments; falls back to memory cache
  }
}

export function getIstClockInfo(now = new Date()): {
  isoDate: string;
  hhmm: string;
  dayOfWeek: number; // 0=Sun..6=Sat
  isTradingWeekday: boolean;
  isAfterEodCloseIst: boolean;
  isProvisionalIntraday: boolean;
} {
  const istStr = now.toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }); // "YYYY-MM-DD HH:MM:SS"
  const [isoDate, timePart] = istStr.split(' ');
  const hhmm = (timePart || '00:00').slice(0, 5);
  const [y, m, d] = isoDate.split('-').map(Number);
  const istDateObj = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = istDateObj.getUTCDay();
  const isTradingWeekday = dayOfWeek >= 1 && dayOfWeek <= 5;
  const mins = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const isAfterEodCloseIst = mins >= 15 * 60 + 35; // after 15:35 IST
  const isProvisionalIntraday = isTradingWeekday && mins >= 9 * 60 + 15 && mins < 15 * 60 + 35;
  return {
    isoDate,
    hhmm,
    dayOfWeek,
    isTradingWeekday,
    isAfterEodCloseIst,
    isProvisionalIntraday,
  };
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function mapIndustryToSector(industry: string): string {
  const up = industry.toUpperCase();
  if (!up) return 'Diversified';
  if (up.includes('FINANCIAL') || up.includes('BANK') || up.includes('INSURANCE') || up.includes('NBFC')) {
    return 'Financial Services';
  }
  if (up.includes('INFORMATION TECHNOLOGY') || up.includes('SOFTWARE') || up.includes('IT ')) {
    return 'Information Technology';
  }
  if (up.includes('OIL') || up.includes('GAS') || up.includes('PETRO') || up.includes('ENERGY') || up.includes('POWER')) {
    return 'Oil, Gas & Power';
  }
  if (up.includes('HEALTH') || up.includes('PHARMA') || up.includes('HOSPITAL') || up.includes('BIO')) {
    return 'Healthcare & Pharma';
  }
  if (up.includes('AUTO') || up.includes('TYRE') || up.includes('VEHICLE')) {
    return 'Automobile & Auto Components';
  }
  if (up.includes('FMCG') || up.includes('CONSUMER') || up.includes('FOOD') || up.includes('BEVERAGE') || up.includes('RETAIL')) {
    return 'Consumer & FMCG';
  }
  if (up.includes('METAL') || up.includes('MINING') || up.includes('STEEL') || up.includes('ALUMINIUM') || up.includes('COAL')) {
    return 'Metals & Mining';
  }
  if (up.includes('CAPITAL GOODS') || up.includes('ENGINEERING') || up.includes('DEFENCE') || up.includes('ELECTRICAL') || up.includes('CONSTRUCTION')) {
    return 'Capital Goods & Infrastructure';
  }
  if (up.includes('CHEM') || up.includes('FERTIL')) return 'Chemicals';
  if (up.includes('TELECOM') || up.includes('MEDIA')) return 'Telecom & Media';
  if (up.includes('REALTY') || up.includes('REAL ESTATE')) return 'Real Estate';
  if (up.includes('TEXTILE')) return 'Textiles';
  if (up.includes('CEMENT') || up.includes('BUILDING')) return 'Construction Materials';
  if (up.includes('LOGISTIC') || up.includes('TRANSPORT') || up.includes('SHIPPING') || up.includes('AIRLINE')) {
    return 'Services & Logistics';
  }
  return industry.trim();
}

export function parseNifty500Csv(csvText: string): Nifty500Constituent[] {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 10) return [];

  const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const symIdx = header.findIndex((h) => h === 'symbol');
  const nameIdx = header.findIndex((h) => h.includes('company'));
  const indIdx = header.findIndex((h) => h.includes('industry'));
  const serIdx = header.findIndex((h) => h.includes('series'));
  const isinIdx = header.findIndex((h) => h.includes('isin'));

  if (symIdx < 0) return [];

  const seen = new Set<string>();
  const out: Nifty500Constituent[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const symbol = (cols[symIdx] || '').toUpperCase().trim();
    if (!symbol || !SAFE_SYMBOL_RE.test(symbol)) continue;
    if (seen.has(symbol)) continue;
    // Skip dummy indices/headers
    if (symbol.startsWith('DUMMY')) continue;
    seen.add(symbol);

    const industry = indIdx >= 0 ? cols[indIdx] || 'Unclassified' : 'Unclassified';
    out.push({
      symbol,
      companyName: nameIdx >= 0 && cols[nameIdx] ? cols[nameIdx] : symbol,
      industry,
      sector: mapIndustryToSector(industry),
      series: serIdx >= 0 && cols[serIdx] ? cols[serIdx] : 'EQ',
      isin: isinIdx >= 0 && cols[isinIdx] ? cols[isinIdx] : '',
    });
  }
  return out;
}

interface ConstituentCache {
  constituents: Nifty500Constituent[];
  updatedAt: string;
  source: string;
  expiresAt: number;
}

let constituentMemCache: ConstituentCache | null = null;

/**
 * Dynamically fetches the latest official NIFTY 500 constituent list from NSE Indices
 * (`niftyindices.com` / `archives.nseindia.com`). Never hardcodes the NIFTY 500 constituent list.
 */
export async function fetchNifty500Constituents(forceRefresh = false): Promise<{
  constituents: Nifty500Constituent[];
  updatedAt: string;
  source: string;
}> {
  if (!forceRefresh && constituentMemCache && Date.now() < constituentMemCache.expiresAt) {
    return {
      constituents: constituentMemCache.constituents,
      updatedAt: constituentMemCache.updatedAt,
      source: constituentMemCache.source,
    };
  }

  ensureCacheDirs();
  const urls = [
    {
      url: 'https://www.niftyindices.com/IndexConstituent/ind_nifty500list.csv',
      label: 'NSE Indices Official CSV (niftyindices.com)',
    },
    {
      url: 'https://archives.nseindia.com/content/indices/ind_nifty500list.csv',
      label: 'NSE Archives Constituent CSV',
    },
    {
      url: 'https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv',
      label: 'NSE Archives Mirror Constituent CSV',
    },
  ];

  for (const item of urls) {
    try {
      const resp = await fetch(item.url, {
        headers: EXCHANGE_HEADERS,
        signal: AbortSignal.timeout(12000),
      });
      if (!resp.ok) continue;
      const text = await resp.text();
      if (!text || text.trimStart().startsWith('<')) continue;
      const parsed = parseNifty500Csv(text);
      if (parsed.length >= 450) {
        const updatedAt = resp.headers.get('last-modified')
          ? new Date(resp.headers.get('last-modified')!).toISOString()
          : new Date().toISOString();
        const payload: ConstituentCache = {
          constituents: parsed,
          updatedAt,
          source: item.label,
          expiresAt: Date.now() + 6 * 60 * 60 * 1000,
        };
        constituentMemCache = payload;
        try {
          fs.writeFileSync(
            CONSTITUENTS_FILE,
            JSON.stringify({
              constituents: parsed,
              updatedAt,
              source: item.label,
            })
          );
        } catch {
          // Ignore disk write failure
        }
        return { constituents: parsed, updatedAt, source: item.label };
      }
    } catch {
      // Try fallback endpoint
    }
  }

  // Fallback to disk snapshot from prior successful official fetch
  try {
    if (fs.existsSync(CONSTITUENTS_FILE)) {
      const disk = JSON.parse(fs.readFileSync(CONSTITUENTS_FILE, 'utf8')) as {
        constituents: Nifty500Constituent[];
        updatedAt: string;
        source: string;
      };
      if (disk.constituents?.length >= 450) {
        constituentMemCache = {
          ...disk,
          expiresAt: Date.now() + 15 * 60 * 1000,
        };
        return disk;
      }
    }
  } catch {
    // Ignore parse error
  }

  throw new Error('Unable to retrieve official NIFTY 500 constituent CSV from NSE Indices.');
}

interface DiskCandleCache {
  symbol: string;
  yahooSymbol: string;
  fetchedAt: number;
  range: string;
  candles: AdjustedOhlcvCandle[];
  corporateActionNotes: string[];
}

const memCandleCache = new Map<string, DiskCandleCache>();

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
        adjclose?: Array<{
          adjclose?: Array<number | null>;
        }>;
      };
    }>;
  };
}

function parseYahooAdjustedCandles(payload: YahooChartResponse): AdjustedOhlcvCandle[] {
  const res = payload.chart?.result?.[0];
  const ts = res?.timestamp ?? [];
  const q = res?.indicators?.quote?.[0];
  const adj = res?.indicators?.adjclose?.[0]?.adjclose ?? [];
  if (!q || ts.length === 0) return [];

  const raw: AdjustedOhlcvCandle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i];
    const h = q.high?.[i];
    const l = q.low?.[i];
    const c = q.close?.[i];
    const v = q.volume?.[i] ?? 0;
    const ac = adj[i];
    if (
      typeof o === 'number' &&
      typeof h === 'number' &&
      typeof l === 'number' &&
      typeof c === 'number' &&
      c > 0 &&
      o > 0 &&
      h > 0 &&
      l > 0
    ) {
      // Convert UTC epoch to Asia/Kolkata trading date YYYY-MM-DD
      const istDate = new Date(ts[i] * 1000).toLocaleString('sv-SE', {
        timeZone: 'Asia/Kolkata',
      }).slice(0, 10);
      raw.push({
        date: istDate,
        open: o,
        high: h,
        low: l,
        close: c,
        adjClose: typeof ac === 'number' && Number.isFinite(ac) && ac > 0 ? ac : undefined,
        volume: typeof v === 'number' && Number.isFinite(v) ? v : 0,
      });
    }
  }
  return raw;
}

async function fetchYahooWithBackoff(
  yahooSymbol: string,
  range: '3mo' | '3y' | '5y' | 'max',
  retries = 2
): Promise<YahooChartResponse | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooSymbol
  )}?range=${range}&interval=1d&events=div|split&includeAdjustedClose=true`;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const resp = await fetch(url, {
        headers: YAHOO_HEADERS,
        signal: AbortSignal.timeout(9000),
      });
      if (resp.status === 429 || resp.status >= 500) {
        await new Promise((r) => setTimeout(r, 350 * 2 ** attempt));
        continue;
      }
      if (!resp.ok) return null;
      return (await resp.json()) as YahooChartResponse;
    } catch {
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
      }
    }
  }
  return null;
}

const CANDLE_FRESH_MS = 4 * 60 * 60 * 1000; // 4 hours full-refresh threshold; tail refresh via 3mo when stale

/**
 * Retrieves up to 3Y (or 5Y for backtesting) corporate-action-adjusted daily OHLCV candles
 * using incremental disk + memory caching so repeat NIFTY 500 scans avoid re-downloading full history.
 */
export async function getAdjustedHistoricalCandles(
  symbol: string,
  options?: { range?: '3y' | '5y'; forceRefresh?: boolean; isIndexYahoo?: string }
): Promise<{
  candles: AdjustedOhlcvCandle[];
  corporateActionNotes: string[];
  yahooSymbol: string;
} | null> {
  ensureCacheDirs();
  const upper = symbol.trim().toUpperCase();
  const range = options?.range ?? '3y';
  const cacheKey = `${upper}_${range}`;
  const diskPath = path.join(CANDLES_DIR, `${cacheKey.replace(/[^A-Z0-9_-]/g, '_')}.json`);

  let existing: DiskCandleCache | undefined = memCandleCache.get(cacheKey);
  if (!existing && fs.existsSync(diskPath)) {
    try {
      existing = JSON.parse(fs.readFileSync(diskPath, 'utf8')) as DiskCandleCache;
      memCandleCache.set(cacheKey, existing);
    } catch {
      existing = undefined;
    }
  }

  const now = Date.now();
  if (!options?.forceRefresh && existing && now - existing.fetchedAt < CANDLE_FRESH_MS && existing.candles.length > 60) {
    return {
      candles: existing.candles,
      corporateActionNotes: existing.corporateActionNotes,
      yahooSymbol: existing.yahooSymbol,
    };
  }

  const resolved = options?.isIndexYahoo ? options.isIndexYahoo : resolveQuerySymbol(upper);
  const candidates = options?.isIndexYahoo
    ? [options.isIndexYahoo]
    : existing?.yahooSymbol
    ? [existing.yahooSymbol, `${resolved}.NS`, `${resolved}.BO`]
    : [`${resolved}.NS`, `${resolved}.BO`];

  // Incremental tail update if we already have >= 200 historical bars cached (fetched within 7 days)
  const canIncrementalUpdate =
    Boolean(existing && existing.candles.length >= 200) &&
    now - (existing?.fetchedAt ?? 0) < 7 * 24 * 60 * 60 * 1000 &&
    !options?.forceRefresh;

  for (const ySym of Array.from(new Set(candidates))) {
    if (canIncrementalUpdate && existing && ySym === existing.yahooSymbol) {
      const tailRaw = await fetchYahooWithBackoff(ySym, '3mo', 2);
      const tailParsed = tailRaw ? parseYahooAdjustedCandles(tailRaw) : [];
      if (tailParsed.length > 0) {
        const tailSanitized = sanitizeAndAdjustCandles(tailParsed);
        // Check if recent split/bonus occurred between cached overlap & tail; if price differs >25% on same date, re-fetch full range
        const overlapDate = tailSanitized.candles[0]?.date;
        const oldAtOverlap = existing.candles.find((c) => c.date === overlapDate);
        const newAtOverlap = tailSanitized.candles[0];
        const ratioMismatch =
          oldAtOverlap && newAtOverlap
            ? Math.abs(oldAtOverlap.close - newAtOverlap.close) / Math.max(1e-6, newAtOverlap.close) > 0.25
            : false;

        if (!ratioMismatch) {
          const mergedMap = new Map<string, AdjustedOhlcvCandle>();
          for (const c of existing.candles) mergedMap.set(c.date, c);
          for (const c of tailSanitized.candles) mergedMap.set(c.date, c);
          const merged = Array.from(mergedMap.values()).sort((a, b) => a.date.localeCompare(b.date));
          const updated: DiskCandleCache = {
            symbol: upper,
            yahooSymbol: ySym,
            fetchedAt: now,
            range,
            candles: merged,
            corporateActionNotes: Array.from(
              new Set([...existing.corporateActionNotes, ...tailSanitized.corporateActionNotes])
            ),
          };
          memCandleCache.set(cacheKey, updated);
          try {
            fs.writeFileSync(diskPath, JSON.stringify(updated));
          } catch {
            // Ignore write errors
          }
          return {
            candles: updated.candles,
            corporateActionNotes: updated.corporateActionNotes,
            yahooSymbol: ySym,
          };
        }
      }
    }

    const fullRaw = await fetchYahooWithBackoff(ySym, range, 2);
    const parsed = fullRaw ? parseYahooAdjustedCandles(fullRaw) : [];
    if (parsed.length >= 40) {
      const sanitized = sanitizeAndAdjustCandles(parsed);
      const saved: DiskCandleCache = {
        symbol: upper,
        yahooSymbol: ySym,
        fetchedAt: now,
        range,
        candles: sanitized.candles,
        corporateActionNotes: sanitized.corporateActionNotes,
      };
      memCandleCache.set(cacheKey, saved);
      try {
        fs.writeFileSync(diskPath, JSON.stringify(saved));
      } catch {
        // Ignore write errors
      }
      return {
        candles: saved.candles,
        corporateActionNotes: saved.corporateActionNotes,
        yahooSymbol: ySym,
      };
    }
  }

  // Return stale disk cache if live fetch failed rather than dropping stock completely
  if (existing && existing.candles.length >= 40) {
    return {
      candles: existing.candles,
      corporateActionNotes: existing.corporateActionNotes,
      yahooSymbol: existing.yahooSymbol,
    };
  }
  return null;
}

export interface LatestPatternScanPayload {
  summary: UniverseScanSummary;
  patterns: DetectedPatternRecord[];
  constituents: Nifty500Constituent[];
}

let latestScanCache: LatestPatternScanPayload | null = null;
let alertsStore: PatternAlertItem[] = [];

export function loadPersistedScanSnapshot(): LatestPatternScanPayload | null {
  if (latestScanCache) return latestScanCache;
  try {
    if (fs.existsSync(LATEST_SCAN_FILE)) {
      latestScanCache = JSON.parse(
        fs.readFileSync(LATEST_SCAN_FILE, 'utf8')
      ) as LatestPatternScanPayload;
      return latestScanCache;
    }
  } catch {
    // Ignore corrupt cache
  }
  return null;
}

export function loadPersistedAlerts(): PatternAlertItem[] {
  if (alertsStore.length > 0) return alertsStore;
  try {
    if (fs.existsSync(ALERTS_FILE)) {
      alertsStore = JSON.parse(fs.readFileSync(ALERTS_FILE, 'utf8')) as PatternAlertItem[];
    }
  } catch {
    alertsStore = [];
  }
  return alertsStore;
}

export function savePersistedAlerts(next: PatternAlertItem[]): void {
  alertsStore = next.slice(0, 400);
  ensureCacheDirs();
  try {
    fs.writeFileSync(ALERTS_FILE, JSON.stringify(alertsStore));
  } catch {
    // Ignore
  }
}

let currentJob: ScanJobStatus = {
  jobId: 'none',
  status: 'idle',
  startedAt: null,
  finishedAt: null,
  total: 0,
  completed: 0,
  succeeded: 0,
  failed: 0,
  currentSymbol: null,
  estimatedRemainingSec: null,
  cancelRequested: false,
  errorMessage: null,
};

export function getCurrentScanJobStatus(): ScanJobStatus {
  return { ...currentJob };
}

export function requestCancelCurrentScan(): ScanJobStatus {
  if (currentJob.status === 'running') {
    currentJob.cancelRequested = true;
  }
  return { ...currentJob };
}

async function dispatchExternalAlertHooks(alerts: PatternAlertItem[]): Promise<void> {
  if (alerts.length === 0) return;
  const highValue = alerts.filter(
    (a) =>
      a.triggerType === 'CONFIRMED_BREAKOUT' ||
      a.triggerType === 'CONFIRMED_BREAKDOWN' ||
      a.triggerType === 'WITHIN_1PCT_BREAKOUT' ||
      a.triggerType === 'WITHIN_1PCT_BREAKDOWN'
  );
  if (highValue.length === 0) return;

  const tgToken = process.env.TELEGRAM_BOT_TOKEN || process.env.BMP_TELEGRAM_BOT_TOKEN;
  const tgChatId = process.env.TELEGRAM_CHAT_ID || process.env.BMP_TELEGRAM_CHAT_ID;
  const emailWebhook =
    process.env.PATTERN_EMAIL_WEBHOOK_URL ||
    process.env.EMAIL_WEBHOOK_URL ||
    process.env.BMP_EMAIL_WEBHOOK_URL;

  const summaryLines = highValue
    .slice(0, 10)
    .map(
      (a) =>
        `• ${a.symbol}: ${a.patternLabel} (${a.triggerType}) | CMP ₹${a.currentPrice.toFixed(2)} | Trigger ₹${a.triggerPrice.toFixed(2)} | Score ${a.qualityScore}/100`
    )
    .join('\n');

  if (tgToken && tgChatId) {
    try {
      await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: tgChatId,
          text: `StockIntel AI — NIFTY 500 Chart Pattern Alerts:\n${summaryLines}`,
        }),
        signal: AbortSignal.timeout(6000),
      });
      for (const a of highValue.slice(0, 10)) a.channelsSent.push('Telegram');
    } catch {
      // Non-fatal
    }
  }

  if (emailWebhook) {
    try {
      await fetch(emailWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: `StockIntel AI Chart Pattern Alerts (${highValue.length})`,
          text: summaryLines,
          alerts: highValue.slice(0, 20),
        }),
        signal: AbortSignal.timeout(6000),
      });
      for (const a of highValue.slice(0, 10)) a.channelsSent.push('Email');
    } catch {
      // Non-fatal
    }
  }
}

function generateAlertsFromPatterns(
  patterns: DetectedPatternRecord[],
  previousPatterns: DetectedPatternRecord[]
): PatternAlertItem[] {
  const existingAlerts = loadPersistedAlerts();
  const seenFingerprints = new Set(existingAlerts.map((a) => a.fingerprint));
  const prevById = new Map(previousPatterns.map((p) => [p.id, p]));
  const created: PatternAlertItem[] = [];
  const nowIso = new Date().toISOString();

  for (const p of patterns) {
    const prev = prevById.get(p.id);
    const triggers: Array<{ type: PatternAlertTriggerType; condition: string }> = [];

    if (!prev && p.patternFamily === 'DOUBLE_TOP') {
      triggers.push({ type: 'NEW_DOUBLE_TOP', condition: 'New Double Top detected on daily chart' });
    }
    if (!prev && (p.patternFamily === 'CUP' || p.patternFamily === 'CUP_AND_HANDLE')) {
      triggers.push({ type: 'NEW_CUP', condition: 'New Cup pattern detected on daily chart' });
    }
    if (p.cup && p.cup.cupRecoveryPct >= 80 && p.cup.cupRecoveryPct < 90) {
      triggers.push({ type: 'CUP_80_RECOVERY', condition: `Cup recovery reached ${p.cup.cupRecoveryPct.toFixed(1)}%` });
    }
    if (p.cup && p.cup.cupRecoveryPct >= 90 && !p.cup.breakoutConfirmed) {
      triggers.push({ type: 'CUP_90_RECOVERY', condition: `Cup recovery reached ${p.cup.cupRecoveryPct.toFixed(1)}%` });
    }
    if (p.cup?.handle.detected && !prev?.cup?.handle.detected) {
      triggers.push({ type: 'CUP_AND_HANDLE_FORMED', condition: `Right-side Handle formed (${p.cup.handle.handleDurationBars}d)` });
    }
    if (p.bias === 'BULLISH' && !p.cup?.breakoutConfirmed && p.distanceToTriggerPct >= -0.3) {
      if (p.distanceToTriggerPct <= 1.0) {
        triggers.push({ type: 'WITHIN_1PCT_BREAKOUT', condition: `Price within 1% (${p.distanceToTriggerPct.toFixed(2)}%) of breakout` });
      } else if (p.distanceToTriggerPct <= 3.0) {
        triggers.push({ type: 'WITHIN_3PCT_BREAKOUT', condition: `Price within 3% (${p.distanceToTriggerPct.toFixed(2)}%) of breakout` });
      }
    }
    if (p.bias === 'BEARISH' && !p.doubleTop?.breakdownConfirmed && p.distanceToTriggerPct >= -0.3) {
      if (p.distanceToTriggerPct <= 1.0) {
        triggers.push({ type: 'WITHIN_1PCT_BREAKDOWN', condition: `Price within 1% (${p.distanceToTriggerPct.toFixed(2)}%) of neckline` });
      } else if (p.distanceToTriggerPct <= 3.0) {
        triggers.push({ type: 'WITHIN_3PCT_BREAKDOWN', condition: `Price within 3% (${p.distanceToTriggerPct.toFixed(2)}%) of neckline` });
      }
    }
    if (p.cup?.breakoutConfirmed && !p.cup.failedBreakout) {
      triggers.push({ type: 'CONFIRMED_BREAKOUT', condition: `Confirmed daily close breakout above ₹${p.triggerPrice.toFixed(2)}` });
    }
    if (p.doubleTop?.breakdownConfirmed && !p.doubleTop.failedBreakdown) {
      triggers.push({ type: 'CONFIRMED_BREAKDOWN', condition: `Confirmed daily close breakdown below ₹${p.triggerPrice.toFixed(2)}` });
    }
    if (p.doubleTop?.invalidatedBeforeBreakdown) {
      triggers.push({ type: 'PATTERN_INVALIDATED', condition: 'Price invalidated Double Top resistance' });
    }
    if (p.patternLabel === 'Failed Cup breakout' || p.doubleTop?.failedBreakdown) {
      triggers.push({ type: 'FAILED_BREAKOUT_OR_BREAKDOWN', condition: `Post-confirmation failure (${p.patternLabel})` });
    }

    for (const trig of triggers) {
      const fingerprint = `${p.id}:${trig.type}:${p.stage}:${p.dataFreshness}`;
      if (seenFingerprints.has(fingerprint)) continue;
      seenFingerprints.add(fingerprint);
      created.push({
        id: `pa_${p.symbol}_${trig.type}_${Date.now().toString(36)}_${created.length}`,
        fingerprint,
        symbol: p.symbol,
        companyName: p.companyName,
        patternId: p.id,
        patternLabel: p.patternLabel,
        triggerType: trig.type,
        triggerCondition: trig.condition,
        triggerPrice: p.triggerPrice,
        currentPrice: p.latestPrice,
        qualityScore: p.qualityScore,
        stage: p.stage,
        triggeredAt: nowIso,
        read: false,
        dismissed: false,
        isWatchlistMatch: false,
        channelsSent: ['In-App'],
      });
    }
  }

  if (created.length > 0) {
    savePersistedAlerts([...created, ...existingAlerts]);
  }
  return created;
}

/**
 * Merges newly detected patterns with prior persisted pattern history using unique pattern ID
 * (symbol:1D:family:anchorDates) so existing patterns evolve without duplicate records.
 */
function mergePatternLifecycle(
  fresh: DetectedPatternRecord[],
  prior: DetectedPatternRecord[]
): DetectedPatternRecord[] {
  const priorMap = new Map(prior.map((p) => [p.id, p]));
  return fresh.map((p) => {
    const old = priorMap.get(p.id);
    if (!old) return p;
    const history = [...old.statusHistory];
    const lastHist = history[history.length - 1];
    if (!lastHist || lastHist.stage !== p.stage || lastHist.label !== p.patternLabel) {
      history.push(p.statusHistory[0]);
    }
    return {
      ...p,
      firstDetectedAt: old.firstDetectedAt || p.firstDetectedAt,
      confirmedAt: p.confirmedAt ?? old.confirmedAt,
      statusHistory: history.slice(-15),
    };
  });
}

let activeScanPromise: Promise<LatestPatternScanPayload> | null = null;

export async function runNifty500FullScan(options?: {
  config?: PatternScannerConfig;
  forceRefreshCandles?: boolean;
  screenerBySymbol?: Map<string, ScreenerStock>;
}): Promise<LatestPatternScanPayload> {
  if (activeScanPromise) {
    return activeScanPromise;
  }

  const config = options?.config ?? DEFAULT_PATTERN_SCANNER_CONFIG;
  const startedMs = Date.now();
  const jobId = `scan_${startedMs}`;

  activeScanPromise = (async () => {
    currentJob = {
      jobId,
      status: 'running',
      startedAt: new Date(startedMs).toISOString(),
      finishedAt: null,
      total: 500,
      completed: 0,
      succeeded: 0,
      failed: 0,
      currentSymbol: 'Fetching NIFTY 500 list...',
      estimatedRemainingSec: null,
      cancelRequested: false,
      errorMessage: null,
    };

    try {
      const constituentPack = await fetchNifty500Constituents(false);
      const constituents = constituentPack.constituents;
      currentJob.total = constituents.length;

      // Fetch benchmark indices (^NSEI NIFTY 50 & ^CRSLDX NIFTY 500 proxy) in parallel
      const [nifty50Res, nifty500Res] = await Promise.all([
        getAdjustedHistoricalCandles('NIFTY50', { range: '3y', isIndexYahoo: '^NSEI' }),
        getAdjustedHistoricalCandles('NIFTY500', { range: '3y', isIndexYahoo: '^CRSLDX' }),
      ]);
      const nifty50Candles = nifty50Res?.candles;
      const nifty500Candles = nifty500Res?.candles ?? nifty50Res?.candles;

      const istInfo = getIstClockInfo();
      const detected: DetectedPatternRecord[] = [];
      const unavailableSymbols: Array<{ symbol: string; reason: string }> = [];
      let stocksFailed = 0;
      let stocksSkipped = 0;
      let idx = 0;
      const CONCURRENCY = 8;

      async function worker(): Promise<void> {
        while (idx < constituents.length) {
          if (currentJob.cancelRequested) return;
          const myIdx = idx++;
          const c = constituents[myIdx];
          currentJob.currentSymbol = c.symbol;

          try {
            const hist = await getAdjustedHistoricalCandles(c.symbol, {
              range: '3y',
              forceRefresh: options?.forceRefreshCandles,
            });
            if (!hist || hist.candles.length < 40) {
              stocksFailed++;
              currentJob.failed++;
              unavailableSymbols.push({
                symbol: c.symbol,
                reason: 'Market Data Unavailable (<40 adjusted daily candles)',
              });
            } else {
              const scr = options?.screenerBySymbol?.get(c.symbol.toUpperCase());
              const lastC = hist.candles[hist.candles.length - 1];
              const prevC = hist.candles[hist.candles.length - 2] ?? lastC;
              const stockRec: StockMarketDataRecord = {
                symbol: c.symbol,
                companyName: c.companyName,
                sector: c.sector,
                industry: c.industry,
                isin: c.isin,
                marketCapCr: null,
                deliveryQty: scr?.deliveryQty ?? null,
                deliveryPct: scr?.deliveryPct ?? null,
                latestPrice: lastC.close,
                prevClose: prevC.close,
                dayChangePct:
                  prevC.close > 0 ? ((lastC.close - prevC.close) / prevC.close) * 100 : 0,
                tradeDate: lastC.date,
                source: 'yahoo-adjusted',
                corporateActionNotes: hist.corporateActionNotes,
                candles: hist.candles,
              };

              const res = runStockPatternAnalysis(stockRec, config, {
                nifty50Candles,
                nifty500Candles,
                isProvisionalIntraday: istInfo.isProvisionalIntraday,
              });
              detected.push(...res.patterns);
              currentJob.succeeded++;
            }
          } catch (err) {
            stocksFailed++;
            currentJob.failed++;
            unavailableSymbols.push({
              symbol: c.symbol,
              reason: err instanceof Error ? err.message : 'Market Data Unavailable',
            });
          } finally {
            currentJob.completed++;
            const elapsedSec = Math.max(0.5, (Date.now() - startedMs) / 1000);
            const rate = currentJob.completed / elapsedSec;
            currentJob.estimatedRemainingSec =
              rate > 0 ? Math.max(0, Math.round((constituents.length - currentJob.completed) / rate)) : null;
          }
        }
      }

      await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

      // Retry failed symbols once with small backoff if not cancelled
      if (!currentJob.cancelRequested && unavailableSymbols.length > 0 && unavailableSymbols.length <= 45) {
        const retryList = [...unavailableSymbols];
        unavailableSymbols.length = 0;
        stocksFailed = 0;
        currentJob.failed = 0;
        for (const item of retryList) {
          if (currentJob.cancelRequested) break;
          const c = constituents.find((x) => x.symbol === item.symbol);
          if (!c) continue;
          currentJob.currentSymbol = `Retry ${c.symbol}`;
          const hist = await getAdjustedHistoricalCandles(c.symbol, { range: '3y' });
          if (hist && hist.candles.length >= 40) {
            const scr = options?.screenerBySymbol?.get(c.symbol.toUpperCase());
            const lastC = hist.candles[hist.candles.length - 1];
            const prevC = hist.candles[hist.candles.length - 2] ?? lastC;
            const res = runStockPatternAnalysis(
              {
                symbol: c.symbol,
                companyName: c.companyName,
                sector: c.sector,
                industry: c.industry,
                isin: c.isin,
                marketCapCr: null,
                deliveryQty: scr?.deliveryQty ?? null,
                deliveryPct: scr?.deliveryPct ?? null,
                latestPrice: lastC.close,
                prevClose: prevC.close,
                dayChangePct:
                  prevC.close > 0 ? ((lastC.close - prevC.close) / prevC.close) * 100 : 0,
                tradeDate: lastC.date,
                source: 'yahoo-adjusted',
                corporateActionNotes: hist.corporateActionNotes,
                candles: hist.candles,
              },
              config,
              { nifty50Candles, nifty500Candles, isProvisionalIntraday: istInfo.isProvisionalIntraday }
            );
            detected.push(...res.patterns);
            currentJob.succeeded++;
          } else {
            stocksFailed++;
            currentJob.failed++;
            unavailableSymbols.push(item);
          }
        }
      }

      if (currentJob.cancelRequested) {
        stocksSkipped = constituents.length - currentJob.completed;
        currentJob.status = 'cancelled';
        currentJob.finishedAt = new Date().toISOString();
        currentJob.currentSymbol = null;
        if (latestScanCache) return latestScanCache;
      }

      const prevPatterns = loadPersistedScanSnapshot()?.patterns ?? [];
      const mergedPatterns = mergePatternLifecycle(detected, prevPatterns);
      const newAlerts = generateAlertsFromPatterns(mergedPatterns, prevPatterns);
      void dispatchExternalAlertHooks(newAlerts);

      const doubleTops = mergedPatterns.filter((p) => p.patternFamily === 'DOUBLE_TOP');
      const cups = mergedPatterns.filter(
        (p) => p.patternFamily === 'CUP' || p.patternFamily === 'CUP_AND_HANDLE'
      );
      const chs = mergedPatterns.filter(
        (p) => p.patternFamily === 'CUP_AND_HANDLE' || Boolean(p.cup?.handle.detected)
      );
      const confirmedBreakouts = mergedPatterns.filter(
        (p) =>
          p.patternLabel === 'Confirmed Cup breakout' ||
          p.patternLabel === 'Cup and Handle breakout'
      );
      const confirmedBreakdowns = mergedPatterns.filter(
        (p) => p.patternLabel === 'Confirmed Double Top breakdown'
      );
      const nearBreakout = mergedPatterns.filter(
        (p) =>
          p.bias === 'BULLISH' &&
          !p.cup?.breakoutConfirmed &&
          !p.cup?.failedBreakout &&
          p.distanceToTriggerPct >= -0.5 &&
          p.distanceToTriggerPct <= 5.0
      );
      const nearBreakdown = mergedPatterns.filter(
        (p) =>
          p.bias === 'BEARISH' &&
          !p.doubleTop?.breakdownConfirmed &&
          !p.doubleTop?.failedBreakdown &&
          !p.doubleTop?.invalidatedBeforeBreakdown &&
          p.distanceToTriggerPct >= -0.5 &&
          p.distanceToTriggerPct <= 5.0
      );
      const failedPatterns = mergedPatterns.filter(
        (p) =>
          p.patternLabel === 'Failed Double Top' ||
          p.patternLabel === 'Failed Cup breakout' ||
          p.verificationStatus === 'Invalidated Structure'
      );
      const earlyRadar = mergedPatterns.filter((p) => p.isEarlyRadar);

      const marketTrend = nifty50Candles
        ? computeFullIndicators(nifty50Candles, { nifty50Candles }).suite.marketTrend
        : 'Unavailable';

      const summary: UniverseScanSummary = {
        scanId: jobId,
        scannedAt: new Date().toISOString(),
        constituentUpdatedAt: constituentPack.updatedAt,
        constituentSource: constituentPack.source,
        totalConstituents: constituents.length,
        stocksScanned: currentJob.completed,
        stocksSucceeded: currentJob.succeeded,
        stocksFailed,
        stocksSkipped,
        dataUnavailableCount: unavailableSymbols.length,
        unavailableSymbols: unavailableSymbols.slice(0, 100),
        doubleTopsDetected: doubleTops.length,
        confirmedBreakdowns: confirmedBreakdowns.length,
        cupsDetected: cups.length,
        cupAndHandlesDetected: chs.length,
        confirmedBreakouts: confirmedBreakouts.length,
        nearBreakoutCount: nearBreakout.length,
        nearBreakdownCount: nearBreakdown.length,
        failedPatternsCount: failedPatterns.length,
        earlyRadarCount: earlyRadar.length,
        durationMs: Date.now() - startedMs,
        isProvisionalIntraday: istInfo.isProvisionalIntraday,
        marketTrend,
        configUsed: config,
        schedulerLastRunAt: new Date().toISOString(),
        schedulerNextRunIst: '16:00 IST (Mon–Fri NSE Trading Days)',
      };

      const payload: LatestPatternScanPayload = {
        summary,
        patterns: mergedPatterns,
        constituents,
      };
      latestScanCache = payload;
      ensureCacheDirs();
      try {
        fs.writeFileSync(LATEST_SCAN_FILE, JSON.stringify(payload));
      } catch {
        // Ignore disk cache write errors
      }

      if (currentJob.status !== 'cancelled') {
        currentJob.status = 'completed';
      }
      currentJob.finishedAt = new Date().toISOString();
      currentJob.currentSymbol = null;
      currentJob.estimatedRemainingSec = 0;

      return payload;
    } catch (err) {
      currentJob.status = 'failed';
      currentJob.finishedAt = new Date().toISOString();
      currentJob.errorMessage = err instanceof Error ? err.message : 'Scan failed';
      throw err;
    } finally {
      activeScanPromise = null;
    }
  })();

  return activeScanPromise;
}

let schedulerStarted = false;
let lastScheduledDate = '';

export function startPatternEodScheduler(getScreenerMap: () => Map<string, ScreenerStock> | undefined): void {
  if (schedulerStarted) return;
  schedulerStarted = true;

  // Check every 10 minutes if 16:00 IST passed on a weekday and EOD scan has not run today
  setInterval(() => {
    const info = getIstClockInfo();
    if (!info.isTradingWeekday) return;
    if (info.hhmm >= '16:00' && lastScheduledDate !== info.isoDate) {
      lastScheduledDate = info.isoDate;
      void runNifty500FullScan({
        forceRefreshCandles: true,
        screenerBySymbol: getScreenerMap(),
      }).catch(() => {
        // Retry allowed on next window if transient error occurred
        lastScheduledDate = '';
      });
    }
  }, 10 * 60 * 1000).unref();
}
