import type { OhlcvCandle } from './bmpTechnical.ts';
import { calcEmaSeries } from './bmpTechnical.ts';
import type { TechnicalIndicatorSuite } from '../types/patterns.ts';

export function calcSmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function calcRsiSeries(closes: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? Math.abs(diff) : 0)) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function calcMacdSeries(closes: number[]): {
  macd: Array<number | null>;
  signal: Array<number | null>;
  histogram: Array<number | null>;
} {
  const n = closes.length;
  const macd: Array<number | null> = new Array(n).fill(null);
  const signal: Array<number | null> = new Array(n).fill(null);
  const histogram: Array<number | null> = new Array(n).fill(null);
  if (n < 35) return { macd, signal, histogram };

  const ema12 = calcEmaSeries(closes, 12);
  const ema26 = calcEmaSeries(closes, 26);
  const validIndices: number[] = [];
  const rawMacd: number[] = [];

  for (let i = 0; i < n; i++) {
    if (ema12[i] !== null && ema26[i] !== null) {
      const m = (ema12[i] as number) - (ema26[i] as number);
      macd[i] = m;
      validIndices.push(i);
      rawMacd.push(m);
    }
  }

  const sigSeries = calcEmaSeries(rawMacd, 9);
  for (let j = 0; j < validIndices.length; j++) {
    const idx = validIndices[j];
    const s = sigSeries[j];
    if (s !== null) {
      signal[idx] = s;
      histogram[idx] = (macd[idx] as number) - s;
    }
  }
  return { macd, signal, histogram };
}

export function calcAtrSeries(candles: OhlcvCandle[], period = 14): Array<number | null> {
  const n = candles.length;
  const out: Array<number | null> = new Array(n).fill(null);
  if (n <= period) return out;

  const trs: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < n; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const prevC = candles[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC)));
  }

  let atr = 0;
  for (let i = 1; i <= period; i++) atr += trs[i];
  atr /= period;
  out[period] = atr;

  for (let i = period + 1; i < n; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

export function calcAdxAndDi(candles: OhlcvCandle[], period = 14): {
  adx: number | null;
  plusDi: number | null;
  minusDi: number | null;
} {
  if (candles.length < period * 2 + 1) {
    return { adx: null, plusDi: null, minusDi: null };
  }
  const trList: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDm.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDm.push(downMove > upMove && downMove > 0 ? downMove : 0);
    trList.push(
      Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - candles[i - 1].close),
        Math.abs(candles[i].low - candles[i - 1].close)
      )
    );
  }

  let smTr = trList.slice(0, period).reduce((a, b) => a + b, 0);
  let smPlus = plusDm.slice(0, period).reduce((a, b) => a + b, 0);
  let smMinus = minusDm.slice(0, period).reduce((a, b) => a + b, 0);

  let latestPdi: number | null = smTr > 0 ? (100 * smPlus) / smTr : 0;
  let latestMdi: number | null = smTr > 0 ? (100 * smMinus) / smTr : 0;
  const dxValues: number[] = [];
  const initSum = (latestPdi ?? 0) + (latestMdi ?? 0);
  dxValues.push(initSum > 0 ? (100 * Math.abs((latestPdi ?? 0) - (latestMdi ?? 0))) / initSum : 0);

  for (let i = period; i < trList.length; i++) {
    smTr = smTr - smTr / period + trList[i];
    smPlus = smPlus - smPlus / period + plusDm[i];
    smMinus = smMinus - smMinus / period + minusDm[i];
    latestPdi = smTr > 0 ? (100 * smPlus) / smTr : 0;
    latestMdi = smTr > 0 ? (100 * smMinus) / smTr : 0;
    const sum = latestPdi + latestMdi;
    dxValues.push(sum > 0 ? (100 * Math.abs(latestPdi - latestMdi)) / sum : 0);
  }

  if (dxValues.length < period) {
    return { adx: null, plusDi: latestPdi, minusDi: latestMdi };
  }
  let adx = dxValues.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxValues.length; i++) {
    adx = (adx * (period - 1) + dxValues[i]) / period;
  }
  return { adx, plusDi: latestPdi, minusDi: latestMdi };
}

export function calcStochRsi(
  rsiSeries: Array<number | null>,
  stochPeriod = 14,
  kSmooth = 3,
  dSmooth = 3
): { k: number | null; d: number | null } {
  const validRsi = rsiSeries.filter((r): r is number => r !== null);
  if (validRsi.length < stochPeriod + kSmooth + dSmooth) {
    return { k: null, d: null };
  }
  const rawStoch: number[] = [];
  for (let i = stochPeriod - 1; i < validRsi.length; i++) {
    const win = validRsi.slice(i - stochPeriod + 1, i + 1);
    const minR = Math.min(...win);
    const maxR = Math.max(...win);
    const span = maxR - minR;
    rawStoch.push(span > 1e-6 ? ((validRsi[i] - minR) / span) * 100 : 50);
  }
  const kSeries = calcSmaSeries(rawStoch, kSmooth).filter((v): v is number => v !== null);
  const dSeries = calcSmaSeries(kSeries, dSmooth).filter((v): v is number => v !== null);
  return {
    k: kSeries.length > 0 ? kSeries[kSeries.length - 1] : null,
    d: dSeries.length > 0 ? dSeries[dSeries.length - 1] : null,
  };
}

export function calcMfi14(candles: OhlcvCandle[]): number | null {
  const period = 14;
  if (candles.length <= period) return null;
  let posFlow = 0;
  let negFlow = 0;
  const start = candles.length - period;
  for (let i = start; i < candles.length; i++) {
    const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
    const prevTp = (candles[i - 1].high + candles[i - 1].low + candles[i - 1].close) / 3;
    const mf = tp * candles[i].volume;
    if (tp > prevTp) posFlow += mf;
    else if (tp < prevTp) negFlow += mf;
  }
  if (posFlow + negFlow === 0) return 50;
  if (negFlow === 0) return 100;
  const mfr = posFlow / negFlow;
  return 100 - 100 / (1 + mfr);
}

export function calcAdLineTrend(
  candles: OhlcvCandle[]
): 'Accumulation' | 'Distribution' | 'Neutral' | 'Insufficient Data' {
  if (candles.length < 21) return 'Insufficient Data';
  const adSeries: number[] = [];
  let running = 0;
  for (let i = 0; i < candles.length; i++) {
    const range = candles[i].high - candles[i].low;
    const mfm = range > 1e-8 ? ((candles[i].close - candles[i].low) - (candles[i].high - candles[i].close)) / range : 0;
    running += mfm * candles[i].volume;
    adSeries.push(running);
  }
  const latest = adSeries[adSeries.length - 1];
  const prev = adSeries[adSeries.length - 16];
  const recentVol = candles.slice(-15).reduce((acc, c) => acc + c.volume, 0);
  if (recentVol <= 0) return 'Neutral';
  const ratio = (latest - prev) / recentVol;
  if (ratio > 0.08) return 'Accumulation';
  if (ratio < -0.08) return 'Distribution';
  return 'Neutral';
}

export function calcCmf20(candles: OhlcvCandle[]): number | null {
  const period = 20;
  if (candles.length < period) return null;
  const slice = candles.slice(-period);
  let mfvSum = 0;
  let volSum = 0;
  for (const c of slice) {
    const range = c.high - c.low;
    const mfm = range > 1e-8 ? ((c.close - c.low) - (c.high - c.close)) / range : 0;
    mfvSum += mfm * c.volume;
    volSum += c.volume;
  }
  if (volSum <= 0) return null;
  return mfvSum / volSum;
}

export function detectDivergences(
  candles: OhlcvCandle[],
  rsiSeries: Array<number | null>,
  macdHistSeries: Array<number | null>
): {
  bullishDivergence: boolean;
  bearishDivergence: boolean;
  detail: string | null;
} {
  if (candles.length < 40) {
    return { bullishDivergence: false, bearishDivergence: false, detail: null };
  }
  const n = candles.length;
  // Split recent 45 bars into earlier half & recent half to compare structural highs/lows cleanly
  const winStart = Math.max(14, n - 45);
  const mid = Math.floor((winStart + n) / 2);

  let earlyHighIdx = -1;
  let lateHighIdx = -1;
  let earlyLowIdx = -1;
  let lateLowIdx = -1;

  for (let i = winStart; i < mid; i++) {
    if (earlyHighIdx === -1 || candles[i].high > candles[earlyHighIdx].high) earlyHighIdx = i;
    if (earlyLowIdx === -1 || candles[i].low < candles[earlyLowIdx].low) earlyLowIdx = i;
  }
  for (let i = mid; i < n - 1; i++) {
    if (lateHighIdx === -1 || candles[i].high > candles[lateHighIdx].high) lateHighIdx = i;
    if (lateLowIdx === -1 || candles[i].low < candles[lateLowIdx].low) lateLowIdx = i;
  }

  let bearishDivergence = false;
  let bullishDivergence = false;
  const notes: string[] = [];

  if (earlyHighIdx >= 0 && lateHighIdx > earlyHighIdx + 4) {
    const p1 = candles[earlyHighIdx].high;
    const p2 = candles[lateHighIdx].high;
    const r1 = rsiSeries[earlyHighIdx];
    const r2 = rsiSeries[lateHighIdx];
    const m1 = macdHistSeries[earlyHighIdx];
    const m2 = macdHistSeries[lateHighIdx];
    if (p2 >= p1 * 0.992) {
      if (r1 !== null && r2 !== null && r2 < r1 - 3) {
        bearishDivergence = true;
        notes.push(`Bearish RSI divergence (${r1.toFixed(1)} -> ${r2.toFixed(1)})`);
      } else if (m1 !== null && m2 !== null && m1 > 0 && m2 < m1 * 0.75) {
        bearishDivergence = true;
        notes.push('Bearish MACD histogram divergence');
      }
    }
  }

  if (earlyLowIdx >= 0 && lateLowIdx > earlyLowIdx + 4) {
    const l1 = candles[earlyLowIdx].low;
    const l2 = candles[lateLowIdx].low;
    const r1 = rsiSeries[earlyLowIdx];
    const r2 = rsiSeries[lateLowIdx];
    const m1 = macdHistSeries[earlyLowIdx];
    const m2 = macdHistSeries[lateLowIdx];
    if (l2 <= l1 * 1.008) {
      if (r1 !== null && r2 !== null && r2 > r1 + 3) {
        bullishDivergence = true;
        notes.push(`Bullish RSI divergence (${r1.toFixed(1)} -> ${r2.toFixed(1)})`);
      } else if (m1 !== null && m2 !== null && m1 < 0 && m2 > m1 * 0.75) {
        bullishDivergence = true;
        notes.push('Bullish MACD histogram divergence');
      }
    }
  }

  return {
    bullishDivergence,
    bearishDivergence,
    detail: notes.length > 0 ? notes.join('; ') : null,
  };
}

export function computeBenchmarkTrend(candles?: OhlcvCandle[]): 'Bullish' | 'Bearish' | 'Neutral' | 'Unavailable' {
  if (!candles || candles.length < 55) return 'Unavailable';
  const closes = candles.map((c) => c.close);
  const sma50 = calcSmaSeries(closes, 50);
  const ema20 = calcEmaSeries(closes, 20);
  const last = closes[closes.length - 1];
  const s50 = sma50[sma50.length - 1];
  const e20 = ema20[ema20.length - 1];
  if (s50 === null || e20 === null) return 'Neutral';
  if (last > s50 && last > e20 && e20 >= s50 * 0.995) return 'Bullish';
  if (last < s50 && last < e20 && e20 <= s50 * 1.005) return 'Bearish';
  return 'Neutral';
}

export function computeRelativeStrengthPct(
  stockCandles: OhlcvCandle[],
  benchmarkCandles?: OhlcvCandle[],
  lookbackBars = 20
): { current: number | null; prev10: number | null } {
  if (!benchmarkCandles || stockCandles.length <= lookbackBars || benchmarkCandles.length <= lookbackBars) {
    return { current: null, prev10: null };
  }
  const benchByDate = new Map<string, number>();
  for (const c of benchmarkCandles) benchByDate.set(c.date, c.close);

  const aligned: Array<{ s: number; b: number }> = [];
  for (const c of stockCandles) {
    const bc = benchByDate.get(c.date);
    if (typeof bc === 'number' && bc > 0) aligned.push({ s: c.close, b: bc });
  }
  if (aligned.length <= lookbackBars) return { current: null, prev10: null };

  const last = aligned[aligned.length - 1];
  const base = aligned[aligned.length - 1 - lookbackBars];
  const current = ((last.s / base.s - 1) - (last.b / base.b - 1)) * 100;

  let prev10: number | null = null;
  if (aligned.length > lookbackBars + 10) {
    const pLast = aligned[aligned.length - 11];
    const pBase = aligned[aligned.length - 11 - lookbackBars];
    prev10 = ((pLast.s / pBase.s - 1) - (pLast.b / pBase.b - 1)) * 100;
  }
  return { current, prev10 };
}

export interface IndicatorSeriesPack {
  ema9: Array<number | null>;
  ema20: Array<number | null>;
  ema50: Array<number | null>;
  ema100: Array<number | null>;
  ema200: Array<number | null>;
  sma50: Array<number | null>;
  sma200: Array<number | null>;
  rsi14: Array<number | null>;
  macd: Array<number | null>;
  macdSignal: Array<number | null>;
  macdHistogram: Array<number | null>;
  atr14: Array<number | null>;
  suite: TechnicalIndicatorSuite;
}

export function computeFullIndicators(
  candles: OhlcvCandle[],
  options?: {
    nifty50Candles?: OhlcvCandle[];
    nifty500Candles?: OhlcvCandle[];
    sectorCandles?: OhlcvCandle[];
    deliveryVolume?: number | null;
    deliveryPct?: number | null;
  }
): IndicatorSeriesPack {
  const closes = candles.map((c) => c.close);
  const n = candles.length;
  const last = candles[n - 1];
  const prev = n >= 2 ? candles[n - 2] : last;

  const ema9 = calcEmaSeries(closes, 9);
  const ema20 = calcEmaSeries(closes, 20);
  const ema50 = calcEmaSeries(closes, 50);
  const ema100 = calcEmaSeries(closes, 100);
  const ema200 = calcEmaSeries(closes, 200);
  const sma50 = calcSmaSeries(closes, 50);
  const sma200 = calcSmaSeries(closes, 200);
  const rsi14 = calcRsiSeries(closes, 14);
  const macdPack = calcMacdSeries(closes);
  const atr14 = calcAtrSeries(candles, 14);
  const adxPack = calcAdxAndDi(candles, 14);
  const stochRsi = calcStochRsi(rsi14, 14, 3, 3);
  const roc12 = n > 12 && closes[n - 13] > 0 ? ((last.close - closes[n - 13]) / closes[n - 13]) * 100 : null;

  const sma50Last = sma50[n - 1];
  const sma50Prev10 = n >= 60 ? sma50[n - 11] : null;
  const sma50Rising = sma50Last !== null && sma50Prev10 !== null && sma50Last > sma50Prev10;

  const rsiLast = rsi14[n - 1];
  const rsiPrev5 = n >= 20 ? rsi14[n - 6] : null;
  const rsiImproving = rsiLast !== null && rsiPrev5 !== null && rsiLast > rsiPrev5 + 1.5;
  const rsiWeakening = rsiLast !== null && rsiPrev5 !== null && rsiLast < rsiPrev5 - 1.5;

  const histLast = macdPack.histogram[n - 1];
  const histPrev3 = n >= 38 ? macdPack.histogram[n - 4] : null;
  const macdImproving = histLast !== null && histPrev3 !== null && histLast > histPrev3;
  const macdWeakening = histLast !== null && histPrev3 !== null && histLast < histPrev3;

  const div = detectDivergences(candles, rsi14, macdPack.histogram);

  // Volume
  const prior20 = candles.slice(Math.max(0, n - 21), Math.max(0, n - 1));
  const avgVolume20 =
    prior20.length >= 5 ? prior20.reduce((acc, c) => acc + c.volume, 0) / prior20.length : null;
  const relativeVolume = avgVolume20 && avgVolume20 > 0 ? last.volume / avgVolume20 : null;

  let obv = 0;
  const obvSeries: number[] = [0];
  for (let i = 1; i < n; i++) {
    if (candles[i].close > candles[i - 1].close) obv += candles[i].volume;
    else if (candles[i].close < candles[i - 1].close) obv -= candles[i].volume;
    obvSeries.push(obv);
  }
  let obvTrend: TechnicalIndicatorSuite['obvTrend'] = 'Insufficient Data';
  if (n >= 20) {
    const denom = Math.max(1, candles.slice(-15).reduce((a, c) => a + c.volume, 0));
    const ratio = (obvSeries[n - 1] - obvSeries[n - 16]) / denom;
    obvTrend = ratio > 0.08 ? 'Rising' : ratio < -0.08 ? 'Falling' : 'Flat';
  }

  const mfi14 = calcMfi14(candles);
  const adLineTrend = calcAdLineTrend(candles);
  const cmf20 = calcCmf20(candles);

  // Volatility
  const atrLast = atr14[n - 1];
  const atrPct = atrLast !== null && last.close > 0 ? (atrLast / last.close) * 100 : null;

  let bbUpper: number | null = null;
  let bbMiddle: number | null = null;
  let bbLower: number | null = null;
  let bbWidthPct: number | null = null;
  if (n >= 20) {
    const win = closes.slice(-20);
    const mean = win.reduce((a, b) => a + b, 0) / 20;
    const std = Math.sqrt(win.reduce((a, b) => a + (b - mean) ** 2, 0) / 20);
    bbUpper = mean + 2 * std;
    bbMiddle = mean;
    bbLower = mean - 2 * std;
    bbWidthPct = mean > 0 ? ((bbUpper - bbLower) / mean) * 100 : null;
  }

  let historicalVolatility20Pct: number | null = null;
  if (n >= 21) {
    const rets: number[] = [];
    for (let i = n - 20; i < n; i++) {
      if (closes[i - 1] > 0 && closes[i] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
    }
    if (rets.length >= 10) {
      const m = rets.reduce((a, b) => a + b, 0) / rets.length;
      const v = rets.reduce((a, b) => a + (b - m) ** 2, 0) / (rets.length - 1);
      historicalVolatility20Pct = Math.sqrt(v) * Math.sqrt(252) * 100;
    }
  }

  let volatilityContraction = false;
  if (n >= 40) {
    const recentAtr = atr14[n - 1];
    const priorAtrs = atr14.slice(Math.max(0, n - 40), n - 10).filter((v): v is number => v !== null);
    const recentRange = candles.slice(-5).reduce((a, c) => a + (c.high - c.low) / Math.max(1e-6, c.close), 0) / 5;
    const priorRange =
      candles.slice(-25, -5).reduce((a, c) => a + (c.high - c.low) / Math.max(1e-6, c.close), 0) / 20;
    const avgPriorAtr = priorAtrs.length > 0 ? priorAtrs.reduce((a, b) => a + b, 0) / priorAtrs.length : null;
    if (
      (recentAtr !== null && avgPriorAtr !== null && recentAtr < avgPriorAtr * 0.85) ||
      (priorRange > 0 && recentRange < priorRange * 0.78) ||
      (bbWidthPct !== null && bbWidthPct < 9.5)
    ) {
      volatilityContraction = true;
    }
  }

  const rs50 = computeRelativeStrengthPct(candles, options?.nifty50Candles, 20);
  const rs500 = computeRelativeStrengthPct(
    candles,
    options?.nifty500Candles ?? options?.nifty50Candles,
    20
  );
  const rsSec = computeRelativeStrengthPct(candles, options?.sectorCandles, 20);

  const rsCurrent = rs500.current ?? rs50.current;
  const rsPrev = rs500.prev10 ?? rs50.prev10;
  const rsImproving = rsCurrent !== null && rsPrev !== null && rsCurrent > rsPrev + 0.5;
  const rsDeclining = rsCurrent !== null && rsPrev !== null && rsCurrent < rsPrev - 0.5;

  const marketTrend = computeBenchmarkTrend(options?.nifty50Candles ?? options?.nifty500Candles);
  const sectorTrend = computeBenchmarkTrend(options?.sectorCandles);

  const dayChangePct =
    prev && prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : 0;

  return {
    ema9,
    ema20,
    ema50,
    ema100,
    ema200,
    sma50,
    sma200,
    rsi14,
    macd: macdPack.macd,
    macdSignal: macdPack.signal,
    macdHistogram: macdPack.histogram,
    atr14,
    suite: {
      asOfDate: last.date,
      latestPrice: last.close,
      prevClose: prev.close,
      dayChangePct,
      ema9: ema9[n - 1],
      ema20: ema20[n - 1],
      ema50: ema50[n - 1],
      ema100: ema100[n - 1],
      ema200: ema200[n - 1],
      sma50: sma50Last,
      sma50Rising,
      sma200: sma200[n - 1],
      adx14: adxPack.adx,
      plusDi14: adxPack.plusDi,
      minusDi14: adxPack.minusDi,
      rsi14: rsiLast,
      rsiImproving,
      rsiWeakening,
      macd: macdPack.macd[n - 1],
      macdSignal: macdPack.signal[n - 1],
      macdHistogram: histLast,
      macdImproving,
      macdWeakening,
      stochRsiK: stochRsi.k,
      stochRsiD: stochRsi.d,
      roc12,
      bullishDivergence: div.bullishDivergence,
      bearishDivergence: div.bearishDivergence,
      divergenceDetail: div.detail,
      currentVolume: last.volume,
      avgVolume20,
      relativeVolume,
      obvLatest: obvSeries[n - 1] ?? null,
      obvTrend,
      mfi14,
      adLineTrend,
      cmf20,
      deliveryVolume: options?.deliveryVolume ?? null,
      deliveryPct: options?.deliveryPct ?? null,
      atr14: atrLast,
      atrPct,
      bbUpper,
      bbMiddle,
      bbLower,
      bbWidthPct,
      historicalVolatility20Pct,
      volatilityContraction,
      rsVsNifty50Pct: rs50.current,
      rsVsNifty500Pct: rs500.current,
      rsVsSectorPct: rsSec.current,
      rsImproving,
      rsDeclining,
      sectorTrend,
      marketTrend,
    },
  };
}
