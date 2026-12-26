export type OptionType = 'CE' | 'PE';
export type RiskProfile = 'conservative' | 'balanced' | 'aggressive';
export type OiBuildup =
  | 'Long buildup'
  | 'Short buildup'
  | 'Short covering'
  | 'Long unwinding'
  | 'Neutral';

export interface RawFoRow {
  tradeDate: string; // YYYY-MM-DD
  instrumentType: 'STO' | 'IDO' | 'STF' | 'IDF';
  symbol: string;
  expiryDate: string; // YYYY-MM-DD
  strike: number; // 0 for futures
  optionType: OptionType | '';
  tradingSymbol: string;
  open: number;
  high: number;
  low: number;
  close: number;
  last: number;
  prevClose: number;
  underlyingPrice: number;
  settlePrice: number;
  oi: number;
  oiChange: number;
  volume: number;
  turnover: number; // INR
  trades: number;
  lotSize: number;
}

export interface LiveOptionOverlayItem {
  strike: number;
  optionType: OptionType;
  ltp?: number;
  open?: number;
  high?: number;
  low?: number;
  prevClose?: number;
  oi?: number;
  oiChange?: number;
  volume?: number;
  bidPrice?: number;
  askPrice?: number;
  tradingSymbol?: string;
  // Optional live Greeks from Angel One optionGreek API
  ivPct?: number;
  delta?: number;
  gamma?: number;
  theta?: number;
  vega?: number;
}

export interface OptionLeg {
  strike: number;
  optionType: OptionType;
  tradingSymbol: string;
  ltp: number;
  priceSource?: 'live' | 'trade' | 'settlement';
  prevClose: number;
  change: number;
  changePct: number;
  open: number;
  high: number;
  low: number;
  settlePrice: number;
  oi: number;
  oiChange: number;
  oiChangePct: number;
  volume: number;
  turnoverCr: number;
  trades: number;
  lotSize: number;
  ivPct: number | null;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
  greeksSource: 'live' | 'bs';
  intrinsicValue: number;
  timeValue: number;
  moneyness: 'ITM' | 'ATM' | 'OTM';
  breakeven: number;
  requiredMovePct: number;
  buildup: OiBuildup;
  bidPrice?: number;
  askPrice?: number;
  spreadPct?: number;
  liquidityScore: number; // 0..100
}

export interface OptionChainRow {
  strike: number;
  distancePct: number;
  call: OptionLeg | null;
  put: OptionLeg | null;
  isAtm: boolean;
  isCallWall: boolean;
  isPutWall: boolean;
  isMaxPain: boolean;
}

export interface ScoredCallFactor {
  key: 'buildup' | 'headroom' | 'greeks' | 'iv' | 'theta' | 'liquidity';
  label: string;
  score: number; // 0..100
  weight: number; // 0..1
  weightedScore: number;
  detail: string;
  tone: 'positive' | 'neutral' | 'warning';
}

export interface RankedCallSetup {
  profile: RiskProfile;
  rank: number;
  strike: number;
  tradingSymbol: string;
  moneyness: 'ITM' | 'ATM' | 'OTM';
  score: number; // 0..100
  ltp: number;
  changePct: number;
  lotSize: number;
  lotCost: number;
  breakeven: number;
  requiredMovePct: number;
  headroomToWallPct: number | null;
  oi: number;
  oiChange: number;
  volume: number;
  turnoverCr: number;
  ivPct: number | null;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  thetaPctOfPremium: number | null;
  vega: number | null;
  buildup: OiBuildup;
  spreadPct?: number;
  greeksSource: 'live' | 'bs';
  factors: ScoredCallFactor[];
  reasons: string[];
  risks: string[];
}

export interface OptionChainSummary {
  pcrOi: number | null;
  pcrVolume: number | null;
  totalCallOi: number;
  totalPutOi: number;
  totalCallOiChange: number;
  totalPutOiChange: number;
  totalCallVolume: number;
  totalPutVolume: number;
  maxPainStrike: number | null;
  callWallStrike: number | null;
  callWallOi: number;
  putWallStrike: number | null;
  putWallOi: number;
  atmStrike: number | null;
  atmIvPct: number | null;
  avgCallIvPct: number | null;
  avgPutIvPct: number | null;
  ivSkewPct: number | null; // Put ATM/near-OTM IV - Call ATM/near-OTM IV
  straddlePrice: number | null;
  expectedMovePct: number | null;
  expectedRangeLow: number | null;
  expectedRangeHigh: number | null;
  netOiBias: 'Bullish' | 'Bearish' | 'Neutral';
  futuresPrice: number | null;
  futuresBasis: number | null;
  futuresBasisPct: number | null;
}

export interface OptionSymbolInfo {
  symbol: string;
  instrumentType: 'INDEX' | 'EQUITY';
  expiries: string[];
  spotPrice: number;
  lotSize: number;
  totalOi: number;
  totalVolume: number;
}

export interface OptionChainSnapshot {
  symbol: string;
  instrumentType: 'INDEX' | 'EQUITY';
  tradeDate: string;
  updatedAt: string;
  source: 'live' | 'eod';
  sourceLabel: string;
  spotPrice: number;
  riskFreeRatePct: number;
  lotSize: number;
  expiryDate: string;
  dte: number;
  availableExpiries: string[];
  summary: OptionChainSummary;
  rows: OptionChainRow[];
  rankedCalls: Record<RiskProfile, RankedCallSetup[]>;
  liveNote?: string;
}

export const DEFAULT_RISK_FREE_RATE = 0.07; // 7.0% annualized India T-bill / RBI proxy

function round(val: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function toNum(raw: string | undefined): number {
  if (!raw) return 0;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : 0;
}

function splitCsvLine(line: string): string[] {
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
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

/**
 * Parses official NSE F&O UDiFF Bhavcopy CSV (`BhavCopy_NSE_FO_...csv`) into typed rows.
 */
export function parseNseFoUdiffCsv(csvText: string): RawFoRow[] {
  const lines = csvText.split(/\r?\n/);
  if (lines.length < 2) return [];

  const header = splitCsvLine(lines[0]).map((h) => h.trim());
  const idx = (name: string) => header.indexOf(name);

  const iTradDt = idx('TradDt');
  const iInstTp = idx('FinInstrmTp');
  const iSym = idx('TckrSymb');
  const iExp = idx('XpryDt');
  const iStrk = idx('StrkPric');
  const iOptTp = idx('OptnTp');
  const iNm = idx('FinInstrmNm');
  const iOpn = idx('OpnPric');
  const iHgh = idx('HghPric');
  const iLw = idx('LwPric');
  const iCls = idx('ClsPric');
  const iLast = idx('LastPric');
  const iPrev = idx('PrvsClsgPric');
  const iUnd = idx('UndrlygPric');
  const iSttl = idx('SttlmPric');
  const iOi = idx('OpnIntrst');
  const iOiChg = idx('ChngInOpnIntrst');
  const iVol = idx('TtlTradgVol');
  const iVal = idx('TtlTrfVal');
  const iTxs = idx('TtlNbOfTxsExctd');
  const iLot = idx('NewBrdLotQty');

  if (iSym < 0 || iInstTp < 0 || iExp < 0) return [];

  const rows: RawFoRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine || rawLine.length < 10) continue;
    const cols = splitCsvLine(rawLine);
    const instTp = (cols[iInstTp] ?? '').trim().toUpperCase();
    if (instTp !== 'STO' && instTp !== 'IDO' && instTp !== 'STF' && instTp !== 'IDF') {
      continue;
    }

    const symbol = (cols[iSym] ?? '').trim().toUpperCase();
    const expiryDate = (cols[iExp] ?? '').trim();
    if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) continue;

    const isOption = instTp === 'STO' || instTp === 'IDO';
    const rawOpt = (cols[iOptTp] ?? '').trim().toUpperCase();
    const optionType: OptionType | '' = isOption
      ? rawOpt === 'CE' || rawOpt === 'PE'
        ? rawOpt
        : ''
      : '';
    if (isOption && !optionType) continue;

    const strike = isOption ? toNum(cols[iStrk]) : 0;
    if (isOption && strike <= 0) continue;

    rows.push({
      tradeDate: (cols[iTradDt] ?? '').trim(),
      instrumentType: instTp,
      symbol,
      expiryDate,
      strike,
      optionType,
      tradingSymbol: (cols[iNm] ?? '').trim(),
      open: toNum(cols[iOpn]),
      high: toNum(cols[iHgh]),
      low: toNum(cols[iLw]),
      close: toNum(cols[iCls]),
      last: toNum(cols[iLast]),
      prevClose: toNum(cols[iPrev]),
      underlyingPrice: toNum(cols[iUnd]),
      settlePrice: toNum(cols[iSttl]),
      oi: Math.max(0, Math.round(toNum(cols[iOi]))),
      oiChange: Math.round(toNum(cols[iOiChg])),
      volume: Math.max(0, Math.round(toNum(cols[iVol]))),
      turnover: Math.max(0, toNum(cols[iVal])),
      trades: Math.max(0, Math.round(toNum(cols[iTxs]))),
      lotSize: Math.max(1, Math.round(toNum(cols[iLot]))),
    });
  }
  return rows;
}

const INDEX_PRIORITY = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50'];

/**
 * Builds the searchable F&O underlying symbol catalog from parsed Bhavcopy rows.
 */
export function buildFoSymbolCatalog(rows: RawFoRow[]): OptionSymbolInfo[] {
  const bySymbol = new Map<
    string,
    {
      instrumentType: 'INDEX' | 'EQUITY';
      expiries: Set<string>;
      spotPrice: number;
      lotSize: number;
      totalOi: number;
      totalVolume: number;
    }
  >();

  for (const r of rows) {
    if (r.instrumentType !== 'STO' && r.instrumentType !== 'IDO') continue;
    let entry = bySymbol.get(r.symbol);
    if (!entry) {
      entry = {
        instrumentType: r.instrumentType === 'IDO' ? 'INDEX' : 'EQUITY',
        expiries: new Set(),
        spotPrice: r.underlyingPrice,
        lotSize: r.lotSize,
        totalOi: 0,
        totalVolume: 0,
      };
      bySymbol.set(r.symbol, entry);
    }
    entry.expiries.add(r.expiryDate);
    if (r.underlyingPrice > 0) entry.spotPrice = r.underlyingPrice;
    if (r.lotSize > 0) entry.lotSize = r.lotSize;
    entry.totalOi += r.oi;
    entry.totalVolume += r.volume;
  }

  const out: OptionSymbolInfo[] = [];
  for (const [symbol, info] of bySymbol.entries()) {
    out.push({
      symbol,
      instrumentType: info.instrumentType,
      expiries: Array.from(info.expiries).sort(),
      spotPrice: round(info.spotPrice, 2),
      lotSize: info.lotSize,
      totalOi: info.totalOi,
      totalVolume: info.totalVolume,
    });
  }

  out.sort((a, b) => {
    if (a.instrumentType !== b.instrumentType) {
      return a.instrumentType === 'INDEX' ? -1 : 1;
    }
    if (a.instrumentType === 'INDEX') {
      const ia = INDEX_PRIORITY.indexOf(a.symbol);
      const ib = INDEX_PRIORITY.indexOf(b.symbol);
      if (ia >= 0 || ib >= 0) {
        return (ia >= 0 ? ia : 99) - (ib >= 0 ? ib : 99);
      }
    }
    return b.totalOi - a.totalOi;
  });

  return out;
}

/**
 * Formats YYYY-MM-DD to Angel One SmartAPI `DDMMMYYYY` (e.g. `29DEC2026`).
 */
export function formatExpiryDdMmmYyyy(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const months = [
    'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
    'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
  ];
  const month = months[Number(m[2]) - 1] ?? m[2];
  return `${m[3]}${month}${m[1]}`;
}

export function formatExpiryShort(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const month = months[Number(m[2]) - 1] ?? m[2];
  return `${m[3]} ${month} ${m[1]}`;
}

/**
 * Calendar days between reference date and expiry date (clamped to >= 0).
 */
export function computeDte(expiryIso: string, refIso: string): number {
  const expMs = Date.parse(`${expiryIso}T15:30:00+05:30`);
  const refMs = Date.parse(`${refIso}T15:30:00+05:30`);
  if (!Number.isFinite(expMs) || !Number.isFinite(refMs)) return 0;
  return Math.max(0, Math.round((expMs - refMs) / 86_400_000));
}

// High-precision standard normal PDF & CDF (Abramowitz & Stegun 26.2.17)
export function normalPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

export function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-0.5 * x * x);
  const poly =
    t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - d * poly : d * poly;
}

export function bsOptionPrice(
  type: OptionType,
  spot: number,
  strike: number,
  timeYears: number,
  rate: number,
  sigma: number
): number {
  if (spot <= 0 || strike <= 0 || sigma <= 0) return 0;
  if (timeYears <= 1e-8) {
    return type === 'CE' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
  }
  const sqrtT = Math.sqrt(timeYears);
  const d1 = (Math.log(spot / strike) + (rate + 0.5 * sigma * sigma) * timeYears) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const df = Math.exp(-rate * timeYears);
  if (type === 'CE') {
    return spot * normalCdf(d1) - strike * df * normalCdf(d2);
  }
  return strike * df * normalCdf(-d2) - spot * normalCdf(-d1);
}

export interface BsGreeks {
  delta: number;
  gamma: number;
  theta: number; // per calendar day
  vega: number; // per 1% volatility change
}

export function bsGreeks(
  type: OptionType,
  spot: number,
  strike: number,
  timeYears: number,
  rate: number,
  sigma: number
): BsGreeks {
  const safeT = Math.max(timeYears, 0.5 / 365);
  const safeSigma = clamp(sigma, 0.01, 4.0);
  const sqrtT = Math.sqrt(safeT);
  const d1 =
    (Math.log(spot / strike) + (rate + 0.5 * safeSigma * safeSigma) * safeT) / (safeSigma * sqrtT);
  const d2 = d1 - safeSigma * sqrtT;
  const pdf = normalPdf(d1);
  const df = Math.exp(-rate * safeT);

  const delta = type === 'CE' ? normalCdf(d1) : normalCdf(d1) - 1;
  const gamma = pdf / (spot * safeSigma * sqrtT);
  const thetaAnnual =
    type === 'CE'
      ? -(spot * pdf * safeSigma) / (2 * sqrtT) - rate * strike * df * normalCdf(d2)
      : -(spot * pdf * safeSigma) / (2 * sqrtT) + rate * strike * df * normalCdf(-d2);
  const theta = thetaAnnual / 365;
  const vega = (spot * pdf * sqrtT) / 100;

  return {
    delta: round(delta, 4),
    gamma: round(gamma, 6),
    theta: round(theta, 2),
    vega: round(vega, 2),
  };
}

/**
 * Solves implied volatility (decimal, e.g. 0.22 = 22%) via Newton-Raphson with bounded bisection fallback.
 */
export function solveImpliedVolatility(
  type: OptionType,
  marketPrice: number,
  spot: number,
  strike: number,
  timeYears: number,
  rate = DEFAULT_RISK_FREE_RATE
): number | null {
  if (
    !Number.isFinite(marketPrice) ||
    marketPrice <= 0.05 ||
    spot <= 0 ||
    strike <= 0 ||
    timeYears <= 0
  ) {
    return null;
  }

  const df = Math.exp(-rate * timeYears);
  const intrinsic =
    type === 'CE' ? Math.max(0, spot - strike * df) : Math.max(0, strike * df - spot);
  if (marketPrice < intrinsic - 0.15) return null;

  const upperBound = type === 'CE' ? spot : strike * df;
  if (marketPrice >= upperBound) return null;

  const safeT = Math.max(timeYears, 0.5 / 365);
  let low = 0.01;
  let high = 3.5;

  const pLow = bsOptionPrice(type, spot, strike, safeT, rate, low);
  const pHigh = bsOptionPrice(type, spot, strike, safeT, rate, high);
  if (marketPrice <= pLow) return low;
  if (marketPrice >= pHigh) return null;

  let sigma = 0.25;
  for (let i = 0; i < 20; i++) {
    const price = bsOptionPrice(type, spot, strike, safeT, rate, sigma);
    const diff = price - marketPrice;
    if (Math.abs(diff) < 0.01) return round(sigma, 4);

    const sqrtT = Math.sqrt(safeT);
    const d1 =
      (Math.log(spot / strike) + (rate + 0.5 * sigma * sigma) * safeT) / (sigma * sqrtT);
    const vegaRaw = spot * normalPdf(d1) * sqrtT;
    if (vegaRaw < 1e-6) break;

    const next = sigma - diff / vegaRaw;
    if (!Number.isFinite(next) || next <= low || next >= high) break;
    sigma = next;
  }

  // Bisection fallback for guaranteed convergence inside [low, high]
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    const price = bsOptionPrice(type, spot, strike, safeT, rate, mid);
    const diff = price - marketPrice;
    if (Math.abs(diff) < 0.01 || high - low < 0.0005) return round(mid, 4);
    if (diff > 0) high = mid;
    else low = mid;
  }
  return round((low + high) / 2, 4);
}

export function classifyOiBuildup(priceChange: number, oiChange: number): OiBuildup {
  if (Math.abs(oiChange) < 1) return 'Neutral';
  if (priceChange > 0 && oiChange > 0) return 'Long buildup';
  if (priceChange < 0 && oiChange > 0) return 'Short buildup';
  if (priceChange > 0 && oiChange < 0) return 'Short covering';
  if (priceChange < 0 && oiChange < 0) return 'Long unwinding';
  return 'Neutral';
}

export function computeMaxPain(
  rows: Array<{ strike: number; callOi: number; putOi: number }>
): number | null {
  if (rows.length === 0) return null;
  let bestStrike = rows[0].strike;
  let minPayout = Number.POSITIVE_INFINITY;

  for (const candidate of rows) {
    let payout = 0;
    for (const r of rows) {
      if (candidate.strike > r.strike) {
        payout += (candidate.strike - r.strike) * r.callOi;
      } else if (candidate.strike < r.strike) {
        payout += (r.strike - candidate.strike) * r.putOi;
      }
    }
    if (payout < minPayout) {
      minPayout = payout;
      bestStrike = candidate.strike;
    }
  }
  return bestStrike;
}

function getProfileConfig(profile: RiskProfile): {
  label: string;
  targetDeltaMin: number;
  targetDeltaMax: number;
  targetDeltaIdeal: number;
  weights: {
    buildup: number;
    headroom: number;
    greeks: number;
    iv: number;
    theta: number;
    liquidity: number;
  };
} {
  if (profile === 'conservative') {
    return {
      label: 'Conservative (ITM/ATM)',
      targetDeltaMin: 0.55,
      targetDeltaMax: 0.78,
      targetDeltaIdeal: 0.65,
      weights: {
        buildup: 0.22,
        headroom: 0.2,
        greeks: 0.2,
        iv: 0.12,
        theta: 0.14,
        liquidity: 0.12,
      },
    };
  }
  if (profile === 'aggressive') {
    return {
      label: 'Aggressive (OTM)',
      targetDeltaMin: 0.16,
      targetDeltaMax: 0.38,
      targetDeltaIdeal: 0.27,
      weights: {
        buildup: 0.22,
        headroom: 0.24,
        greeks: 0.2,
        iv: 0.12,
        theta: 0.08,
        liquidity: 0.14,
      },
    };
  }
  return {
    label: 'Balanced (Near-OTM)',
    targetDeltaMin: 0.36,
    targetDeltaMax: 0.56,
    targetDeltaIdeal: 0.46,
    weights: {
      buildup: 0.24,
      headroom: 0.22,
      greeks: 0.2,
      iv: 0.12,
      theta: 0.1,
      liquidity: 0.12,
    },
  };
}

function factorTone(score: number): 'positive' | 'neutral' | 'warning' {
  if (score >= 68) return 'positive';
  if (score >= 45) return 'neutral';
  return 'warning';
}

export function scoreCallsForProfile(params: {
  rows: OptionChainRow[];
  summary: OptionChainSummary;
  spotPrice: number;
  dte: number;
  profile: RiskProfile;
}): RankedCallSetup[] {
  const { rows, summary, spotPrice, dte, profile } = params;
  const cfg = getProfileConfig(profile);
  const w = cfg.weights;

  // Keep valid Call legs with meaningful price.
  const allCalls = rows
    .map((r) => r.call)
    .filter((c): c is OptionLeg => c !== null && c.ltp > 0.05);
  if (allCalls.length === 0) return [];

  // Prefer strikes with real liquidity (volume > 0 or OI > 0)
  const liquidCalls = allCalls.filter((c) => c.volume > 0 || c.oi > 0);
  const pool = liquidCalls.length > 0 ? liquidCalls : allCalls;

  // Match profile Delta band when Greeks exist; do not let deep ITM/stale delta=null strikes pollute shortlists.
  const hasAnyGreeks = pool.some((c) => c.delta !== null);
  const bandMatched = pool.filter((c) => {
    if (c.delta === null) {
      if (hasAnyGreeks) return false;
      const distPct = ((c.strike - spotPrice) / Math.max(1, spotPrice)) * 100;
      if (profile === 'conservative') return distPct >= -8 && distPct <= 1;
      if (profile === 'aggressive') return distPct >= 1 && distPct <= 10;
      return distPct >= -2 && distPct <= 5;
    }
    return c.delta >= cfg.targetDeltaMin - 0.06 && c.delta <= cfg.targetDeltaMax + 0.06;
  });
  const candidates =
    bandMatched.length >= 2
      ? bandMatched
      : pool.filter((c) => c.volume > 0 && Math.abs((c.strike - spotPrice) / Math.max(1, spotPrice)) <= 0.12).length >= 2
      ? pool.filter((c) => c.volume > 0 && Math.abs((c.strike - spotPrice) / Math.max(1, spotPrice)) <= 0.12)
      : pool;

  const refIv = summary.atmIvPct ?? summary.avgCallIvPct;
  const callWall = summary.callWallStrike;
  const putWall = summary.putWallStrike;
  const expMovePct = summary.expectedMovePct;

  const maxCallOi = Math.max(1, ...pool.map((c) => c.oi));
  const maxCallVol = Math.max(1, ...pool.map((c) => c.volume));

  const scored: RankedCallSetup[] = candidates.map((c) => {
    const reasons: string[] = [];
    const risks: string[] = [];

    // 1. OI Positioning & Buildup
    let buildupScore = 50;
    if (c.buildup === 'Long buildup') {
      buildupScore = 82 + clamp((c.oiChangePct / 25) * 18, 0, 18);
      reasons.push(`Fresh long buildup (+${c.oiChangePct.toFixed(1)}% OI with rising price)`);
    } else if (c.buildup === 'Short covering') {
      buildupScore = 76 + clamp((Math.abs(c.oiChangePct) / 20) * 14, 0, 14);
      reasons.push(`Call short covering (${c.oiChangePct.toFixed(1)}% OI drop as price rose)`);
    } else if (c.buildup === 'Long unwinding') {
      buildupScore = 38;
      risks.push('Long unwinding on this strike signals fading buyer conviction');
    } else if (c.buildup === 'Short buildup') {
      buildupScore = 24;
      risks.push('Call writers adding fresh shorts (active overhead resistance)');
    }
    // Slight bonus if chain-level PCR/bias supports bulls
    if (summary.pcrOi !== null && summary.pcrOi >= 1.1) {
      buildupScore = clamp(buildupScore + 6, 0, 100);
    } else if (summary.pcrOi !== null && summary.pcrOi <= 0.75) {
      buildupScore = clamp(buildupScore - 8, 0, 100);
    }
    // Also factor underlying Put support vs Call OI resistance ratio
    if (summary.netOiBias === 'Bullish') buildupScore = clamp(buildupScore + 4, 0, 100);
    if (summary.netOiBias === 'Bearish') buildupScore = clamp(buildupScore - 5, 0, 100);
    buildupScore = round(clamp(buildupScore, 0, 100), 1);

    // 2. Support & Call Wall Headroom
    const headroomToWallPct =
      callWall && spotPrice > 0 ? round(((callWall - spotPrice) / spotPrice) * 100, 2) : null;
    let headroomScore = 55;
    if (callWall && c.strike <= callWall) {
      const distStrikeToWallPct = ((callWall - c.strike) / Math.max(1, spotPrice)) * 100;
      headroomScore = 62 + clamp(distStrikeToWallPct * 6, 0, 28);
      if (distStrikeToWallPct >= 2) {
        reasons.push(`Clear headroom below ₹${callWall.toLocaleString('en-IN')} Call Wall`);
      }
    } else if (callWall && c.strike > callWall) {
      headroomScore = 30;
      risks.push(`Strike sits above major Call Wall resistance (₹${callWall.toLocaleString('en-IN')})`);
    }
    // Penalize breakeven exceeding straddle expected move
    if (expMovePct !== null && expMovePct > 0) {
      if (c.requiredMovePct <= expMovePct * 0.7) {
        headroomScore = clamp(headroomScore + 12, 0, 100);
        reasons.push(
          `Breakeven move (+${c.requiredMovePct.toFixed(1)}%) sits well inside ±${expMovePct.toFixed(1)}% expected move`
        );
      } else if (c.requiredMovePct > expMovePct * 1.25) {
        headroomScore = clamp(headroomScore - 22, 0, 100);
        risks.push(
          `Needs +${c.requiredMovePct.toFixed(1)}% move to break even vs ±${expMovePct.toFixed(1)}% expected range`
        );
      }
    }
    if (putWall && spotPrice >= putWall && ((spotPrice - putWall) / spotPrice) * 100 <= 3) {
      headroomScore = clamp(headroomScore + 6, 0, 100);
    }
    headroomScore = round(clamp(headroomScore, 0, 100), 1);

    // 3. Delta / Gamma Efficiency
    let greeksScore = 50;
    if (c.delta !== null) {
      const dist = Math.abs(c.delta - cfg.targetDeltaIdeal);
      greeksScore = clamp(100 - dist * 165, 15, 100);
      // Slight boost for strong Gamma efficiency relative to option price
      if (c.gamma !== null && c.ltp > 0) {
        const gammaLever = (c.gamma * spotPrice * spotPrice * 0.01) / c.ltp;
        greeksScore = clamp(greeksScore + clamp(gammaLever * 2, 0, 8), 0, 100);
      }
      if (c.delta >= cfg.targetDeltaMin && c.delta <= cfg.targetDeltaMax) {
        reasons.push(`Delta ${c.delta.toFixed(2)} fits ${cfg.label} profile`);
      }
    }
    greeksScore = round(greeksScore, 1);

    // 4. IV Favorability & Skew
    let ivScore = 55;
    if (c.ivPct !== null && refIv !== null && refIv > 0) {
      const ivDiff = c.ivPct - refIv; // negative = cheaper than ATM IV (good for Call buyers)
      ivScore = clamp(70 - ivDiff * 3.5, 12, 98);
      if (ivDiff <= -1.5) {
        reasons.push(`Relatively cheap IV (${c.ivPct.toFixed(1)}% vs ${refIv.toFixed(1)}% ATM)`);
      } else if (ivDiff >= 5) {
        risks.push(`Elevated IV (${c.ivPct.toFixed(1)}% vs ${refIv.toFixed(1)}% ATM) increases crush risk`);
      }
    }
    ivScore = round(ivScore, 1);

    // 5. Theta Decay Resilience
    const thetaPctOfPremium =
      c.theta !== null && c.ltp > 0 ? round((Math.abs(c.theta) / c.ltp) * 100, 2) : null;
    let thetaScore = 55;
    if (thetaPctOfPremium !== null) {
      thetaScore = clamp(100 - thetaPctOfPremium * 7.5, 8, 98);
      if (dte <= 3 && thetaPctOfPremium > 8) {
        thetaScore = clamp(thetaScore - 15, 5, 95);
        risks.push(
          `Fast near-expiry theta burn (${thetaPctOfPremium.toFixed(1)}% of premium/day, ${dte} DTE)`
        );
      } else if (thetaPctOfPremium <= 3.5) {
        reasons.push(`Low daily theta drag (${thetaPctOfPremium.toFixed(1)}% of premium/day)`);
      }
    }
    thetaScore = round(thetaScore, 1);

    // 6. Liquidity & Execution Quality
    const oiNorm = Math.log10(1 + c.oi) / Math.log10(1 + maxCallOi);
    const volNorm = Math.log10(1 + c.volume) / Math.log10(1 + maxCallVol);
    let liquidityScore = oiNorm * 45 + volNorm * 55;
    if (c.volume === 0) {
      liquidityScore = Math.min(liquidityScore, 22);
      risks.push('Zero traded volume in the latest session (wide slippage risk)');
    }
    if (c.spreadPct !== undefined) {
      if (c.spreadPct <= 1.2) liquidityScore = clamp(liquidityScore + 8, 0, 100);
      else if (c.spreadPct >= 4) {
        liquidityScore = clamp(liquidityScore - 18, 0, 100);
        risks.push(`Wide bid-ask spread (${c.spreadPct.toFixed(1)}%)`);
      }
    }
    liquidityScore = round(clamp(liquidityScore, 0, 100), 1);

    const factors: ScoredCallFactor[] = [
      {
        key: 'buildup',
        label: 'OI Buildup',
        score: buildupScore,
        weight: w.buildup,
        weightedScore: round(buildupScore * w.buildup, 2),
        detail: `${c.buildup} · OI ${c.oiChange >= 0 ? '+' : ''}${c.oiChange.toLocaleString('en-IN')}`,
        tone: factorTone(buildupScore),
      },
      {
        key: 'headroom',
        label: 'Support & Headroom',
        score: headroomScore,
        weight: w.headroom,
        weightedScore: round(headroomScore * w.headroom, 2),
        detail: callWall
          ? `Req +${c.requiredMovePct.toFixed(1)}% · Wall ₹${callWall.toLocaleString('en-IN')}`
          : `Req +${c.requiredMovePct.toFixed(1)}% move`,
        tone: factorTone(headroomScore),
      },
      {
        key: 'greeks',
        label: 'Delta / Gamma',
        score: greeksScore,
        weight: w.greeks,
        weightedScore: round(greeksScore * w.greeks, 2),
        detail:
          c.delta !== null
            ? `Δ ${c.delta.toFixed(2)} · Γ ${(c.gamma ?? 0).toFixed(4)}`
            : 'Greeks unavailable',
        tone: factorTone(greeksScore),
      },
      {
        key: 'iv',
        label: 'IV Favorability',
        score: ivScore,
        weight: w.iv,
        weightedScore: round(ivScore * w.iv, 2),
        detail:
          c.ivPct !== null && refIv !== null
            ? `IV ${c.ivPct.toFixed(1)}% vs ${refIv.toFixed(1)}% ATM`
            : c.ivPct !== null
            ? `IV ${c.ivPct.toFixed(1)}%`
            : 'IV unavailable',
        tone: factorTone(ivScore),
      },
      {
        key: 'theta',
        label: 'Theta Resilience',
        score: thetaScore,
        weight: w.theta,
        weightedScore: round(thetaScore * w.theta, 2),
        detail:
          thetaPctOfPremium !== null
            ? `${thetaPctOfPremium.toFixed(1)}%/day (${c.theta?.toFixed(2) ?? '0'})`
            : `${dte} DTE`,
        tone: factorTone(thetaScore),
      },
      {
        key: 'liquidity',
        label: 'Liquidity',
        score: liquidityScore,
        weight: w.liquidity,
        weightedScore: round(liquidityScore * w.liquidity, 2),
        detail: `Vol ${c.volume.toLocaleString('en-IN')} · OI ${c.oi.toLocaleString('en-IN')}`,
        tone: factorTone(liquidityScore),
      },
    ];

    const totalScore = round(
      clamp(
        factors.reduce((sum, f) => sum + f.weightedScore, 0),
        0,
        100
      ),
      1
    );

    if (reasons.length === 0) {
      reasons.push('Balanced risk-reward profile across active strikes');
    }
    if (risks.length === 0) {
      risks.push('Standard directional risk if underlying reverses below support');
    }

    return {
      profile,
      rank: 0,
      strike: c.strike,
      tradingSymbol: c.tradingSymbol,
      moneyness: c.moneyness,
      score: totalScore,
      ltp: c.ltp,
      changePct: c.changePct,
      lotSize: c.lotSize,
      lotCost: round(c.ltp * c.lotSize, 2),
      breakeven: c.breakeven,
      requiredMovePct: c.requiredMovePct,
      headroomToWallPct,
      oi: c.oi,
      oiChange: c.oiChange,
      volume: c.volume,
      turnoverCr: c.turnoverCr,
      ivPct: c.ivPct,
      delta: c.delta,
      gamma: c.gamma,
      theta: c.theta,
      thetaPctOfPremium,
      vega: c.vega,
      buildup: c.buildup,
      spreadPct: c.spreadPct,
      greeksSource: c.greeksSource,
      factors,
      reasons: reasons.slice(0, 3),
      risks: risks.slice(0, 2),
    };
  });

  scored.sort((a, b) => b.score - a.score || b.volume - a.volume || b.oi - a.oi);
  return scored.slice(0, 5).map((item, i) => ({ ...item, rank: i + 1 }));
}

export function buildOptionChainSnapshot(params: {
  allRows: RawFoRow[];
  symbol: string;
  expiryDate?: string;
  liveSpotPrice?: number;
  liveOverlay?: LiveOptionOverlayItem[];
  sourceLabel?: string;
  liveNote?: string;
  riskFreeRate?: number;
}): OptionChainSnapshot | null {
  const targetSymbol = params.symbol.trim().toUpperCase();
  const riskFreeRate = params.riskFreeRate ?? DEFAULT_RISK_FREE_RATE;

  const optionRows = params.allRows.filter(
    (r) => r.symbol === targetSymbol && (r.instrumentType === 'STO' || r.instrumentType === 'IDO')
  );
  if (optionRows.length === 0) return null;

  const instrumentType: 'INDEX' | 'EQUITY' =
    optionRows[0].instrumentType === 'IDO' ? 'INDEX' : 'EQUITY';
  const tradeDate = optionRows[0].tradeDate;
  const availableExpiries = Array.from(new Set(optionRows.map((r) => r.expiryDate))).sort();
  const selectedExpiry =
    params.expiryDate && availableExpiries.includes(params.expiryDate)
      ? params.expiryDate
      : availableExpiries[0];

  const expiryOptions = optionRows.filter((r) => r.expiryDate === selectedExpiry);
  const bhavSpot =
    expiryOptions.find((r) => r.underlyingPrice > 0)?.underlyingPrice ??
    optionRows.find((r) => r.underlyingPrice > 0)?.underlyingPrice ??
    0;

  const spotPrice =
    params.liveSpotPrice && params.liveSpotPrice > 0 ? params.liveSpotPrice : bhavSpot;
  if (spotPrice <= 0) return null;

  // Match futures contract for basis calculation if available
  const futuresRow = params.allRows.find(
    (r) =>
      r.symbol === targetSymbol &&
      (r.instrumentType === 'STF' || r.instrumentType === 'IDF') &&
      r.expiryDate === selectedExpiry &&
      (r.close > 0 || r.last > 0 || r.settlePrice > 0)
  );
  const futuresPrice = futuresRow
    ? round(
        futuresRow.volume === 0 && futuresRow.settlePrice > 0
          ? futuresRow.settlePrice
          : futuresRow.last > 0
          ? futuresRow.last
          : futuresRow.close > 0
          ? futuresRow.close
          : futuresRow.settlePrice,
        2
      )
    : null;
  const futuresBasis = futuresPrice !== null ? round(futuresPrice - spotPrice, 2) : null;
  const futuresBasisPct =
    futuresBasis !== null && spotPrice > 0 ? round((futuresBasis / spotPrice) * 100, 2) : null;

  const dte = computeDte(selectedExpiry, tradeDate);
  const timeYears = Math.max(dte, 0.5) / 365;
  const lotSize = expiryOptions[0]?.lotSize ?? 1;

  const overlayMap = new Map<string, LiveOptionOverlayItem>();
  let hasLiveOverlay = false;
  for (const ov of params.liveOverlay ?? []) {
    overlayMap.set(`${round(ov.strike, 2)}:${ov.optionType}`, ov);
    if ((ov.ltp && ov.ltp > 0) || ov.delta !== undefined) hasLiveOverlay = true;
  }

  const strikesSet = new Set<number>();
  const rawByKey = new Map<string, RawFoRow>();
  for (const r of expiryOptions) {
    const sk = round(r.strike, 2);
    strikesSet.add(sk);
    rawByKey.set(`${sk}:${r.optionType}`, r);
  }
  const strikes = Array.from(strikesSet).sort((a, b) => a - b);

  // Determine ATM strike (closest to spot)
  let atmStrike = strikes[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const k of strikes) {
    const dist = Math.abs(k - spotPrice);
    if (dist < bestDist) {
      bestDist = dist;
      atmStrike = k;
    }
  }

  const pricingRef = futuresPrice && futuresPrice > 0 ? futuresPrice : spotPrice;
  const maxOiAll = Math.max(1, ...expiryOptions.map((r) => r.oi));
  const maxVolAll = Math.max(1, ...expiryOptions.map((r) => r.volume));

  const buildLeg = (strike: number, type: OptionType): OptionLeg | null => {
    const raw = rawByKey.get(`${strike}:${type}`);
    const ov = overlayMap.get(`${strike}:${type}`);
    if (!raw && !ov) return null;

    const volume = ov?.volume !== undefined && ov.volume >= 0 ? Math.round(ov.volume) : raw?.volume ?? 0;

    let priceSource: 'live' | 'trade' | 'settlement' = 'trade';
    let eodPrice = 0;
    if (raw) {
      if (raw.volume === 0 && raw.settlePrice > 0) {
        eodPrice = raw.settlePrice;
        priceSource = 'settlement';
      } else {
        eodPrice = raw.close > 0 ? raw.close : raw.last > 0 ? raw.last : raw.settlePrice;
        priceSource = raw.close > 0 || raw.last > 0 ? 'trade' : 'settlement';
      }
    }

    let ltp = eodPrice;
    if (ov?.ltp && ov.ltp > 0) {
      ltp = ov.ltp;
      priceSource = 'live';
    }
    const prevClose = ov?.prevClose && ov.prevClose > 0 ? ov.prevClose : raw?.prevClose ?? ltp;
    const change = round(ltp - prevClose, 2);
    const changePct = prevClose > 0 ? round((change / prevClose) * 100, 2) : 0;

    const oi = ov?.oi !== undefined && ov.oi >= 0 ? Math.round(ov.oi) : raw?.oi ?? 0;
    const oiChange = ov?.oiChange !== undefined ? Math.round(ov.oiChange) : raw?.oiChange ?? 0;
    const prevOi = Math.max(0, oi - oiChange);
    const oiChangePct = prevOi > 0 ? round((oiChange / prevOi) * 100, 2) : oiChange > 0 ? 100 : 0;

    const hasLiveGreeks =
      ov?.delta !== undefined &&
      Number.isFinite(ov.delta) &&
      ov?.ivPct !== undefined &&
      Number.isFinite(ov.ivPct);

    let ivPct: number | null = null;
    let delta: number | null = null;
    let gamma: number | null = null;
    let theta: number | null = null;
    let vega: number | null = null;
    let greeksSource: 'live' | 'bs' = 'bs';

    if (hasLiveGreeks && ov) {
      greeksSource = 'live';
      ivPct = round(ov.ivPct!, 2);
      delta = round(ov.delta!, 4);
      gamma = ov.gamma !== undefined ? round(ov.gamma, 6) : null;
      theta = ov.theta !== undefined ? round(ov.theta, 2) : null;
      vega = ov.vega !== undefined ? round(ov.vega, 2) : null;
    } else if (ltp > 0.05) {
      const ivDec = solveImpliedVolatility(type, ltp, pricingRef, strike, timeYears, riskFreeRate);
      if (ivDec !== null) {
        ivPct = round(ivDec * 100, 2);
        const g = bsGreeks(type, pricingRef, strike, timeYears, riskFreeRate, ivDec);
        delta = g.delta;
        gamma = g.gamma;
        theta = g.theta;
        vega = g.vega;
      }
    }

    const intrinsicValue = round(
      type === 'CE' ? Math.max(0, spotPrice - strike) : Math.max(0, strike - spotPrice),
      2
    );
    const timeValue = round(Math.max(0, ltp - intrinsicValue), 2);
    const moneyness: 'ITM' | 'ATM' | 'OTM' =
      strike === atmStrike
        ? 'ATM'
        : type === 'CE'
        ? strike < spotPrice
          ? 'ITM'
          : 'OTM'
        : strike > spotPrice
        ? 'ITM'
        : 'OTM';

    const breakeven = round(type === 'CE' ? strike + ltp : strike - ltp, 2);
    const requiredMovePct =
      spotPrice > 0
        ? round(
            type === 'CE'
              ? ((breakeven - spotPrice) / spotPrice) * 100
              : ((spotPrice - breakeven) / spotPrice) * 100,
            2
          )
        : 0;

    const bidPrice = ov?.bidPrice && ov.bidPrice > 0 ? round(ov.bidPrice, 2) : undefined;
    const askPrice = ov?.askPrice && ov.askPrice > 0 ? round(ov.askPrice, 2) : undefined;
    const spreadPct =
      bidPrice && askPrice && askPrice >= bidPrice && ltp > 0
        ? round(((askPrice - bidPrice) / ltp) * 100, 2)
        : undefined;

    const oiNorm = Math.log10(1 + oi) / Math.log10(1 + maxOiAll);
    const volNorm = Math.log10(1 + volume) / Math.log10(1 + maxVolAll);
    const liquidityScore = round(clamp(oiNorm * 45 + volNorm * 55, 0, 100), 1);

    return {
      strike,
      optionType: type,
      tradingSymbol: ov?.tradingSymbol || raw?.tradingSymbol || `${targetSymbol} ${strike} ${type}`,
      ltp: round(ltp, 2),
      priceSource,
      prevClose: round(prevClose, 2),
      change,
      changePct,
      open: round(ov?.open ?? raw?.open ?? 0, 2),
      high: round(ov?.high ?? raw?.high ?? 0, 2),
      low: round(ov?.low ?? raw?.low ?? 0, 2),
      settlePrice: round(raw?.settlePrice ?? 0, 2),
      oi,
      oiChange,
      oiChangePct,
      volume,
      turnoverCr: round((raw?.turnover ?? 0) / 1e7, 2),
      trades: raw?.trades ?? 0,
      lotSize: raw?.lotSize ?? lotSize,
      ivPct,
      delta,
      gamma,
      theta,
      vega,
      greeksSource,
      intrinsicValue,
      timeValue,
      moneyness,
      breakeven,
      requiredMovePct,
      buildup: classifyOiBuildup(change, oiChange),
      bidPrice,
      askPrice,
      spreadPct,
      liquidityScore,
    };
  };

  let totalCallOi = 0;
  let totalPutOi = 0;
  let totalCallOiChange = 0;
  let totalPutOiChange = 0;
  let totalCallVolume = 0;
  let totalPutVolume = 0;
  let callWallStrike: number | null = null;
  let callWallOi = 0;
  let putWallStrike: number | null = null;
  let putWallOi = 0;

  const baseRows: OptionChainRow[] = strikes.map((strike) => {
    const call = buildLeg(strike, 'CE');
    const put = buildLeg(strike, 'PE');

    if (call) {
      totalCallOi += call.oi;
      totalCallOiChange += call.oiChange;
      totalCallVolume += call.volume;
      if (call.oi > callWallOi && strike >= spotPrice * 0.95) {
        callWallOi = call.oi;
        callWallStrike = strike;
      }
    }
    if (put) {
      totalPutOi += put.oi;
      totalPutOiChange += put.oiChange;
      totalPutVolume += put.volume;
      if (put.oi > putWallOi && strike <= spotPrice * 1.05) {
        putWallOi = put.oi;
        putWallStrike = strike;
      }
    }

    return {
      strike,
      distancePct: round(((strike - spotPrice) / spotPrice) * 100, 2),
      call,
      put,
      isAtm: strike === atmStrike,
      isCallWall: false,
      isPutWall: false,
      isMaxPain: false,
    };
  });

  // Fall back to global max OI if near-spot filter found none
  if (callWallStrike === null) {
    for (const r of baseRows) {
      if (r.call && r.call.oi > callWallOi) {
        callWallOi = r.call.oi;
        callWallStrike = r.strike;
      }
    }
  }
  if (putWallStrike === null) {
    for (const r of baseRows) {
      if (r.put && r.put.oi > putWallOi) {
        putWallOi = r.put.oi;
        putWallStrike = r.strike;
      }
    }
  }

  const maxPainStrike = computeMaxPain(
    baseRows.map((r) => ({
      strike: r.strike,
      callOi: r.call?.oi ?? 0,
      putOi: r.put?.oi ?? 0,
    }))
  );

  for (const r of baseRows) {
    r.isCallWall = callWallStrike !== null && r.strike === callWallStrike;
    r.isPutWall = putWallStrike !== null && r.strike === putWallStrike;
    r.isMaxPain = maxPainStrike !== null && r.strike === maxPainStrike;
  }

  const atmRow = baseRows.find((r) => r.isAtm);
  const straddlePrice =
    atmRow?.call && atmRow?.put && atmRow.call.ltp > 0 && atmRow.put.ltp > 0
      ? round(atmRow.call.ltp + atmRow.put.ltp, 2)
      : null;
  const expectedMovePct =
    straddlePrice !== null && spotPrice > 0 ? round((straddlePrice / spotPrice) * 100, 2) : null;
  const expectedRangeLow = straddlePrice !== null ? round(spotPrice - straddlePrice, 2) : null;
  const expectedRangeHigh = straddlePrice !== null ? round(spotPrice + straddlePrice, 2) : null;

  const callIvs = baseRows
    .filter((r) => Math.abs(r.distancePct) <= 12 && r.call?.ivPct && r.call.ivPct > 1 && r.call.ivPct < 200)
    .map((r) => r.call!.ivPct!);
  const putIvs = baseRows
    .filter((r) => Math.abs(r.distancePct) <= 12 && r.put?.ivPct && r.put.ivPct > 1 && r.put.ivPct < 200)
    .map((r) => r.put!.ivPct!);

  const avgCallIvPct = callIvs.length ? round(callIvs.reduce((a, b) => a + b, 0) / callIvs.length, 2) : null;
  const avgPutIvPct = putIvs.length ? round(putIvs.reduce((a, b) => a + b, 0) / putIvs.length, 2) : null;

  const atmIvVals = [atmRow?.call?.ivPct, atmRow?.put?.ivPct].filter(
    (v): v is number => typeof v === 'number' && v > 0
  );
  const atmIvPct = atmIvVals.length
    ? round(atmIvVals.reduce((a, b) => a + b, 0) / atmIvVals.length, 2)
    : avgCallIvPct ?? avgPutIvPct;
  const ivSkewPct =
    avgPutIvPct !== null && avgCallIvPct !== null ? round(avgPutIvPct - avgCallIvPct, 2) : null;

  const pcrOi = totalCallOi > 0 ? round(totalPutOi / totalCallOi, 2) : null;
  const pcrVolume = totalCallVolume > 0 ? round(totalPutVolume / totalCallVolume, 2) : null;

  let netOiBias: 'Bullish' | 'Bearish' | 'Neutral' = 'Neutral';
  const putAddingFaster =
    totalPutOiChange > 0 && totalPutOiChange > Math.max(0, totalCallOiChange) * 1.25;
  const callAddingFaster =
    totalCallOiChange > 0 && totalCallOiChange > Math.max(0, totalPutOiChange) * 1.25;
  if (pcrOi !== null && pcrOi >= 1.1) {
    netOiBias = 'Bullish';
  } else if (pcrOi !== null && pcrOi <= 0.78) {
    netOiBias = 'Bearish';
  } else if (putAddingFaster) {
    netOiBias = 'Bullish';
  } else if (callAddingFaster) {
    netOiBias = 'Bearish';
  }

  const summary: OptionChainSummary = {
    pcrOi,
    pcrVolume,
    totalCallOi,
    totalPutOi,
    totalCallOiChange,
    totalPutOiChange,
    totalCallVolume,
    totalPutVolume,
    maxPainStrike,
    callWallStrike,
    callWallOi,
    putWallStrike,
    putWallOi,
    atmStrike,
    atmIvPct,
    avgCallIvPct,
    avgPutIvPct,
    ivSkewPct,
    straddlePrice,
    expectedMovePct,
    expectedRangeLow,
    expectedRangeHigh,
    netOiBias,
    futuresPrice,
    futuresBasis,
    futuresBasisPct,
  };

  const source: 'live' | 'eod' = hasLiveOverlay ? 'live' : 'eod';
  const defaultSourceLabel =
    source === 'live'
      ? `Live · Angel One`
      : `NSE F&O EOD · ${formatExpiryShort(tradeDate)}`;

  return {
    symbol: targetSymbol,
    instrumentType,
    tradeDate,
    updatedAt: new Date().toISOString(),
    source,
    sourceLabel: params.sourceLabel ?? defaultSourceLabel,
    spotPrice: round(spotPrice, 2),
    riskFreeRatePct: round(riskFreeRate * 100, 2),
    lotSize,
    expiryDate: selectedExpiry,
    dte,
    availableExpiries,
    summary,
    rows: baseRows,
    rankedCalls: {
      conservative: scoreCallsForProfile({
        rows: baseRows,
        summary,
        spotPrice,
        dte,
        profile: 'conservative',
      }),
      balanced: scoreCallsForProfile({
        rows: baseRows,
        summary,
        spotPrice,
        dte,
        profile: 'balanced',
      }),
      aggressive: scoreCallsForProfile({
        rows: baseRows,
        summary,
        spotPrice,
        dte,
        profile: 'aggressive',
      }),
    },
    liveNote: params.liveNote,
  };
}

/**
 * Upgrades an existing OptionChainSnapshot with live Angel One SmartAPI quotes
 * and Greeks, deterministically recomputing IV, Greeks (where live values are
 * absent), PCR, Max Pain, Call/Put Walls, Expected Move, and ranked Call picks.
 */
export function applyLiveOverlayToSnapshot(params: {
  snapshot: OptionChainSnapshot;
  liveOverlay: LiveOptionOverlayItem[];
  liveSpotPrice?: number;
  liveNote?: string;
}): OptionChainSnapshot {
  const { snapshot, liveOverlay, liveSpotPrice, liveNote } = params;
  const riskFreeRate = snapshot.riskFreeRatePct / 100;
  const allRows: RawFoRow[] = [];
  const instType: 'STO' | 'IDO' = snapshot.instrumentType === 'INDEX' ? 'IDO' : 'STO';

  for (const r of snapshot.rows) {
    if (r.call) {
      allRows.push({
        tradeDate: snapshot.tradeDate,
        instrumentType: instType,
        symbol: snapshot.symbol,
        expiryDate: snapshot.expiryDate,
        strike: r.strike,
        optionType: 'CE',
        tradingSymbol: r.call.tradingSymbol,
        open: r.call.open,
        high: r.call.high,
        low: r.call.low,
        close: r.call.ltp,
        last: r.call.ltp,
        prevClose: r.call.prevClose,
        underlyingPrice: snapshot.spotPrice,
        settlePrice: r.call.settlePrice,
        oi: r.call.oi,
        oiChange: r.call.oiChange,
        volume: r.call.volume,
        turnover: r.call.turnoverCr * 1e7,
        trades: r.call.trades,
        lotSize: r.call.lotSize,
      });
    }
    if (r.put) {
      allRows.push({
        tradeDate: snapshot.tradeDate,
        instrumentType: instType,
        symbol: snapshot.symbol,
        expiryDate: snapshot.expiryDate,
        strike: r.strike,
        optionType: 'PE',
        tradingSymbol: r.put.tradingSymbol,
        open: r.put.open,
        high: r.put.high,
        low: r.put.low,
        close: r.put.ltp,
        last: r.put.ltp,
        prevClose: r.put.prevClose,
        underlyingPrice: snapshot.spotPrice,
        settlePrice: r.put.settlePrice,
        oi: r.put.oi,
        oiChange: r.put.oiChange,
        volume: r.put.volume,
        turnover: r.put.turnoverCr * 1e7,
        trades: r.put.trades,
        lotSize: r.put.lotSize,
      });
    }
  }

  if (snapshot.summary.futuresPrice && snapshot.summary.futuresPrice > 0) {
    allRows.push({
      tradeDate: snapshot.tradeDate,
      instrumentType: snapshot.instrumentType === 'INDEX' ? 'IDF' : 'STF',
      symbol: snapshot.symbol,
      expiryDate: snapshot.expiryDate,
      strike: 0,
      optionType: '',
      tradingSymbol: `${snapshot.symbol}FUT`,
      open: snapshot.summary.futuresPrice,
      high: snapshot.summary.futuresPrice,
      low: snapshot.summary.futuresPrice,
      close: snapshot.summary.futuresPrice,
      last: snapshot.summary.futuresPrice,
      prevClose: snapshot.summary.futuresPrice,
      underlyingPrice: snapshot.spotPrice,
      settlePrice: snapshot.summary.futuresPrice,
      oi: 0,
      oiChange: 0,
      volume: 0,
      turnover: 0,
      trades: 0,
      lotSize: snapshot.lotSize,
    });
  }

  const rebuilt = buildOptionChainSnapshot({
    allRows,
    symbol: snapshot.symbol,
    expiryDate: snapshot.expiryDate,
    liveSpotPrice: liveSpotPrice && liveSpotPrice > 0 ? liveSpotPrice : snapshot.spotPrice,
    liveOverlay,
    liveNote,
    riskFreeRate,
  });

  if (!rebuilt) return snapshot;
  return {
    ...rebuilt,
    availableExpiries: snapshot.availableExpiries,
  };
}

