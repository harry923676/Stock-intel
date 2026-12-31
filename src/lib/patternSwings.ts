import type {
  AdjustedOhlcvCandle,
  AnalysisEngineKind,
  PatternScannerConfig,
  PivotPoint,
  QuadraticFitResult,
} from '../types/patterns.ts';
import { calcAtrSeries } from './patternIndicators.ts';

/**
 * Deduplicates, sorts chronologically by date, validates OHLC integrity, and ensures
 * corporate-action-adjusted price consistency (using adjClose ratios or detecting
 * unadjusted abrupt split jumps).
 */
export function sanitizeAndAdjustCandles(rawCandles: AdjustedOhlcvCandle[]): {
  candles: AdjustedOhlcvCandle[];
  corporateActionNotes: string[];
} {
  const byDate = new Map<string, AdjustedOhlcvCandle>();
  for (const c of rawCandles) {
    if (
      !c.date ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0 ||
      c.close <= 0
    ) {
      continue;
    }
    const fixedHigh = Math.max(c.high, c.open, c.close, c.low);
    const fixedLow = Math.min(c.low, c.open, c.close, c.high);
    byDate.set(c.date, {
      ...c,
      high: fixedHigh,
      low: fixedLow,
      volume: Number.isFinite(c.volume) && c.volume >= 0 ? c.volume : 0,
    });
  }

  const sorted = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  const notes: string[] = [];

  // Apply adjClose scaling when provided and materially divergent from raw close (splits/bonuses/dividends),
  // preserving clean OHLC bar geometry.
  let adjusted = sorted.map((c) => {
    if (
      typeof c.adjClose === 'number' &&
      Number.isFinite(c.adjClose) &&
      c.adjClose > 0 &&
      c.close > 0
    ) {
      const ratio = c.adjClose / c.close;
      if (Math.abs(ratio - 1) > 0.002 && ratio > 0.05 && ratio < 20) {
        return {
          ...c,
          rawOpen: c.rawOpen ?? c.open,
          rawHigh: c.rawHigh ?? c.high,
          rawLow: c.rawLow ?? c.low,
          rawClose: c.rawClose ?? c.close,
          open: c.open * ratio,
          high: c.high * ratio,
          low: c.low * ratio,
          close: c.adjClose,
          adjustmentFactor: ratio,
        };
      }
    }
    return { ...c };
  });

  // Secondary corporate-action discontinuity guard:
  // If raw unadjusted series (no adjClose provided) exhibits a classic split/bonus overnight drop >= 45%
  // (e.g. 1:2, 1:5, 1:10 split where open ~ prevClose / ratio) with clean integer-like ratio, backward-adjust.
  const hasAdjClose = sorted.some((c) => typeof c.adjClose === 'number' && c.adjClose > 0);
  if (!hasAdjClose && adjusted.length >= 20) {
    for (let i = 1; i < adjusted.length; i++) {
      const prev = adjusted[i - 1];
      const curr = adjusted[i];
      if (prev.close > 0 && curr.open > 0) {
        const dropRatio = prev.close / curr.open;
        const intChoices = [2, 3, 4, 5, 10];
        const matchedSplit = intChoices.find((k) => Math.abs(dropRatio - k) / k < 0.08);
        const overnightGapPct = Math.abs((curr.open - prev.close) / prev.close) * 100;
        const intradayRangePct = ((curr.high - curr.low) / Math.max(1e-6, curr.open)) * 100;
        // True split: huge overnight ratio matching 2x/3x/4x/5x/10x while intraday action behaves calmly
        if (matchedSplit && overnightGapPct >= 42 && intradayRangePct < 15) {
          notes.push(
            `Detected probable ${matchedSplit}:1 corporate split/bonus on ${curr.date}; backward-adjusted earlier history by 1/${matchedSplit}.`
          );
          for (let j = 0; j < i; j++) {
            adjusted[j] = {
              ...adjusted[j],
              rawOpen: adjusted[j].rawOpen ?? adjusted[j].open,
              rawHigh: adjusted[j].rawHigh ?? adjusted[j].high,
              rawLow: adjusted[j].rawLow ?? adjusted[j].low,
              rawClose: adjusted[j].rawClose ?? adjusted[j].close,
              open: adjusted[j].open / matchedSplit,
              high: adjusted[j].high / matchedSplit,
              low: adjusted[j].low / matchedSplit,
              close: adjusted[j].close / matchedSplit,
              adjustmentFactor: (adjusted[j].adjustmentFactor ?? 1) / matchedSplit,
              corporateActionNote: `Split 1:${matchedSplit} adjusted on ${curr.date}`,
            };
          }
        }
      }
    }
  } else if (hasAdjClose) {
    // Summarize any significant historical adjustment factor transitions
    for (let i = 1; i < adjusted.length; i++) {
      const f0 = adjusted[i - 1].adjustmentFactor ?? 1;
      const f1 = adjusted[i].adjustmentFactor ?? 1;
      if (f0 > 0 && Math.abs(f1 / f0 - 1) > 0.15) {
        notes.push(`Adjusted for corporate action effective around ${adjusted[i].date}.`);
      }
    }
  }

  return { candles: adjusted, corporateActionNotes: notes };
}

/**
 * Non-repainting swing high / swing low detector using:
 * 1. Local extrema (leftBars, rightBars)
 * 2. Percentage minimum swing filter (minSwingPct)
 * 3. Volatility filter (minAtrMultiple * ATR14)
 * 4. ZigZag alternation between significant highs and lows
 *
 * Strictly records `identifiableIndex = i + rightBars` so historical tests never look ahead.
 * Emerging right-edge extrema with < rightBars are optionally returned as provisional pivots.
 */
export function detectSwingPivots(
  candles: AdjustedOhlcvCandle[],
  engine: AnalysisEngineKind,
  config: PatternScannerConfig,
  options?: { includeProvisional?: boolean }
): {
  confirmed: PivotPoint[];
  provisional: PivotPoint[];
  atrSeries: Array<number | null>;
} {
  const n = candles.length;
  const left = Math.max(2, config.pivotLeftBars);
  const right = Math.max(2, config.pivotRightBars);
  const atrSeries = calcAtrSeries(candles, config.atrPeriod);

  if (n < left + right + 2) {
    return { confirmed: [], provisional: [], atrSeries };
  }

  const getHighPrice = (idx: number) => (engine === 'CANDLE' ? candles[idx].high : candles[idx].close);
  const getLowPrice = (idx: number) => (engine === 'CANDLE' ? candles[idx].low : candles[idx].close);

  const rawCandidates: Array<{
    index: number;
    type: 'HIGH' | 'LOW';
    price: number;
    identifiableIndex: number;
    provisional: boolean;
  }> = [];

  for (let i = left; i < n; i++) {
    const rightAvail = n - 1 - i;
    const isProvisional = rightAvail < right;
    if (isProvisional && (!options?.includeProvisional || rightAvail < 1)) {
      continue;
    }
    const effectiveRight = isProvisional ? rightAvail : right;
    const hiVal = getHighPrice(i);
    const loVal = getLowPrice(i);

    let isLocalHigh = true;
    let isLocalLow = true;

    for (let k = i - left; k <= i + effectiveRight; k++) {
      if (k === i) continue;
      if (getHighPrice(k) > hiVal) isLocalHigh = false;
      if (getLowPrice(k) < loVal) isLocalLow = false;
      // Tie break: prefer earlier or stricter left side to prevent flat plateaus duplicating
      if (k < i && getHighPrice(k) === hiVal) isLocalHigh = false;
      if (k < i && getLowPrice(k) === loVal) isLocalLow = false;
      if (!isLocalHigh && !isLocalLow) break;
    }

    const identifiableIndex = Math.min(n - 1, i + effectiveRight);
    if (isLocalHigh) {
      rawCandidates.push({
        index: i,
        type: 'HIGH',
        price: hiVal,
        identifiableIndex,
        provisional: isProvisional,
      });
    }
    if (isLocalLow) {
      rawCandidates.push({
        index: i,
        type: 'LOW',
        price: loVal,
        identifiableIndex,
        provisional: isProvisional,
      });
    }
  }

  // Filter raw extrema into alternating ZigZag significant pivots using % swing + ATR filter
  const confirmed: PivotPoint[] = [];
  const provisional: PivotPoint[] = [];

  const confirmedRaw = rawCandidates.filter((c) => !c.provisional);
  const zigzag: PivotPoint[] = [];

  for (const cand of confirmedRaw) {
    const atr = atrSeries[cand.index] ?? atrSeries[cand.identifiableIndex] ?? 0;
    if (zigzag.length === 0) {
      zigzag.push({
        index: cand.index,
        date: candles[cand.index].date,
        price: cand.price,
        type: cand.type,
        identifiableIndex: cand.identifiableIndex,
        identifiableDate: candles[cand.identifiableIndex].date,
        provisional: false,
        pctSwingFromPrev: 0,
        atrSwingFromPrev: 0,
        engine,
      });
      continue;
    }

    const last = zigzag[zigzag.length - 1];
    if (cand.type === last.type) {
      // Same direction: keep the more extreme pivot
      const moreExtreme =
        (cand.type === 'HIGH' && cand.price > last.price) ||
        (cand.type === 'LOW' && cand.price < last.price);
      if (moreExtreme) {
        const prevOpposite = zigzag.length >= 2 ? zigzag[zigzag.length - 2] : null;
        const pctSwing = prevOpposite
          ? (Math.abs(cand.price - prevOpposite.price) / Math.max(1e-6, prevOpposite.price)) * 100
          : 0;
        const atrSwing = prevOpposite && atr > 0 ? Math.abs(cand.price - prevOpposite.price) / atr : 0;
        zigzag[zigzag.length - 1] = {
          index: cand.index,
          date: candles[cand.index].date,
          price: cand.price,
          type: cand.type,
          identifiableIndex: cand.identifiableIndex,
          identifiableDate: candles[cand.identifiableIndex].date,
          provisional: false,
          pctSwingFromPrev: pctSwing,
          atrSwingFromPrev: atrSwing,
          engine,
        };
      }
      continue;
    }

    // Opposite direction: verify minimum % swing and minimum ATR swing
    const priceDiff = Math.abs(cand.price - last.price);
    const pctSwing = (priceDiff / Math.max(1e-6, last.price)) * 100;
    const atrSwing = atr > 0 ? priceDiff / atr : config.minAtrMultiple;

    if (pctSwing >= config.minSwingPct && atrSwing >= config.minAtrMultiple) {
      zigzag.push({
        index: cand.index,
        date: candles[cand.index].date,
        price: cand.price,
        type: cand.type,
        identifiableIndex: cand.identifiableIndex,
        identifiableDate: candles[cand.identifiableIndex].date,
        provisional: false,
        pctSwingFromPrev: pctSwing,
        atrSwingFromPrev: atrSwing,
        engine,
      });
    }
  }

  confirmed.push(...zigzag);

  if (options?.includeProvisional) {
    const provRaw = rawCandidates.filter((c) => c.provisional);
    const anchor = zigzag[zigzag.length - 1];
    for (const cand of provRaw) {
      const atr = atrSeries[cand.index] ?? atrSeries[n - 1] ?? 0;
      const pctSwing = anchor ? (Math.abs(cand.price - anchor.price) / Math.max(1e-6, anchor.price)) * 100 : 0;
      const atrSwing = anchor && atr > 0 ? Math.abs(cand.price - anchor.price) / atr : 0;
      if (!anchor || (pctSwing >= config.minSwingPct * 0.7 && atrSwing >= config.minAtrMultiple * 0.7)) {
        provisional.push({
          index: cand.index,
          date: candles[cand.index].date,
          price: cand.price,
          type: cand.type,
          identifiableIndex: n - 1,
          identifiableDate: candles[n - 1].date,
          provisional: true,
          pctSwingFromPrev: pctSwing,
          atrSwingFromPrev: atrSwing,
          engine,
        });
      }
    }
  }

  return { confirmed, provisional, atrSeries };
}

/**
 * Simple linear regression slope normalized as % change per bar.
 */
export function computeLinearSlopePct(values: number[]): number {
  const n = values.length;
  if (n < 3) return 0;
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((a, b) => a + b, 0) / n;
  if (meanY <= 0) return 0;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - meanX;
    num += dx * (values[i] - meanY);
    den += dx * dx;
  }
  const slope = den > 0 ? num / den : 0;
  return (slope / meanY) * 100;
}

/**
 * Support / Resistance clustering around nearby price levels within tolerance %.
 */
export function clusterPriceLevels(prices: number[], tolerancePct = 1.5): Array<{
  level: number;
  touches: number;
}> {
  if (prices.length === 0) return [];
  const sorted = [...prices].sort((a, b) => a - b);
  const clusters: Array<{ sum: number; count: number; anchor: number }> = [];
  for (const p of sorted) {
    const hit = clusters.find(
      (c) => (Math.abs(p - c.anchor) / Math.max(1e-6, c.anchor)) * 100 <= tolerancePct
    );
    if (hit) {
      hit.sum += p;
      hit.count += 1;
    } else {
      clusters.push({ sum: p, count: 1, anchor: p });
    }
  }
  return clusters
    .map((c) => ({ level: c.sum / c.count, touches: c.count }))
    .sort((a, b) => b.touches - a.touches);
}

/**
 * Fits a quadratic U-curve y = a*x^2 + b*x + c over normalized x in [0, 1] and normalized y in [0, 1],
 * compares against a sharp piecewise V-shape fit, verifies bottom dwell in the lowest 15% zone,
 * declining left leg, and recovering right leg.
 */
export function fitCupQuadraticCurve(
  candles: AdjustedOhlcvCandle[],
  startIdx: number,
  endIdx: number,
  engine: AnalysisEngineKind,
  config: PatternScannerConfig
): QuadraticFitResult {
  const emptyFail = (reason: string): QuadraticFitResult => ({
    a: 0,
    b: 0,
    c: 0,
    rSquared: 0,
    vShapeRSquared: 0,
    vFitAdvantage: 0,
    estimatedMinNormalizedX: 0.5,
    bottomDwellPct: 0,
    hasDecliningLeftLeg: false,
    hasRecoveringRightLeg: false,
    isValidRoundedCurve: false,
    rejectionReason: reason,
    curvePoints: [],
  });

  const len = endIdx - startIdx + 1;
  if (len < 12 || startIdx < 0 || endIdx >= candles.length) {
    return emptyFail('Insufficient candles for curve fitting');
  }

  const series = candles.slice(startIdx, endIdx + 1).map((c) =>
    engine === 'CANDLE' ? (c.high + c.low + c.close * 2) / 4 : c.close
  );
  const rawPriceMin = Math.min(...series);
  const rawPriceMax = Math.max(...series);
  const span = rawPriceMax - rawPriceMin;
  if (span <= 1e-6) {
    return emptyFail('Flat price range');
  }

  // Normalized coordinates: x in [0, 1], y in [0, 1]
  const xs = series.map((_, i) => i / (len - 1));
  const ys = series.map((p) => (p - rawPriceMin) / span);

  // Build 3x3 normal equations for quadratic least squares: a*x^2 + b*x + c = y
  let s0 = len;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  let s4 = 0;
  let sy0 = 0;
  let sy1 = 0;
  let sy2 = 0;

  for (let i = 0; i < len; i++) {
    const x = xs[i];
    const x2 = x * x;
    const y = ys[i];
    s1 += x;
    s2 += x2;
    s3 += x2 * x;
    s4 += x2 * x2;
    sy0 += y;
    sy1 += x * y;
    sy2 += x2 * y;
  }

  // Gaussian elimination on 3x3 system:
  // [s4 s3 s2 | sy2]  for a
  // [s3 s2 s1 | sy1]  for b
  // [s2 s1 s0 | sy0]  for c
  const mat = [
    [s4, s3, s2, sy2],
    [s3, s2, s1, sy1],
    [s2, s1, s0, sy0],
  ];

  for (let col = 0; col < 3; col++) {
    let pivotRow = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(mat[r][col]) > Math.abs(mat[pivotRow][col])) pivotRow = r;
    }
    if (Math.abs(mat[pivotRow][col]) < 1e-12) {
      return emptyFail('Singular matrix during quadratic curve fit');
    }
    [mat[col], mat[pivotRow]] = [mat[pivotRow], mat[col]];
    const div = mat[col][col];
    for (let c = col; c < 4; c++) mat[col][c] /= div;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const factor = mat[r][col];
      for (let c = col; c < 4; c++) mat[r][c] -= factor * mat[col][c];
    }
  }

  const a = mat[0][3];
  const b = mat[1][3];
  const c = mat[2][3];

  const yMean = sy0 / len;
  let ssTot = 0;
  let ssResQuad = 0;
  for (let i = 0; i < len; i++) {
    const x = xs[i];
    const pred = a * x * x + b * x + c;
    ssTot += (ys[i] - yMean) ** 2;
    ssResQuad += (ys[i] - pred) ** 2;
  }
  const rSquared = ssTot > 1e-9 ? Math.max(0, 1 - ssResQuad / ssTot) : 0;

  // Piecewise V-shape comparison (using actual minimum index as apex of V)
  let minIdxLocal = 0;
  for (let i = 1; i < len; i++) {
    if (ys[i] < ys[minIdxLocal]) minIdxLocal = i;
  }
  const xMin = xs[minIdxLocal];
  const yStartV = ys[0];
  const yMidV = ys[minIdxLocal];
  const yEndV = ys[len - 1];

  let ssResV = 0;
  for (let i = 0; i < len; i++) {
    const x = xs[i];
    let vPred: number;
    if (i <= minIdxLocal) {
      vPred = xMin > 1e-6 ? yStartV + ((yMidV - yStartV) * x) / xMin : yMidV;
    } else {
      const denom = 1 - xMin;
      vPred = denom > 1e-6 ? yMidV + ((yEndV - yMidV) * (x - xMin)) / denom : yEndV;
    }
    ssResV += (ys[i] - vPred) ** 2;
  }
  const vShapeRSquared = ssTot > 1e-9 ? Math.max(0, 1 - ssResV / ssTot) : 0;
  const vFitAdvantage = vShapeRSquared - rSquared;

  // Estimated vertex normalized position: -b / (2a)
  const estMinX = a > 1e-6 ? -b / (2 * a) : 0.5;
  const minInCentral60 = estMinX >= 0.2 && estMinX <= 0.8;

  // Bottom dwell: lowest 15% of Cup vertical price range
  const bottomZoneThreshold = config.cupBottomZonePct / 100;
  const bottomCount = ys.filter((y) => y <= bottomZoneThreshold).length;
  const bottomDwellPct = (bottomCount / len) * 100;

  // Verify declining left leg & recovering right leg
  const leftSplit = Math.max(3, Math.floor(len * 0.4));
  const rightSplit = Math.min(len - 4, Math.floor(len * 0.6));
  const leftLegSlope = computeLinearSlopePct(series.slice(0, leftSplit));
  const rightLegSlope = computeLinearSlopePct(series.slice(rightSplit));
  const hasDecliningLeftLeg = leftLegSlope < -0.02;
  const hasRecoveringRightLeg = rightLegSlope > 0.02;

  // Determine rounded U-shape validity
  // Sharp V rejection: reject if V-shape fits materially better than rounded parabola
  // (e.g. V R^2 exceeds quadratic R^2 by >= 0.06, or bottom dwell < required %)
  let rejectionReason: string | null = null;
  if (a <= 0.5) {
    rejectionReason = 'Negative or flat quadratic curvature (not U-shaped)';
  } else if (rSquared < config.cupMinRSquared) {
    rejectionReason = `Quadratic R² (${rSquared.toFixed(2)}) below minimum (${config.cupMinRSquared.toFixed(2)})`;
  } else if (!minInCentral60) {
    rejectionReason = `Curve minimum at ${(estMinX * 100).toFixed(0)}% outside central 60%`;
  } else if (bottomDwellPct < config.cupMinBottomDwellPct) {
    rejectionReason = `Bottom dwell (${bottomDwellPct.toFixed(1)}%) below ${config.cupMinBottomDwellPct}% minimum (V-bottom risk)`;
  } else if (!hasDecliningLeftLeg || !hasRecoveringRightLeg) {
    rejectionReason = 'Missing both declining left leg and recovering right leg';
  } else if (vFitAdvantage >= 0.06 && bottomDwellPct < 18) {
    rejectionReason = `Sharp V-shaped recovery fits materially better (V R² ${vShapeRSquared.toFixed(2)} vs U R² ${rSquared.toFixed(2)})`;
  }

  const curvePoints = series.map((_, i) => {
    const x = xs[i];
    const normPred = a * x * x + b * x + c;
    const fittedPrice = rawPriceMin + normPred * span;
    return {
      index: startIdx + i,
      date: candles[startIdx + i].date,
      fittedPrice,
    };
  });

  return {
    a,
    b,
    c,
    rSquared,
    vShapeRSquared,
    vFitAdvantage,
    estimatedMinNormalizedX: estMinX,
    bottomDwellPct,
    hasDecliningLeftLeg,
    hasRecoveringRightLeg,
    isValidRoundedCurve: rejectionReason === null,
    rejectionReason,
    curvePoints,
  };
}
