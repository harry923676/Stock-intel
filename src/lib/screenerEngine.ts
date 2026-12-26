import type { MarketBreadthData } from '../types/market.ts';

export type ExchangeCoverage = 'NSE' | 'BSE' | 'NSE+BSE';
export type StockSegment = 'MAINBOARD' | 'SME' | 'OTHER';

export type ScreenerExchangeFilter = 'ALL' | 'NSE' | 'BSE' | 'DUAL' | 'NSE_ONLY' | 'BSE_ONLY';
export type ScreenerSegmentFilter = 'EQUITY' | 'MAINBOARD' | 'SME' | 'ALL';
export type ScreenerTrendFilter =
  | 'ALL'
  | 'GAINERS'
  | 'LOSERS'
  | 'FLAT'
  | 'GAP_UP'
  | 'GAP_DOWN'
  | 'NEAR_HIGH'
  | 'NEAR_LOW';

export type ScreenerSortKey =
  | 'symbol'
  | 'name'
  | 'close'
  | 'changePct'
  | 'volume'
  | 'turnoverCr'
  | 'trades'
  | 'deliveryPct'
  | 'dayRangePct'
  | 'gapPct';

export interface ScreenerStock {
  id: string; // ISIN if available, else exchange:symbol
  symbol: string;
  bseSymbol?: string;
  bseCode?: string;
  isin?: string;
  name: string;
  exchanges: ExchangeCoverage;
  nseSeries?: string;
  bseGroup?: string;
  segment: StockSegment;
  listingDate?: string;
  faceValue?: number;
  marketLot?: number;
  tradeDate: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  prevClose: number;
  vwap: number | null;
  change: number;
  changePct: number;
  gapPct: number;
  dayRangePct: number; // 0..100 position inside day low..high
  volume: number;
  turnoverCr: number;
  trades: number;
  deliveryQty: number | null;
  deliveryPct: number | null;
  nseClose?: number;
  nseChangePct?: number;
  nseTurnoverCr?: number;
  bseClose?: number;
  bseChangePct?: number;
  bseTurnoverCr?: number;
}

export interface NseMasterRow {
  symbol: string;
  name: string;
  series: string;
  listingDate: string;
  isin: string;
  faceValue?: number;
  marketLot?: number;
}

export interface NseBhavRow {
  symbol: string;
  series: string;
  dateRaw: string;
  tradeDate: string; // YYYY-MM-DD
  prevClose: number;
  open: number;
  high: number;
  low: number;
  last: number;
  close: number;
  avgPrice: number;
  volume: number;
  turnoverCr: number;
  trades: number;
  deliveryQty: number | null;
  deliveryPct: number | null;
}

export interface BseBhavRow {
  tradeDate: string; // YYYY-MM-DD
  bseCode: string;
  isin: string;
  symbol: string;
  group: string;
  name: string;
  open: number;
  high: number;
  low: number;
  close: number;
  last: number;
  prevClose: number;
  volume: number;
  turnoverCr: number;
  trades: number;
  marketLot?: number;
}

export interface ScreenerQuery {
  search?: string;
  exchange?: ScreenerExchangeFilter;
  segment?: ScreenerSegmentFilter;
  trend?: ScreenerTrendFilter;
  series?: string;
  bseGroup?: string;
  minPrice?: number;
  maxPrice?: number;
  minChangePct?: number;
  maxChangePct?: number;
  minTurnoverCr?: number;
  minVolume?: number;
  minDeliveryPct?: number;
  sortBy?: ScreenerSortKey;
  sortDir?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export interface ScreenerSummary {
  matched: number;
  advancers: number;
  decliners: number;
  unchanged: number;
  totalTurnoverCr: number;
  avgDeliveryPct: number | null;
}

export interface ScreenerUniverseCounts {
  total: number;
  equityTotal: number;
  mainboardTotal: number;
  smeTotal: number;
  dualListed: number;
  nseOnly: number;
  bseOnly: number;
  nseTotal: number;
  bseTotal: number;
}

export interface ScreenerStatus {
  ready: boolean;
  nseDate: string | null;
  bseDate: string | null;
  fetchedAt: string | null;
  sourceNote: string;
  counts: ScreenerUniverseCounts;
  breadth?: MarketBreadthData;
  availableSeries: string[];
  availableGroups: string[];
  nseError?: string;
  bseError?: string;
}

export interface ScreenerResponse {
  items: ScreenerStock[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: ScreenerSummary;
  status: ScreenerStatus;
}

export interface TradingDateCandidate {
  iso: string; // YYYY-MM-DD
  nseDdMmYyyy: string; // DDMMYYYY
  bseYyMmDd: string; // YYYYMMDD
}

const MONTH_MAP: Record<string, string> = {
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

const NSE_MAINBOARD_SERIES = new Set(['EQ', 'BE', 'BZ', 'BT', 'IL', 'BL']);
const NSE_SME_SERIES = new Set(['SM', 'ST']);
const BSE_MAINBOARD_GROUPS = new Set(['A', 'B', 'X', 'XT', 'T', 'Z', 'ZP', 'TS', 'P', 'R']);
const BSE_SME_GROUPS = new Set(['M', 'MT', 'MS']);

/**
 * RFC-4180 CSV line parser supporting quoted fields and escaped double-quotes.
 */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function toNum(val: string | undefined): number {
  if (!val || val === '-' || val === 'NA') return 0;
  const n = Number(val.replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function toOptionalNum(val: string | undefined): number | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed === '-' || trimmed === 'NA') return null;
  const n = Number(trimmed.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function normalizeDateToIso(raw: string): string {
  const clean = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  // Format: 24-Dec-2026 or 06-OCT-2008
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(clean);
  if (m) {
    const dd = m[1].padStart(2, '0');
    const mm = MONTH_MAP[m[2].toUpperCase()];
    if (mm) return `${m[3]}-${mm}-${dd}`;
  }
  return clean;
}

export function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function normalizeSymbolKey(symbol: string): string {
  return symbol.trim().toUpperCase();
}

export function parseNseMasterCsv(csv: string): NseMasterRow[] {
  const lines = csv.replace(/\r/g, '').split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const header = parseCsvLine(lines[0]).map((h) => h.toUpperCase());
  const idx = (name: string) => header.findIndex((h) => h === name || h.startsWith(name));

  const symI = idx('SYMBOL');
  const nameI = idx('NAME OF COMPANY');
  const serI = idx('SERIES');
  const dateI = idx('DATE OF LISTING');
  const lotI = idx('MARKET LOT');
  const isinI = idx('ISIN');
  const fvI = idx('FACE VALUE');

  if (symI < 0 || isinI < 0) return [];

  const rows: NseMasterRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const symbol = (cols[symI] ?? '').toUpperCase();
    const isin = (cols[isinI] ?? '').toUpperCase();
    if (!symbol) continue;
    rows.push({
      symbol,
      name: cols[nameI] || symbol,
      series: (cols[serI] ?? 'EQ').toUpperCase(),
      listingDate: dateI >= 0 ? normalizeDateToIso(cols[dateI] ?? '') : '',
      isin,
      faceValue: fvI >= 0 ? toNum(cols[fvI]) || undefined : undefined,
      marketLot: lotI >= 0 ? toNum(cols[lotI]) || undefined : undefined,
    });
  }
  return rows;
}

export function parseNseBhavCsv(csv: string): NseBhavRow[] {
  const lines = csv.replace(/\r/g, '').split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const header = parseCsvLine(lines[0]).map((h) => h.toUpperCase());
  const idx = (name: string) => header.indexOf(name);

  const symI = idx('SYMBOL');
  const serI = idx('SERIES');
  const dateI = idx('DATE1');
  const prevI = idx('PREV_CLOSE');
  const openI = idx('OPEN_PRICE');
  const highI = idx('HIGH_PRICE');
  const lowI = idx('LOW_PRICE');
  const lastI = idx('LAST_PRICE');
  const closeI = idx('CLOSE_PRICE');
  const avgI = idx('AVG_PRICE');
  const volI = idx('TTL_TRD_QNTY');
  const turnI = idx('TURNOVER_LACS');
  const trdI = idx('NO_OF_TRADES');
  const delQtyI = idx('DELIV_QTY');
  const delPerI = idx('DELIV_PER');

  if (symI < 0 || closeI < 0) return [];

  const rows: NseBhavRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const symbol = (cols[symI] ?? '').toUpperCase();
    if (!symbol) continue;
    const series = (cols[serI] ?? '').toUpperCase();
    const close = toNum(cols[closeI]);
    const prevClose = toNum(cols[prevI]);
    if (close <= 0) continue;

    rows.push({
      symbol,
      series,
      dateRaw: cols[dateI] ?? '',
      tradeDate: normalizeDateToIso(cols[dateI] ?? ''),
      prevClose: prevClose > 0 ? prevClose : close,
      open: toNum(cols[openI]) || close,
      high: toNum(cols[highI]) || close,
      low: toNum(cols[lowI]) || close,
      last: toNum(cols[lastI]) || close,
      close,
      avgPrice: toNum(cols[avgI]) || close,
      volume: Math.round(toNum(cols[volI])),
      // NSE reports TURNOVER_LACS; 1 Cr = 100 Lacs
      turnoverCr: roundTo(toNum(cols[turnI]) / 100, 3),
      trades: Math.round(toNum(cols[trdI])),
      deliveryQty: delQtyI >= 0 ? toOptionalNum(cols[delQtyI]) : null,
      deliveryPct: delPerI >= 0 ? toOptionalNum(cols[delPerI]) : null,
    });
  }
  return rows;
}

export function parseBseBhavCsv(csv: string): BseBhavRow[] {
  const lines = csv.replace(/\r/g, '').split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const header = parseCsvLine(lines[0]);
  const idx = (name: string) => header.indexOf(name);

  const dtI = idx('TradDt');
  const tpI = idx('FinInstrmTp');
  const idI = idx('FinInstrmId');
  const isinI = idx('ISIN');
  const symI = idx('TckrSymb');
  const srsI = idx('SctySrs');
  const nmI = idx('FinInstrmNm');
  const opnI = idx('OpnPric');
  const hghI = idx('HghPric');
  const lwI = idx('LwPric');
  const clsI = idx('ClsPric');
  const lastI = idx('LastPric');
  const prvI = idx('PrvsClsgPric');
  const volI = idx('TtlTradgVol');
  const valI = idx('TtlTrfVal');
  const txI = idx('TtlNbOfTxsExctd');
  const lotI = idx('NewBrdLotQty');

  if (idI < 0 || clsI < 0) return [];

  const rows: BseBhavRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (tpI >= 0 && cols[tpI] && cols[tpI] !== 'STK') continue;
    const bseCode = cols[idI] ?? '';
    const symbol = (cols[symI] ?? '').toUpperCase();
    const close = toNum(cols[clsI]);
    if (!bseCode || !symbol || close <= 0) continue;
    const prevClose = toNum(cols[prvI]);

    rows.push({
      tradeDate: normalizeDateToIso(cols[dtI] ?? ''),
      bseCode,
      isin: (cols[isinI] ?? '').toUpperCase(),
      symbol,
      group: (cols[srsI] ?? '').toUpperCase(),
      name: (cols[nmI] ?? symbol).trim(),
      open: toNum(cols[opnI]) || close,
      high: toNum(cols[hghI]) || close,
      low: toNum(cols[lwI]) || close,
      close,
      last: toNum(cols[lastI]) || close,
      prevClose: prevClose > 0 ? prevClose : close,
      volume: Math.round(toNum(cols[volI])),
      // BSE UDiFF reports TtlTrfVal in INR; 1 Cr = 1e7 INR
      turnoverCr: roundTo(toNum(cols[valI]) / 1e7, 3),
      trades: Math.round(toNum(cols[txI])),
      marketLot: lotI >= 0 ? toNum(cols[lotI]) || undefined : undefined,
    });
  }
  return rows;
}

export function classifySegment(nseSeries?: string, bseGroup?: string): StockSegment {
  if (nseSeries) {
    if (NSE_MAINBOARD_SERIES.has(nseSeries)) return 'MAINBOARD';
    if (NSE_SME_SERIES.has(nseSeries)) return 'SME';
  }
  if (bseGroup) {
    if (BSE_MAINBOARD_GROUPS.has(bseGroup)) return 'MAINBOARD';
    if (BSE_SME_GROUPS.has(bseGroup)) return 'SME';
  }
  return 'OTHER';
}

function calcChangePct(close: number, prevClose: number): number {
  if (prevClose <= 0) return 0;
  return roundTo(((close - prevClose) / prevClose) * 100, 2);
}

function calcDayRangePct(low: number, high: number, close: number): number {
  const spread = high - low;
  if (spread <= 0) return 50;
  const raw = ((close - low) / spread) * 100;
  return roundTo(Math.max(0, Math.min(100, raw)), 1);
}

function nseSeriesPriority(series: string): number {
  if (series === 'EQ') return 1;
  if (series === 'BE') return 2;
  if (series === 'SM') return 3;
  if (series === 'BZ') return 4;
  if (series === 'ST') return 5;
  return 10;
}

/**
 * Deduplicates and merges NSE Equity Master, NSE Bhavdata, and BSE UDiFF Bhavcopy.
 * Matches dual-listed stocks primarily by ISIN, falling back to normalized ticker symbol
 * only for equity/SME segments.
 */
export function mergeExchangeData(
  nseMaster: NseMasterRow[],
  nseBhav: NseBhavRow[],
  bseBhav: BseBhavRow[]
): ScreenerStock[] {
  const masterBySymbol = new Map<string, NseMasterRow>();
  for (const m of nseMaster) {
    masterBySymbol.set(normalizeSymbolKey(m.symbol), m);
  }

  // Deduplicate NSE rows per symbol, preferring EQ > BE > SM > BZ > ST
  const bestNseBySymbol = new Map<string, NseBhavRow>();
  for (const row of nseBhav) {
    const key = normalizeSymbolKey(row.symbol);
    const existing = bestNseBySymbol.get(key);
    if (!existing) {
      bestNseBySymbol.set(key, row);
    } else if (
      nseSeriesPriority(row.series) < nseSeriesPriority(existing.series) ||
      (nseSeriesPriority(row.series) === nseSeriesPriority(existing.series) &&
        row.turnoverCr > existing.turnoverCr)
    ) {
      bestNseBySymbol.set(key, row);
    }
  }

  // Index BSE rows by ISIN and by symbol (keeping highest turnover if duplicate)
  const bseByIsin = new Map<string, BseBhavRow>();
  const bseBySymbol = new Map<string, BseBhavRow>();
  for (const row of bseBhav) {
    if (row.isin) {
      const prev = bseByIsin.get(row.isin);
      if (!prev || row.turnoverCr > prev.turnoverCr) {
        bseByIsin.set(row.isin, row);
      }
    }
    const symKey = normalizeSymbolKey(row.symbol);
    const prevSym = bseBySymbol.get(symKey);
    if (!prevSym || row.turnoverCr > prevSym.turnoverCr) {
      bseBySymbol.set(symKey, row);
    }
  }

  const matchedBseCodes = new Set<string>();
  const merged: ScreenerStock[] = [];

  for (const nse of bestNseBySymbol.values()) {
    const symKey = normalizeSymbolKey(nse.symbol);
    const master = masterBySymbol.get(symKey);
    const isin = master?.isin || undefined;

    let bse: BseBhavRow | undefined;
    if (isin && bseByIsin.has(isin)) {
      bse = bseByIsin.get(isin);
    } else if (
      classifySegment(nse.series) !== 'OTHER' &&
      bseBySymbol.has(symKey) &&
      !matchedBseCodes.has(bseBySymbol.get(symKey)!.bseCode)
    ) {
      const candidate = bseBySymbol.get(symKey)!;
      if (classifySegment(undefined, candidate.group) !== 'OTHER') {
        bse = candidate;
      }
    }

    if (bse) matchedBseCodes.add(bse.bseCode);

    const nseChangePct = calcChangePct(nse.close, nse.prevClose);
    const bseChangePct = bse ? calcChangePct(bse.close, bse.prevClose) : undefined;
    const finalIsin = isin || bse?.isin || undefined;
    const segment = classifySegment(nse.series, bse?.group);

    merged.push({
      id: finalIsin ? finalIsin : `NSE:${nse.symbol}`,
      symbol: nse.symbol,
      bseSymbol: bse?.symbol,
      bseCode: bse?.bseCode,
      isin: finalIsin,
      name: master?.name || bse?.name || nse.symbol,
      exchanges: bse ? 'NSE+BSE' : 'NSE',
      nseSeries: nse.series,
      bseGroup: bse?.group,
      segment,
      listingDate: master?.listingDate || undefined,
      faceValue: master?.faceValue,
      marketLot: master?.marketLot ?? bse?.marketLot,
      tradeDate: nse.tradeDate || bse?.tradeDate || '',
      open: nse.open,
      high: nse.high,
      low: nse.low,
      close: nse.close,
      prevClose: nse.prevClose,
      vwap: nse.avgPrice > 0 ? roundTo(nse.avgPrice, 2) : null,
      change: roundTo(nse.close - nse.prevClose, 2),
      changePct: nseChangePct,
      gapPct: calcChangePct(nse.open, nse.prevClose),
      dayRangePct: calcDayRangePct(nse.low, nse.high, nse.close),
      volume: nse.volume + (bse?.volume ?? 0),
      turnoverCr: roundTo(nse.turnoverCr + (bse?.turnoverCr ?? 0), 2),
      trades: nse.trades + (bse?.trades ?? 0),
      deliveryQty: nse.deliveryQty,
      deliveryPct: nse.deliveryPct !== null ? roundTo(nse.deliveryPct, 2) : null,
      nseClose: nse.close,
      nseChangePct,
      nseTurnoverCr: roundTo(nse.turnoverCr, 2),
      bseClose: bse?.close,
      bseChangePct,
      bseTurnoverCr: bse ? roundTo(bse.turnoverCr, 2) : undefined,
    });
  }

  // Add BSE-exclusive stocks
  for (const bse of bseBhav) {
    if (matchedBseCodes.has(bse.bseCode)) continue;
    const changePct = calcChangePct(bse.close, bse.prevClose);
    const segment = classifySegment(undefined, bse.group);
    merged.push({
      id: bse.isin || `BSE:${bse.bseCode}`,
      symbol: bse.symbol,
      bseSymbol: bse.symbol,
      bseCode: bse.bseCode,
      isin: bse.isin || undefined,
      name: bse.name || bse.symbol,
      exchanges: 'BSE',
      bseGroup: bse.group,
      segment,
      marketLot: bse.marketLot,
      tradeDate: bse.tradeDate,
      open: bse.open,
      high: bse.high,
      low: bse.low,
      close: bse.close,
      prevClose: bse.prevClose,
      vwap: null,
      change: roundTo(bse.close - bse.prevClose, 2),
      changePct,
      gapPct: calcChangePct(bse.open, bse.prevClose),
      dayRangePct: calcDayRangePct(bse.low, bse.high, bse.close),
      volume: bse.volume,
      turnoverCr: roundTo(bse.turnoverCr, 2),
      trades: bse.trades,
      deliveryQty: null,
      deliveryPct: null,
      bseClose: bse.close,
      bseChangePct: changePct,
      bseTurnoverCr: roundTo(bse.turnoverCr, 2),
    });
  }

  return merged.sort((a, b) => b.turnoverCr - a.turnoverCr);
}

export function computeUniverseCounts(stocks: ScreenerStock[]): ScreenerUniverseCounts {
  let equityTotal = 0;
  let mainboardTotal = 0;
  let smeTotal = 0;
  let dualListed = 0;
  let nseOnly = 0;
  let bseOnly = 0;

  for (const s of stocks) {
    if (s.segment === 'MAINBOARD') {
      mainboardTotal++;
      equityTotal++;
    } else if (s.segment === 'SME') {
      smeTotal++;
      equityTotal++;
    }
    if (s.exchanges === 'NSE+BSE') dualListed++;
    else if (s.exchanges === 'NSE') nseOnly++;
    else bseOnly++;
  }

  return {
    total: stocks.length,
    equityTotal,
    mainboardTotal,
    smeTotal,
    dualListed,
    nseOnly,
    bseOnly,
    nseTotal: dualListed + nseOnly,
    bseTotal: dualListed + bseOnly,
  };
}

export function computeUniverseBreadth(
  stocks: ScreenerStock[],
  tradeDate?: string | null
): MarketBreadthData {
  let advancing = 0;
  let declining = 0;
  let unchanged = 0;

  for (const s of stocks) {
    if (s.segment !== 'MAINBOARD' && s.segment !== 'SME') continue;
    if (s.changePct > 0.05) advancing++;
    else if (s.changePct < -0.05) declining++;
    else unchanged++;
  }

  const total = advancing + declining + unchanged;
  const activeTotal = advancing + declining;
  const sentimentScore =
    activeTotal > 0 ? Math.round((advancing / activeTotal) * 100) : 50;

  let sentimentLabel = 'Balanced';
  if (sentimentScore >= 65) sentimentLabel = 'Broadly Bullish';
  else if (sentimentScore >= 54) sentimentLabel = 'Moderately Bullish';
  else if (sentimentScore <= 35) sentimentLabel = 'Broadly Bearish';
  else if (sentimentScore <= 46) sentimentLabel = 'Moderately Bearish';

  return {
    advancing,
    declining,
    unchanged,
    total,
    sentimentScore,
    sentimentLabel,
    sourceLabel: tradeDate ? `NSE/BSE EOD · ${tradeDate}` : 'NSE/BSE Universe',
    tradeDate: tradeDate ?? null,
  };
}

export function filterAndSortStocks(
  stocks: ScreenerStock[],
  query: ScreenerQuery
): { items: ScreenerStock[]; total: number; summary: ScreenerSummary; page: number; limit: number; totalPages: number } {
  const search = (query.search ?? '').trim().toLowerCase();
  const exchange = query.exchange ?? 'ALL';
  const segment = query.segment ?? 'EQUITY';
  const trend = query.trend ?? 'ALL';
  const series = (query.series ?? '').trim().toUpperCase();
  const bseGroup = (query.bseGroup ?? '').trim().toUpperCase();

  const filtered = stocks.filter((s) => {
    if (segment === 'EQUITY' && s.segment === 'OTHER') return false;
    if (segment === 'MAINBOARD' && s.segment !== 'MAINBOARD') return false;
    if (segment === 'SME' && s.segment !== 'SME') return false;

    if (exchange === 'NSE' && s.exchanges === 'BSE') return false;
    if (exchange === 'BSE' && s.exchanges === 'NSE') return false;
    if (exchange === 'DUAL' && s.exchanges !== 'NSE+BSE') return false;
    if (exchange === 'NSE_ONLY' && s.exchanges !== 'NSE') return false;
    if (exchange === 'BSE_ONLY' && s.exchanges !== 'BSE') return false;

    if (series && s.nseSeries !== series) return false;
    if (bseGroup && s.bseGroup !== bseGroup) return false;

    if (trend === 'GAINERS' && s.changePct <= 0) return false;
    if (trend === 'LOSERS' && s.changePct >= 0) return false;
    if (trend === 'FLAT' && s.changePct !== 0) return false;
    if (trend === 'GAP_UP' && s.gapPct < 1.5) return false;
    if (trend === 'GAP_DOWN' && s.gapPct > -1.5) return false;
    if (trend === 'NEAR_HIGH' && (s.high <= s.low || s.dayRangePct < 90)) return false;
    if (trend === 'NEAR_LOW' && (s.high <= s.low || s.dayRangePct > 10)) return false;

    if (query.minPrice !== undefined && s.close < query.minPrice) return false;
    if (query.maxPrice !== undefined && s.close > query.maxPrice) return false;
    if (query.minChangePct !== undefined && s.changePct < query.minChangePct) return false;
    if (query.maxChangePct !== undefined && s.changePct > query.maxChangePct) return false;
    if (query.minTurnoverCr !== undefined && s.turnoverCr < query.minTurnoverCr) return false;
    if (query.minVolume !== undefined && s.volume < query.minVolume) return false;
    if (
      query.minDeliveryPct !== undefined &&
      (s.deliveryPct === null || s.deliveryPct < query.minDeliveryPct)
    ) {
      return false;
    }

    if (search) {
      const hay = `${s.symbol} ${s.bseSymbol ?? ''} ${s.bseCode ?? ''} ${s.name} ${s.isin ?? ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  // Compute summary stats over matched set
  let advancers = 0;
  let decliners = 0;
  let unchanged = 0;
  let totalTurnoverCr = 0;
  let delivSum = 0;
  let delivCount = 0;

  for (const s of filtered) {
    if (s.changePct > 0) advancers++;
    else if (s.changePct < 0) decliners++;
    else unchanged++;
    totalTurnoverCr += s.turnoverCr;
    if (s.deliveryPct !== null) {
      delivSum += s.deliveryPct;
      delivCount++;
    }
  }

  const sortBy = query.sortBy ?? 'turnoverCr';
  const dir = query.sortDir === 'asc' ? 1 : -1;

  const sorted = [...filtered].sort((a, b) => {
    switch (sortBy) {
      case 'symbol':
        return a.symbol.localeCompare(b.symbol) * dir;
      case 'name':
        return a.name.localeCompare(b.name) * dir;
      case 'deliveryPct': {
        const av = a.deliveryPct ?? -1;
        const bv = b.deliveryPct ?? -1;
        return (av - bv) * dir;
      }
      case 'close':
        return (a.close - b.close) * dir;
      case 'changePct':
        return (a.changePct - b.changePct) * dir;
      case 'volume':
        return (a.volume - b.volume) * dir;
      case 'trades':
        return (a.trades - b.trades) * dir;
      case 'dayRangePct':
        return (a.dayRangePct - b.dayRangePct) * dir;
      case 'gapPct':
        return (a.gapPct - b.gapPct) * dir;
      case 'turnoverCr':
      default:
        return (a.turnoverCr - b.turnoverCr) * dir;
    }
  });

  const limit = Math.max(10, Math.min(200, query.limit ?? 50));
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.max(1, Math.min(totalPages, query.page ?? 1));
  const start = (page - 1) * limit;

  return {
    items: sorted.slice(start, start + limit),
    total,
    page,
    limit,
    totalPages,
    summary: {
      matched: total,
      advancers,
      decliners,
      unchanged,
      totalTurnoverCr: roundTo(totalTurnoverCr, 2),
      avgDeliveryPct: delivCount > 0 ? roundTo(delivSum / delivCount, 1) : null,
    },
  };
}

/**
 * Generates recent weekday candidate dates in Asia/Kolkata (IST) for locating the latest bhavcopy.
 */
export function getRecentIstTradingDates(now: Date = new Date(), maxWeekdays = 8): TradingDateCandidate[] {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const [yStr, mStr, dStr] = formatter.format(now).split('-');
  const cursor = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr)));
  const out: TradingDateCandidate[] = [];

  for (let i = 0; i < 16 && out.length < maxWeekdays; i++) {
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      const y = String(cursor.getUTCFullYear());
      const m = String(cursor.getUTCMonth() + 1).padStart(2, '0');
      const d = String(cursor.getUTCDate()).padStart(2, '0');
      out.push({
        iso: `${y}-${m}-${d}`,
        nseDdMmYyyy: `${d}${m}${y}`,
        bseYyMmDd: `${y}${m}${d}`,
      });
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return out;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const raw = String(value);
  // Mitigate spreadsheet formula injection on string cells
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildScreenerCsv(stocks: ScreenerStock[]): string {
  const header = [
    'Symbol',
    'BSE Code',
    'Company Name',
    'ISIN',
    'Exchanges',
    'Segment',
    'NSE Series',
    'BSE Group',
    'Trade Date',
    'Open',
    'High',
    'Low',
    'Close',
    'Prev Close',
    'Change %',
    'Gap %',
    'Volume',
    'Turnover (Cr)',
    'Trades',
    'Delivery %',
    'NSE Close',
    'BSE Close',
  ];
  const lines = [header.join(',')];
  for (const s of stocks) {
    lines.push(
      [
        s.symbol,
        s.bseCode ?? '',
        s.name,
        s.isin ?? '',
        s.exchanges,
        s.segment,
        s.nseSeries ?? '',
        s.bseGroup ?? '',
        s.tradeDate,
        s.open,
        s.high,
        s.low,
        s.close,
        s.prevClose,
        s.changePct,
        s.gapPct,
        s.volume,
        s.turnoverCr,
        s.trades,
        s.deliveryPct ?? '',
        s.nseClose ?? '',
        s.bseClose ?? '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\n');
}
