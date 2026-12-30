import type { BmpTechnicalSnapshot } from '../types/bmp.ts';

export interface OhlcvCandle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export function calcEmaSeries(values: number[], period: number): Array<number | null> {
  const result: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return result;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  result[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    result[i] = prev;
  }
  return result;
}

export function calcRsi14(closes: number[]): number | null {
  const period = 14;
  if (closes.length <= period) return null;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? Math.abs(diff) : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function calcMacd(closes: number[]): {
  macd: number | null;
  signal: number | null;
  histogram: number | null;
} {
  if (closes.length < 35) return { macd: null, signal: null, histogram: null };
  const ema12 = calcEmaSeries(closes, 12);
  const ema26 = calcEmaSeries(closes, 26);
  const macdLine: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (ema12[i] !== null && ema26[i] !== null) {
      macdLine.push((ema12[i] as number) - (ema26[i] as number));
    }
  }
  const signalSeries = calcEmaSeries(macdLine, 9);
  const macd = macdLine[macdLine.length - 1] ?? null;
  const signal = signalSeries[signalSeries.length - 1] ?? null;
  if (macd === null || signal === null) return { macd, signal, histogram: null };
  return { macd, signal, histogram: macd - signal };
}

export function calcAtr14(candles: OhlcvCandle[]): number | null {
  const period = 14;
  if (candles.length <= period) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const prevC = candles[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC)));
  }
  if (trs.length < period) return null;
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

export function calcAdx14(candles: OhlcvCandle[]): number | null {
  const period = 14;
  if (candles.length < period * 2 + 1) return null;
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

  const dxValues: number[] = [];
  for (let i = period; i < trList.length; i++) {
    smTr = smTr - smTr / period + trList[i];
    smPlus = smPlus - smPlus / period + plusDm[i];
    smMinus = smMinus - smMinus / period + minusDm[i];
    const pdi = smTr > 0 ? (100 * smPlus) / smTr : 0;
    const mdi = smTr > 0 ? (100 * smMinus) / smTr : 0;
    const sum = pdi + mdi;
    dxValues.push(sum > 0 ? (100 * Math.abs(pdi - mdi)) / sum : 0);
  }

  if (dxValues.length < period) return null;
  let adx = dxValues.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxValues.length; i++) {
    adx = (adx * (period - 1) + dxValues[i]) / period;
  }
  return adx;
}

export function calcBollingerBands(closes: number[], period = 20, mult = 2): {
  upper: number | null;
  middle: number | null;
  lower: number | null;
  widthPct: number | null;
} {
  if (closes.length < period) return { upper: null, middle: null, lower: null, widthPct: null };
  const slice = closes.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / period;
  const std = Math.sqrt(variance);
  const upper = mean + mult * std;
  const lower = mean - mult * std;
  return {
    upper,
    middle: mean,
    lower,
    widthPct: mean > 0 ? ((upper - lower) / mean) * 100 : null,
  };
}

export function calcHistoricalVolatilityPct(closes: number[], window = 20): number | null {
  if (closes.length <= window) return null;
  const rets: number[] = [];
  for (let i = closes.length - window; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      rets.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  if (rets.length < 5) return null;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(variance) * Math.sqrt(252) * 100;
}

export function calcVolatilityPercentile(closes: number[], window = 20): number | null {
  if (closes.length < window + 10) return null;
  const vols: number[] = [];
  for (let end = window + 1; end <= closes.length; end++) {
    const v = calcHistoricalVolatilityPct(closes.slice(0, end), window);
    if (v !== null) vols.push(v);
  }
  if (vols.length < 5) return null;
  const latest = vols[vols.length - 1];
  const below = vols.filter((v) => v <= latest).length;
  return (below / vols.length) * 100;
}

export function calcObvTrend(candles: OhlcvCandle[]): 'Rising' | 'Falling' | 'Flat' | 'Insufficient Data' {
  if (candles.length < 15) return 'Insufficient Data';
  let obv = 0;
  const series: number[] = [0];
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].close > candles[i - 1].close) obv += candles[i].volume;
    else if (candles[i].close < candles[i - 1].close) obv -= candles[i].volume;
    series.push(obv);
  }
  const recent = series[series.length - 1];
  const prev = series[series.length - 11];
  const denom = Math.max(1, candles.slice(-10).reduce((a, c) => a + c.volume, 0));
  const changeRatio = (recent - prev) / denom;
  if (changeRatio > 0.08) return 'Rising';
  if (changeRatio < -0.08) return 'Falling';
  return 'Flat';
}

export function analyzeTechnicalSnapshot(
  symbol: string,
  candles: OhlcvCandle[],
  source: 'yahoo' | 'imported' | 'insufficient',
  niftyCandles?: OhlcvCandle[]
): BmpTechnicalSnapshot {
  const valid = candles.filter(
    (c) =>
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.close > 0
  );

  if (valid.length === 0) {
    return {
      symbol,
      candleCount: 0,
      asOfDate: new Date().toISOString().slice(0, 10),
      close: 0,
      ema5: null,
      ema10: null,
      ema20: null,
      ema50: null,
      ema100: null,
      ema200: null,
      rsi14: null,
      macd: null,
      macdSignal: null,
      macdHistogram: null,
      adx14: null,
      atr14: null,
      atrPct: null,
      bbUpper: null,
      bbMiddle: null,
      bbLower: null,
      bbWidthPct: null,
      historicalVolatilityPct: null,
      volatilityPercentile: null,
      rsVsNiftyPct: null,
      high20d: null,
      low20d: null,
      high52w: null,
      low52w: null,
      support: null,
      resistance: null,
      relativeVolume: null,
      volumeContraction: false,
      obvTrend: 'Insufficient Data',
      bullishSetups: [],
      bearishSetups: [],
      technicalScoreBullish: 0,
      technicalScoreBearish: 0,
      source: 'insufficient',
      candles: [],
    };
  }

  const closes = valid.map((c) => c.close);
  const last = valid[valid.length - 1];
  const ema5S = calcEmaSeries(closes, 5);
  const ema10S = calcEmaSeries(closes, 10);
  const ema20S = calcEmaSeries(closes, 20);
  const ema50S = calcEmaSeries(closes, 50);
  const ema100S = calcEmaSeries(closes, 100);
  const ema200S = calcEmaSeries(closes, 200);

  const ema5 = ema5S[ema5S.length - 1];
  const ema10 = ema10S[ema10S.length - 1];
  const ema20 = ema20S[ema20S.length - 1];
  const ema50 = ema50S[ema50S.length - 1];
  const ema100 = ema100S[ema100S.length - 1];
  const ema200 = ema200S[ema200S.length - 1];

  const rsi14 = calcRsi14(closes);
  const macdRes = calcMacd(closes);
  const adx14 = calcAdx14(valid);
  const atr14 = calcAtr14(valid);
  const atrPct = atr14 !== null && last.close > 0 ? (atr14 / last.close) * 100 : null;
  const bb = calcBollingerBands(closes, 20, 2);
  const historicalVolatilityPct = calcHistoricalVolatilityPct(closes, 20);
  const volatilityPercentile = calcVolatilityPercentile(closes, 20);

  let rsVsNiftyPct: number | null = null;
  if (niftyCandles && niftyCandles.length >= 21 && valid.length >= 21) {
    const stockRet = ((valid[valid.length - 1].close - valid[valid.length - 21].close) / valid[valid.length - 21].close) * 100;
    const niftyRet =
      ((niftyCandles[niftyCandles.length - 1].close - niftyCandles[niftyCandles.length - 21].close) /
        niftyCandles[niftyCandles.length - 21].close) *
      100;
    rsVsNiftyPct = stockRet - niftyRet;
  }

  const last20 = valid.slice(-20);
  const high20d = last20.length >= 10 ? Math.max(...last20.map((c) => c.high)) : null;
  const low20d = last20.length >= 10 ? Math.min(...last20.map((c) => c.low)) : null;
  const high52w = valid.length >= 20 ? Math.max(...valid.slice(-252).map((c) => c.high)) : null;
  const low52w = valid.length >= 20 ? Math.min(...valid.slice(-252).map((c) => c.low)) : null;

  // Support/Resistance from prior 20 sessions excluding last bar
  const prior20 = valid.slice(-21, -1);
  const support = prior20.length >= 5 ? Math.min(...prior20.map((c) => c.low)) : low20d;
  const resistance = prior20.length >= 5 ? Math.max(...prior20.map((c) => c.high)) : high20d;

  const avgVol20 =
    prior20.length >= 5 ? prior20.reduce((a, c) => a + c.volume, 0) / prior20.length : null;
  const relativeVolume = avgVol20 && avgVol20 > 0 ? last.volume / avgVol20 : null;

  const last5AvgVol = valid.slice(-5).reduce((a, c) => a + c.volume, 0) / Math.min(5, valid.length);
  const volumeContraction = avgVol20 !== null && avgVol20 > 0 && last5AvgVol < avgVol20 * 0.72;
  const obvTrend = calcObvTrend(valid);

  // Bullish & Bearish technical setup identification (0..10 transparent score)
  const bullishSetups: string[] = [];
  const bearishSetups: string[] = [];
  let bullScore = 0;
  let bearScore = 0;

  if (bb.widthPct !== null && bb.widthPct < 10) {
    bullishSetups.push(`Tight Bollinger compression (${bb.widthPct.toFixed(1)}% width)`);
    bearishSetups.push(`Tight Bollinger compression (${bb.widthPct.toFixed(1)}% width)`);
    bullScore += 1;
    bearScore += 1;
  }
  if (volumeContraction) {
    bullishSetups.push('Volume contraction / base drying up');
    bullScore += 0.5;
  }
  if (ema20 !== null && ema50 !== null) {
    if (last.close > ema20 && ema20 > ema50) {
      bullishSetups.push('Price > EMA20 > EMA50 aligned uptrend');
      bullScore += 2;
    } else if (last.close < ema20 && ema20 < ema50) {
      bearishSetups.push('Price < EMA20 < EMA50 aligned downtrend');
      bearScore += 2;
    }
  } else if (ema20 !== null) {
    if (last.close > ema20) bullScore += 1;
    else bearScore += 1;
  }

  if (resistance !== null && last.close >= resistance * 0.995) {
    bullishSetups.push('Near / breaking above 20-day resistance');
    bullScore += 2;
  }
  if (support !== null && last.close <= support * 1.005) {
    bearishSetups.push('Near / breaking below 20-day support');
    bearScore += 2;
  }

  if (relativeVolume !== null && relativeVolume >= 1.5) {
    const prevC = valid.length >= 2 ? valid[valid.length - 2].close : last.open;
    if (last.close >= prevC) {
      bullishSetups.push(`Relative volume expansion (${relativeVolume.toFixed(2)}×) on up-move`);
      bullScore += 1.5;
    } else {
      bearishSetups.push(`Distribution volume spike (${relativeVolume.toFixed(2)}×) on down-move`);
      bearScore += 1.5;
    }
  }

  if (obvTrend === 'Rising') {
    bullishSetups.push('Rising On-Balance Volume accumulation');
    bullScore += 1;
  } else if (obvTrend === 'Falling') {
    bearishSetups.push('Falling On-Balance Volume distribution');
    bearScore += 1;
  }

  if (macdRes.histogram !== null) {
    if (macdRes.histogram > 0) {
      bullishSetups.push('Positive MACD histogram momentum');
      bullScore += 1;
    } else {
      bearishSetups.push('Negative MACD histogram momentum');
      bearScore += 1;
    }
  }

  if (rsi14 !== null) {
    if (rsi14 >= 52 && rsi14 <= 72) {
      bullishSetups.push(`Constructive RSI (${rsi14.toFixed(1)})`);
      bullScore += 1;
    } else if (rsi14 <= 48 && rsi14 >= 28) {
      bearishSetups.push(`Weakening RSI (${rsi14.toFixed(1)})`);
      bearScore += 1;
    } else if (rsi14 > 78) {
      bearishSetups.push(`Overextended RSI (${rsi14.toFixed(1)}) — exhaustion risk`);
      bearScore += 1;
    } else if (rsi14 < 25) {
      bullishSetups.push(`Oversold RSI (${rsi14.toFixed(1)}) — bounce watch`);
      bullScore += 0.5;
    }
  }

  if (rsVsNiftyPct !== null) {
    if (rsVsNiftyPct > 3) {
      bullishSetups.push(`Outperforming NIFTY 50 by +${rsVsNiftyPct.toFixed(1)}% (20D)`);
      bullScore += 1;
    } else if (rsVsNiftyPct < -3) {
      bearishSetups.push(`Underperforming NIFTY 50 by ${rsVsNiftyPct.toFixed(1)}% (20D)`);
      bearScore += 1;
    }
  }

  const enrichedCandles = valid.slice(-90).map((c, idx, arr) => {
    const offset = valid.length - arr.length + idx;
    return {
      date: c.date,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      ema20: ema20S[offset],
      ema50: ema50S[offset],
    };
  });

  return {
    symbol,
    candleCount: valid.length,
    asOfDate: last.date,
    close: last.close,
    ema5,
    ema10,
    ema20,
    ema50,
    ema100,
    ema200,
    rsi14,
    macd: macdRes.macd,
    macdSignal: macdRes.signal,
    macdHistogram: macdRes.histogram,
    adx14,
    atr14,
    atrPct,
    bbUpper: bb.upper,
    bbMiddle: bb.middle,
    bbLower: bb.lower,
    bbWidthPct: bb.widthPct,
    historicalVolatilityPct,
    volatilityPercentile,
    rsVsNiftyPct,
    high20d,
    low20d,
    high52w,
    low52w,
    support,
    resistance,
    relativeVolume,
    volumeContraction,
    obvTrend,
    bullishSetups,
    bearishSetups,
    technicalScoreBullish: Number(Math.min(10, bullScore).toFixed(1)),
    technicalScoreBearish: Number(Math.min(10, bearScore).toFixed(1)),
    source,
    candles: enrichedCandles,
  };
}
