import type {
  BmpBacktestMetrics,
  BmpHistoricalSimilarityResult,
  BmpImmutablePrediction,
  BmpMissedCategory,
  BmpPredictionOutcome,
  BmpRegressionCase,
  BmpScanMode,
  BmpScheduleSlot,
} from '../types/bmp.ts';
import {
  calcDailyReturnPct,
  calcIntradayDownsidePct,
  calcIntradayUpsidePct,
  calcOpeningGapPct,
} from './bmpCore.ts';

// ---------------------------------------------------------------------------
// 1. Pre-Market IST Schedule (Section 18)
// ---------------------------------------------------------------------------

export const BMP_IST_SCHEDULE: BmpScheduleSlot[] = [
  { timeIst: '15:35', label: 'Market Close Snapshot', description: 'Capture official closing prices, volumes, delivery %, and missed >10% movers.', phase: 'POST_MARKET', requiresScheduler: true },
  { timeIst: '18:00', label: 'Post-Market Filing Scan', description: 'Scan NSE/BSE filings, quarterly results, board meetings, and corporate actions.', phase: 'POST_MARKET', requiresScheduler: true },
  { timeIst: '21:00', label: 'Evening Materiality Run', description: 'Process delayed filings, press releases, ratings, and regulatory orders.', phase: 'POST_MARKET', requiresScheduler: true },
  { timeIst: '23:00', label: 'Global Macro & Overnight', description: 'Assess global equities, crude oil, USD/INR, rates, and ADR cues.', phase: 'OVERNIGHT', requiresScheduler: true },
  { timeIst: '06:30', label: 'Overnight Filing Refresh', description: 'Check late-night company disclosures and Asian market openings.', phase: 'PRE_MARKET', requiresScheduler: true },
  { timeIst: '07:30', label: 'Pre-Market Deep Scan', description: 'Re-score eligible universe with liquidity, corporate action & technical checks.', phase: 'PRE_MARKET', requiresScheduler: true },
  { timeIst: '08:15', label: 'Verification & Refresh', description: 'Verify Level 1/Level 2 corroboration and suppress stale or recycled items.', phase: 'PRE_MARKET', requiresScheduler: true },
  { timeIst: '08:45', label: 'Final Pre-Market Report', description: 'Lock official pre-market cutoff timestamp and freeze immutable candidate list.', phase: 'PRE_MARKET', requiresScheduler: true },
  { timeIst: '08:55', label: 'Last-Minute Filing Check', description: 'Flag breaking pre-open announcements issued after the 08:45 IST lock.', phase: 'PRE_OPEN', requiresScheduler: true },
  { timeIst: '09:00', label: 'NSE/BSE Pre-Open Tracking', description: 'Compare indicative equilibrium gap against ±10% threshold for executability.', phase: 'PRE_OPEN', requiresScheduler: true },
  { timeIst: '09:15', label: 'Opening Live Revalidation', description: 'Validate opening prices, circuit locks, volume spikes & remaining target room.', phase: 'INTRADAY', requiresScheduler: true },
];

export function getIstClockSnapshot(now = new Date()): {
  istTime: string;
  istDateIso: string;
  marketStatus: 'PRE_MARKET' | 'PRE_OPEN' | 'MARKET_OPEN' | 'POST_MARKET' | 'WEEKEND_CLOSED';
  nextSlot: BmpScheduleSlot;
  targetSession: string;
} {
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  const ss = String(ist.getUTCSeconds()).padStart(2, '0');
  const istTime = `${hh}:${mm}:${ss} IST`;
  const istDateIso = ist.toISOString().slice(0, 10);
  const day = ist.getUTCDay();
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();

  let marketStatus: 'PRE_MARKET' | 'PRE_OPEN' | 'MARKET_OPEN' | 'POST_MARKET' | 'WEEKEND_CLOSED';
  if (day === 0 || day === 6) marketStatus = 'WEEKEND_CLOSED';
  else if (minutes >= 9 * 60 + 15 && minutes < 15 * 60 + 30) marketStatus = 'MARKET_OPEN';
  else if (minutes >= 9 * 60 && minutes < 9 * 60 + 15) marketStatus = 'PRE_OPEN';
  else if (minutes < 9 * 60) marketStatus = 'PRE_MARKET';
  else marketStatus = 'POST_MARKET';

  const slotMinutes = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  const sortedSlots = [...BMP_IST_SCHEDULE].sort((a, b) => slotMinutes(a.timeIst) - slotMinutes(b.timeIst));
  const nextSlot = sortedSlots.find((s) => slotMinutes(s.timeIst) > minutes) ?? sortedSlots[0];

  // Next trading session ISO date
  const target = new Date(istMs);
  if (marketStatus === 'POST_MARKET' || marketStatus === 'WEEKEND_CLOSED') {
    do {
      target.setUTCDate(target.getUTCDate() + 1);
    } while (target.getUTCDay() === 0 || target.getUTCDay() === 6);
  }
  const targetSession = target.toISOString().slice(0, 10);

  return { istTime, istDateIso, marketStatus, nextSlot, targetSession };
}

// ---------------------------------------------------------------------------
// 2. Historical Event Similarity Engine (Section 13)
// ---------------------------------------------------------------------------

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function wilson95Interval(successes: number, total: number): [number, number] {
  if (total <= 0) return [0, 0];
  const z = 1.96;
  const p = successes / total;
  const denom = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total)) / denom;
  return [Math.max(0, (center - margin) * 100), Math.min(100, (center + margin) * 100)];
}

export function computeEventSimilarity(returnsPct: number[], targetPct = 10): BmpHistoricalSimilarityResult {
  const valid = returnsPct.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (valid.length < 5) {
    return {
      sampleSize: valid.length,
      status: 'INSUFFICIENT_HISTORICAL_EVIDENCE',
      message: 'Insufficient historical evidence',
      bullishHitRatePct: null,
      bearishHitRatePct: null,
      medianReturnPct: null,
      meanReturnPct: null,
      p10ReturnPct: null,
      p90ReturnPct: null,
      ci95LowPct: null,
      ci95HighPct: null,
      limitations: [
        'Fewer than 5 verified comparable historical events available.',
        'External historical exchange filing archive is required for reliable hit-rate estimation.',
      ],
    };
  }

  const bullHits = valid.filter((r) => r >= targetPct).length;
  const bearHits = valid.filter((r) => r <= -targetPct).length;
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const [ciLow, ciHigh] = wilson95Interval(Math.max(bullHits, bearHits), valid.length);

  return {
    sampleSize: valid.length,
    status: 'OK',
    message: `Based on ${valid.length} verified comparable events.`,
    bullishHitRatePct: (bullHits / valid.length) * 100,
    bearishHitRatePct: (bearHits / valid.length) * 100,
    medianReturnPct: percentile(valid, 50),
    meanReturnPct: mean,
    p10ReturnPct: percentile(valid, 10),
    p90ReturnPct: percentile(valid, 90),
    ci95LowPct: ciLow,
    ci95HighPct: ciHigh,
    limitations: [
      'Small samples carry wide confidence intervals; historical hit rate does not guarantee future moves.',
      'Assumes events are accurately adjusted for splits, bonuses, and market regime shifts.',
    ],
  };
}

// ---------------------------------------------------------------------------
// 3. Immutable Prediction Outcome Evaluator (Section 15)
// ---------------------------------------------------------------------------

export function evaluatePredictionOutcome(
  prediction: BmpImmutablePrediction,
  actual: {
    openPrice: number;
    dayHigh: number;
    dayLow: number;
    closePrice: number;
    targetPct?: number;
  }
): BmpPredictionOutcome {
  const targetPct = actual.targetPct ?? 10;
  const prev = prediction.previousAdjustedClose;
  const openingGapPct = calcOpeningGapPct(actual.openPrice, prev) ?? 0;
  const actualDailyReturnPct = calcDailyReturnPct(actual.closePrice, prev) ?? 0;
  const highPct = calcIntradayUpsidePct(actual.dayHigh, prev) ?? 0;
  const lowPct = calcIntradayDownsidePct(actual.dayLow, prev) ?? 0;

  const isBull = prediction.predictedDirection === 'UP';
  const isBear = prediction.predictedDirection === 'DOWN';

  const maxFavourableExcursionPct = isBull ? highPct : isBear ? -lowPct : Math.max(Math.abs(highPct), Math.abs(lowPct));
  const maxAdverseExcursionPct = isBull ? lowPct : isBear ? -highPct : 0;

  const targetTouched = isBull ? highPct >= targetPct : isBear ? lowPct <= -targetPct : false;
  const closingTargetAchieved = isBull
    ? actualDailyReturnPct >= targetPct
    : isBear
    ? actualDailyReturnPct <= -targetPct
    : false;
  const directionCorrect = isBull ? actualDailyReturnPct > 0 : isBear ? actualDailyReturnPct < 0 : false;
  const movedBeforeExecutableEntry = isBull ? openingGapPct >= targetPct : isBear ? openingGapPct <= -targetPct : false;

  const achievableReturnPct =
    actual.openPrice > 0
      ? isBull
        ? ((actual.closePrice - actual.openPrice) / actual.openPrice) * 100
        : isBear
        ? ((actual.openPrice - actual.closePrice) / actual.openPrice) * 100
        : null
      : null;

  return {
    outcomeId: `out_${prediction.predictionId}_${Date.now()}`,
    predictionId: prediction.predictionId,
    evaluatedAt: new Date().toISOString(),
    targetSession: prediction.targetSession,
    openPrice: actual.openPrice,
    dayHigh: actual.dayHigh,
    dayLow: actual.dayLow,
    closePrice: actual.closePrice,
    prevAdjustedClose: prev,
    openingGapPct,
    actualDailyReturnPct,
    maxFavourableExcursionPct,
    maxAdverseExcursionPct,
    targetTouched,
    closingTargetAchieved,
    directionCorrect,
    movedBeforeExecutableEntry,
    invalidated: false,
    achievableReturnPct,
    executionNote: movedBeforeExecutableEntry
      ? `Target reached in opening gap (${openingGapPct.toFixed(2)}%); excluded from achievable entry returns.`
      : `Open-to-close directional return: ${achievableReturnPct !== null ? `${achievableReturnPct.toFixed(2)}%` : 'N/A'}.`,
  };
}

// ---------------------------------------------------------------------------
// 4. Missed Opportunity Root-Cause Classifier (Section 17)
// ---------------------------------------------------------------------------

export function classifyMissedOpportunity(input: {
  dailyReturnPct: number;
  turnoverCr: number;
  minTurnoverCr: number;
  isSme: boolean;
  hasCorporateActionAdjustment: boolean;
  hasDataError?: boolean;
  wasKnownBeforeOpen?: boolean;
  hadScheduledEventUnknownDirection?: boolean;
  hadUnverifiedRumour?: boolean;
  wasInPredictions?: boolean;
  catalystPublishedDuringMarket?: boolean;
}): { rootCause: BmpMissedCategory; explanation: string; suggestedResearchCheck: string } {
  if (input.hasDataError) {
    return {
      rootCause: 'DATA_QUALITY_FAILURE',
      explanation: 'Missing, delayed, or mismatched ticker/ISIN or filing record prevented evaluation.',
      suggestedResearchCheck: 'Audit exchange feed ingestion logs and ISIN mapping table.',
    };
  }
  if (input.hasCorporateActionAdjustment || Math.abs(input.dailyReturnPct) > 25) {
    return {
      rootCause: 'CORPORATE_ACTION_ADJUSTMENT',
      explanation: `Extreme move (${input.dailyReturnPct.toFixed(2)}%) resembles split, bonus, demerger, or rights adjustment.`,
      suggestedResearchCheck: 'Verify ex-date corporate action ratio before treating as a real move.',
    };
  }
  if (input.isSme || input.turnoverCr < input.minTurnoverCr) {
    return {
      rootCause: 'LOW_LIQUIDITY_PRICE_MOVEMENT',
      explanation: input.isSme
        ? 'SME segment stock excluded from strict Mainboard rankings.'
        : `Daily turnover ₹${input.turnoverCr.toFixed(2)} Cr was below the ₹${input.minTurnoverCr} Cr liquidity gate.`,
      suggestedResearchCheck: 'Review in SME / Low-Liquidity bucket rather than weakening strict gates.',
    };
  }
  if (input.wasKnownBeforeOpen && !input.wasInPredictions) {
    return {
      rootCause: 'MODEL_FAILURE',
      explanation: 'Verified catalyst existed before market open but was scored below alert threshold.',
      suggestedResearchCheck: 'Audit factor weights and EPS materiality threshold on this event type.',
    };
  }
  if (input.hadScheduledEventUnknownDirection) {
    return {
      rootCause: 'SCHEDULED_EVENT_UNKNOWN_DIRECTION',
      explanation: 'Scheduled event (e.g., results/regulatory verdict) carried unknown outcome before release.',
      suggestedResearchCheck: 'Track in Upcoming Events Calendar as a pre-event watch item.',
    };
  }
  if (input.catalystPublishedDuringMarket) {
    return {
      rootCause: 'DISCOVERABLE_ONLY_DURING_MARKET_HOURS',
      explanation: 'Catalyst was disseminated intraday after the 08:45 IST pre-market cutoff.',
      suggestedResearchCheck: 'Use intraday announcement monitoring when live filing API is connected.',
    };
  }
  if (input.hadUnverifiedRumour) {
    return {
      rootCause: 'UNVERIFIED_MARKET_MOVEMENT',
      explanation: 'Move aligned with unverified rumour or social media speculation, rightly suppressed.',
      suggestedResearchCheck: 'Wait for official NSE/BSE clarification before flagging.',
    };
  }
  if (input.wasKnownBeforeOpen) {
    return {
      rootCause: 'DISCOVERABLE_BEFORE_OPEN',
      explanation: 'Catalyst appeared prior to market open; verify dissemination timestamp vs cutoff.',
      suggestedResearchCheck: 'Confirm exact exchange timestamp in filing archive.',
    };
  }
  return {
    rootCause: 'NO_IDENTIFIABLE_PUBLIC_CATALYST',
    explanation: 'No verified public catalyst attached in connected feeds (could be flow-driven or unindexed filing).',
    suggestedResearchCheck: 'Run live Gemini Filing Check or verify directly on NSE/BSE announcements.',
  };
}

// ---------------------------------------------------------------------------
// 5. Backtesting & Calibration Metrics (Section 16)
// ---------------------------------------------------------------------------

export function computeBacktestMetrics(input: {
  mode: BmpScanMode;
  strategy: string;
  predictions: BmpImmutablePrediction[];
  outcomes: BmpPredictionOutcome[];
  totalMarketSessions?: number;
  actualPositiveBaseRatePct?: number;
  missedOpportunitiesCount?: number;
  costAssumptions?: {
    brokerageBps: number;
    sttAndTaxesBps: number;
    slippageBps: number;
    spreadBps: number;
  };
}): BmpBacktestMetrics {
  const cost = input.costAssumptions ?? {
    brokerageBps: 5,
    sttAndTaxesBps: 15,
    slippageBps: 20,
    spreadBps: 15,
  };
  const roundTripCostPct = ((cost.brokerageBps + cost.sttAndTaxesBps + cost.slippageBps + cost.spreadBps) * 2) / 100;

  const outcomeByPred = new Map<string, BmpPredictionOutcome>();
  for (const o of input.outcomes) outcomeByPred.set(o.predictionId, o);

  const pairs = input.predictions
    .map((p) => ({ pred: p, out: outcomeByPred.get(p.predictionId) }))
    .filter((x): x is { pred: BmpImmutablePrediction; out: BmpPredictionOutcome } => Boolean(x.out));

  if (pairs.length < 5) {
    return {
      status: 'INSUFFICIENT_DATA',
      sampleSize: pairs.length,
      dateRange: null,
      mode: input.mode,
      strategy: input.strategy,
      totalPredictions: input.predictions.length,
      correctPredictions: pairs.filter((x) => x.out.closingTargetAchieved).length,
      incorrectPredictions: pairs.filter((x) => !x.out.closingTargetAchieved).length,
      missedOpportunities: input.missedOpportunitiesCount ?? 0,
      falsePositives: pairs.filter((x) => (x.pred.predictedDirection === 'UP' || x.pred.predictedDirection === 'DOWN') && !x.out.closingTargetAchieved).length,
      falseNegatives: input.missedOpportunitiesCount ?? 0,
      bullishPrecisionPct: null,
      bearishPrecisionPct: null,
      recallPct: null,
      f1Score: null,
      prAuc: null,
      brierScore: null,
      baseRatePct: input.actualPositiveBaseRatePct ?? null,
      liftOverBaseRate: null,
      avgFavourableMovePct: null,
      avgAdverseMovePct: null,
      maxDrawdownPct: null,
      netOfCostReturnPct: null,
      costAssumptions: cost,
      calibrationBins: [],
      message: 'Insufficient evaluated historical prediction–outcome pairs (minimum 5 required for summary metrics; 200+ recommended for ML calibration).',
    };
  }

  const bullPairs = pairs.filter((x) => x.pred.predictedDirection === 'UP');
  const bearPairs = pairs.filter((x) => x.pred.predictedDirection === 'DOWN');
  const bullTP = bullPairs.filter((x) => x.out.closingTargetAchieved).length;
  const bearTP = bearPairs.filter((x) => x.out.closingTargetAchieved).length;
  const totalTP = bullTP + bearTP;
  const totalFP = bullPairs.length + bearPairs.length - totalTP;
  const totalFN = input.missedOpportunitiesCount ?? 0;

  const bullPrec = bullPairs.length > 0 ? (bullTP / bullPairs.length) * 100 : null;
  const bearPrec = bearPairs.length > 0 ? (bearTP / bearPairs.length) * 100 : null;
  const overallPrec = bullPairs.length + bearPairs.length > 0 ? totalTP / (bullPairs.length + bearPairs.length) : 0;
  const recall = totalTP + totalFN > 0 ? totalTP / (totalTP + totalFN) : null;
  const f1Score = recall !== null && overallPrec + recall > 0 ? (2 * overallPrec * recall) / (overallPrec + recall) : null;

  // Brier score only when probabilities exist
  const probPairs = pairs.filter((x) => x.pred.probPlus10Pct !== null || x.pred.probMinus10Pct !== null);
  let brierScore: number | null = null;
  if (probPairs.length > 0) {
    const sumSq = probPairs.reduce((acc, x) => {
      const p = ((x.pred.predictedDirection === 'DOWN' ? x.pred.probMinus10Pct : x.pred.probPlus10Pct) ?? 0) / 100;
      const y = x.out.closingTargetAchieved ? 1 : 0;
      return acc + (p - y) ** 2;
    }, 0);
    brierScore = sumSq / probPairs.length;
  }

  const avgFav = pairs.reduce((a, x) => a + x.out.maxFavourableExcursionPct, 0) / pairs.length;
  const avgAdv = pairs.reduce((a, x) => a + x.out.maxAdverseExcursionPct, 0) / pairs.length;
  const execReturns = pairs
    .filter((x) => !x.out.movedBeforeExecutableEntry && x.out.achievableReturnPct !== null)
    .map((x) => (x.out.achievableReturnPct as number) - roundTripCostPct);

  let equity = 100;
  let peak = 100;
  let maxDd = 0;
  for (const r of execReturns) {
    equity *= 1 + r / 100;
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }
  const netOfCostReturnPct = execReturns.length > 0 ? execReturns.reduce((a, b) => a + b, 0) / execReturns.length : null;

  const dates = pairs.map((x) => x.pred.targetSession).sort();
  const baseRate = input.actualPositiveBaseRatePct ?? null;
  const liftOverBaseRate = baseRate && baseRate > 0 ? (overallPrec * 100) / baseRate : null;

  // Calibration bins from score bands
  const binDefs = [
    { label: '0–49', lo: 0, hi: 49.99 },
    { label: '50–64', lo: 50, hi: 64.99 },
    { label: '65–74', lo: 65, hi: 74.99 },
    { label: '75–84', lo: 75, hi: 84.99 },
    { label: '85–100', lo: 85, hi: 100 },
  ];
  const calibrationBins = binDefs
    .map((b) => {
      const sub = pairs.filter((x) => x.pred.researchScore >= b.lo && x.pred.researchScore <= b.hi);
      if (sub.length === 0) return null;
      const hits = sub.filter((x) => x.out.closingTargetAchieved).length;
      const meanScore = sub.reduce((a, x) => a + x.pred.researchScore, 0) / sub.length;
      return {
        bucketLabel: b.label,
        predictedMeanPct: meanScore,
        actualRatePct: (hits / sub.length) * 100,
        count: sub.length,
      };
    })
    .filter((b): b is NonNullable<typeof b> => b !== null);

  return {
    status: pairs.length >= 200 ? 'VALIDATED' : 'INSUFFICIENT_DATA',
    sampleSize: pairs.length,
    dateRange: dates.length > 0 ? `${dates[0]} to ${dates[dates.length - 1]}` : null,
    mode: input.mode,
    strategy: input.strategy,
    totalPredictions: pairs.length,
    correctPredictions: totalTP,
    incorrectPredictions: totalFP,
    missedOpportunities: totalFN,
    falsePositives: totalFP,
    falseNegatives: totalFN,
    bullishPrecisionPct: bullPrec,
    bearishPrecisionPct: bearPrec,
    recallPct: recall !== null ? recall * 100 : null,
    f1Score,
    prAuc: null, // Computed once continuous calibrated probabilities are validated
    brierScore,
    baseRatePct: baseRate,
    liftOverBaseRate,
    avgFavourableMovePct: avgFav,
    avgAdverseMovePct: avgAdv,
    maxDrawdownPct: maxDd,
    netOfCostReturnPct,
    costAssumptions: cost,
    calibrationBins,
    message:
      pairs.length >= 200
        ? `Summary evaluated across ${pairs.length} logged prediction–outcome pairs.`
        : `Evaluated ${pairs.length} pairs. At least 200+ out-of-sample pairs across market regimes are needed before enabling probability calibration.`,
  };
}

// ---------------------------------------------------------------------------
// 6. Mandatory Regression Research Cases (Section 28 — Synthetic Specs)
// ---------------------------------------------------------------------------

export const REGRESSION_RESEARCH_CASES: BmpRegressionCase[] = [
  {
    id: 'reg_cupid',
    symbol: 'CUPID',
    reportedMoveApprox: '+12% to +15% (case study)',
    scenarioTitle: 'Verified Corporate Catalyst vs Early Discovery',
    eventTiming: 'Pre-market / early dissemination check',
    expectedSystemBehavior: [
      'Check exact exchange dissemination timestamp vs 08:45 IST pre-market cutoff.',
      'Quantify financial materiality against TTM revenue and market cap.',
      'Flag as PRE_MOVE only if current move <3%; otherwise label EARLY_MOVEMENT or TARGET_ALREADY_REACHED.',
      'Store full factor breakdown and source links immutably.',
    ],
    keyLesson: 'Verify whether the move was genuinely predictable before open versus already absorbed at the bell.',
    isSyntheticRegressionSpec: true,
  },
  {
    id: 'reg_patanjali',
    symbol: 'PATANJALI',
    reportedMoveApprox: 'High-impact corporate/regulatory move (case study)',
    scenarioTitle: 'Large-Cap News Corroboration & Commodity/Regulatory Sensitivity',
    eventTiming: 'Event-window dependent',
    expectedSystemBehavior: [
      'Require Level 1 exchange/regulatory filing or Level 2 corroboration.',
      'Separate verified facts from speculative commentary and counterarguments.',
      'Compute EPS sensitivity with pass-through assumptions before assigning UP/DOWN.',
    ],
    keyLesson: 'High liquidity reduces execution friction, but high-profile headlines require strict fact verification.',
    isSyntheticRegressionSpec: true,
  },
  {
    id: 'reg_ujin',
    symbol: 'UJIN PHARMA',
    reportedMoveApprox: 'Extreme spike / thin liquidity (case study)',
    scenarioTitle: 'Liquidity & Price-Band Gate Test',
    eventTiming: 'Intraday or illiquid session',
    expectedSystemBehavior: [
      'Evaluate ₹20 price, 20-session history, 18/20 active sessions, ₹5 Cr turnover, and price band >10%.',
      'Quarantine in LOW_LIQUIDITY or SME bucket if gates fail — do NOT lower gates to catch it.',
      'Classify missed moves cleanly as LOW_LIQUIDITY_PRICE_MOVEMENT.',
    ],
    keyLesson: 'Never weaken strict liquidity rules simply to increase apparent recall on untradable stocks.',
    isSyntheticRegressionSpec: true,
  },
  {
    id: 'reg_ndl',
    symbol: 'NDL VENTURES',
    reportedMoveApprox: 'Corporate action / restructuring (case study)',
    scenarioTitle: 'Corporate Action & Price-Adjustment Review',
    eventTiming: 'Ex-date / restructuring window',
    expectedSystemBehavior: [
      'Flag any unadjusted |move| >25% or active split/bonus/demerger/restructuring into CORPORATE_ACTION_REVIEW.',
      'Do NOT score unadjusted price jumps as fundamental bullish/bearish alpha.',
      'Record adjustment factor with explicit formula when terms are verified.',
    ],
    keyLesson: 'Unadjusted corporate actions are the #1 source of false positive >10% targets in backtests.',
    isSyntheticRegressionSpec: true,
  },
  {
    id: 'reg_goodluck',
    symbol: 'GOODLUCK',
    reportedMoveApprox: 'Order win / capacity expansion (case study)',
    scenarioTitle: 'Order-Win Annualization & Margin Materiality',
    eventTiming: 'Post-market / pre-market filing',
    expectedSystemBehavior: [
      'Annualize multi-year contract value across execution period.',
      'Compute % of TTM revenue, % of order book, and conservative after-tax EPS impact.',
      'Apply uniform 10-point rule requiring bear/base/bull range not crossing zero.',
    ],
    keyLesson: 'Headline order value can mislead; always annualize and apply realistic after-tax margin assumptions.',
    isSyntheticRegressionSpec: true,
  },
  {
    id: 'reg_shemaroo_hb',
    symbol: 'SHEMAROO / HBSTOCK',
    reportedMoveApprox: 'Mixed / sharp move with limited public news (case study)',
    scenarioTitle: 'No-Catalyst & Unverified Rumour Handling',
    eventTiming: 'Post-move forensic review',
    expectedSystemBehavior: [
      'Do NOT fabricate a catalyst narrative after seeing a >10% move.',
      'Classify honestly as NO_IDENTIFIABLE_PUBLIC_CATALYST or UNVERIFIED_MARKET_MOVEMENT.',
      'Suppress speculative alerts without Level 1/Level 2 evidence.',
    ],
    keyLesson: 'Admitting "no identifiable public catalyst" protects model integrity far better than hindsight rationalization.',
    isSyntheticRegressionSpec: true,
  },
];
