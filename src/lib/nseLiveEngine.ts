import type { LiveOptionOverlayItem, OptionType } from './optionChainEngine.ts';
import type { LiveSmartApiQuoteInput } from './quoteResolver.ts';

export interface NseLiveIndexQuote {
  indexName: string;
  value: number;
  prevClose: number;
  change: number;
  changePct: number;
  open: number;
  high: number;
  low: number;
  tradeDate: string; // YYYY-MM-DD
  updatedAt: string;
}

export interface NseLiveEquityQuote {
  symbol: string;
  companyName: string;
  isin?: string;
  ltp: number;
  prevClose: number;
  change: number;
  changePct: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  deliveryPct?: number;
  tradeDate: string; // YYYY-MM-DD
  updatedAt: string;
}

export interface NseLiveOptionChainResult {
  spotPrice: number;
  tradeDate: string;
  timestampText: string;
  overlay: LiveOptionOverlayItem[];
}

const MONTH_NAME_TO_NUM: Record<string, string> = {
  JAN: '01',
  FEB: '02',
  MAR: '03',
  APR: '04',
  MAY: '05',
  JUN: '06',
  JUL: '07',
  AUG: '08',
  SEP: '09',
  OCT: '10',
  NOV: '11',
  DEC: '12',
};

const NUM_TO_MONTH_TITLE = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function toFinite(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const clean = val.trim().replace(/,/g, '');
    if (!clean || clean === '-' || clean === 'NA') return 0;
    const n = Number(clean);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/**
 * Formats YYYY-MM-DD to NSE option-chain-v3 expiry string `DD-MMM-YYYY` (e.g. `29-Dec-2026`).
 */
export function formatIsoToNseExpiry(isoDate: string): string {
  const m = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const mon = NUM_TO_MONTH_TITLE[Number(m[2]) - 1] ?? m[2];
  return `${m[3]}-${mon}-${m[1]}`;
}

/**
 * Parses NSE timestamp strings such as `24-Dec-2026 15:45:00` or `24-Dec-2026 15:40` into `YYYY-MM-DD`.
 */
export function parseNseTimestampToIsoDate(ts: string | undefined): string {
  if (!ts) return '';
  const m = ts.trim().match(/^(\d{2})-([A-Za-z]{3})-(\d{4})/);
  if (!m) return '';
  const mm = MONTH_NAME_TO_NUM[m[2].toUpperCase()];
  if (!mm) return '';
  return `${m[3]}-${mm}-${m[1]}`;
}

/**
 * Parses `https://www.nseindia.in/api/allIndices` payload into uppercase index lookup map.
 */
export function parseNseAllIndices(payload: unknown): Record<string, NseLiveIndexQuote> {
  const rec = payload as {
    timestamp?: string;
    data?: Array<Record<string, unknown>>;
  } | null;
  if (!rec || !Array.isArray(rec.data)) return {};

  const tradeDate = parseNseTimestampToIsoDate(rec.timestamp);
  const nowIso = new Date().toISOString();
  const map: Record<string, NseLiveIndexQuote> = {};

  for (const row of rec.data) {
    const rawName = String(row.index ?? row.indexSymbol ?? '').trim();
    const last = toFinite(row.last);
    if (!rawName || last <= 0) continue;

    const prevClose = toFinite(row.previousClose) || last;
    const variation = row.variation !== undefined ? toFinite(row.variation) : last - prevClose;
    const pct =
      row.percentChange !== undefined
        ? toFinite(row.percentChange)
        : prevClose > 0
        ? (variation / prevClose) * 100
        : 0;

    const item: NseLiveIndexQuote = {
      indexName: rawName,
      value: round2(last),
      prevClose: round2(prevClose),
      change: round2(variation),
      changePct: round2(pct),
      open: round2(toFinite(row.open) || prevClose),
      high: round2(toFinite(row.high) || last),
      low: round2(toFinite(row.low) || last),
      tradeDate,
      updatedAt: nowIso,
    };

    map[rawName.toUpperCase()] = item;
    if (typeof row.indexSymbol === 'string' && row.indexSymbol.trim()) {
      map[row.indexSymbol.trim().toUpperCase()] = item;
    }
  }

  return map;
}

/**
 * Parses `/api/NextApi/apiClient/GetQuoteApi?functionName=getSymbolData&marketType=N&series=EQ&symbol=...`.
 */
export function parseNseNextEquityQuote(payload: unknown): NseLiveEquityQuote | null {
  const rec = payload as {
    equityResponse?: Array<{
      metaData?: Record<string, unknown>;
      tradeInfo?: Record<string, unknown>;
      priceInfo?: Record<string, unknown>;
      lastUpdateTime?: string;
    }>;
  } | null;

  const entry = rec?.equityResponse?.[0];
  if (!entry?.metaData) return null;

  const meta = entry.metaData;
  const trade = entry.tradeInfo ?? {};
  const symbol = String(meta.symbol ?? '').trim().toUpperCase();
  const ltp = toFinite(trade.lastPrice) || toFinite(meta.closePrice) || toFinite(meta.averagePrice);
  if (!symbol || ltp <= 0) return null;

  const prevClose = toFinite(meta.previousClose) || toFinite(meta.basePrice) || ltp;
  const change = meta.change !== undefined ? toFinite(meta.change) : ltp - prevClose;
  const changePct =
    meta.pChange !== undefined
      ? toFinite(meta.pChange)
      : prevClose > 0
      ? (change / prevClose) * 100
      : 0;

  const tradeDate =
    parseNseTimestampToIsoDate(entry.lastUpdateTime) ||
    parseNseTimestampToIsoDate(String(trade.secwisedelposdate ?? ''));

  const deliv = toFinite(trade.deliveryToTradedQuantity);

  return {
    symbol,
    companyName: String(meta.companyName ?? symbol).trim(),
    isin: typeof meta.isinCode === 'string' ? meta.isinCode.trim() : undefined,
    ltp: round2(ltp),
    prevClose: round2(prevClose),
    change: round2(change),
    changePct: round2(changePct),
    open: round2(toFinite(meta.open) || prevClose),
    high: round2(toFinite(meta.dayHigh) || ltp),
    low: round2(toFinite(meta.dayLow) || ltp),
    volume: Math.max(0, Math.round(toFinite(trade.totalTradedVolume) || toFinite(trade.quantitytraded))),
    deliveryPct: deliv > 0 ? round2(deliv) : undefined,
    tradeDate,
    updatedAt: new Date().toISOString(),
  };
}

export function nseEquityQuoteToMarketInput(q: NseLiveEquityQuote): LiveSmartApiQuoteInput {
  return {
    ltp: q.ltp,
    changePct: q.changePct,
    prevClose: q.prevClose,
    open: q.open,
    high: q.high,
    low: q.low,
    feedTime: q.tradeDate || undefined,
    exchange: 'NSE',
    provider: 'nse-live',
  };
}

/**
 * Converts NSE `/api/option-chain-v3` payload into `LiveOptionOverlayItem[]` aligned with
 * Bhavcopy unit conventions (`oi`, `oiChange`, and `volume` multiplied by `lotSize`).
 * Leaves zero-volume contracts without `ltp` override so accurate NSE settlement prices stay intact.
 */
export function convertNseOptionChainV3ToOverlay(params: {
  payload: unknown;
  lotSize: number;
}): NseLiveOptionChainResult | null {
  const rec = params.payload as {
    records?: {
      timestamp?: string;
      underlyingValue?: number;
      data?: Array<{
        strikePrice?: number;
        CE?: Record<string, unknown>;
        PE?: Record<string, unknown>;
      }>;
    };
  } | null;

  const records = rec?.records;
  if (!records || !Array.isArray(records.data) || records.data.length === 0) return null;

  const spotPrice = round2(toFinite(records.underlyingValue));
  const timestampText = String(records.timestamp ?? '').trim();
  const tradeDate = parseNseTimestampToIsoDate(timestampText);
  const safeLot = Math.max(1, Math.round(params.lotSize));

  const overlay: LiveOptionOverlayItem[] = [];

  const pushLeg = (legRaw: Record<string, unknown> | undefined, type: OptionType, strikeFallback: number) => {
    if (!legRaw) return;
    const strike = round2(toFinite(legRaw.strikePrice) || strikeFallback);
    if (strike <= 0) return;

    const lastPrice = round2(toFinite(legRaw.lastPrice));
    const change = toFinite(legRaw.change);
    const volLots = Math.max(0, toFinite(legRaw.totalTradedVolume));
    const oiLots = Math.max(0, toFinite(legRaw.openInterest));
    const oiChgLots = toFinite(legRaw.changeinOpenInterest);
    const iv = toFinite(legRaw.impliedVolatility);
    const bid = round2(toFinite(legRaw.buyPrice1));
    const ask = round2(toFinite(legRaw.sellPrice1));

    const volumeShares = Math.round(volLots * safeLot);
    const oiShares = Math.round(oiLots * safeLot);
    const oiChangeShares = Math.round(oiChgLots * safeLot);

    const item: LiveOptionOverlayItem = {
      strike,
      optionType: type,
      oi: oiShares,
      oiChange: oiChangeShares,
      volume: volumeShares,
    };

    // Only replace Bhavcopy price when there was actual traded volume or no prior baseline exists.
    if (volumeShares > 0 && lastPrice > 0) {
      item.ltp = lastPrice;
      const prev = round2(lastPrice - change);
      if (prev > 0) item.prevClose = prev;
    }

    if (iv > 0) item.ivPct = round2(iv);
    if (bid > 0) item.bidPrice = bid;
    if (ask > 0) item.askPrice = ask;

    overlay.push(item);
  };

  for (const row of records.data) {
    const rowStrike = round2(toFinite(row.strikePrice));
    pushLeg(row.CE, 'CE', rowStrike);
    pushLeg(row.PE, 'PE', rowStrike);
  }

  if (overlay.length === 0) return null;

  return {
    spotPrice,
    tradeDate,
    timestampText,
    overlay,
  };
}
