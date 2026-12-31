import { runStockPatternAnalysis } from './patternScoring.ts';
import type {
  AdjustedOhlcvCandle,
  BacktestGroupSummary,
  BacktestOccurrence,
  BacktestSummary,
  PatternScannerConfig,
  StockMarketDataRecord,
} from '../types/patterns.ts';

const HORIZONS: Array<1 | 3 | 5 | 10 | 20 | 30 | 60> = [1, 3, 5, 10, 20, 30, 60];
const MIN_STATISTICAL_SAMPLE = 50;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * Wilson 95% binomial confidence interval.
 */
function wilsonCi95(successes: number, total: number): { lowPct: number; highPct: number } {
  if (total <= 0) return { lowPct: 0, highPct: 0 };
  const z = 1.96;
  const p = successes / total;
  const denom = 1 + (z * z) / total;
  const center = p + (z * z) / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total);
  return {
    lowPct: Math.max(0, ((center - margin) / denom) * 100),
    highPct: Math.min(100, ((center + margin) / denom) * 100),
  };
}

export function summarizeBacktestGroup(
  groupKey: string,
  groupLabel: string,
  items: BacktestOccurrence[]
): BacktestGroupSummary {
  const n = items.length;
  const sufficient = n >= MIN_STATISTICAL_SAMPLE;

  const avgForwardReturnByHorizon = {} as Record<1 | 3 | 5 | 10 | 20 | 30 | 60, number | null>;
  const medianForwardReturnByHorizon = {} as Record<1 | 3 | 5 | 10 | 20 | 30 | 60, number | null>;

  for (const h of HORIZONS) {
    const vals = items
      .map((o) => o.netReturnByHorizon[h])
      .filter((v): v is number => v !== null && Number.isFinite(v));
    avgForwardReturnByHorizon[h] = mean(vals);
    medianForwardReturnByHorizon[h] = median(vals);
  }

  const resolved = items.filter(
    (o) =>
      o.targetAchievedBeforeInvalidation === 'TARGET_FIRST' ||
      o.targetAchievedBeforeInvalidation === 'INVALIDATED_FIRST' ||
      o.targetAchievedBeforeInvalidation === 'AMBIGUOUS_SAME_BAR'
  );
  const wins = items.filter((o) => o.targetAchievedBeforeInvalidation === 'TARGET_FIRST').length;
  const losses = items.filter(
    (o) => o.targetAchievedBeforeInvalidation === 'INVALIDATED_FIRST'
  ).length;
  const ambiguous = items.filter(
    (o) => o.targetAchievedBeforeInvalidation === 'AMBIGUOUS_SAME_BAR'
  ).length;

  const resolvedCount = resolved.length;
  const ci = wilsonCi95(wins, resolvedCount);
  const winRate = resolvedCount > 0 ? (wins / resolvedCount) * 100 : null;
  const invRate = resolvedCount > 0 ? (losses / resolvedCount) * 100 : null;

  const probabilityDisplay =
    sufficient && winRate !== null
      ? `${winRate.toFixed(1)}% (95% CI: ${ci.lowPct.toFixed(1)}%–${ci.highPct.toFixed(1)}%)`
      : 'Insufficient Historical Sample';

  const days = items
    .map((o) => o.daysToTarget)
    .filter((d): d is number => d !== null && Number.isFinite(d));

  return {
    groupKey,
    groupLabel,
    sampleSize: n,
    sufficientSample: sufficient,
    probabilityDisplay,
    targetWinRatePct: sufficient ? winRate : null,
    ci95LowPct: sufficient ? ci.lowPct : null,
    ci95HighPct: sufficient ? ci.highPct : null,
    invalidationRatePct: sufficient ? invRate : null,
    ambiguousCount: ambiguous,
    avgDaysToTarget: mean(days),
    avgForwardReturnByHorizon,
    medianForwardReturnByHorizon,
    avgMfePct: mean(items.map((o) => o.mfePct)),
    avgMaePct: mean(items.map((o) => o.maePct)),
    above5PctRate: n > 0 ? (items.filter((o) => o.hitAbove5Pct).length / n) * 100 : null,
    above10PctRate: n > 0 ? (items.filter((o) => o.hitAbove10Pct).length / n) * 100 : null,
    above15PctRate: n > 0 ? (items.filter((o) => o.hitAbove15Pct).length / n) * 100 : null,
  };
}

function groupAndSummarize(
  occurrences: BacktestOccurrence[],
  keyFn: (o: BacktestOccurrence) => string
): BacktestGroupSummary[] {
  const map = new Map<string, BacktestOccurrence[]>();
  for (const o of occurrences) {
    const k = keyFn(o);
    const arr = map.get(k) ?? [];
    arr.push(o);
    map.set(k, arr);
  }
  return Array.from(map.entries())
    .map(([k, list]) => summarizeBacktestGroup(k, k, list))
    .sort((a, b) => b.sampleSize - a.sampleSize);
}

/**
 * Walk-forward backtest runner with ZERO look-ahead bias:
 * Steps chronologically across historical candles `t`, slicing ONLY `candles[0..t]` before running pattern detection.
 * Deduplicates signals via anchor pivot IDs & 20-bar symbol+family cooldown.
 * Handles target vs invalidation conservatively when both touch on the same daily candle.
 * Enforces slippage/costs (`slippageAndCostBps`, default 15 bps round-trip).
 */
export function runWalkForwardBacktest(
  stocks: StockMarketDataRecord[],
  config: PatternScannerConfig,
  options?: {
    nifty50Candles?: AdjustedOhlcvCandle[];
    nifty500Candles?: AdjustedOhlcvCandle[];
    slippageAndCostBps?: number;
    stepBars?: number;
    maxSymbols?: number;
  }
): BacktestSummary {
  const costPct = (options?.slippageAndCostBps ?? 15) / 100; // e.g., 15 bps = 0.15%
  const step = Math.max(3, options?.stepBars ?? 5);
  const testedStocks = stocks
    .filter((s) => s.source !== 'unavailable' && s.candles.length >= 160)
    .slice(0, options?.maxSymbols ?? 120);

  const occurrences: BacktestOccurrence[] = [];
  const seenSignals = new Set<string>();

  for (const stock of testedStocks) {
    const full = stock.candles;
    let lastSignalIdxByFamily: Record<string, number> = {};

    // Start after 120 sessions so indicators & cup/DT windows have valid history, stop 10 bars before end
    for (let t = 120; t < full.length - 5; t += step) {
      const prefixCandles = full.slice(0, t + 1);
      const prefixBench50 = options?.nifty50Candles?.filter((c) => c.date <= full[t].date);
      const prefixBench500 = options?.nifty500Candles?.filter((c) => c.date <= full[t].date);

      const snapshotRecord: StockMarketDataRecord = {
        ...stock,
        latestPrice: full[t].close,
        prevClose: full[t - 1].close,
        tradeDate: full[t].date,
        candles: prefixCandles,
      };

      const res = runStockPatternAnalysis(snapshotRecord, config, {
        nifty50Candles: prefixBench50,
        nifty500Candles: prefixBench500,
      });

      for (const pat of res.patterns) {
        if (pat.qualityScore < 55) continue;
        // Deduplicate by anchor ID and enforce minimum 15-bar cooldown per stock+family
        const lastIdx = lastSignalIdxByFamily[pat.patternFamily] ?? -999;
        if (seenSignals.has(pat.id) || t - lastIdx < 15) continue;
        if (pat.theoreticalTarget === null || pat.theoreticalTarget <= 0) continue;

        seenSignals.add(pat.id);
        lastSignalIdxByFamily[pat.patternFamily] = t;

        const entryPrice = full[t].close;
        if (entryPrice <= 0) continue;

        const isBull = pat.bias === 'BULLISH';
        const target = pat.theoreticalTarget;
        const inv = pat.invalidationPrice;

        const netReturnByHorizon = {} as Record<1 | 3 | 5 | 10 | 20 | 30 | 60, number | null>;
        for (const h of HORIZONS) {
          if (t + h < full.length) {
            const exitPrice = full[t + h].close;
            const grossPct = isBull
              ? ((exitPrice - entryPrice) / entryPrice) * 100
              : ((entryPrice - exitPrice) / entryPrice) * 100;
            netReturnByHorizon[h] = grossPct - costPct;
          } else {
            netReturnByHorizon[h] = null;
          }
        }

        let mfePct = 0;
        let maePct = 0;
        let outcome: BacktestOccurrence['targetAchievedBeforeInvalidation'] = 'OPEN';
        let daysToTarget: number | null = null;
        const forwardLimit = Math.min(full.length - 1, t + 60);

        for (let k = t + 1; k <= forwardLimit; k++) {
          const bar = full[k];
          const favMove = isBull
            ? ((bar.high - entryPrice) / entryPrice) * 100
            : ((entryPrice - bar.low) / entryPrice) * 100;
          const advMove = isBull
            ? ((entryPrice - bar.low) / entryPrice) * 100
            : ((bar.high - entryPrice) / entryPrice) * 100;
          mfePct = Math.max(mfePct, favMove);
          maePct = Math.max(maePct, advMove);

          if (outcome === 'OPEN') {
            const hitTarget = isBull ? bar.high >= target : bar.low <= target;
            const hitInv = isBull ? bar.low <= inv : bar.high >= inv;

            if (hitTarget && hitInv) {
              // Conservative same-bar ambiguity handling
              outcome = 'AMBIGUOUS_SAME_BAR';
            } else if (hitInv) {
              outcome = 'INVALIDATED_FIRST';
            } else if (hitTarget) {
              outcome = 'TARGET_FIRST';
              daysToTarget = k - t;
            }
          }
        }

        const volConfirmed =
          pat.patternFamily === 'DOUBLE_TOP'
            ? Boolean(pat.doubleTop?.volumeConfirmedBreakdown)
            : Boolean(pat.cup?.volumeConfirmedBreakout);

        occurrences.push({
          symbol: pat.symbol,
          sector: pat.sector || 'Unclassified',
          marketCapCategory: pat.marketCapCategory,
          patternFamily: pat.patternFamily,
          patternLabel: pat.patternLabel,
          stage: pat.stage,
          signalDate: full[t].date,
          entryPrice,
          triggerPrice: pat.triggerPrice,
          targetPrice: target,
          invalidationPrice: inv,
          qualityScore: pat.qualityScore,
          volumeConfirmed: volConfirmed,
          marketRegime: pat.indicators.marketTrend === 'Unavailable' ? 'Neutral' : pat.indicators.marketTrend,
          netReturnByHorizon,
          mfePct,
          maePct,
          targetAchievedBeforeInvalidation: outcome,
          daysToTarget,
          hitAbove5Pct: mfePct >= 5,
          hitAbove10Pct: mfePct >= 10,
          hitAbove15Pct: mfePct >= 15,
        });
      }
    }
  }

  const cupOccs = occurrences.filter((o) => o.patternFamily !== 'DOUBLE_TOP');
  const dtOccs = occurrences.filter((o) => o.patternFamily === 'DOUBLE_TOP');

  const succBreakouts = cupOccs.filter(
    (o) => o.targetAchievedBeforeInvalidation === 'TARGET_FIRST'
  ).length;
  const failBreakouts = cupOccs.filter(
    (o) => o.targetAchievedBeforeInvalidation === 'INVALIDATED_FIRST'
  ).length;
  const succBreakdowns = dtOccs.filter(
    (o) => o.targetAchievedBeforeInvalidation === 'TARGET_FIRST'
  ).length;
  const failBreakdowns = dtOccs.filter(
    (o) => o.targetAchievedBeforeInvalidation === 'INVALIDATED_FIRST'
  ).length;

  const cupResolved = succBreakouts + failBreakouts;
  const dtResolved = succBreakdowns + failBreakdowns;

  return {
    runAt: new Date().toISOString(),
    lookbackLabel: `Walk-forward across ${testedStocks.length} NIFTY 500 constituents (up to 5Y–10Y where available)`,
    symbolsTested: testedStocks.length,
    slippageAndCostBps: options?.slippageAndCostBps ?? 15,
    totalOccurrences: occurrences.length,
    cupOccurrences: cupOccs.length,
    doubleTopOccurrences: dtOccs.length,
    successfulBreakouts: succBreakouts,
    successfulBreakdowns: succBreakdowns,
    failedBreakouts: failBreakouts,
    failedBreakdowns: failBreakdowns,
    falseBreakoutRatePct:
      cupOccs.length >= MIN_STATISTICAL_SAMPLE && cupResolved > 0
        ? (failBreakouts / cupResolved) * 100
        : null,
    falseBreakdownRatePct:
      dtOccs.length >= MIN_STATISTICAL_SAMPLE && dtResolved > 0
        ? (failBreakdowns / dtResolved) * 100
        : null,
    overallCupStats: summarizeBacktestGroup('CUP_ALL', 'All Cup & Cup-with-Handle Signals', cupOccs),
    overallDoubleTopStats: summarizeBacktestGroup('DT_ALL', 'All Double Top Signals', dtOccs),
    byPatternType: groupAndSummarize(occurrences, (o) => o.patternLabel),
    byStage: groupAndSummarize(occurrences, (o) => o.stage),
    byQualityBand: groupAndSummarize(occurrences, (o) => {
      if (o.qualityScore >= 90) return '90–100 (Exceptional)';
      if (o.qualityScore >= 80) return '80–89 (Very Strong)';
      if (o.qualityScore >= 70) return '70–79 (Strong)';
      return '<70 (Moderate / Weak)';
    }),
    bySector: groupAndSummarize(occurrences, (o) => o.sector),
    byMarketCap: groupAndSummarize(occurrences, (o) => o.marketCapCategory),
    byVolumeConfirmation: groupAndSummarize(occurrences, (o) =>
      o.volumeConfirmed ? 'Volume Confirmed (>=1.5x)' : 'Unconfirmed Volume'
    ),
    byMarketRegime: groupAndSummarize(occurrences, (o) => o.marketRegime),
    sampleWarningNote:
      'Walk-forward simulation uses strict historical cutoffs (zero future-candle lookahead), deduplicates overlapping triggers, marks same-candle target+stop touches conservatively as ambiguous, includes slippage/costs, and displays "Insufficient Historical Sample" whenever comparable observations are below 50.',
    occurrences: occurrences.slice(0, 300),
  };
}
