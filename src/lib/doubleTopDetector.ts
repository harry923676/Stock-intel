import type { IndicatorSeriesPack } from './patternIndicators.ts';
import type {
  AdjustedOhlcvCandle,
  AnalysisEngineKind,
  DoubleTopMetrics,
  DoubleTopStage,
  PatternLabel,
  PatternScannerConfig,
  PeakSymmetryClass,
  PivotPoint,
} from '../types/patterns.ts';

export interface DoubleTopEngineDetection {
  engine: AnalysisEngineKind;
  patternLabel: PatternLabel;
  metrics: DoubleTopMetrics;
  detectionDate: string;
}

export function classifyPeakSymmetry(peakDiffPct: number): PeakSymmetryClass {
  if (peakDiffPct <= 1.0) return 'Excellent symmetry';
  if (peakDiffPct <= 2.0) return 'Strong symmetry';
  if (peakDiffPct <= 3.0) return 'Acceptable symmetry';
  if (peakDiffPct <= 5.0) return 'Weak or approximate formation';
  return 'Rejected';
}

function evaluateSecondPeakRejection(
  candles: AdjustedOhlcvCandle[],
  p2Idx: number,
  p1Idx: number,
  indicators: IndicatorSeriesPack
): string[] {
  const signals: string[] = [];
  const n = candles.length;
  const start = Math.max(1, p2Idx - 2);
  const end = Math.min(n - 1, p2Idx + 3);

  for (let i = start; i <= end; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    const prev2 = i >= 2 ? candles[i - 2] : null;
    const range = c.high - c.low;
    const body = Math.abs(c.close - c.open);
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;

    if (range > 1e-6) {
      if (upperWick >= body * 2 && lowerWick <= body * 0.6 && upperWick / range >= 0.55) {
        if (!signals.includes('Shooting star / long upper wick')) {
          signals.push('Shooting star / long upper wick');
        }
      }
      if (body / range <= 0.12 && upperWick / range >= 0.6 && lowerWick / range <= 0.15) {
        if (!signals.includes('Gravestone doji')) {
          signals.push('Gravestone doji');
        }
      }
    }

    if (
      prev.close > prev.open &&
      c.close < c.open &&
      c.open >= prev.close * 0.995 &&
      c.close <= prev.open * 1.005
    ) {
      if (!signals.includes('Bearish engulfing')) {
        signals.push('Bearish engulfing');
      }
    }

    if (
      prev2 &&
      prev2.close > prev2.open &&
      Math.abs(prev.close - prev.open) < Math.abs(prev2.close - prev2.open) * 0.45 &&
      c.close < c.open &&
      c.close < (prev2.open + prev2.close) / 2
    ) {
      if (!signals.includes('Evening star')) {
        signals.push('Evening star');
      }
    }

    if (c.close < c.open && body > range * 0.5 && c.close < prev.low) {
      if (!signals.includes('Bearish reversal candle')) {
        signals.push('Bearish reversal candle');
      }
    }
  }

  // Lower closing price after P2
  const p2Candle = candles[p2Idx];
  const afterClose = candles[Math.min(n - 1, p2Idx + 1)];
  if (afterClose && afterClose.close < p2Candle.close * 0.992) {
    signals.push('Lower closing confirmation');
  }

  // Weakening buying volume near P2 vs P1
  const volWin1 = candles
    .slice(Math.max(0, p1Idx - 2), p1Idx + 3)
    .reduce((a, c) => a + c.volume, 0) / 5;
  const volWin2 = candles
    .slice(Math.max(0, p2Idx - 2), Math.min(n, p2Idx + 3))
    .reduce((a, c) => a + c.volume, 0) / 5;
  if (volWin1 > 0 && volWin2 < volWin1 * 0.88) {
    signals.push('Weakening buying volume at second peak');
  }

  // RSI & MACD negative divergence between P1 and P2
  const rsi1 = indicators.rsi14[p1Idx];
  const rsi2 = indicators.rsi14[p2Idx];
  if (rsi1 !== null && rsi2 !== null && rsi2 < rsi1 - 2.5) {
    signals.push(`Negative RSI divergence (${rsi1.toFixed(1)} vs ${rsi2.toFixed(1)})`);
  }

  const macd1 = indicators.macdHistogram[p1Idx];
  const macd2 = indicators.macdHistogram[p2Idx];
  if (macd1 !== null && macd2 !== null && macd1 > 0 && macd2 < macd1 * 0.8) {
    signals.push('Negative MACD divergence');
  }

  return signals;
}

/**
 * Evaluates Double Top setups (including potential Stage 1 and formed/confirmed/failed Stage 2–7)
 * independently under Engine A (CANDLE) or Engine B (CLOSE).
 */
export function detectDoubleTop(
  candles: AdjustedOhlcvCandle[],
  confirmedPivots: PivotPoint[],
  provisionalPivots: PivotPoint[],
  indicators: IndicatorSeriesPack,
  engine: AnalysisEngineKind,
  config: PatternScannerConfig
): DoubleTopEngineDetection | null {
  const n = candles.length;
  if (n < 40) return null;

  const getHigh = (i: number) => (engine === 'CANDLE' ? candles[i].high : candles[i].close);
  const getLow = (i: number) => (engine === 'CANDLE' ? candles[i].low : candles[i].close);
  const lastCandle = candles[n - 1];
  const latestPrice = lastCandle.close;

  const allHighs = [
    ...confirmedPivots.filter((p) => p.type === 'HIGH'),
    ...provisionalPivots.filter((p) => p.type === 'HIGH'),
  ].sort((a, b) => a.index - b.index);

  if (allHighs.length === 0) return null;

  let bestDetection: DoubleTopEngineDetection | null = null;
  let bestRecencyScore = -Infinity;

  // Iterate candidate P1 pivots from recent history (last 200 bars)
  const minP1Idx = Math.max(config.dtPriorUptrendMinBars, n - 230);
  const candidateP1s = allHighs.filter((h) => h.index >= minP1Idx && !h.provisional);

  for (let idx1 = candidateP1s.length - 1; idx1 >= 0; idx1--) {
    const p1 = candidateP1s[idx1];

    // A. Prior uptrend before P1: >= 15% within preceding 20..120 sessions
    const lookStart = Math.max(0, p1.index - config.dtPriorUptrendMaxBars);
    const lookEnd = Math.max(lookStart + 1, p1.index - 3);
    let minPrePrice = Infinity;
    let minPreIdx = lookStart;
    for (let k = lookStart; k <= lookEnd; k++) {
      const lp = getLow(k);
      if (lp < minPrePrice) {
        minPrePrice = lp;
        minPreIdx = k;
      }
    }
    const priorUptrendBars = p1.index - minPreIdx;
    const priorUptrendPct =
      minPrePrice > 0 ? ((p1.price - minPrePrice) / minPrePrice) * 100 : 0;

    if (
      priorUptrendBars < Math.min(config.dtPriorUptrendMinBars, 10) ||
      priorUptrendPct < config.dtMinPriorUptrendPct
    ) {
      continue;
    }

    // Look for candidate P2 peaks after P1 satisfying separation 10..150 sessions
    const candidateP2s = allHighs.filter(
      (h) =>
        h.index - p1.index >= config.dtMinSeparationBars &&
        h.index - p1.index <= config.dtMaxSeparationBars
    );

    // Also allow STAGE 1 potential Double Top where price approaches P1 within 3% after valid correction
    const laterSliceStart = p1.index + 5;
    if (laterSliceStart < n - 3) {
      // Find lowest intermediate point between P1 and either P2 or current bar
      const p2Targets: Array<{
        p2Idx: number;
        p2Date: string;
        p2Price: number;
        p2IdentifiableDate: string;
        p2Provisional: boolean;
        isStage1Potential: boolean;
      }> = candidateP2s.map((h) => ({
        p2Idx: h.index,
        p2Date: h.date,
        p2Price: h.price,
        p2IdentifiableDate: h.identifiableDate,
        p2Provisional: h.provisional,
        isStage1Potential: false,
      }));

      // If no formed P2 pivot yet, check if latest candles are approaching P1 within 3% after correction
      if (p2Targets.length === 0 && n - 1 - p1.index >= config.dtMinSeparationBars) {
        let minMid = Infinity;
        for (let k = p1.index + 1; k < n - 1; k++) {
          minMid = Math.min(minMid, getLow(k));
        }
        const corrFromP1 = ((p1.price - minMid) / p1.price) * 100;
        const distBelowP1 = ((p1.price - latestPrice) / p1.price) * 100;
        if (corrFromP1 >= config.dtMinCorrectionPct && distBelowP1 >= -1.0 && distBelowP1 <= 3.0) {
          p2Targets.push({
            p2Idx: n - 1,
            p2Date: lastCandle.date,
            p2Price: getHigh(n - 1),
            p2IdentifiableDate: lastCandle.date,
            p2Provisional: true,
            isStage1Potential: true,
          });
        }
      }

      for (const p2Target of p2Targets) {
        // Compute peak similarity
        const avgPeak = (p1.price + p2Target.p2Price) / 2;
        const peakDiffPct =
          avgPeak > 0 ? (Math.abs(p1.price - p2Target.p2Price) / avgPeak) * 100 : 100;

        if (!p2Target.isStage1Potential && peakDiffPct > config.dtMaxPeakDiffPct) {
          continue;
        }
        const symmetryClass = classifyPeakSymmetry(peakDiffPct);

        // Find intermediate valley between P1 and P2 for both Candle (swing low) and Close (lowest close)
        let candleValleyIdx = p1.index + 1;
        let candleValleyPrice = candles[candleValleyIdx].low;
        let closeValleyIdx = p1.index + 1;
        let closeValleyPrice = candles[closeValleyIdx].close;

        for (let k = p1.index + 1; k < p2Target.p2Idx; k++) {
          if (candles[k].low < candleValleyPrice) {
            candleValleyPrice = candles[k].low;
            candleValleyIdx = k;
          }
          if (candles[k].close < closeValleyPrice) {
            closeValleyPrice = candles[k].close;
            closeValleyIdx = k;
          }
        }

        const valleyIdx = engine === 'CANDLE' ? candleValleyIdx : closeValleyIdx;
        const valleyPrice = engine === 'CANDLE' ? candleValleyPrice : closeValleyPrice;

        const correctionPct = avgPeak > 0 ? ((avgPeak - valleyPrice) / avgPeak) * 100 : 0;
        if (
          correctionPct < config.dtMinCorrectionPct ||
          correctionPct > config.dtMaxCorrectionPct
        ) {
          continue;
        }

        // Reject if any intermediate bar broke massively higher above MAX(P1, P2) + 2% between P1 and P2
        const maxAllowedMid = Math.max(p1.price, p2Target.p2Price) * 1.02;
        let violatedMid = false;
        for (let k = p1.index + 1; k < p2Target.p2Idx; k++) {
          if (candles[k].close > maxAllowedMid) {
            violatedMid = true;
            break;
          }
        }
        if (violatedMid) continue;

        const higherPeak = Math.max(p1.price, p2Target.p2Price);
        const invalidationPrice = higherPeak * (1 + config.dtInvalidationBufferPct / 100);
        const breakdownTriggerPrice = valleyPrice * (1 - config.dtBreakdownBufferPct / 100);

        // Track post-P2 events strictly using completed daily bars after p2Target.p2Idx
        let invalidatedBeforeBreakdown = false;
        let breakdownConfirmed = false;
        let breakdownConfirmIdx: number | null = null;
        let volumeConfirmedBreakdown = false;
        let failedBreakdown = false;
        let retestingNeckline = false;

        for (let k = p2Target.p2Idx + 1; k < n; k++) {
          const bar = candles[k];
          if (!breakdownConfirmed) {
            // Invalidated before confirmation if completed daily close exceeds higherPeak + buffer
            if (bar.close > invalidationPrice) {
              invalidatedBeforeBreakdown = true;
              break;
            }
            // Breakdown confirmed strictly by completed DAILY CLOSE below neckline - buffer (no isolated wick!)
            if (bar.close <= breakdownTriggerPrice) {
              breakdownConfirmed = true;
              breakdownConfirmIdx = k;
              const prev20Slice = candles.slice(Math.max(0, k - 20), k);
              const avg20 =
                prev20Slice.length > 0
                  ? prev20Slice.reduce((a, b) => a + b.volume, 0) / prev20Slice.length
                  : 0;
              if (avg20 > 0 && bar.volume >= avg20 * config.dtVolumeConfirmMultiplier) {
                volumeConfirmedBreakdown = true;
              }
            }
          } else if (breakdownConfirmIdx !== null) {
            const barsSinceBreak = k - breakdownConfirmIdx;
            // Any subsequent close back above peak resistance completely invalidates an old breakdown
            if (bar.close > invalidationPrice) {
              invalidatedBeforeBreakdown = true;
              break;
            }
            // Failed breakdown: closes decisively back above neckline + failure buffer within monitoring window
            if (
              barsSinceBreak <= config.dtFailureMonitorBars &&
              bar.close >= valleyPrice * (1 + config.dtInvalidationBufferPct / 100)
            ) {
              failedBreakdown = true;
            } else if (bar.close <= breakdownTriggerPrice && failedBreakdown) {
              failedBreakdown = false;
            }
          }
        }

        // Skip stale setups: unconfirmed > 50 bars old, invalidated > 20 bars old, or old historical breakdowns > 25 sessions old
        const barsSinceP2 = n - 1 - p2Target.p2Idx;
        if (barsSinceP2 > 50 && !breakdownConfirmed) continue;
        if (invalidatedBeforeBreakdown && barsSinceP2 > 20) continue;
        if (
          breakdownConfirmed &&
          breakdownConfirmIdx !== null &&
          n - 1 - breakdownConfirmIdx > 25 &&
          !failedBreakdown
        ) {
          continue;
        }
        // If current price has reclaimed well above neckline after an older breakdown, treat as failed breakdown
        if (
          breakdownConfirmed &&
          latestPrice >= valleyPrice * (1 + config.dtInvalidationBufferPct / 100) &&
          breakdownConfirmIdx !== null &&
          n - 1 - breakdownConfirmIdx <= 25
        ) {
          failedBreakdown = true;
        }

        if (breakdownConfirmed && !failedBreakdown) {
          const distPctFromNeck = ((valleyPrice - latestPrice) / valleyPrice) * 100;
          if (Math.abs(distPctFromNeck) <= 1.5 && n - 1 > (breakdownConfirmIdx ?? n - 1)) {
            retestingNeckline = true;
          }
        }

        const rejectionSignals = evaluateSecondPeakRejection(
          candles,
          p2Target.p2Idx,
          p1.index,
          indicators
        );

        const distanceToNecklinePct =
          valleyPrice > 0 ? ((latestPrice - valleyPrice) / valleyPrice) * 100 : 0;

        let stage: DoubleTopStage;
        let patternLabel: PatternLabel;

        if (invalidatedBeforeBreakdown) {
          stage = 'STAGE 7 — Invalidated Setup';
          patternLabel = 'Failed Double Top';
        } else if (failedBreakdown) {
          stage = 'STAGE 7 — Failed Breakdown';
          patternLabel = 'Failed Double Top';
        } else if (breakdownConfirmed && retestingNeckline) {
          stage = 'STAGE 6 — Neckline Retest';
          patternLabel = 'Confirmed Double Top breakdown';
        } else if (breakdownConfirmed && volumeConfirmedBreakdown) {
          stage = 'STAGE 5 — Volume Confirmed Breakdown';
          patternLabel = 'Confirmed Double Top breakdown';
        } else if (breakdownConfirmed) {
          stage = 'STAGE 4 — Breakdown Confirmed';
          patternLabel = 'Confirmed Double Top breakdown';
        } else if (distanceToNecklinePct >= -0.5 && distanceToNecklinePct <= 3.0) {
          stage = 'STAGE 3 — Approaching Breakdown';
          patternLabel = 'Double Top near neckline breakdown';
        } else if (
          !p2Target.isStage1Potential &&
          (rejectionSignals.length > 0 || !p2Target.p2Provisional)
        ) {
          stage = 'STAGE 2 — Double Top Formed';
          patternLabel =
            distanceToNecklinePct <= 5.0 ? 'Double Top near neckline breakdown' : 'Double Top';
        } else {
          stage = 'STAGE 1 — Potential Double Top';
          patternLabel = 'Double Top under formation';
        }

        const patternHeight = Math.max(0, avgPeak - valleyPrice);
        const rawTarget = valleyPrice - patternHeight;
        // Do not display negative or economically invalid price target
        const theoreticalDownsideTarget = rawTarget > 0 ? rawTarget : null;
        const potentialDownsidePct =
          theoreticalDownsideTarget !== null && latestPrice > 0
            ? ((latestPrice - theoreticalDownsideTarget) / latestPrice) * 100
            : null;

        const metrics: DoubleTopMetrics = {
          p1Price: p1.price,
          p1Date: p1.date,
          p1Index: p1.index,
          p1IdentifiableDate: p1.identifiableDate,
          p2Price: p2Target.p2Price,
          p2Date: p2Target.p2Date,
          p2Index: p2Target.p2Idx,
          p2IdentifiableDate: p2Target.p2IdentifiableDate,
          p2Provisional: p2Target.p2Provisional,
          valleyPrice,
          valleyDate: candles[valleyIdx].date,
          valleyIndex: valleyIdx,
          candleNecklinePrice: candleValleyPrice,
          candleNecklineDate: candles[candleValleyIdx].date,
          closeNecklinePrice: closeValleyPrice,
          closeNecklineDate: candles[closeValleyIdx].date,
          effectiveNecklinePrice: valleyPrice,
          peakDiffPct,
          symmetryClass,
          separationBars: p2Target.p2Idx - p1.index,
          priorUptrendPct,
          priorUptrendBars,
          correctionPct,
          resistanceZoneLow: Math.min(p1.price, p2Target.p2Price) * 0.995,
          resistanceZoneHigh: Math.max(p1.price, p2Target.p2Price) * 1.005,
          patternHeight,
          breakdownTriggerPrice,
          breakdownConfirmed,
          breakdownConfirmDate:
            breakdownConfirmIdx !== null ? candles[breakdownConfirmIdx].date : null,
          breakdownConfirmCandlePrice:
            breakdownConfirmIdx !== null ? candles[breakdownConfirmIdx].close : null,
          volumeConfirmedBreakdown,
          retestingNeckline,
          failedBreakdown,
          invalidatedBeforeBreakdown,
          invalidationPrice,
          theoreticalDownsideTarget,
          distanceToNecklinePct,
          potentialDownsidePct,
          rejectionSignals,
          stage,
        };

        // Prioritize active/confirmed/near-trigger recent setups over old weak ones
        const recencyScore =
          (breakdownConfirmed && !failedBreakdown ? 200 : 0) +
          (stage === 'STAGE 3 — Approaching Breakdown' ? 140 : 0) +
          (stage === 'STAGE 2 — Double Top Formed' ? 110 : 0) +
          (100 - peakDiffPct * 10) -
          barsSinceP2 * 0.5;

        if (recencyScore > bestRecencyScore) {
          bestRecencyScore = recencyScore;
          bestDetection = {
            engine,
            patternLabel,
            metrics,
            detectionDate:
              breakdownConfirmIdx !== null
                ? candles[breakdownConfirmIdx].date
                : p2Target.p2IdentifiableDate,
          };
        }
      }
    }
  }

  return bestDetection;
}
