import { calcEmaSeries } from './bmpTechnical.ts';
import type {
  BmpCalibrationArtifact,
  BmpCalibrationBin,
  BmpCalibrationSummary,
  BmpHorizonCalibration,
  BmpLogisticModel,
  BmpSideMetrics,
  BmpTechnicalSnapshot,
} from '../types/bmp.ts';

export const BMP_CALIBRATOR_VERSION = 'bmp-ml-logreg-platt-1.0.0';

export const BMP_FEATURE_NAMES: string[] = [
  'atrPct',
  'histVol20Pct',
  'bbWidthPct',
  'ret1dPct',
  'ret5dPct',
  'ret20dPct',
  'distEma20Pct',
  'distEma50Pct',
  'distEma200Pct',
  'rsi14Centered',
  'macdHistPct',
  'logRelVol',
  'closeLocationCentered',
  'upperWickRatio',
  'lowerWickRatio',
  'obvSign',
  'rsVsBenchmark20d',
];

export interface CalibratorCandle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CalibratorSample {
  date: string;
  symbol: string;
  features: number[];
  hitUp: 0 | 1;
  hitDown: 0 | 1;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function sigmoid(z: number): number {
  const c = clamp(z, -30, 30);
  return 1 / (1 + Math.exp(-c));
}

/**
 * Extract the exact 17-element point-in-time feature vector from a live BmpTechnicalSnapshot.
 * Must stay 1-to-1 with buildSamplesForSymbol() to guarantee zero train/serve skew.
 */
export function extractFeaturesFromSnapshot(
  tech: BmpTechnicalSnapshot,
  params: {
    currentPrice: number;
    currentMovementPct: number;
    closeLocationPct: number | null;
    upperWickRatio?: number | null;
    lowerWickRatio?: number | null;
  }
): number[] {
  const price = params.currentPrice > 0 ? params.currentPrice : tech.close;
  const atrPct = clamp(tech.atrPct ?? 2.2, 0.2, 12);
  const histVol20Pct = clamp(tech.historicalVolatilityPct ?? atrPct * Math.sqrt(252) * 0.72, 5, 120);
  const bbWidthPct = clamp(tech.bbWidthPct ?? atrPct * 4, 1, 60);
  const ret1dPct = clamp(params.currentMovementPct, -15, 15);
  const ret5dPct = clamp(tech.return5dPct ?? 0, -30, 30);
  const ret20dPct = clamp(tech.return20dPct ?? 0, -50, 50);
  const distEma20Pct =
    tech.ema20 && tech.ema20 > 0 ? clamp(((price - tech.ema20) / tech.ema20) * 100, -25, 25) : 0;
  const distEma50Pct =
    tech.ema50 && tech.ema50 > 0 ? clamp(((price - tech.ema50) / tech.ema50) * 100, -35, 35) : 0;
  const distEma200Pct =
    tech.ema200 && tech.ema200 > 0 ? clamp(((price - tech.ema200) / tech.ema200) * 100, -50, 50) : 0;
  const rsi14Centered = clamp(((tech.rsi14 ?? 50) - 50) / 25, -2, 2);
  const macdHistPct =
    tech.macdHistogram !== null && price > 0 ? clamp((tech.macdHistogram / price) * 100, -5, 5) : 0;
  const logRelVol = Math.log(clamp(tech.relativeVolume ?? 1, 0.2, 8));
  const clp = params.closeLocationPct ?? tech.closeLocationPct ?? 50;
  const closeLocationCentered = clamp((clp - 50) / 50, -1, 1);
  const upperWickRatio = clamp(params.upperWickRatio ?? tech.upperWickRatio ?? 0.25, 0, 1);
  const lowerWickRatio = clamp(params.lowerWickRatio ?? tech.lowerWickRatio ?? 0.25, 0, 1);
  const obvSign = tech.obvTrend === 'Rising' ? 1 : tech.obvTrend === 'Falling' ? -1 : 0;
  const rsVsBenchmark20d = clamp(tech.rsVsNiftyPct ?? 0, -35, 35);

  return [
    atrPct,
    histVol20Pct,
    bbWidthPct,
    ret1dPct,
    ret5dPct,
    ret20dPct,
    distEma20Pct,
    distEma50Pct,
    distEma200Pct,
    rsi14Centered,
    macdHistPct,
    logRelVol,
    closeLocationCentered,
    upperWickRatio,
    lowerWickRatio,
    obvSign,
    rsVsBenchmark20d,
  ];
}

/**
 * O(N) single-pass feature & label builder per stock symbol.
 * Labels are fresh-price intraday high/low touches within the next `horizonSessions` bars.
 * Zero lookahead: features at bar t use strictly bars <= t.
 */
export function buildSamplesForSymbol(
  symbol: string,
  candles: CalibratorCandle[],
  options: {
    horizonSessions: number;
    targetPct: number;
    step?: number;
    benchmarkReturn20dByDate?: Map<string, number>;
  }
): CalibratorSample[] {
  const valid = candles.filter(
    (c) =>
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.close > 0 &&
      c.high >= c.low
  );
  const n = valid.length;
  const H = options.horizonSessions;
  const targetFrac = options.targetPct / 100;
  const step = Math.max(1, options.step ?? 2);
  const minWarmup = 60;
  if (n < minWarmup + H + 5) return [];

  const closes = valid.map((c) => c.close);
  const ema12 = calcEmaSeries(closes, 12);
  const ema26 = calcEmaSeries(closes, 26);
  const ema20 = calcEmaSeries(closes, 20);
  const ema50 = calcEmaSeries(closes, 50);
  const ema200 = calcEmaSeries(closes, 200);

  // MACD line & signal
  const macdLine: Array<number | null> = new Array(n).fill(null);
  const macdDense: number[] = [];
  const macdIdxMap: number[] = [];
  for (let i = 0; i < n; i++) {
    if (ema12[i] !== null && ema26[i] !== null) {
      macdLine[i] = (ema12[i] as number) - (ema26[i] as number);
      macdDense.push(macdLine[i] as number);
      macdIdxMap.push(i);
    }
  }
  const macdSignalDense = calcEmaSeries(macdDense, 9);
  const macdHist: Array<number | null> = new Array(n).fill(null);
  for (let j = 0; j < macdIdxMap.length; j++) {
    const sig = macdSignalDense[j];
    const m = macdDense[j];
    if (sig !== null) macdHist[macdIdxMap[j]] = m - sig;
  }

  // Rolling Wilder ATR(14) & RSI(14)
  const atr: Array<number | null> = new Array(n).fill(null);
  const rsi: Array<number | null> = new Array(n).fill(null);
  let gainSum = 0;
  let lossSum = 0;
  let trSum = 0;
  let avgGain = 0;
  let avgLoss = 0;
  let curAtr = 0;
  for (let i = 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    const tr = Math.max(
      valid[i].high - valid[i].low,
      Math.abs(valid[i].high - closes[i - 1]),
      Math.abs(valid[i].low - closes[i - 1])
    );
    if (i <= 14) {
      trSum += tr;
      if (diff >= 0) gainSum += diff;
      else lossSum += Math.abs(diff);
      if (i === 14) {
        curAtr = trSum / 14;
        avgGain = gainSum / 14;
        avgLoss = lossSum / 14;
        atr[i] = curAtr;
        rsi[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
      }
    } else {
      curAtr = (curAtr * 13 + tr) / 14;
      avgGain = (avgGain * 13 + (diff > 0 ? diff : 0)) / 14;
      avgLoss = (avgLoss * 13 + (diff < 0 ? Math.abs(diff) : 0)) / 14;
      atr[i] = curAtr;
      rsi[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
  }

  // Running OBV
  const obv = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    if (closes[i] > closes[i - 1]) obv[i] = obv[i - 1] + valid[i].volume;
    else if (closes[i] < closes[i - 1]) obv[i] = obv[i - 1] - valid[i].volume;
    else obv[i] = obv[i - 1];
  }

  // Log returns for 20D HV
  const logRet = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    logRet[i] = closes[i - 1] > 0 ? Math.log(closes[i] / closes[i - 1]) : 0;
  }

  const samples: CalibratorSample[] = [];
  for (let t = minWarmup; t < n - H; t += step) {
    const cur = valid[t];
    const prev = valid[t - 1];
    if (atr[t] === null || rsi[t] === null || ema20[t] === null) continue;

    // Exclude split/bonus/demerger anomalies in label horizon or current day
    let anomaly = Math.abs((cur.close - prev.close) / prev.close) > 0.25;
    let maxHigh = -Infinity;
    let minLow = Infinity;
    for (let k = 1; k <= H; k++) {
      const fwd = valid[t + k];
      const prevFwd = valid[t + k - 1];
      if (Math.abs((fwd.close - prevFwd.close) / prevFwd.close) > 0.25) {
        anomaly = true;
        break;
      }
      if (fwd.high > maxHigh) maxHigh = fwd.high;
      if (fwd.low < minLow) minLow = fwd.low;
    }
    if (anomaly || !Number.isFinite(maxHigh) || !Number.isFinite(minLow)) continue;

    // 20D Bollinger width & HV
    let sumC = 0;
    let sumVol = 0;
    let sumR = 0;
    for (let i = t - 19; i <= t; i++) {
      sumC += closes[i];
      if (i < t) sumVol += valid[i].volume;
      sumR += logRet[i];
    }
    const meanC = sumC / 20;
    const meanR = sumR / 20;
    let varC = 0;
    let varR = 0;
    for (let i = t - 19; i <= t; i++) {
      varC += (closes[i] - meanC) ** 2;
      varR += (logRet[i] - meanR) ** 2;
    }
    const stdC = Math.sqrt(varC / 20);
    const bbWidthPct = meanC > 0 ? clamp(((4 * stdC) / meanC) * 100, 1, 60) : 12;
    const histVol20Pct = clamp(Math.sqrt(varR / 19) * Math.sqrt(252) * 100, 5, 120);

    const avgVol19 = sumVol / 19;
    const relVol = avgVol19 > 0 ? cur.volume / avgVol19 : 1;

    let vol10 = 0;
    for (let i = t - 9; i <= t; i++) vol10 += valid[i].volume;
    const obvRatio = vol10 > 0 ? (obv[t] - obv[t - 10]) / vol10 : 0;
    const obvSign = obvRatio > 0.08 ? 1 : obvRatio < -0.08 ? -1 : 0;

    const atrPct = clamp(((atr[t] as number) / cur.close) * 100, 0.2, 12);
    const ret1dPct = clamp(((cur.close - prev.close) / prev.close) * 100, -15, 15);
    const ret5dPct = clamp(((cur.close - closes[t - 5]) / closes[t - 5]) * 100, -30, 30);
    const ret20dPct = clamp(((cur.close - closes[t - 20]) / closes[t - 20]) * 100, -50, 50);

    const e20 = ema20[t] as number;
    const e50 = ema50[t];
    const e200 = ema200[t];
    const distEma20Pct = clamp(((cur.close - e20) / e20) * 100, -25, 25);
    const distEma50Pct = e50 && e50 > 0 ? clamp(((cur.close - e50) / e50) * 100, -35, 35) : 0;
    const distEma200Pct = e200 && e200 > 0 ? clamp(((cur.close - e200) / e200) * 100, -50, 50) : 0;

    const rsi14Centered = clamp((((rsi[t] as number) - 50) / 25), -2, 2);
    const macdHistPct = macdHist[t] !== null ? clamp(((macdHist[t] as number) / cur.close) * 100, -5, 5) : 0;

    const range = cur.high - cur.low;
    const clp = range > 0 ? ((cur.close - cur.low) / range) * 100 : 50;
    const closeLocationCentered = clamp((clp - 50) / 50, -1, 1);
    const upperWickRatio = range > 0 ? clamp((cur.high - Math.max(cur.open, cur.close)) / range, 0, 1) : 0.25;
    const lowerWickRatio = range > 0 ? clamp((Math.min(cur.open, cur.close) - cur.low) / range, 0, 1) : 0.25;

    const benchRet = options.benchmarkReturn20dByDate?.get(cur.date);
    const rsVsBenchmark20d =
      benchRet !== undefined ? clamp(ret20dPct - benchRet, -35, 35) : 0;

    samples.push({
      date: cur.date,
      symbol,
      features: [
        atrPct,
        histVol20Pct,
        bbWidthPct,
        ret1dPct,
        ret5dPct,
        ret20dPct,
        distEma20Pct,
        distEma50Pct,
        distEma200Pct,
        rsi14Centered,
        macdHistPct,
        Math.log(clamp(relVol, 0.2, 8)),
        closeLocationCentered,
        upperWickRatio,
        lowerWickRatio,
        obvSign,
        rsVsBenchmark20d,
      ],
      hitUp: maxHigh >= cur.close * (1 + targetFrac) ? 1 : 0,
      hitDown: minLow <= cur.close * (1 - targetFrac) ? 1 : 0,
    });
  }
  return samples;
}

/**
 * Fit L2-regularized Logistic Regression + held-out Platt scaling using strict chronological arrays.
 */
export function fitLogisticWithPlatt(
  trainX: number[][],
  trainY: Array<0 | 1>,
  calX: number[][],
  calY: Array<0 | 1>,
  featureNames: string[] = BMP_FEATURE_NAMES,
  options?: { l2?: number; epochs?: number; lr?: number }
): BmpLogisticModel {
  const n = trainX.length;
  const d = featureNames.length;
  const l2 = options?.l2 ?? 1.5;
  const epochs = options?.epochs ?? 220;
  const lr = options?.lr ?? 0.28;

  const means = new Array<number>(d).fill(0);
  const stds = new Array<number>(d).fill(1);
  for (let i = 0; i < n; i++) {
    const row = trainX[i];
    for (let j = 0; j < d; j++) means[j] += row[j];
  }
  for (let j = 0; j < d; j++) means[j] /= Math.max(1, n);

  for (let i = 0; i < n; i++) {
    const row = trainX[i];
    for (let j = 0; j < d; j++) {
      const diff = row[j] - means[j];
      stds[j] += diff * diff;
    }
  }
  for (let j = 0; j < d; j++) {
    const s = Math.sqrt(stds[j] / Math.max(1, n));
    stds[j] = s > 1e-6 ? s : 1;
  }

  // Standardize training matrix once
  const zX: number[][] = new Array(n);
  let posCount = 0;
  for (let i = 0; i < n; i++) {
    const src = trainX[i];
    const row = new Array<number>(d);
    for (let j = 0; j < d; j++) row[j] = (src[j] - means[j]) / stds[j];
    zX[i] = row;
    posCount += trainY[i];
  }

  const baseRate = clamp(posCount / Math.max(1, n), 0.005, 0.995);
  const weights = new Array<number>(d).fill(0);
  let bias = Math.log(baseRate / (1 - baseRate));

  // Adam optimizer for rapid, smooth convergence on imbalanced binary labels
  const mW = new Array<number>(d).fill(0);
  const vW = new Array<number>(d).fill(0);
  let mB = 0;
  let vB = 0;
  const beta1 = 0.9;
  const beta2 = 0.999;
  const eps = 1e-8;
  const regScale = l2 / Math.max(1, n);

  for (let ep = 1; ep <= epochs; ep++) {
    const gW = new Array<number>(d).fill(0);
    let gB = 0;
    for (let i = 0; i < n; i++) {
      const row = zX[i];
      let logit = bias;
      for (let j = 0; j < d; j++) logit += weights[j] * row[j];
      const err = sigmoid(logit) - trainY[i];
      gB += err;
      for (let j = 0; j < d; j++) gW[j] += err * row[j];
    }
    const invN = 1 / Math.max(1, n);
    gB *= invN;
    const stepLr = lr * (0.5 + 0.5 * Math.cos((Math.PI * ep) / (epochs + 10)));
    const b1c = 1 - Math.pow(beta1, ep);
    const b2c = 1 - Math.pow(beta2, ep);

    mB = beta1 * mB + (1 - beta1) * gB;
    vB = beta2 * vB + (1 - beta2) * gB * gB;
    bias -= stepLr * (mB / b1c) / (Math.sqrt(vB / b2c) + eps);

    for (let j = 0; j < d; j++) {
      const grad = gW[j] * invN + regScale * weights[j];
      mW[j] = beta1 * mW[j] + (1 - beta1) * grad;
      vW[j] = beta2 * vW[j] + (1 - beta2) * grad * grad;
      weights[j] -= stepLr * (mW[j] / b1c) / (Math.sqrt(vW[j] / b2c) + eps);
    }
  }

  // Platt scaling on held-out middle calibration set
  let plattA = 1;
  let plattB = 0;
  if (calX.length >= 50) {
    const calLogits = calX.map((row) => {
      let z = bias;
      for (let j = 0; j < d; j++) z += weights[j] * ((row[j] - means[j]) / stds[j]);
      return z;
    });
    let a = 1.0;
    let b = 0.0;
    for (let ep = 1; ep <= 180; ep++) {
      let gA = 0;
      let gB = 0;
      for (let i = 0; i < calLogits.length; i++) {
        const p = sigmoid(a * calLogits[i] + b);
        const err = p - calY[i];
        gA += err * calLogits[i];
        gB += err;
      }
      gA = gA / calLogits.length + 0.005 * (a - 1);
      gB /= calLogits.length;
      a = clamp(a - 0.12 * gA, 0.2, 3.0);
      b = clamp(b - 0.12 * gB, -4.0, 4.0);
    }
    plattA = Number(a.toFixed(6));
    plattB = Number(b.toFixed(6));
  }

  return {
    featureNames,
    means: means.map((v) => Number(v.toFixed(6))),
    stds: stds.map((v) => Number(v.toFixed(6))),
    weights: weights.map((v) => Number(v.toFixed(6))),
    bias: Number(bias.toFixed(6)),
    plattA,
    plattB,
  };
}

export function scoreLogisticModel(model: BmpLogisticModel, features: number[]): number {
  let logit = model.bias;
  for (let j = 0; j < model.weights.length; j++) {
    const x = features[j] ?? 0;
    logit += model.weights[j] * ((x - model.means[j]) / (model.stds[j] || 1));
  }
  return clamp(sigmoid(model.plattA * logit + model.plattB), 0.005, 0.95);
}

/**
 * Compute exact ROC-AUC via rank-order Mann-Whitney U statistic.
 */
export function computeRocAuc(preds: number[], labels: Array<0 | 1>): number {
  const n = preds.length;
  let pos = 0;
  let neg = 0;
  const pairs = preds.map((p, i) => {
    if (labels[i] === 1) pos++;
    else neg++;
    return { p, y: labels[i] };
  });
  if (pos === 0 || neg === 0) return 0.5;
  pairs.sort((a, b) => a.p - b.p);

  let rankSumPos = 0;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && pairs[j + 1].p === pairs[i].p) j++;
    const avgRank = (i + j + 2) / 2;
    for (let k = i; k <= j; k++) {
      if (pairs[k].y === 1) rankSumPos += avgRank;
    }
    i = j + 1;
  }
  return (rankSumPos - (pos * (pos + 1)) / 2) / (pos * neg);
}

export function evaluateSideMetrics(
  preds: number[],
  labels: Array<0 | 1>
): BmpSideMetrics {
  const n = preds.length;
  if (n === 0) {
    return {
      oosCount: 0,
      baseRatePct: 0,
      brierScore: 0.25,
      baselineBrierScore: 0.25,
      brierSkillScore: 0,
      logLoss: 0.693,
      rocAuc: 0.5,
      meanPredictedPct: 0,
      topDecileHitRatePct: null,
      topDecileLift: null,
      calibrationBins: [],
    };
  }

  let ySum = 0;
  let pSum = 0;
  let brierSum = 0;
  let llSum = 0;
  for (let i = 0; i < n; i++) {
    const p = clamp(preds[i], 1e-6, 1 - 1e-6);
    const y = labels[i];
    ySum += y;
    pSum += p;
    brierSum += (p - y) ** 2;
    llSum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
  }
  const baseRate = ySum / n;
  const brier = brierSum / n;
  const baselineBrier = baseRate * (1 - baseRate);
  const brierSkillScore = baselineBrier > 1e-9 ? 1 - brier / baselineBrier : 0;
  const rocAuc = computeRocAuc(preds, labels);

  const binDefs = [
    { label: '0–5%', min: 0, max: 0.05 },
    { label: '5–10%', min: 0.05, max: 0.1 },
    { label: '10–20%', min: 0.1, max: 0.2 },
    { label: '20–35%', min: 0.2, max: 0.35 },
    { label: '35–50%', min: 0.35, max: 0.5 },
    { label: '50%+', min: 0.5, max: 1.01 },
  ];
  const calibrationBins: BmpCalibrationBin[] = binDefs
    .map((b) => {
      let c = 0;
      let sp = 0;
      let sy = 0;
      for (let i = 0; i < n; i++) {
        if (preds[i] >= b.min && preds[i] < b.max) {
          c++;
          sp += preds[i];
          sy += labels[i];
        }
      }
      return {
        bucketLabel: b.label,
        predictedMeanPct: c > 0 ? Number(((sp / c) * 100).toFixed(2)) : 0,
        actualRatePct: c > 0 ? Number(((sy / c) * 100).toFixed(2)) : 0,
        count: c,
      };
    })
    .filter((b) => b.count > 0);

  // Top-decile lift
  const sorted = preds.map((p, i) => ({ p, y: labels[i] })).sort((a, b) => b.p - a.p);
  const topN = Math.max(10, Math.floor(n * 0.1));
  const topSlice = sorted.slice(0, Math.min(topN, n));
  const topRate = topSlice.reduce((s, r) => s + r.y, 0) / topSlice.length;
  const topDecileLift = baseRate > 1e-6 ? Number((topRate / baseRate).toFixed(2)) : null;

  return {
    oosCount: n,
    baseRatePct: Number((baseRate * 100).toFixed(2)),
    brierScore: Number(brier.toFixed(4)),
    baselineBrierScore: Number(baselineBrier.toFixed(4)),
    brierSkillScore: Number(brierSkillScore.toFixed(4)),
    logLoss: Number((llSum / n).toFixed(4)),
    rocAuc: Number(rocAuc.toFixed(4)),
    meanPredictedPct: Number(((pSum / n) * 100).toFixed(2)),
    topDecileHitRatePct: Number((topRate * 100).toFixed(2)),
    topDecileLift,
    calibrationBins,
  };
}

/**
 * Train a full walk-forward calibrated artifact across horizons [1, 3, 5].
 * Uses strict calendar-date split with purge gaps between Train (60%), Cal (20%), and Test (20%).
 */
export function trainWalkForwardCalibration(
  series: Array<{ symbol: string; candles: CalibratorCandle[] }>,
  options?: { targetPct?: number; horizons?: number[]; step?: number }
): BmpCalibrationArtifact {
  const targetPct = options?.targetPct ?? 10;
  const horizonList = options?.horizons ?? [1, 3, 5];
  const step = options?.step ?? 2;

  // Build equal-weighted cross-sectional 20D benchmark return map (100% leak-free, uses only <= t)
  const retBuckets = new Map<string, number[]>();
  for (const s of series) {
    const c = s.candles;
    for (let i = 20; i < c.length; i++) {
      if (c[i - 20].close > 0 && c[i].close > 0) {
        const r = ((c[i].close - c[i - 20].close) / c[i - 20].close) * 100;
        if (Math.abs(r) <= 60) {
          let arr = retBuckets.get(c[i].date);
          if (!arr) {
            arr = [];
            retBuckets.set(c[i].date, arr);
          }
          arr.push(r);
        }
      }
    }
  }
  const benchmarkReturn20dByDate = new Map<string, number>();
  for (const [dt, vals] of retBuckets.entries()) {
    if (vals.length >= 10) {
      benchmarkReturn20dByDate.set(dt, vals.reduce((a, b) => a + b, 0) / vals.length);
    }
  }

  const horizons: Record<string, BmpHorizonCalibration> = {};
  let refTrainCount = 0;
  let refCalCount = 0;
  let refOosCount = 0;
  let refTotalCount = 0;
  let trainDateRange = '';
  let calDateRange = '';
  let testDateRange = '';
  let symbolsWithSamples = 0;

  for (const h of horizonList) {
    const allSamples: CalibratorSample[] = [];
    const seenSyms = new Set<string>();
    for (const s of series) {
      const symSamples = buildSamplesForSymbol(s.symbol, s.candles, {
        horizonSessions: h,
        targetPct,
        step,
        benchmarkReturn20dByDate,
      });
      if (symSamples.length > 0) {
        seenSyms.add(s.symbol);
        for (const row of symSamples) allSamples.push(row);
      }
    }
    if (seenSyms.size > symbolsWithSamples) symbolsWithSamples = seenSyms.size;

    const uniqueDates = Array.from(new Set(allSamples.map((r) => r.date))).sort();
    const dLen = uniqueDates.length;
    const trainEndIdx = Math.floor(dLen * 0.6);
    const calStartIdx = Math.min(dLen - 1, trainEndIdx + h);
    const calEndIdx = Math.floor(dLen * 0.8);
    const testStartIdx = Math.min(dLen - 1, calEndIdx + h);

    const trainMaxDate = uniqueDates[Math.max(0, trainEndIdx - 1)] ?? '';
    const calMinDate = uniqueDates[calStartIdx] ?? '';
    const calMaxDate = uniqueDates[Math.max(calStartIdx, calEndIdx - 1)] ?? '';
    const testMinDate = uniqueDates[testStartIdx] ?? '';
    const testMaxDate = uniqueDates[dLen - 1] ?? '';

    const trainSet = allSamples.filter((r) => r.date <= trainMaxDate);
    const calSet = allSamples.filter((r) => r.date >= calMinDate && r.date <= calMaxDate);
    const testSet = allSamples.filter((r) => r.date >= testMinDate);

    const trainX = trainSet.map((r) => r.features);
    const calX = calSet.map((r) => r.features);
    const testX = testSet.map((r) => r.features);

    const upside = fitLogisticWithPlatt(
      trainX,
      trainSet.map((r) => r.hitUp),
      calX,
      calSet.map((r) => r.hitUp)
    );
    const downside = fitLogisticWithPlatt(
      trainX,
      trainSet.map((r) => r.hitDown),
      calX,
      calSet.map((r) => r.hitDown)
    );

    const upPreds = testX.map((x) => scoreLogisticModel(upside, x));
    const downPreds = testX.map((x) => scoreLogisticModel(downside, x));
    const upsideMetrics = evaluateSideMetrics(
      upPreds,
      testSet.map((r) => r.hitUp)
    );
    const downsideMetrics = evaluateSideMetrics(
      downPreds,
      testSet.map((r) => r.hitDown)
    );

    horizons[String(h)] = {
      horizonSessions: h,
      targetPct,
      upside,
      downside,
      upsideMetrics,
      downsideMetrics,
    };

    if (h === 3 || refOosCount === 0) {
      refTotalCount = allSamples.length;
      refTrainCount = trainSet.length;
      refCalCount = calSet.length;
      refOosCount = testSet.length;
      trainDateRange = `${uniqueDates[0] ?? '—'} → ${trainMaxDate}`;
      calDateRange = `${calMinDate} → ${calMaxDate}`;
      testDateRange = `${testMinDate} → ${testMaxDate}`;
    }
  }

  const h3 = horizons['3'] ?? Object.values(horizons)[0];
  const validated = Boolean(
    h3 &&
      h3.upsideMetrics.oosCount >= 200 &&
      h3.upsideMetrics.brierScore < h3.upsideMetrics.baselineBrierScore &&
      h3.downsideMetrics.brierScore < h3.downsideMetrics.baselineBrierScore
  );

  const summaryText = h3
    ? `Walk-forward ML calibrated on ${symbolsWithSamples} NSE stocks (${refTotalCount.toLocaleString('en-IN')} samples; ${refOosCount.toLocaleString('en-IN')} unseen OOS). 3D ±${targetPct}% touch: Up Brier ${h3.upsideMetrics.brierScore.toFixed(4)} (AUC ${h3.upsideMetrics.rocAuc.toFixed(3)}, Lift ${h3.upsideMetrics.topDecileLift ?? '—'}×), Down Brier ${h3.downsideMetrics.brierScore.toFixed(4)} (AUC ${h3.downsideMetrics.rocAuc.toFixed(3)}, Lift ${h3.downsideMetrics.topDecileLift ?? '—'}×).`
    : 'Insufficient historical samples for calibration.';

  return {
    version: BMP_CALIBRATOR_VERSION,
    trainedAt: new Date().toISOString(),
    status: validated ? 'VALIDATED' : 'UNVALIDATED',
    targetDefinition: 'INTRADAY_HIGH_LOW_TOUCH',
    symbolsTrained: symbolsWithSamples,
    totalSamples: refTotalCount,
    trainSamples: refTrainCount,
    calSamples: refCalCount,
    oosSamples: refOosCount,
    trainDateRange,
    calDateRange,
    testDateRange,
    horizons,
    summaryText,
  };
}

export function toCalibrationSummary(artifact: BmpCalibrationArtifact): BmpCalibrationSummary {
  const horizons: BmpCalibrationSummary['horizons'] = {};
  for (const [k, v] of Object.entries(artifact.horizons)) {
    horizons[k] = {
      horizonSessions: v.horizonSessions,
      targetPct: v.targetPct,
      upsideMetrics: v.upsideMetrics,
      downsideMetrics: v.downsideMetrics,
    };
  }
  return {
    version: artifact.version,
    trainedAt: artifact.trainedAt,
    status: artifact.status,
    targetDefinition: artifact.targetDefinition,
    symbolsTrained: artifact.symbolsTrained,
    totalSamples: artifact.totalSamples,
    trainSamples: artifact.trainSamples,
    calSamples: artifact.calSamples,
    oosSamples: artifact.oosSamples,
    trainDateRange: artifact.trainDateRange,
    calDateRange: artifact.calDateRange,
    testDateRange: artifact.testDateRange,
    summaryText: artifact.summaryText,
    horizons,
  };
}

export function predictCalibratedTouchProbs(
  artifact: BmpCalibrationArtifact,
  horizonSessions: number,
  features: number[]
): { probPlusPct: number; probMinusPct: number; horizonUsed: number } {
  const keys = Object.keys(artifact.horizons);
  let hModel = artifact.horizons[String(horizonSessions)];
  if (!hModel && keys.length > 0) {
    let bestKey = keys[0];
    let bestDist = Infinity;
    for (const k of keys) {
      const n = Number(k);
      if (!Number.isFinite(n)) continue;
      const dist = Math.abs(n - horizonSessions);
      if (dist < bestDist) {
        bestDist = dist;
        bestKey = k;
      }
    }
    hModel = artifact.horizons[bestKey];
  }
  const pUp = scoreLogisticModel(hModel.upside, features) * 100;
  const pDown = scoreLogisticModel(hModel.downside, features) * 100;
  return {
    probPlusPct: Number(clamp(pUp, 0.5, 95).toFixed(1)),
    probMinusPct: Number(clamp(pDown, 0.5, 95).toFixed(1)),
    horizonUsed: hModel.horizonSessions,
  };
}
