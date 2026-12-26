import type { LiveSmartApiQuoteInput } from './quoteResolver.ts';
import type { MarketIndex, PriceCandle, StockHistoryData } from '../types/market.ts';
import { calculateEMA, calculateRSI, calculateSMA } from './quantEngine.ts';
import type { NseLiveIndexQuote } from './nseLiveEngine.ts';

export interface NseIndexCloseRow {
  indexName: string;
  indexDate: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  change: number;
  changePct: number;
  volume: number;
  turnoverCr: number;
  pe: number | null;
  pb: number | null;
  divYield: number | null;
}

export interface YahooChartRawPayload {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        currency?: string;
        exchangeName?: string;
        regularMarketTime?: number;
        regularMarketPrice?: number;
        fulldayPrice?: number;
        fulldayChange?: number;
        fulldayChangePercent?: number;
        regularMarketChangePercent?: number;
        previousClose?: number;
        chartPreviousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketOpen?: number;
        regularMarketVolume?: number;
        fiftyTwoWeekHigh?: number;
        fiftyTwoWeekLow?: number;
      };
      timestamp?: Array<number | null>;
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

export interface ParsedYahooQuote {
  yahooSymbol: string;
  exchange: string;
  price: number;
  prevClose: number;
  change: number;
  changePct: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  week52High: number | null;
  week52Low: number | null;
  updatedAt: string;
  tradeDate: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function toNum(raw: string | undefined): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === 'NA') return 0;
  const n = Number(trimmed.replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function toOptNum(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === 'NA') return null;
  const n = Number(trimmed.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function normalizeDdMmYyyyToIso(raw: string): string {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(raw.trim());
  if (!m) return raw.trim();
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function formatUnixToIstIsoDate(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
  return parts;
}

function formatUnixToShortDate(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const istStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
  const [, mm, dd] = istStr.split('-');
  const mIdx = Math.max(0, Math.min(11, Number(mm) - 1));
  return `${dd} ${MONTHS[mIdx] ?? mm}`;
}

function splitCsvLineSimple(line: string): string[] {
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

/**
 * Parses official NSE daily index summary CSV (`ind_close_all_DDMMYYYY.csv`).
 */
export function parseNseIndexCloseCsv(csvText: string): NseIndexCloseRow[] {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const header = splitCsvLineSimple(lines[0]).map((h) => h.toLowerCase());
  const idx = (needle: string) => header.findIndex((h) => h.includes(needle));

  const iName = idx('index name');
  const iDate = idx('index date');
  const iOpen = idx('open index');
  const iHigh = idx('high index');
  const iLow = idx('low index');
  const iClose = idx('closing index');
  const iPts = idx('points change');
  const iPct = idx('change(%)');
  const iVol = idx('volume');
  const iTurn = idx('turnover');
  const iPe = idx('p/e');
  const iPb = idx('p/b');
  const iDiv = idx('div yield');

  if (iName < 0 || iClose < 0) return [];

  const rows: NseIndexCloseRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLineSimple(lines[i]);
    const indexName = (cols[iName] ?? '').trim();
    const close = toNum(cols[iClose]);
    if (!indexName || close <= 0) continue;

    rows.push({
      indexName,
      indexDate: normalizeDdMmYyyyToIso(cols[iDate] ?? ''),
      open: toNum(cols[iOpen]),
      high: toNum(cols[iHigh]),
      low: toNum(cols[iLow]),
      close: round2(close),
      change: round2(toNum(cols[iPts])),
      changePct: round2(toNum(cols[iPct])),
      volume: Math.max(0, Math.round(toNum(cols[iVol]))),
      turnoverCr: round2(toNum(cols[iTurn])),
      pe: iPe >= 0 ? toOptNum(cols[iPe]) : null,
      pb: iPb >= 0 ? toOptNum(cols[iPb]) : null,
      divYield: iDiv >= 0 ? toOptNum(cols[iDiv]) : null,
    });
  }
  return rows;
}

/**
 * Extracts accurate daily bars and true 1-session previous close from Yahoo Finance chart JSON.
 * Guards against multi-day `chartPreviousClose` distortions (e.g. `range=5d` reports the close
 * from 5 days ago rather than yesterday's close).
 */
export function parseYahooChartQuote(payload: YahooChartRawPayload): ParsedYahooQuote | null {
  const result = payload?.chart?.result?.[0];
  const meta = result?.meta;
  if (!result || !meta) return null;

  const timestamps = result.timestamp ?? [];
  const quoteArr = result.indicators?.quote?.[0];
  const closes = quoteArr?.close ?? [];
  const opens = quoteArr?.open ?? [];
  const highs = quoteArr?.high ?? [];
  const lows = quoteArr?.low ?? [];
  const volumes = quoteArr?.volume ?? [];

  const validBars: Array<{
    ts: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }> = [];

  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const c = closes[i];
    if (typeof ts !== 'number' || typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
    const o = typeof opens[i] === 'number' && Number.isFinite(opens[i]!) && opens[i]! > 0 ? opens[i]! : c;
    const h = typeof highs[i] === 'number' && Number.isFinite(highs[i]!) && highs[i]! > 0 ? highs[i]! : Math.max(o, c);
    const l = typeof lows[i] === 'number' && Number.isFinite(lows[i]!) && lows[i]! > 0 ? lows[i]! : Math.min(o, c);
    const v = typeof volumes[i] === 'number' && Number.isFinite(volumes[i]!) && volumes[i]! >= 0 ? volumes[i]! : 0;
    validBars.push({ ts, open: o, high: h, low: l, close: c, volume: v });
  }

  const lastBar = validBars[validBars.length - 1];
  const prevBar = validBars.length >= 2 ? validBars[validBars.length - 2] : undefined;

  const rawPrice = Number(meta.regularMarketPrice ?? meta.fulldayPrice ?? lastBar?.close ?? 0);
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) return null;
  const price = round2(rawPrice);

  let prevClose = 0;
  let change = 0;
  let changePct = 0;

  if (typeof meta.previousClose === 'number' && Number.isFinite(meta.previousClose) && meta.previousClose > 0) {
    prevClose = round2(meta.previousClose);
    change = round2(price - prevClose);
    changePct = round2((change / prevClose) * 100);
  } else if (
    typeof meta.fulldayChange === 'number' &&
    Number.isFinite(meta.fulldayChange) &&
    Math.abs(price - meta.fulldayChange) > 0
  ) {
    change = round2(meta.fulldayChange);
    prevClose = round2(price - change);
    changePct =
      typeof meta.fulldayChangePercent === 'number' && Number.isFinite(meta.fulldayChangePercent)
        ? round2(meta.fulldayChangePercent)
        : prevClose > 0
        ? round2((change / prevClose) * 100)
        : 0;
  } else if (prevBar && prevBar.close > 0) {
    prevClose = round2(prevBar.close);
    change = round2(price - prevClose);
    changePct = round2((change / prevClose) * 100);
  } else if (
    typeof meta.chartPreviousClose === 'number' &&
    Number.isFinite(meta.chartPreviousClose) &&
    meta.chartPreviousClose > 0
  ) {
    prevClose = round2(meta.chartPreviousClose);
    change = round2(price - prevClose);
    changePct = round2((change / prevClose) * 100);
  } else {
    prevClose = price;
  }

  const open = round2(
    Number(meta.regularMarketOpen && meta.regularMarketOpen > 0 ? meta.regularMarketOpen : lastBar?.open ?? prevClose)
  );
  const high = round2(
    Number(meta.regularMarketDayHigh && meta.regularMarketDayHigh > 0 ? meta.regularMarketDayHigh : lastBar?.high ?? price)
  );
  const low = round2(
    Number(meta.regularMarketDayLow && meta.regularMarketDayLow > 0 ? meta.regularMarketDayLow : lastBar?.low ?? price)
  );
  const volume = Math.max(
    0,
    Math.round(Number(meta.regularMarketVolume && meta.regularMarketVolume > 0 ? meta.regularMarketVolume : lastBar?.volume ?? 0))
  );

  const marketUnix = Number(meta.regularMarketTime ?? lastBar?.ts ?? Math.floor(Date.now() / 1000));
  const tradeDate = formatUnixToIstIsoDate(marketUnix);
  const updatedAt = new Date(marketUnix * 1000).toISOString();

  return {
    yahooSymbol: String(meta.symbol ?? ''),
    exchange: String(meta.exchangeName ?? ''),
    price,
    prevClose,
    change,
    changePct,
    open,
    high,
    low,
    volume,
    week52High:
      typeof meta.fiftyTwoWeekHigh === 'number' && Number.isFinite(meta.fiftyTwoWeekHigh) && meta.fiftyTwoWeekHigh > 0
        ? round2(meta.fiftyTwoWeekHigh)
        : null,
    week52Low:
      typeof meta.fiftyTwoWeekLow === 'number' && Number.isFinite(meta.fiftyTwoWeekLow) && meta.fiftyTwoWeekLow > 0
        ? round2(meta.fiftyTwoWeekLow)
        : null,
    updatedAt,
    tradeDate,
  };
}

/**
 * Converts a Yahoo Finance quote directly to `LiveSmartApiQuoteInput` so it integrates cleanly
 * with `buildResolvedQuoteMap` at tier 2 (`market`).
 */
export function yahooQuoteToMarketInput(q: ParsedYahooQuote, exchange = 'NSE'): LiveSmartApiQuoteInput {
  return {
    ltp: q.price,
    changePct: q.changePct,
    prevClose: q.prevClose,
    open: q.open,
    high: q.high,
    low: q.low,
    feedTime: q.tradeDate,
    exchange,
    provider: 'yahoo',
  };
}

export interface TickerSlotSpec {
  id: string;
  symbol: string;
  name: string;
  region: MarketIndex['region'];
  nseIndexName?: string;
  yahooSymbol?: string;
}

export const GLOBAL_AND_INDIA_INDEX_SLOTS: TickerSlotSpec[] = [
  { id: 'nifty50', symbol: 'NIFTY 50', name: 'NIFTY 50', region: 'India', nseIndexName: 'Nifty 50', yahooSymbol: '^NSEI' },
  { id: 'sensex', symbol: 'SENSEX', name: 'BSE SENSEX', region: 'India', yahooSymbol: '^BSESN' },
  { id: 'banknifty', symbol: 'BANKNIFTY', name: 'BANK NIFTY', region: 'India', nseIndexName: 'Nifty Bank', yahooSymbol: '^NSEBANK' },
  { id: 'niftyit', symbol: 'NIFTY IT', name: 'NIFTY IT', region: 'India', nseIndexName: 'Nifty IT', yahooSymbol: '^CNXIT' },
  { id: 'vix', symbol: 'INDIA VIX', name: 'India VIX', region: 'India', nseIndexName: 'India VIX', yahooSymbol: '^INDIAVIX' },
  { id: 'niftyfut', symbol: 'NIFTY FUT', name: 'NIFTY Near Futures', region: 'India' },
  { id: 'usdinr', symbol: 'USD/INR', name: 'USD / INR', region: 'Macro', yahooSymbol: 'USDINR=X' },
  { id: 'crude', symbol: 'BRENT', name: 'Brent Crude', region: 'Commodity', yahooSymbol: 'BZ=F' },
  { id: 'gold', symbol: 'GOLD', name: 'Gold (USD/oz)', region: 'Commodity', yahooSymbol: 'GC=F' },
  { id: 'sp500', symbol: 'S&P 500', name: 'S&P 500', region: 'Global', yahooSymbol: '^GSPC' },
];

export interface NiftyFuturesProxy {
  price: number;
  prevClose: number;
  change: number;
  changePct: number;
  tradeDate: string;
}

/**
 * Merges SmartAPI live indices > real Yahoo market feed > official NSE Index CSV into all 10 ticker slots.
 */
export function buildUnifiedMarketIndices(params: {
  smartApiIndices?: MarketIndex[] | null;
  nseLiveByName?: Record<string, NseLiveIndexQuote>;
  yahooBySymbol?: Record<string, ParsedYahooQuote>;
  nseIndexRows?: NseIndexCloseRow[];
  niftyFutures?: NiftyFuturesProxy | null;
}): MarketIndex[] {
  const smartBySymbol = new Map<string, MarketIndex>();
  for (const idx of params.smartApiIndices ?? []) {
    smartBySymbol.set(idx.symbol.toUpperCase(), idx);
  }

  const nseLiveByName = new Map<string, NseLiveIndexQuote>();
  for (const [k, v] of Object.entries(params.nseLiveByName ?? {})) {
    nseLiveByName.set(k.toUpperCase(), v);
  }

  const nseByName = new Map<string, NseIndexCloseRow>();
  for (const r of params.nseIndexRows ?? []) {
    nseByName.set(r.indexName.toUpperCase(), r);
  }

  const yahoo = params.yahooBySymbol ?? {};
  const out: MarketIndex[] = [];

  for (const slot of GLOBAL_AND_INDIA_INDEX_SLOTS) {
    const smart = smartBySymbol.get(slot.symbol.toUpperCase());
    if (smart && smart.value > 0) {
      out.push({
        ...smart,
        id: slot.id,
        region: slot.region,
        status: 'Live',
      });
      continue;
    }

    if (slot.id === 'niftyfut' && params.niftyFutures && params.niftyFutures.price > 0) {
      out.push({
        id: slot.id,
        symbol: slot.symbol,
        name: slot.name,
        region: slot.region,
        value: round2(params.niftyFutures.price),
        change: round2(params.niftyFutures.change),
        changePct: round2(params.niftyFutures.changePct),
        status: 'NSE EOD',
        updatedAt: new Date().toISOString(),
        tradeDate: params.niftyFutures.tradeDate,
      });
      continue;
    }

    const nseLive = slot.nseIndexName ? nseLiveByName.get(slot.nseIndexName.toUpperCase()) : undefined;
    const yq = slot.yahooSymbol ? yahoo[slot.yahooSymbol] : undefined;
    const nse = slot.nseIndexName ? nseByName.get(slot.nseIndexName.toUpperCase()) : undefined;

    if (nseLive && nseLive.value > 0) {
      const yahooHasNewerSession =
        Boolean(yq && yq.price > 0 && nseLive.tradeDate && yq.tradeDate > nseLive.tradeDate);
      if (!yahooHasNewerSession) {
        out.push({
          id: slot.id,
          symbol: slot.symbol,
          name: slot.name,
          region: slot.region,
          value: nseLive.value,
          change: nseLive.change,
          changePct: nseLive.changePct,
          status: 'NSE Live',
          updatedAt: nseLive.updatedAt,
          tradeDate: nseLive.tradeDate || undefined,
        });
        continue;
      }
    }

    // Prefer NSE official close for Indian indices if it is same-day or newer than Yahoo's date,
    // otherwise prefer Yahoo when Yahoo has newer intraday/session prices.
    if (nse && yq) {
      const useYahoo =
        yq.tradeDate > nse.indexDate || (yq.tradeDate === nse.indexDate && Math.abs(yq.price - nse.close) > 0.05);
      if (useYahoo) {
        out.push({
          id: slot.id,
          symbol: slot.symbol,
          name: slot.name,
          region: slot.region,
          value: yq.price,
          change: yq.change,
          changePct: yq.changePct,
          status: 'Delayed',
          updatedAt: yq.updatedAt,
          tradeDate: yq.tradeDate,
        });
      } else {
        out.push({
          id: slot.id,
          symbol: slot.symbol,
          name: slot.name,
          region: slot.region,
          value: nse.close,
          change: nse.change,
          changePct: nse.changePct,
          status: 'NSE EOD',
          updatedAt: new Date().toISOString(),
          tradeDate: nse.indexDate,
        });
      }
      continue;
    }

    if (yq) {
      out.push({
        id: slot.id,
        symbol: slot.symbol,
        name: slot.name,
        region: slot.region,
        value: yq.price,
        change: yq.change,
        changePct: yq.changePct,
        status: 'Delayed',
        updatedAt: yq.updatedAt,
        tradeDate: yq.tradeDate,
      });
      continue;
    }

    if (nse) {
      out.push({
        id: slot.id,
        symbol: slot.symbol,
        name: slot.name,
        region: slot.region,
        value: nse.close,
        change: nse.change,
        changePct: nse.changePct,
        status: 'NSE EOD',
        updatedAt: new Date().toISOString(),
        tradeDate: nse.indexDate,
      });
    }
  }

  return out;
}

/**
 * Extracts chronological daily OHLCV candles and computes real technical levels from Yahoo chart JSON.
 */
export function buildStockHistoryFromYahoo(params: {
  symbol: string;
  resolvedSymbol: string;
  payload: YahooChartRawPayload;
  eventDateIso?: string;
  eventLabel?: string;
}): StockHistoryData | null {
  const result = params.payload?.chart?.result?.[0];
  const parsedQuote = parseYahooChartQuote(params.payload);
  if (!result || !parsedQuote) return null;

  const timestamps = result.timestamp ?? [];
  const q = result.indicators?.quote?.[0];
  if (!q) return null;

  const candles: PriceCandle[] = [];
  let taggedEvent = false;

  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const c = q.close?.[i];
    if (typeof ts !== 'number' || typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;

    const o = typeof q.open?.[i] === 'number' && Number.isFinite(q.open[i]!) && q.open[i]! > 0 ? q.open[i]! : c;
    const h = typeof q.high?.[i] === 'number' && Number.isFinite(q.high[i]!) && q.high[i]! > 0 ? q.high[i]! : Math.max(o, c);
    const l = typeof q.low?.[i] === 'number' && Number.isFinite(q.low[i]!) && q.low[i]! > 0 ? q.low[i]! : Math.min(o, c);
    const v = typeof q.volume?.[i] === 'number' && Number.isFinite(q.volume[i]!) && q.volume[i]! >= 0 ? Math.round(q.volume[i]!) : 0;

    const barIso = formatUnixToIstIsoDate(ts);
    let label: string | undefined;
    if (!taggedEvent && params.eventDateIso && params.eventLabel && barIso >= params.eventDateIso) {
      label = params.eventLabel;
      taggedEvent = true;
    }

    candles.push({
      date: formatUnixToShortDate(ts),
      open: round2(o),
      high: round2(h),
      low: round2(l),
      close: round2(c),
      volume: v,
      ...(label ? { eventLabel: label } : {}),
    });
  }

  if (candles.length === 0) return null;

  const closes = candles.map((c) => c.close);
  const ema9Arr = calculateEMA(closes, 9);
  const ema20Arr = calculateEMA(closes, 20);
  const sma20Arr = calculateSMA(closes, 20);
  const rsiArr = candles.length >= 15 ? calculateRSI(closes, 14) : [];

  const recent20 = candles.slice(-20);
  const immediateSupport = recent20.length > 0 ? round2(Math.min(...recent20.map((c) => c.low))) : null;
  const immediateResistance = recent20.length > 0 ? round2(Math.max(...recent20.map((c) => c.high))) : null;

  // ATR(14) calculation on true ranges
  let atr14: number | null = null;
  if (candles.length >= 15) {
    const trs: number[] = [];
    for (let i = candles.length - 14; i < candles.length; i++) {
      const cur = candles[i];
      const prev = candles[i - 1];
      const tr = Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prev.close),
        Math.abs(cur.low - prev.close)
      );
      trs.push(tr);
    }
    atr14 = round2(trs.reduce((a, b) => a + b, 0) / trs.length);
  }

  const vols20 = recent20.map((c) => c.volume).filter((v) => v > 0);
  const avgVol20 = vols20.length > 0 ? vols20.reduce((a, b) => a + b, 0) / vols20.length : 0;
  const relativeVolume =
    avgVol20 > 0 && parsedQuote.volume > 0 ? round2(parsedQuote.volume / avgVol20) : null;

  const lastEma9 = ema9Arr[ema9Arr.length - 1];
  const lastEma20 = ema20Arr[ema20Arr.length - 1];
  const lastSma20 = sma20Arr[sma20Arr.length - 1];
  const lastRsi = rsiArr.length > 0 ? rsiArr[rsiArr.length - 1] : null;

  return {
    symbol: params.symbol.toUpperCase(),
    resolvedSymbol: params.resolvedSymbol.toUpperCase(),
    candles,
    latestPrice: parsedQuote.price,
    prevClose: parsedQuote.prevClose,
    change: parsedQuote.change,
    changePct: parsedQuote.changePct,
    open: parsedQuote.open,
    high: parsedQuote.high,
    low: parsedQuote.low,
    volume: parsedQuote.volume,
    week52High: parsedQuote.week52High,
    week52Low: parsedQuote.week52Low,
    ema9: lastEma9 !== null ? round2(lastEma9) : null,
    ema20: lastEma20 !== null ? round2(lastEma20) : null,
    sma20: lastSma20 !== null ? round2(lastSma20) : null,
    rsi14: lastRsi !== null ? round2(lastRsi) : null,
    atr14,
    immediateSupport,
    immediateResistance,
    relativeVolume,
    source: 'yahoo',
    asOf: parsedQuote.updatedAt,
  };
}
