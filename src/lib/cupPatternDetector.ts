import { computeLinearSlopePct, fitCupQuadraticCurve } from './patternSwings.ts';
import type {
  AdjustedOhlcvCandle,
  AnalysisEngineKind,
  CupDepthClass,
  CupMetrics,
  CupRecoveryClass,
  CupStage,
  HandleMetrics,
  HandleStage,
  PatternLabel,
  PatternScannerConfig,
  PivotPoint,
} from '../types/patterns.ts';

export interface CupEngineDetection {
  engine: AnalysisEngineKind;
  patternLabel: PatternLabel;
  metrics: CupMetrics;
  detectionDate: string;
}

export function classifyCupDepth(depthPct: number): CupDepthClass {
  if (depthPct < 8) return 'Shallow structure';
  if (depthPct <= 12) return 'Shallow Cup';
  if (depthPct <= 33) return 'Standard Cup';
  if (depthPct <= 50) return 'Deep Cup';
  return 'High-risk or unusual structure';
}

export function classifyCupRecovery(recoveryPct: number): CupRecoveryClass {
  if (recoveryPct < 40) return 'Early recovery';
  if (recoveryPct < 60) return 'Developing Cup';
  if (recoveryPct < 80) return 'Strong recovery';
  if (recoveryPct < 90) return 'Advanced formation';
  if (recoveryPct < 97) return 'Near completion';
  if (recoveryPct <= 103) return 'Right rim zone';
  return 'Breakout zone';
}

function emptyHandle(): HandleMetrics {
  return {
    detected: false,
    stage: 'None',
    handleStartDate: null,
    handleStartIndex: null,
    handleEndDate: null,
    handleEndIndex: null,
    handleHigh: null,
    handleLow: null,
    handleDepthPct: null,
    handleDurationBars: null,
    handleResistance: null,
    handleSupport: null,
    decliningVolume: false,
    volumeRatio: null,
    sidewaysOrDownDrift: false,
    excessiveVolatility: false,
    upperHalfOfCup: false,
    underOneThirdCupDepth: false,
    breakoutTriggerPrice: null,
    distanceToBreakoutPct: null,
    theoreticalTarget: null,
    invalidationLevel: null,
    upperTrendlineSlope: null,
    lowerTrendlineSlope: null,
  };
}

/**
 * Independently evaluates whether a right-side Handle formed after recovery into the rim zone.
 * A standalone Cup does NOT require a handle.
 */
function detectRightSideHandle(
  candles: AdjustedOhlcvCandle[],
  cupBottomPrice: number,
  leftRimPrice: number,
  cupDepthPct: number,
  rightRimIdx: number,
  engine: AnalysisEngineKind,
  config: PatternScannerConfig
): HandleMetrics {
  const n = candles.length;
  const cupHeight = Math.max(1e-6, leftRimPrice - cupBottomPrice);
  const rimMidpoint = cupBottomPrice + cupHeight * 0.5;
  const getHigh = (i: number) => (engine === 'CANDLE' ? candles[i].high : candles[i].close);
  const getLow = (i: number) => (engine === 'CANDLE' ? candles[i].low : candles[i].close);

  const barsAfterRightRim = n - 1 - rightRimIdx;
  if (barsAfterRightRim < config.handleMinBars) {
    return {
      ...emptyHandle(),
      stage: 'Cup completed, awaiting handle',
    };
  }

  // Handle window runs from rightRimIdx up to latest bar or breakout bar (max handleMaxBars + buffer)
  const searchEnd = Math.min(n - 1, rightRimIdx + config.handleMaxBars + 15);
  let handleHigh = getHigh(rightRimIdx);
  let handleHighIdx = rightRimIdx;
  for (let k = rightRimIdx; k <= Math.min(rightRimIdx + 6, searchEnd); k++) {
    if (getHigh(k) > handleHigh) {
      handleHigh = getHigh(k);
      handleHighIdx = k;
    }
  }

  // Check rim proximity
  if (handleHigh < cupBottomPrice + cupHeight * 0.85) {
    return emptyHandle();
  }

  // Identify consolidation trough and possible handle end / breakout
  let handleLow = Infinity;
  let handleLowIdx = handleHighIdx;
  let handleBreakoutIdx: number | null = null;
  let handleVolumeConfirmed = false;
  let failedHandleBreakout = false;

  const consolidationEnd = Math.min(n - 1, handleHighIdx + config.handleMaxBars);
  // First pass: find handle bottom before any breakout above handleHigh + buffer
  for (let k = handleHighIdx + 1; k <= consolidationEnd; k++) {
    const trigger = handleHigh * (1 + config.cupBreakoutBufferPct / 100);
    if (k - handleHighIdx >= config.handleMinBars && candles[k].close >= trigger) {
      handleBreakoutIdx = k;
      const prev20 = candles.slice(Math.max(0, k - 20), k);
      const avg20 =
        prev20.length > 0 ? prev20.reduce((a, b) => a + b.volume, 0) / prev20.length : 0;
      if (avg20 > 0 && candles[k].volume >= avg20 * config.cupVolumeConfirmMultiplier) {
        handleVolumeConfirmed = true;
      }
      break;
    }
    if (getLow(k) < handleLow) {
      handleLow = getLow(k);
      handleLowIdx = k;
    }
  }

  const endIdx = handleBreakoutIdx !== null ? handleBreakoutIdx - 1 : Math.min(n - 1, consolidationEnd);
  const durationBars = endIdx - handleHighIdx;
  if (durationBars < config.handleMinBars || !Number.isFinite(handleLow)) {
    return {
      ...emptyHandle(),
      stage: 'Cup completed, awaiting handle',
    };
  }

  // Post-breakout failure check if handle broke out earlier
  if (handleBreakoutIdx !== null) {
    for (let k = handleBreakoutIdx + 1; k < n && k - handleBreakoutIdx <= config.cupFailureMonitorBars; k++) {
      if (candles[k].close < handleHigh * (1 - config.cupFailureBufferPct / 100)) {
        failedHandleBreakout = true;
        break;
      }
    }
  }

  const handleDepthPct = handleHigh > 0 ? ((handleHigh - handleLow) / handleHigh) * 100 : 0;
  if (
    handleDepthPct < config.handleMinDepthPct ||
    handleDepthPct > config.handleMaxDepthPct
  ) {
    return emptyHandle();
  }

  const upperHalfOfCup = handleLow >= rimMidpoint;
  if (!upperHalfOfCup) {
    return emptyHandle();
  }

  const underOneThirdCupDepth = handleDepthPct <= cupDepthPct / 3;

  // Volume behavior during handle vs prior 20 sessions before handle
  const preHandleVol = candles.slice(Math.max(0, handleHighIdx - 20), handleHighIdx);
  const inHandleVol = candles.slice(handleHighIdx + 1, endIdx + 1);
  const avgPre =
    preHandleVol.length > 0
      ? preHandleVol.reduce((a, b) => a + b.volume, 0) / preHandleVol.length
      : 0;
  const avgIn =
    inHandleVol.length > 0
      ? inHandleVol.reduce((a, b) => a + b.volume, 0) / inHandleVol.length
      : 0;
  const decliningVolume = avgPre > 0 && avgIn <= avgPre * 0.92;
  const volumeRatio = avgPre > 0 ? candles[n - 1].volume / avgPre : null;

  const handleCloses = candles.slice(handleHighIdx, endIdx + 1).map((c) => c.close);
  const upperTrendlineSlope = computeLinearSlopePct(
    candles.slice(handleHighIdx, endIdx + 1).map((c) => getHigh(candles.indexOf(c) >= 0 ? candles.indexOf(c) : handleHighIdx))
  );
  const lowerTrendlineSlope = computeLinearSlopePct(
    candles.slice(handleHighIdx, endIdx + 1).map((c) => getLow(candles.indexOf(c) >= 0 ? candles.indexOf(c) : handleHighIdx))
  );
  const overallSlope = computeLinearSlopePct(handleCloses);
  const sidewaysOrDownDrift = overallSlope <= 0.15 && overallSlope >= -1.4;

  // Volatility check during handle
  const avgBarRangePct =
    candles
      .slice(handleHighIdx, endIdx + 1)
      .reduce((a, c) => a + ((c.high - c.low) / Math.max(1e-6, c.close)) * 100, 0) /
    Math.max(1, endIdx - handleHighIdx + 1);
  const excessiveVolatility = avgBarRangePct > 6.5;

  if (excessiveVolatility) {
    return emptyHandle();
  }

  const handleResistance = handleHigh;
  const breakoutTriggerPrice = handleResistance * (1 + config.cupBreakoutBufferPct / 100);
  const latestPrice = candles[n - 1].close;
  const distanceToBreakoutPct =
    latestPrice > 0 ? ((breakoutTriggerPrice - latestPrice) / latestPrice) * 100 : 0;
  const theoreticalTarget = handleResistance + cupHeight;
  const invalidationLevel = handleLow * (1 - config.cupFailureBufferPct / 100);

  // Also check late breakout right on latest bar
  if (handleBreakoutIdx === null && latestPrice >= breakoutTriggerPrice) {
    handleBreakoutIdx = n - 1;
    if (avgPre > 0 && candles[n - 1].volume >= avgPre * config.cupVolumeConfirmMultiplier) {
      handleVolumeConfirmed = true;
    }
  }

  let stage: HandleStage;
  if (failedHandleBreakout) {
    stage = 'Failed handle breakout';
  } else if (handleBreakoutIdx !== null && handleVolumeConfirmed) {
    stage = 'Handle breakout with strong volume';
  } else if (handleBreakoutIdx !== null) {
    stage = 'Handle breakout confirmed';
  } else if (distanceToBreakoutPct >= -0.3 && distanceToBreakoutPct <= 3.0) {
    stage = 'Handle breakout approaching';
  } else if (handleLowIdx < endIdx && candles[n - 1].close > handleLow * 1.01) {
    stage = 'Handle completed';
  } else {
    stage = 'Handle forming';
  }

  return {
    detected: true,
    stage,
    handleStartDate: candles[handleHighIdx].date,
    handleStartIndex: handleHighIdx,
    handleEndDate: candles[endIdx].date,
    handleEndIndex: endIdx,
    handleHigh,
    handleLow,
    handleDepthPct,
    handleDurationBars: durationBars,
    handleResistance,
    handleSupport: handleLow,
    decliningVolume,
    volumeRatio,
    sidewaysOrDownDrift,
    excessiveVolatility,
    upperHalfOfCup,
    underOneThirdCupDepth,
    breakoutTriggerPrice,
    distanceToBreakoutPct,
    theoreticalTarget,
    invalidationLevel,
    upperTrendlineSlope,
    lowerTrendlineSlope,
  };
}

/**
 * Evaluates Cup Formation & Cup and Handle patterns independently for Engine A (CANDLE) or Engine B (CLOSE).
 */
export function detectCupPattern(
  candles: AdjustedOhlcvCandle[],
  confirmedPivots: PivotPoint[],
  provisionalPivots: PivotPoint[],
  engine: AnalysisEngineKind,
  config: PatternScannerConfig
): CupEngineDetection | null {
  const n = candles.length;
  if (n < config.cupMinDurationBars + 10) return null;

  const getHigh = (i: number) => (engine === 'CANDLE' ? candles[i].high : candles[i].close);
  const getLow = (i: number) => (engine === 'CANDLE' ? candles[i].low : candles[i].close);
  const lastCandle = candles[n - 1];
  const latestPrice = lastCandle.close;

  const confirmedHighs = confirmedPivots
    .filter((p) => p.type === 'HIGH')
    .sort((a, b) => a.index - b.index);

  // Also ensure major local peaks in the last ~520 bars are considered left rims even if ATR filter pruned minor waves
  const scanStartIdx = Math.max(0, n - config.cupMaxDurationBars - 40);
  const leftRimCandidates = confirmedHighs.filter(
    (h) => h.index >= scanStartIdx && n - 1 - h.index >= config.cupMinDurationBars
  );

  let bestDetection: CupEngineDetection | null = null;
  let bestScore = -Infinity;

  for (let i = leftRimCandidates.length - 1; i >= 0; i--) {
    const leftRim = leftRimCandidates[i];

    // Prevent another higher peak immediately crushing the cup shape inside the early right-side unless it IS the right rim
    const maxWindowEnd = Math.min(n - 1, leftRim.index + config.cupMaxDurationBars);

    // Search cup bottom inside [leftRim + 6, maxWindowEnd - 5]
    let cupBottomIdx = -1;
    let cupBottomPrice = Infinity;
    for (let k = leftRim.index + 5; k <= maxWindowEnd - 4; k++) {
      const lp = getLow(k);
      if (lp < cupBottomPrice) {
        cupBottomPrice = lp;
        cupBottomIdx = k;
      }
    }
    if (cupBottomIdx < 0 || cupBottomPrice >= leftRim.price) continue;

    const cupDepthPct = ((leftRim.price - cupBottomPrice) / leftRim.price) * 100;
    if (cupDepthPct < config.cupMinDepthPct || cupDepthPct > config.cupMaxDepthPct) {
      continue;
    }

    // Determine right-rim or active right-side endpoint
    // Check if there is a major high near left rim price (within maxRimDiffPct) before any breakout
    let rightRimIdx = maxWindowEnd;
    let rightRimPrice = getHigh(maxWindowEnd);
    let rightRimProvisional = true;

    const potentialRightRims = [
      ...confirmedPivots.filter((p) => p.type === 'HIGH'),
      ...provisionalPivots.filter((p) => p.type === 'HIGH'),
    ].filter(
      (h) =>
        h.index > cupBottomIdx + 5 &&
        h.index <= maxWindowEnd &&
        h.index - leftRim.index >= config.cupMinDurationBars
    );

    // Prefer first significant high reaching >= 90% recovery of left rim depth without already breaking out above leftRim trigger
    const preBreakCap = leftRim.price * (1 + config.cupBreakoutBufferPct / 100);
    const matchRight = potentialRightRims.find((h) => {
      const rec = ((h.price - cupBottomPrice) / Math.max(1e-6, leftRim.price - cupBottomPrice)) * 100;
      const diff = (Math.abs(leftRim.price - h.price) / ((leftRim.price + h.price) / 2)) * 100;
      return rec >= 90 && diff <= config.cupMaxRimDiffPct + 2.0 && h.price <= preBreakCap;
    });

    if (matchRight) {
      rightRimIdx = matchRight.index;
      rightRimPrice = matchRight.price;
      rightRimProvisional = matchRight.provisional;
    } else {
      // Check if recovery leg already reached leftRim resistance zone and broke out cleanly without a 5-bar pullback pivot
      const rimReachThreshold = cupBottomPrice + (leftRim.price - cupBottomPrice) * 0.95;
      let firstRimTouchIdx = -1;
      for (let k = cupBottomIdx + 1; k < n; k++) {
        if (
          candles[k].close >= rimReachThreshold &&
          k - leftRim.index >= config.cupMinDurationBars
        ) {
          firstRimTouchIdx = k;
          break;
        }
      }

      if (firstRimTouchIdx !== -1 && candles[firstRimTouchIdx].close <= leftRim.price * 1.015) {
        rightRimIdx = firstRimTouchIdx;
        rightRimPrice = Math.min(getHigh(firstRimTouchIdx), leftRim.price * 1.002);
        rightRimProvisional = n - 1 - firstRimTouchIdx < config.pivotRightBars;
      } else {
        // Developing cup ending at latest candle or highest point of recovery leg
        let bestRecIdx = n - 1;
        let bestRecPrice = candles[n - 1].close;
        for (let k = cupBottomIdx + 1; k < n; k++) {
          if (candles[k].close > bestRecPrice) {
            bestRecPrice = candles[k].close;
            bestRecIdx = k;
          }
        }
        if (
          bestRecIdx < n - 1 &&
          ((bestRecPrice - cupBottomPrice) / Math.max(1e-6, leftRim.price - cupBottomPrice)) * 100 >= 85
        ) {
          rightRimIdx = bestRecIdx;
          rightRimPrice = Math.min(getHigh(bestRecIdx), leftRim.price * 1.005);
          rightRimProvisional = n - 1 - bestRecIdx < config.pivotRightBars;
        } else {
          rightRimIdx = n - 1;
          rightRimPrice = latestPrice;
          rightRimProvisional = true;
        }
      }
    }

    const cupDurationBars = rightRimIdx - leftRim.index;
    if (
      cupDurationBars < config.cupMinDurationBars ||
      cupDurationBars > config.cupMaxDurationBars
    ) {
      continue;
    }

    // Ensure no candle inside the middle 75% of the cup rallies decisively above LeftRim + 2.5% (would break U-shape)
    let blownOutInside = false;
    const midEndCheck = Math.max(leftRim.index + 2, rightRimIdx - 2);
    for (let k = leftRim.index + 2; k <= midEndCheck; k++) {
      if (candles[k].close > leftRim.price * 1.03) {
        blownOutInside = true;
        break;
      }
    }
    if (blownOutInside) continue;

    // Fit quadratic U-shape curve from leftRim.index to rightRimIdx
    const roundedness = fitCupQuadraticCurve(
      candles,
      leftRim.index,
      rightRimIdx,
      engine,
      config
    );
    if (!roundedness.isValidRoundedCurve) {
      continue;
    }

    const cupHeight = leftRim.price - cupBottomPrice;
    const currentRecoveryPct =
      cupHeight > 0 ? ((latestPrice - cupBottomPrice) / cupHeight) * 100 : 0;
    const rimRecoveryPct =
      cupHeight > 0 ? ((rightRimPrice - cupBottomPrice) / cupHeight) * 100 : 0;

    // Require at least 40% recovery for developing cups or skip dead bottoms
    if (rimRecoveryPct < 40 || currentRecoveryPct < 25) continue;

    const rimMean = (leftRim.price + rightRimPrice) / 2;
    const rimDiffPct = rimMean > 0 ? (Math.abs(leftRim.price - rightRimPrice) / rimMean) * 100 : 0;

    // If Cup has reached rim zone, verify rim symmetry <= maxRimDiffPct
    if (rimRecoveryPct >= 95 && rimDiffPct > config.cupMaxRimDiffPct) {
      continue;
    }

    // Volume behavior inside Cup
    const thirdLen = Math.max(4, Math.floor(cupDurationBars / 3));
    const leftVolAvg =
      candles.slice(leftRim.index, leftRim.index + thirdLen).reduce((a, c) => a + c.volume, 0) /
      thirdLen;
    const midVolStart = Math.max(leftRim.index, cupBottomIdx - Math.floor(thirdLen / 2));
    const midVolSlice = candles.slice(midVolStart, Math.min(n, midVolStart + thirdLen));
    const bottomVolAvg =
      midVolSlice.length > 0
        ? midVolSlice.reduce((a, c) => a + c.volume, 0) / midVolSlice.length
        : leftVolAvg;
    const rightVolSlice = candles.slice(Math.max(cupBottomIdx, rightRimIdx - thirdLen), rightRimIdx + 1);
    const rightVolAvg =
      rightVolSlice.length > 0
        ? rightVolSlice.reduce((a, c) => a + c.volume, 0) / rightVolSlice.length
        : bottomVolAvg;

    const volumeDryUpAtBottom = leftVolAvg > 0 && bottomVolAvg < leftVolAvg * 0.92;
    const volumeAccumulationOnRecovery = bottomVolAvg > 0 && rightVolAvg > bottomVolAvg * 1.05;

    // Check independent Handle only when cup recovered >= 88% to rim zone
    const handle =
      rimRecoveryPct >= 88
        ? detectRightSideHandle(
            candles,
            cupBottomPrice,
            leftRim.price,
            cupDepthPct,
            rightRimIdx,
            engine,
            config
          )
        : emptyHandle();

    // Breakout & Invalidation logic
    const cupResistance =
      rimRecoveryPct >= 95 ? Math.max(leftRim.price, rightRimPrice) : leftRim.price;
    const effectiveBreakoutLevel =
      handle.detected && handle.handleResistance ? handle.handleResistance : cupResistance;
    const breakoutTriggerPrice =
      effectiveBreakoutLevel * (1 + config.cupBreakoutBufferPct / 100);

    let breakoutConfirmed = false;
    let breakoutConfirmIdx: number | null = null;
    let volumeConfirmedBreakout = false;
    let failedBreakout = false;
    let retestingResistance = false;
    let invalidatedSetup = false;

    const scanBreakStart = handle.detected && handle.handleEndIndex ? handle.handleStartIndex! + config.handleMinBars : rightRimIdx;
    for (let k = Math.max(rightRimIdx, scanBreakStart); k < n; k++) {
      const bar = candles[k];
      if (!breakoutConfirmed) {
        // Strictly completed daily close >= breakoutTriggerPrice (never wick-only!)
        if (bar.close >= breakoutTriggerPrice && k > leftRim.index + config.cupMinDurationBars - 1) {
          breakoutConfirmed = true;
          breakoutConfirmIdx = k;
          const prev20 = candles.slice(Math.max(0, k - 20), k);
          const avg20 =
            prev20.length > 0 ? prev20.reduce((a, b) => a + b.volume, 0) / prev20.length : 0;
          if (avg20 > 0 && bar.volume >= avg20 * config.cupVolumeConfirmMultiplier) {
            volumeConfirmedBreakout = true;
          }
        } else if (bar.close < cupBottomPrice * (1 - config.cupFailureBufferPct / 100)) {
          invalidatedSetup = true;
        }
      } else if (breakoutConfirmIdx !== null) {
        const barsSince = k - breakoutConfirmIdx;
        if (
          (barsSince <= config.cupFailureMonitorBars &&
            bar.close <= effectiveBreakoutLevel * (1 - config.cupFailureBufferPct / 100)) ||
          bar.close < effectiveBreakoutLevel * 0.96
        ) {
          failedBreakout = true;
        } else if (failedBreakout && bar.close >= breakoutTriggerPrice) {
          failedBreakout = false;
        }
      }
    }

    if (handle.stage === 'Failed handle breakout') {
      failedBreakout = true;
    }

    if (invalidatedSetup) continue;
    // Keep active breakouts within last 30 trading sessions (approx 6 weeks)
    if (breakoutConfirmIdx !== null && n - 1 - breakoutConfirmIdx > 30) continue;

    if (breakoutConfirmed && !failedBreakout) {
      const distFromResPct =
        ((latestPrice - effectiveBreakoutLevel) / Math.max(1e-6, effectiveBreakoutLevel)) * 100;
      if (
        breakoutConfirmIdx !== null &&
        n - 1 > breakoutConfirmIdx &&
        distFromResPct >= -0.3 &&
        distFromResPct <= 1.8
      ) {
        retestingResistance = true;
      }
    }

    const distanceToBreakoutPct =
      latestPrice > 0 ? ((breakoutTriggerPrice - latestPrice) / latestPrice) * 100 : 0;
    const theoreticalUpsideTarget = effectiveBreakoutLevel + cupHeight;
    const potentialUpsidePct =
      latestPrice > 0 ? ((theoreticalUpsideTarget - latestPrice) / latestPrice) * 100 : 0;
    const invalidationPrice = handle.detected && handle.invalidationLevel
      ? handle.invalidationLevel
      : (cupBottomPrice + cupHeight * 0.45);

    // Stage & Pattern Label classification (breakout confirmation strictly takes priority!)
    let stage: CupStage;
    let patternLabel: PatternLabel;

    if (failedBreakout || handle.stage === 'Failed handle breakout') {
      stage = 'STAGE 9 — Failed Breakout';
      patternLabel = 'Failed Cup breakout';
    } else if (breakoutConfirmed && retestingResistance) {
      stage = 'STAGE 8 — Breakout Retest';
      patternLabel = handle.detected ? 'Cup and Handle breakout' : 'Confirmed Cup breakout';
    } else if (
      (breakoutConfirmed && volumeConfirmedBreakout) ||
      handle.stage === 'Handle breakout with strong volume'
    ) {
      stage = 'STAGE 7 — Volume Confirmed Breakout';
      patternLabel = handle.detected ? 'Cup and Handle breakout' : 'Confirmed Cup breakout';
    } else if (breakoutConfirmed || handle.stage === 'Handle breakout confirmed') {
      stage = 'STAGE 6 — Breakout Confirmed';
      patternLabel = handle.detected ? 'Cup and Handle breakout' : 'Confirmed Cup breakout';
    } else if (handle.detected) {
      stage = 'STAGE 5 — Cup Completed';
      patternLabel = 'Cup and Handle Formation';
    } else if (currentRecoveryPct >= 97 && rimDiffPct <= config.cupMaxRimDiffPct) {
      stage = 'STAGE 5 — Cup Completed';
      patternLabel =
        distanceToBreakoutPct <= 3.0 ? 'Cup approaching resistance' : 'Cup Formation';
    } else if (currentRecoveryPct >= 90) {
      stage = 'STAGE 4 — Near Completion';
      patternLabel =
        distanceToBreakoutPct <= 5.0 ? 'Cup approaching resistance' : 'Cup Formation';
    } else if (currentRecoveryPct >= 80) {
      stage = 'STAGE 3 — Advanced Cup Formation';
      patternLabel =
        distanceToBreakoutPct <= 5.0 ? 'Cup approaching resistance' : 'Cup Formation';
    } else if (currentRecoveryPct >= 40) {
      stage = 'STAGE 2 — Developing Cup';
      patternLabel = 'Cup under formation';
    } else {
      stage = 'STAGE 1 — Early Cup Formation';
      patternLabel = 'Cup under formation';
    }

    const metrics: CupMetrics = {
      leftRimPrice: leftRim.price,
      leftRimDate: leftRim.date,
      leftRimIndex: leftRim.index,
      leftRimIdentifiableDate: leftRim.identifiableDate,
      cupBottomPrice,
      cupBottomDate: candles[cupBottomIdx].date,
      cupBottomIndex: cupBottomIdx,
      rightRimPrice,
      rightRimDate: candles[rightRimIdx].date,
      rightRimIndex: rightRimIdx,
      rightRimProvisional,
      cupDepthPct,
      depthClass: classifyCupDepth(cupDepthPct),
      cupRecoveryPct: currentRecoveryPct,
      recoveryClass: classifyCupRecovery(currentRecoveryPct),
      cupDurationBars,
      rimDiffPct,
      roundedness,
      volumeDryUpAtBottom,
      volumeAccumulationOnRecovery,
      breakoutLevel: effectiveBreakoutLevel,
      breakoutTriggerPrice,
      breakoutConfirmed,
      breakoutConfirmDate:
        breakoutConfirmIdx !== null ? candles[breakoutConfirmIdx].date : null,
      breakoutConfirmCandlePrice:
        breakoutConfirmIdx !== null ? candles[breakoutConfirmIdx].close : null,
      volumeConfirmedBreakout,
      retestingResistance,
      failedBreakout,
      invalidatedSetup,
      invalidationPrice,
      theoreticalUpsideTarget,
      distanceToBreakoutPct,
      potentialUpsidePct,
      stage,
      handle,
    };

    const candidatePriority =
      (breakoutConfirmed && !failedBreakout ? 220 : 0) +
      (handle.detected ? 50 : 0) +
      (currentRecoveryPct >= 80 && !failedBreakout ? 90 : 0) +
      roundedness.rSquared * 60 +
      (volumeDryUpAtBottom ? 10 : 0) +
      (volumeAccumulationOnRecovery ? 10 : 0) -
      Math.max(0, n - 1 - rightRimIdx) * 0.4;

    if (candidatePriority > bestScore) {
      bestScore = candidatePriority;
      bestDetection = {
        engine,
        patternLabel,
        metrics,
        detectionDate:
          breakoutConfirmIdx !== null
            ? candles[breakoutConfirmIdx].date
            : rightRimProvisional
            ? lastCandle.date
            : candles[Math.min(n - 1, rightRimIdx + config.pivotRightBars)].date,
      };
    }
  }

  return bestDetection;
}
