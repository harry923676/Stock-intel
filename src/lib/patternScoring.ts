import { detectCupPattern, type CupEngineDetection } from './cupPatternDetector.ts';
import { detectDoubleTop, type DoubleTopEngineDetection } from './doubleTopDetector.ts';
import { computeFullIndicators, type IndicatorSeriesPack } from './patternIndicators.ts';
import { detectSwingPivots, sanitizeAndAdjustCandles } from './patternSwings.ts';
import type {
  AdjustedOhlcvCandle,
  CupMetrics,
  DetectedPatternRecord,
  DoubleTopMetrics,
  OpportunityRankingBreakdown,
  PatternLabel,
  PatternScannerConfig,
  PatternScoreBreakdown,
  QualityClassification,
  ScoreComponentItem,
  StockMarketDataRecord,
  TechnicalIndicatorSuite,
  VerificationStatusClass,
} from '../types/patterns.ts';

export function classifyQualityScore(score: number): QualityClassification {
  if (score >= 90) return 'Exceptional Structure';
  if (score >= 80) return 'Very Strong Structure';
  if (score >= 70) return 'Strong Structure';
  if (score >= 60) return 'Moderate Structure';
  if (score >= 50) return 'Weak Structure';
  return 'Low Quality';
}

function classifyMarketCap(mcapCr: number | null): DetectedPatternRecord['marketCapCategory'] {
  if (mcapCr === null || !Number.isFinite(mcapCr) || mcapCr <= 0) return 'Unknown';
  if (mcapCr >= 20_000) return 'Large Cap';
  if (mcapCr >= 5_000) return 'Mid Cap';
  return 'Small Cap';
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * Evaluates equivalence between Candle Engine A and Close Engine B.
 * Equivalent when corresponding pivots occur within <= enginePivotMaxSessionDiff sessions
 * and key resistance/support levels agree within <= engineLevelTolerancePct.
 */
function checkDoubleTopEngineAgreement(
  candleDet: DoubleTopEngineDetection | null,
  closeDet: DoubleTopEngineDetection | null,
  config: PatternScannerConfig
): {
  candleVerified: boolean;
  closingVerified: boolean;
  sessionDelta: number | null;
  levelDiffPct: number | null;
  status: VerificationStatusClass;
} {
  const candleHas = Boolean(candleDet);
  const closeHas = Boolean(closeDet);

  if (candleDet && closeDet) {
    const dtA = candleDet.metrics;
    const dtB = closeDet.metrics;
    const d1 = Math.abs(dtA.p1Index - dtB.p1Index);
    const d2 = Math.abs(dtA.p2Index - dtB.p2Index);
    const dV = Math.abs(dtA.valleyIndex - dtB.valleyIndex);
    const sessionDelta = Math.max(d1, d2, dV);

    const neckMean = (dtA.effectiveNecklinePrice + dtB.effectiveNecklinePrice) / 2;
    const levelDiffPct =
      neckMean > 0
        ? (Math.abs(dtA.effectiveNecklinePrice - dtB.effectiveNecklinePrice) / neckMean) * 100
        : 0;

    const primary = dtA;
    if (primary.invalidatedBeforeBreakdown || primary.failedBreakdown) {
      return {
        candleVerified: true,
        closingVerified: true,
        sessionDelta,
        levelDiffPct,
        status: 'Invalidated Structure',
      };
    }

    const withinWindow =
      sessionDelta <= config.enginePivotMaxSessionDiff &&
      levelDiffPct <= config.engineLevelTolerancePct;

    if (withinWindow) {
      return {
        candleVerified: true,
        closingVerified: true,
        sessionDelta,
        levelDiffPct,
        status: 'Candle and Closing Price Verified',
      };
    }
    return {
      candleVerified: true,
      closingVerified: true,
      sessionDelta,
      levelDiffPct,
      status:
        primary.stage === 'STAGE 1 — Potential Double Top'
          ? 'Developing Structure'
          : 'Candlestick Verified Only',
    };
  }

  const solo = candleDet ?? closeDet;
  if (solo?.metrics.invalidatedBeforeBreakdown || solo?.metrics.failedBreakdown) {
    return {
      candleVerified: candleHas,
      closingVerified: closeHas,
      sessionDelta: null,
      levelDiffPct: null,
      status: 'Invalidated Structure',
    };
  }
  if (solo?.metrics.stage === 'STAGE 1 — Potential Double Top') {
    return {
      candleVerified: candleHas,
      closingVerified: closeHas,
      sessionDelta: null,
      levelDiffPct: null,
      status: 'Developing Structure',
    };
  }
  return {
    candleVerified: candleHas,
    closingVerified: closeHas,
    sessionDelta: null,
    levelDiffPct: null,
    status: candleHas ? 'Candlestick Verified Only' : 'Closing Price Verified Only',
  };
}

function checkCupEngineAgreement(
  candleDet: CupEngineDetection | null,
  closeDet: CupEngineDetection | null,
  config: PatternScannerConfig
): {
  candleVerified: boolean;
  closingVerified: boolean;
  sessionDelta: number | null;
  levelDiffPct: number | null;
  status: VerificationStatusClass;
} {
  const candleHas = Boolean(candleDet);
  const closeHas = Boolean(closeDet);

  if (candleDet && closeDet) {
    const cA = candleDet.metrics;
    const cB = closeDet.metrics;
    const dLeft = Math.abs(cA.leftRimIndex - cB.leftRimIndex);
    const dBot = Math.abs(cA.cupBottomIndex - cB.cupBottomIndex);
    const sessionDelta = Math.max(dLeft, dBot);

    const lvlMean = (cA.breakoutLevel + cB.breakoutLevel) / 2;
    const levelDiffPct =
      lvlMean > 0 ? (Math.abs(cA.breakoutLevel - cB.breakoutLevel) / lvlMean) * 100 : 0;

    if (cA.failedBreakout || cA.invalidatedSetup || cB.failedBreakout) {
      return {
        candleVerified: true,
        closingVerified: true,
        sessionDelta,
        levelDiffPct,
        status: 'Invalidated Structure',
      };
    }

    if (
      sessionDelta <= config.enginePivotMaxSessionDiff &&
      levelDiffPct <= config.engineLevelTolerancePct
    ) {
      return {
        candleVerified: true,
        closingVerified: true,
        sessionDelta,
        levelDiffPct,
        status: 'Candle and Closing Price Verified',
      };
    }
    return {
      candleVerified: true,
      closingVerified: true,
      sessionDelta,
      levelDiffPct,
      status: cA.cupRecoveryPct < 75 ? 'Developing Structure' : 'Candlestick Verified Only',
    };
  }

  const solo = candleDet ?? closeDet;
  if (solo?.metrics.failedBreakout || solo?.metrics.invalidatedSetup) {
    return {
      candleVerified: candleHas,
      closingVerified: closeHas,
      sessionDelta: null,
      levelDiffPct: null,
      status: 'Invalidated Structure',
    };
  }
  if (solo && solo.metrics.cupRecoveryPct < 75) {
    return {
      candleVerified: candleHas,
      closingVerified: closeHas,
      sessionDelta: null,
      levelDiffPct: null,
      status: 'Developing Structure',
    };
  }
  return {
    candleVerified: candleHas,
    closingVerified: closeHas,
    sessionDelta: null,
    levelDiffPct: null,
    status: candleHas ? 'Candlestick Verified Only' : 'Closing Price Verified Only',
  };
}

/**
 * 100-point Double Top Quality Score (strictly calibrated; never rewards missing data):
 * - Peak similarity: 20
 * - Intermediate correction: 10
 * - Previous uptrend: 10
 * - Pattern duration: 10
 * - Second peak rejection: 10
 * - Volume behaviour: 10
 * - Bearish momentum divergence: 10
 * - Neckline clarity: 10
 * - Candle and closing agreement: 10
 */
export function scoreDoubleTopPattern(
  dt: DoubleTopMetrics,
  indicators: TechnicalIndicatorSuite,
  verification: VerificationStatusClass,
  candles: AdjustedOhlcvCandle[]
): PatternScoreBreakdown {
  const unavailable: string[] = [];
  const components: ScoreComponentItem[] = [];

  // 1. Peak similarity (20)
  let peakPts = 0;
  if (dt.stage === 'STAGE 1 — Potential Double Top') {
    peakPts = clamp(12 - dt.peakDiffPct * 2, 4, 12);
    unavailable.push('Confirmed P2 symmetry (pending second peak completion)');
  } else if (dt.peakDiffPct <= 1.0) peakPts = 20;
  else if (dt.peakDiffPct <= 2.0) peakPts = 17;
  else if (dt.peakDiffPct <= 3.0) peakPts = 13;
  else if (dt.peakDiffPct <= 5.0) peakPts = 7;
  components.push({
    key: 'peak_similarity',
    label: 'Peak Similarity',
    score: round1(peakPts),
    maxScore: 20,
    available: dt.stage !== 'STAGE 1 — Potential Double Top',
    formulaNote: '0-1%=20, 1-2%=17, 2-3%=13, 3-5%=7',
    reason: `Peak diff ${dt.peakDiffPct.toFixed(2)}% (${dt.symmetryClass})`,
  });

  // 2. Intermediate correction (10)
  let corrPts = 0;
  if (dt.correctionPct >= 8 && dt.correctionPct <= 25) corrPts = 10;
  else if (dt.correctionPct >= 5 && dt.correctionPct <= 35) corrPts = 7;
  else corrPts = 3;
  components.push({
    key: 'intermediate_correction',
    label: 'Intermediate Correction',
    score: corrPts,
    maxScore: 10,
    available: true,
    formulaNote: '8–25% preferred=10, 5–35% valid=7',
    reason: `Valley correction ${dt.correctionPct.toFixed(1)}% below peaks`,
  });

  // 3. Previous uptrend (10)
  let upPts = 0;
  if (dt.priorUptrendPct >= 25 && indicators.sma50Rising) upPts = 10;
  else if (dt.priorUptrendPct >= 20) upPts = 8;
  else if (dt.priorUptrendPct >= 15) upPts = 6;
  if (indicators.sma50Rising && upPts < 10) upPts = Math.min(10, upPts + 2);
  components.push({
    key: 'previous_uptrend',
    label: 'Previous Uptrend',
    score: upPts,
    maxScore: 10,
    available: true,
    formulaNote: '>=15% gain (+bonus >=25% & rising SMA50)',
    reason: `Prior gain +${dt.priorUptrendPct.toFixed(1)}% in ${dt.priorUptrendBars}d${indicators.sma50Rising ? ' with rising SMA50' : ''}`,
  });

  // 4. Pattern duration (10)
  let durPts = 0;
  if (dt.separationBars >= 20 && dt.separationBars <= 80) durPts = 10;
  else if (dt.separationBars >= 10 && dt.separationBars <= 150) durPts = 7;
  else durPts = 3;
  components.push({
    key: 'pattern_duration',
    label: 'Pattern Duration',
    score: durPts,
    maxScore: 10,
    available: true,
    formulaNote: '20–80 sessions=10, 10–150 valid=7',
    reason: `${dt.separationBars} sessions between P1 and P2`,
  });

  // 5. Second peak rejection (10)
  const rejCount = dt.rejectionSignals.filter(
    (s) => !s.includes('RSI') && !s.includes('MACD') && !s.includes('volume')
  ).length;
  const rejPts = dt.stage === 'STAGE 1 — Potential Double Top' ? 0 : Math.min(10, rejCount * 4 + (rejCount > 0 ? 2 : 0));
  if (dt.stage === 'STAGE 1 — Potential Double Top') {
    unavailable.push('Second peak candlestick rejection');
  }
  components.push({
    key: 'p2_rejection',
    label: 'Second Peak Rejection',
    score: rejPts,
    maxScore: 10,
    available: dt.stage !== 'STAGE 1 — Potential Double Top',
    formulaNote: 'Candlestick reversal & lower-close signals at P2',
    reason:
      dt.rejectionSignals.length > 0
        ? dt.rejectionSignals.slice(0, 3).join(', ')
        : 'No bearish candlestick rejection yet at P2',
  });

  // 6. Volume behaviour (10)
  let volPts = 0;
  const weakBuyingVol = dt.rejectionSignals.some((s) => s.includes('volume'));
  if (weakBuyingVol) volPts += 4;
  if (dt.volumeConfirmedBreakdown) volPts += 6;
  else if (indicators.obvTrend === 'Falling' || indicators.adLineTrend === 'Distribution') volPts += 4;
  else if (indicators.relativeVolume !== null && indicators.relativeVolume >= 1.2 && indicators.dayChangePct < 0) volPts += 3;
  volPts = Math.min(10, volPts);
  if (!dt.breakdownConfirmed) {
    unavailable.push('Breakdown volume expansion (>=1.5x 20D avg)');
  }
  components.push({
    key: 'volume_behaviour',
    label: 'Volume Behaviour',
    score: volPts,
    maxScore: 10,
    available: dt.breakdownConfirmed || weakBuyingVol,
    formulaNote: 'Weak P2 volume (4) + distribution/breakdown >=1.5x vol (6)',
    reason: dt.volumeConfirmedBreakdown
      ? 'Breakdown confirmed with >=1.5x volume'
      : weakBuyingVol
      ? 'Lower buying volume on P2'
      : 'Awaiting breakdown volume surge',
  });

  // 7. Bearish momentum divergence (10)
  let divPts = 0;
  const hasRsiDiv = dt.rejectionSignals.some((s) => s.includes('RSI')) || indicators.bearishDivergence;
  const hasMacdDiv = dt.rejectionSignals.some((s) => s.includes('MACD'));
  if (hasRsiDiv && hasMacdDiv) divPts = 10;
  else if (hasRsiDiv || hasMacdDiv) divPts = 7;
  else if (indicators.rsiWeakening || indicators.macdWeakening) divPts = 4;
  components.push({
    key: 'bearish_divergence',
    label: 'Bearish Momentum Divergence',
    score: divPts,
    maxScore: 10,
    available: true,
    formulaNote: 'RSI + MACD divergence=10, either=7, weakening=4',
    reason: hasRsiDiv || hasMacdDiv ? 'Bearish RSI/MACD divergence present' : 'Momentum divergence mild/absent',
  });

  // 8. Neckline clarity (10)
  const neckDiffPct =
    dt.effectiveNecklinePrice > 0
      ? (Math.abs(dt.candleNecklinePrice - dt.closeNecklinePrice) / dt.effectiveNecklinePrice) * 100
      : 0;
  let neckTouches = 0;
  const neckTol = dt.effectiveNecklinePrice * 0.015;
  for (let k = dt.p1Index; k < candles.length; k++) {
    if (Math.abs(candles[k].low - dt.effectiveNecklinePrice) <= neckTol) {
      neckTouches++;
    }
  }
  let neckPts = 5;
  if (neckDiffPct <= 0.8) neckPts += 3;
  else if (neckDiffPct <= 1.5) neckPts += 2;
  if (neckTouches >= 3) neckPts += 2;
  else if (neckTouches >= 2) neckPts += 1;
  neckPts = Math.min(10, neckPts);
  components.push({
    key: 'neckline_clarity',
    label: 'Neckline Clarity',
    score: neckPts,
    maxScore: 10,
    available: true,
    formulaNote: 'Candle vs Close neckline alignment + horizontal touches',
    reason: `Candle ₹${dt.candleNecklinePrice.toFixed(1)} vs Close ₹${dt.closeNecklinePrice.toFixed(1)}`,
  });

  // 9. Candle & closing agreement (10)
  let agreePts = 0;
  if (verification === 'Candle and Closing Price Verified') agreePts = 10;
  else if (verification === 'Candlestick Verified Only' || verification === 'Closing Price Verified Only') agreePts = 4;
  else if (verification === 'Developing Structure') agreePts = 3;
  components.push({
    key: 'dual_agreement',
    label: 'Candle & Closing Agreement',
    score: agreePts,
    maxScore: 10,
    available: true,
    formulaNote: 'Both engines within 5d & tolerance=10, single engine=4',
    reason: verification,
  });

  const totalScore = round1(components.reduce((acc, c) => acc + c.score, 0));
  const maxPossibleAvailable = components
    .filter((c) => c.available)
    .reduce((acc, c) => acc + c.maxScore, 0);

  return {
    totalScore,
    maxPossibleAvailable,
    evidenceCoveragePct: Math.round(maxPossibleAvailable),
    classification: classifyQualityScore(totalScore),
    unavailableMeasurements: unavailable,
    components,
  };
}

/**
 * 100-point Cup Quality Score (strictly calibrated; never rewards missing data):
 * - Rounded U-shape quality: 20
 * - Cup depth suitability: 10
 * - Rim symmetry: 10
 * - Cup duration: 10
 * - Bottom stabilisation: 10
 * - Recovery strength: 10
 * - Volume behaviour: 10
 * - Relative strength: 10
 * - Candle and closing agreement: 10
 */
export function scoreCupPattern(
  cup: CupMetrics,
  indicators: TechnicalIndicatorSuite,
  verification: VerificationStatusClass
): PatternScoreBreakdown {
  const unavailable: string[] = [];
  const components: ScoreComponentItem[] = [];

  // 1. Rounded U-shape quality (20)
  const r2 = cup.roundedness.rSquared;
  let uPts = 0;
  if (r2 >= 0.88) uPts = 16;
  else if (r2 >= 0.80) uPts = 13;
  else if (r2 >= 0.70) uPts = 10;
  if (cup.roundedness.vFitAdvantage <= -0.02) uPts += 4;
  else if (cup.roundedness.vFitAdvantage <= 0.02) uPts += 2;
  uPts = Math.min(20, uPts);
  components.push({
    key: 'rounded_u_quality',
    label: 'Rounded U-Shape Quality',
    score: round1(uPts),
    maxScore: 20,
    available: true,
    formulaNote: 'Quadratic R² (up to 16) + U-over-V advantage (up to 4)',
    reason: `Quadratic R²=${r2.toFixed(2)} vs V-fit R²=${cup.roundedness.vShapeRSquared.toFixed(2)}`,
  });

  // 2. Cup depth suitability (10)
  let depthPts = 0;
  if (cup.cupDepthPct >= 12 && cup.cupDepthPct <= 33) depthPts = 10;
  else if (cup.cupDepthPct >= 8 && cup.cupDepthPct <= 40) depthPts = 7;
  else if (cup.cupDepthPct <= 50) depthPts = 4;
  components.push({
    key: 'cup_depth',
    label: 'Cup Depth Suitability',
    score: depthPts,
    maxScore: 10,
    available: true,
    formulaNote: '12–33% Standard=10, 8–40%=7, 40–50%=4',
    reason: `${cup.cupDepthPct.toFixed(1)}% (${cup.depthClass})`,
  });

  // 3. Rim symmetry (10)
  const rimPending = cup.cupRecoveryPct < 90;
  let rimPts = 0;
  if (rimPending) {
    rimPts = 3;
    unavailable.push('Final right-rim symmetry (recovery < 90%)');
  } else if (cup.rimDiffPct <= 1.5) rimPts = 10;
  else if (cup.rimDiffPct <= 3.0) rimPts = 8;
  else if (cup.rimDiffPct <= 5.0) rimPts = 5;
  components.push({
    key: 'rim_symmetry',
    label: 'Rim Symmetry',
    score: rimPts,
    maxScore: 10,
    available: !rimPending,
    formulaNote: '<=1.5%=10, <=3%=8, <=5%=5',
    reason: `Left vs Right rim difference ${cup.rimDiffPct.toFixed(2)}%`,
  });

  // 4. Cup duration (10)
  let durPts = 0;
  if (cup.cupDurationBars >= 45 && cup.cupDurationBars <= 180) durPts = 10;
  else if (cup.cupDurationBars >= 30 && cup.cupDurationBars <= 300) durPts = 7;
  else durPts = 4;
  components.push({
    key: 'cup_duration',
    label: 'Cup Duration',
    score: durPts,
    maxScore: 10,
    available: true,
    formulaNote: '45–180 sessions=10, 30–300=7, 301–500=4',
    reason: `${cup.cupDurationBars} trading sessions`,
  });

  // 5. Bottom stabilisation (10)
  const dwell = cup.roundedness.bottomDwellPct;
  let botPts = 0;
  if (dwell >= 25) botPts = 10;
  else if (dwell >= 18) botPts = 8;
  else if (dwell >= 10) botPts = 6;
  components.push({
    key: 'bottom_stabilisation',
    label: 'Bottom Stabilisation',
    score: botPts,
    maxScore: 10,
    available: true,
    formulaNote: '>=25% dwell in bottom 15% zone=10, >=18%=8, >=10%=6',
    reason: `${dwell.toFixed(1)}% of duration spent in bottom 15% zone`,
  });

  // 6. Recovery strength (10)
  let recPts = 0;
  if (cup.breakoutConfirmed || cup.cupRecoveryPct >= 97) recPts = 10;
  else if (cup.cupRecoveryPct >= 90) recPts = 8;
  else if (cup.cupRecoveryPct >= 80) recPts = 7;
  else if (cup.cupRecoveryPct >= 60) recPts = 5;
  else recPts = 3;
  components.push({
    key: 'recovery_strength',
    label: 'Recovery Strength',
    score: recPts,
    maxScore: 10,
    available: true,
    formulaNote: '>=97%=10, >=90%=8, >=80%=7, >=60%=5',
    reason: `${cup.cupRecoveryPct.toFixed(1)}% (${cup.recoveryClass})`,
  });

  // 7. Volume behaviour (10)
  let volPts = 0;
  if (cup.volumeDryUpAtBottom) volPts += 3;
  if (cup.volumeAccumulationOnRecovery) volPts += 3;
  if (cup.volumeConfirmedBreakout || cup.handle.decliningVolume) volPts += 4;
  else if (indicators.obvTrend === 'Rising' || indicators.adLineTrend === 'Accumulation') volPts += 2;
  volPts = Math.min(10, volPts);
  if (!cup.breakoutConfirmed) {
    unavailable.push('Breakout volume expansion (>=1.5x 20D avg)');
  }
  components.push({
    key: 'volume_behaviour',
    label: 'Volume Behaviour',
    score: volPts,
    maxScore: 10,
    available: cup.breakoutConfirmed || cup.volumeDryUpAtBottom || cup.volumeAccumulationOnRecovery,
    formulaNote: 'Bottom dry-up (3) + recovery accumulation (3) + breakout/handle vol (4)',
    reason: [
      cup.volumeDryUpAtBottom ? 'Bottom dry-up' : '',
      cup.volumeAccumulationOnRecovery ? 'Recovery accumulation' : '',
      cup.volumeConfirmedBreakout ? 'Breakout >=1.5x vol' : '',
    ]
      .filter(Boolean)
      .join(', ') || 'Neutral volume profile',
  });

  // 8. Relative strength (10)
  const rsVal = indicators.rsVsNifty500Pct ?? indicators.rsVsNifty50Pct;
  let rsPts = 0;
  if (rsVal === null) {
    unavailable.push('Benchmark Relative Strength');
  } else if (rsVal >= 8) rsPts = 10;
  else if (rsVal >= 3) rsPts = 8;
  else if (rsVal >= 0) rsPts = 5;
  else if (rsVal >= -3) rsPts = 2;
  components.push({
    key: 'relative_strength',
    label: 'Relative Strength vs Benchmark',
    score: rsPts,
    maxScore: 10,
    available: rsVal !== null,
    formulaNote: '20D RS vs NIFTY 500: >=8%=10, >=3%=8, >=0%=5',
    reason: rsVal !== null ? `${rsVal >= 0 ? '+' : ''}${rsVal.toFixed(1)}% vs benchmark` : 'Benchmark unavailable',
  });

  // 9. Candle & closing agreement (10)
  let agreePts = 0;
  if (verification === 'Candle and Closing Price Verified') agreePts = 10;
  else if (verification === 'Candlestick Verified Only' || verification === 'Closing Price Verified Only') agreePts = 4;
  else if (verification === 'Developing Structure') agreePts = 3;
  components.push({
    key: 'dual_agreement',
    label: 'Candle & Closing Agreement',
    score: agreePts,
    maxScore: 10,
    available: true,
    formulaNote: 'Both engines within 5d & tolerance=10, single engine=4',
    reason: verification,
  });

  const totalScore = round1(components.reduce((acc, c) => acc + c.score, 0));
  const maxPossibleAvailable = components
    .filter((c) => c.available)
    .reduce((acc, c) => acc + c.maxScore, 0);

  return {
    totalScore,
    maxPossibleAvailable,
    evidenceCoveragePct: Math.round(maxPossibleAvailable),
    classification: classifyQualityScore(totalScore),
    unavailableMeasurements: unavailable,
    components,
  };
}

/**
 * Ranking Engine (Section 19):
 * Developing: 40% quality, 20% proximity, 15% completion, 10% volume, 10% momentum, 5% RS
 * Confirmed:  40% quality, 20% confirmation strength & recency, 15% completion, 10% volume, 10% momentum, 5% RS
 * Never rewards missing data. Direction-aware for bearish Double Tops.
 */
export function computeOpportunityRanking(params: {
  bias: 'BULLISH' | 'BEARISH';
  qualityScore: number;
  isConfirmed: boolean;
  volumeConfirmed: boolean;
  confirmDate: string | null;
  asOfDate: string;
  distanceToTriggerPct: number;
  completionPct: number;
  indicators: TechnicalIndicatorSuite;
}): OpportunityRankingBreakdown {
  const { bias, qualityScore, isConfirmed, volumeConfirmed, distanceToTriggerPct, completionPct, indicators } = params;

  // 1. Quality (40%)
  const qNorm = clamp(qualityScore, 0, 100);

  // 2. Proximity (or Confirmation strength + recency if confirmed) (20%)
  let proxOrConfNorm = 0;
  let proxOrConfLabel = 'Proximity to Trigger';
  let proxOrConfDetail = '';
  if (isConfirmed) {
    proxOrConfLabel = 'Confirmation Strength & Recency';
    const daysSince = params.confirmDate
      ? Math.max(0, Math.round((Date.parse(params.asOfDate) - Date.parse(params.confirmDate)) / 86_400_000))
      : 5;
    const recencyPts = clamp(100 - daysSince * 4, 20, 100);
    proxOrConfNorm = volumeConfirmed ? Math.min(100, recencyPts * 0.75 + 25) : recencyPts * 0.65;
    proxOrConfDetail = `${volumeConfirmed ? 'Volume-confirmed' : 'Close-confirmed'}, ${daysSince}d ago`;
  } else {
    const absDist = Math.abs(distanceToTriggerPct);
    proxOrConfNorm = clamp(100 - absDist * 10, 0, 100);
    proxOrConfDetail = `${distanceToTriggerPct.toFixed(2)}% to trigger`;
  }

  // 3. Pattern Completion (15%)
  const compNorm = clamp(completionPct, 0, 100);

  // 4. Volume Confirmation (10%) — missing data gives 0
  let volNorm = 0;
  if (volumeConfirmed) {
    volNorm = 100;
  } else if (indicators.relativeVolume !== null) {
    const dirAligned = bias === 'BULLISH' ? indicators.dayChangePct >= 0 : indicators.dayChangePct <= 0;
    const baseRel = clamp((indicators.relativeVolume - 0.7) * 65, 0, 75);
    const obvBoost =
      (bias === 'BULLISH' && indicators.obvTrend === 'Rising') ||
      (bias === 'BEARISH' && indicators.obvTrend === 'Falling')
        ? 25
        : 0;
    volNorm = clamp((dirAligned ? baseRel : baseRel * 0.5) + obvBoost, 0, 100);
  }

  // 5. Momentum Confirmation (10%) — direction-aware
  let momNorm = 0;
  if (bias === 'BULLISH') {
    let pts = 0;
    if (indicators.rsi14 !== null && indicators.rsi14 >= 50 && indicators.rsi14 <= 75) pts += 35;
    if (indicators.rsiImproving) pts += 20;
    if (indicators.macdHistogram !== null && indicators.macdHistogram > 0) pts += 25;
    if (indicators.macdImproving) pts += 20;
    momNorm = clamp(pts, 0, 100);
  } else {
    let pts = 0;
    if (indicators.rsi14 !== null && indicators.rsi14 <= 50 && indicators.rsi14 >= 25) pts += 35;
    if (indicators.rsiWeakening || indicators.bearishDivergence) pts += 25;
    if (indicators.macdHistogram !== null && indicators.macdHistogram < 0) pts += 20;
    if (indicators.macdWeakening) pts += 20;
    momNorm = clamp(pts, 0, 100);
  }

  // 6. Relative Strength (5%) — direction-aware; missing returns 0
  let rsNorm = 0;
  const rs = indicators.rsVsNifty500Pct ?? indicators.rsVsNifty50Pct;
  if (rs !== null) {
    rsNorm =
      bias === 'BULLISH'
        ? clamp(50 + rs * 5, 0, 100)
        : clamp(50 - rs * 5, 0, 100);
  }

  const components = [
    {
      key: 'quality',
      label: 'Pattern Quality',
      weightPct: 40,
      normalizedValue: round1(qNorm),
      weightedContribution: round1(qNorm * 0.4),
      detail: `${qualityScore.toFixed(1)}/100 structure score`,
    },
    {
      key: 'trigger_or_confirm',
      label: proxOrConfLabel,
      weightPct: 20,
      normalizedValue: round1(proxOrConfNorm),
      weightedContribution: round1(proxOrConfNorm * 0.2),
      detail: proxOrConfDetail,
    },
    {
      key: 'completion',
      label: 'Pattern Completion',
      weightPct: 15,
      normalizedValue: round1(compNorm),
      weightedContribution: round1(compNorm * 0.15),
      detail: `${compNorm.toFixed(0)}% complete`,
    },
    {
      key: 'volume',
      label: 'Volume Confirmation',
      weightPct: 10,
      normalizedValue: round1(volNorm),
      weightedContribution: round1(volNorm * 0.1),
      detail:
        indicators.relativeVolume !== null
          ? `RelVol ${indicators.relativeVolume.toFixed(2)}x, OBV ${indicators.obvTrend}`
          : 'Volume data missing',
    },
    {
      key: 'momentum',
      label: 'Momentum Confirmation',
      weightPct: 10,
      normalizedValue: round1(momNorm),
      weightedContribution: round1(momNorm * 0.1),
      detail: `RSI ${indicators.rsi14 !== null ? indicators.rsi14.toFixed(1) : 'NA'} (${bias === 'BULLISH' ? 'bullish' : 'bearish'} check)`,
    },
    {
      key: 'relative_strength',
      label: 'Relative Strength',
      weightPct: 5,
      normalizedValue: round1(rsNorm),
      weightedContribution: round1(rsNorm * 0.05),
      detail: rs !== null ? `${rs >= 0 ? '+' : ''}${rs.toFixed(1)}% vs NIFTY 500` : 'RS unavailable',
    },
  ];

  const opportunityScore = round1(
    components.reduce((acc, c) => acc + c.weightedContribution, 0)
  );

  return {
    opportunityScore,
    isConfirmedMode: isConfirmed,
    components,
    explanationSummary: `Opportunity Rating ${opportunityScore.toFixed(1)}/100 (Quality ${components[0].weightedContribution} + ${isConfirmed ? 'Confirmation' : 'Proximity'} ${components[1].weightedContribution} + Completion ${components[2].weightedContribution} + Vol ${components[3].weightedContribution} + Mom ${components[4].weightedContribution} + RS ${components[5].weightedContribution}). Composite heuristic rank — not a statistical probability.`,
  };
}

function getNearBand(distPct: number): DetectedPatternRecord['nearTriggerBand'] {
  if (distPct < -0.5 || distPct > 5.0) return null;
  if (distPct <= 1.0) return '1%';
  if (distPct <= 2.0) return '2%';
  if (distPct <= 3.0) return '3%';
  return '5%';
}

function evaluateEarlyRadarCup(
  cup: CupMetrics,
  indicators: TechnicalIndicatorSuite
): { isEarly: boolean; reasons: string[]; band: DetectedPatternRecord['nearTriggerBand'] } {
  if (cup.breakoutConfirmed || cup.failedBreakout || cup.invalidatedSetup) {
    return { isEarly: false, reasons: [], band: null };
  }
  const dist = cup.distanceToBreakoutPct;
  const band = getNearBand(dist);
  if (cup.cupRecoveryPct < 80 || band === null) {
    return { isEarly: false, reasons: [], band: null };
  }

  const reasons: string[] = [
    `Cup recovery at ${cup.cupRecoveryPct.toFixed(1)}% (>=80%)`,
    `Within ${band} of breakout trigger ₹${cup.breakoutTriggerPrice.toFixed(2)}`,
  ];
  if (cup.volumeAccumulationOnRecovery || indicators.obvTrend === 'Rising' || indicators.adLineTrend === 'Accumulation') {
    reasons.push('Volume accumulation / rising OBV');
  }
  if (indicators.rsiImproving) reasons.push('RSI momentum improving');
  if (indicators.macdImproving) reasons.push('MACD histogram improving');
  if (indicators.rsImproving) reasons.push('Relative strength improving vs NIFTY 500');
  if (indicators.volatilityContraction) reasons.push('Volatility contracting near resistance');

  return {
    isEarly: reasons.length >= 3,
    reasons,
    band,
  };
}

function evaluateEarlyRadarDoubleTop(
  dt: DoubleTopMetrics,
  indicators: TechnicalIndicatorSuite
): { isEarly: boolean; reasons: string[]; band: DetectedPatternRecord['nearTriggerBand'] } {
  if (dt.breakdownConfirmed || dt.failedBreakdown || dt.invalidatedBeforeBreakdown) {
    return { isEarly: false, reasons: [], band: null };
  }
  if (dt.stage === 'STAGE 1 — Potential Double Top') {
    return { isEarly: false, reasons: [], band: null };
  }
  const dist = dt.distanceToNecklinePct;
  const band = getNearBand(dist);
  if (band === null) {
    return { isEarly: false, reasons: [], band: null };
  }

  const reasons: string[] = [
    `Double Top formed (${dt.peakDiffPct.toFixed(2)}% peak symmetry)`,
    `Within ${band} above neckline breakdown trigger ₹${dt.breakdownTriggerPrice.toFixed(2)}`,
  ];
  if (dt.rejectionSignals.length > 0) {
    reasons.push(`P2 rejection: ${dt.rejectionSignals[0]}`);
  }
  if (indicators.rsiWeakening || indicators.bearishDivergence) reasons.push('RSI weakening / bearish divergence');
  if (indicators.macdWeakening) reasons.push('MACD momentum weakening');
  if (indicators.obvTrend === 'Falling' || indicators.adLineTrend === 'Distribution') {
    reasons.push('Selling volume / distribution trend');
  }
  if (indicators.rsDeclining) reasons.push('Relative strength declining');

  return {
    isEarly: reasons.length >= 3,
    reasons,
    band,
  };
}

/**
 * Full deterministic analysis of a single stock across Engine A (CANDLE) + Engine B (CLOSE),
 * returning active Cup / Cup & Handle and Double Top patterns (or empty array).
 */
export function runStockPatternAnalysis(
  stock: StockMarketDataRecord,
  config: PatternScannerConfig,
  benchmarks?: {
    nifty50Candles?: AdjustedOhlcvCandle[];
    nifty500Candles?: AdjustedOhlcvCandle[];
    sectorCandles?: AdjustedOhlcvCandle[];
    isProvisionalIntraday?: boolean;
  }
): {
  patterns: DetectedPatternRecord[];
  indicators: TechnicalIndicatorSuite | null;
  sanitizedCandles: AdjustedOhlcvCandle[];
  corporateActionNotes: string[];
} {
  if (stock.source === 'unavailable' || stock.candles.length < 40) {
    return {
      patterns: [],
      indicators: null,
      sanitizedCandles: [],
      corporateActionNotes: stock.corporateActionNotes,
    };
  }

  const sanitized = sanitizeAndAdjustCandles(stock.candles);
  const candles = sanitized.candles;
  if (candles.length < 40) {
    return {
      patterns: [],
      indicators: null,
      sanitizedCandles: candles,
      corporateActionNotes: sanitized.corporateActionNotes,
    };
  }

  const indPack: IndicatorSeriesPack = computeFullIndicators(candles, {
    nifty50Candles: benchmarks?.nifty50Candles,
    nifty500Candles: benchmarks?.nifty500Candles,
    sectorCandles: benchmarks?.sectorCandles,
    deliveryVolume: stock.deliveryQty,
    deliveryPct: stock.deliveryPct,
  });

  const pivCandle = detectSwingPivots(candles, 'CANDLE', config, { includeProvisional: true });
  const pivClose = detectSwingPivots(candles, 'CLOSE', config, { includeProvisional: true });

  const results: DetectedPatternRecord[] = [];
  const lastCandle = candles[candles.length - 1];
  const latestPrice = stock.latestPrice ?? lastCandle.close;
  const prevClose = stock.prevClose ?? indPack.suite.prevClose;
  const dayChangePct =
    stock.dayChangePct ?? (prevClose > 0 ? ((latestPrice - prevClose) / prevClose) * 100 : 0);

  const corpNotes = [...stock.corporateActionNotes, ...sanitized.corporateActionNotes];
  const corpAdjusted = corpNotes.length > 0 || candles.some((c) => c.adjustmentFactor !== undefined);

  // 1. Double Top detection (Engine A & Engine B)
  const dtCandle = detectDoubleTop(
    candles,
    pivCandle.confirmed,
    pivCandle.provisional,
    indPack,
    'CANDLE',
    config
  );
  const dtClose = detectDoubleTop(
    candles,
    pivClose.confirmed,
    pivClose.provisional,
    indPack,
    'CLOSE',
    config
  );

  if (dtCandle || dtClose) {
    const primary = dtCandle ?? dtClose!;
    const dt = primary.metrics;
    // Sync close neckline if Engine B found a different close valley
    if (dtClose) {
      dt.closeNecklinePrice = dtClose.metrics.closeNecklinePrice;
      dt.closeNecklineDate = dtClose.metrics.closeNecklineDate;
    }

    const agreement = checkDoubleTopEngineAgreement(dtCandle, dtClose, config);
    const scoreBreakdown = scoreDoubleTopPattern(
      dt,
      indPack.suite,
      agreement.status,
      candles
    );
    const isConfirmed =
      dt.breakdownConfirmed && !dt.failedBreakdown && !dt.invalidatedBeforeBreakdown;
    const early = evaluateEarlyRadarDoubleTop(dt, indPack.suite);
    const completionPct = isConfirmed
      ? 100
      : dt.stage === 'STAGE 3 — Approaching Breakdown'
      ? 90
      : dt.stage === 'STAGE 2 — Double Top Formed'
      ? 75
      : 45;

    const ranking = computeOpportunityRanking({
      bias: 'BEARISH',
      qualityScore: scoreBreakdown.totalScore,
      isConfirmed,
      volumeConfirmed: dt.volumeConfirmedBreakdown,
      confirmDate: dt.breakdownConfirmDate,
      asOfDate: lastCandle.date,
      distanceToTriggerPct: dt.distanceToNecklinePct,
      completionPct,
      indicators: indPack.suite,
    });

    const uniqueId = `${stock.symbol}:1D:DOUBLE_TOP:${dt.p1Date}:${dt.p2Date}`;
    results.push({
      id: uniqueId,
      symbol: stock.symbol,
      companyName: stock.companyName,
      sector: stock.sector,
      industry: stock.industry,
      isin: stock.isin,
      marketCapCr: stock.marketCapCr,
      marketCapCategory: classifyMarketCap(stock.marketCapCr),
      patternFamily: 'DOUBLE_TOP',
      patternLabel: primary.patternLabel,
      bias: 'BEARISH',
      stage: dt.stage,
      verificationStatus: agreement.status,
      candleVerified: agreement.candleVerified,
      closingVerified: agreement.closingVerified,
      dualEngineSessionDelta: agreement.sessionDelta,
      dualEngineLevelDiffPct: agreement.levelDiffPct,
      timeframe: '1D',
      latestPrice,
      prevClose,
      dayChangePct,
      triggerPrice: dt.breakdownTriggerPrice,
      distanceToTriggerPct: dt.distanceToNecklinePct,
      theoreticalTarget: dt.theoreticalDownsideTarget,
      potentialMovePct: dt.potentialDownsidePct,
      invalidationPrice: dt.invalidationPrice,
      patternDurationBars: dt.separationBars,
      detectionDate: primary.detectionDate,
      firstDetectedAt: dt.p2IdentifiableDate,
      confirmedAt: dt.breakdownConfirmDate,
      invalidatedAt:
        dt.invalidatedBeforeBreakdown || dt.failedBreakdown ? lastCandle.date : null,
      provisionalIntraday: Boolean(benchmarks?.isProvisionalIntraday),
      dataSource: 'yahoo-adjusted',
      dataFreshness: lastCandle.date,
      isEarlyRadar: early.isEarly,
      earlyRadarReasons: early.reasons,
      nearTriggerBand: early.band,
      doubleTop: dt,
      cup: null,
      indicators: indPack.suite,
      scoreBreakdown,
      qualityScore: scoreBreakdown.totalScore,
      ranking,
      opportunityScore: ranking.opportunityScore,
      statusHistory: [
        {
          timestamp: lastCandle.date,
          stage: dt.stage,
          label: primary.patternLabel,
          price: latestPrice,
          note: `P1 ${dt.p1Date} (₹${dt.p1Price.toFixed(1)}), P2 ${dt.p2Date} (₹${dt.p2Price.toFixed(1)}), Neckline ₹${dt.effectiveNecklinePrice.toFixed(1)}`,
        },
      ],
      corporateActionAdjusted: corpAdjusted,
      corporateActionNotes: corpNotes,
    });
  }

  // 2. Cup Formation & Cup-and-Handle detection (Engine A & Engine B)
  const cupCandle = detectCupPattern(
    candles,
    pivCandle.confirmed,
    pivCandle.provisional,
    'CANDLE',
    config
  );
  const cupClose = detectCupPattern(
    candles,
    pivClose.confirmed,
    pivClose.provisional,
    'CLOSE',
    config
  );

  if (cupCandle || cupClose) {
    const primary = cupCandle ?? cupClose!;
    const cup = primary.metrics;
    const agreement = checkCupEngineAgreement(cupCandle, cupClose, config);
    const scoreBreakdown = scoreCupPattern(cup, indPack.suite, agreement.status);
    const isConfirmed = cup.breakoutConfirmed && !cup.failedBreakout && !cup.invalidatedSetup;
    const early = evaluateEarlyRadarCup(cup, indPack.suite);
    const completionPct = isConfirmed ? 100 : clamp(cup.cupRecoveryPct, 0, 99);

    const ranking = computeOpportunityRanking({
      bias: 'BULLISH',
      qualityScore: scoreBreakdown.totalScore,
      isConfirmed,
      volumeConfirmed: cup.volumeConfirmedBreakout,
      confirmDate: cup.breakoutConfirmDate,
      asOfDate: lastCandle.date,
      distanceToTriggerPct: cup.distanceToBreakoutPct,
      completionPct,
      indicators: indPack.suite,
    });

    const family = cup.handle.detected ? 'CUP_AND_HANDLE' : 'CUP';
    const uniqueId = `${stock.symbol}:1D:${family}:${cup.leftRimDate}:${cup.cupBottomDate}`;
    results.push({
      id: uniqueId,
      symbol: stock.symbol,
      companyName: stock.companyName,
      sector: stock.sector,
      industry: stock.industry,
      isin: stock.isin,
      marketCapCr: stock.marketCapCr,
      marketCapCategory: classifyMarketCap(stock.marketCapCr),
      patternFamily: family,
      patternLabel: primary.patternLabel,
      bias: 'BULLISH',
      stage: cup.stage,
      verificationStatus: agreement.status,
      candleVerified: agreement.candleVerified,
      closingVerified: agreement.closingVerified,
      dualEngineSessionDelta: agreement.sessionDelta,
      dualEngineLevelDiffPct: agreement.levelDiffPct,
      timeframe: '1D',
      latestPrice,
      prevClose,
      dayChangePct,
      triggerPrice: cup.breakoutTriggerPrice,
      distanceToBreakoutPct: cup.distanceToBreakoutPct,
      distanceToTriggerPct: cup.distanceToBreakoutPct,
      theoreticalTarget: cup.theoreticalUpsideTarget,
      potentialMovePct: cup.potentialUpsidePct,
      invalidationPrice: cup.invalidationPrice,
      patternDurationBars: cup.cupDurationBars,
      detectionDate: primary.detectionDate,
      firstDetectedAt: cup.leftRimIdentifiableDate,
      confirmedAt: cup.breakoutConfirmDate,
      invalidatedAt: cup.failedBreakout || cup.invalidatedSetup ? lastCandle.date : null,
      provisionalIntraday: Boolean(benchmarks?.isProvisionalIntraday),
      dataSource: 'yahoo-adjusted',
      dataFreshness: lastCandle.date,
      isEarlyRadar: early.isEarly,
      earlyRadarReasons: early.reasons,
      nearTriggerBand: early.band,
      doubleTop: null,
      cup,
      indicators: indPack.suite,
      scoreBreakdown,
      qualityScore: scoreBreakdown.totalScore,
      ranking,
      opportunityScore: ranking.opportunityScore,
      statusHistory: [
        {
          timestamp: lastCandle.date,
          stage: cup.stage,
          label: primary.patternLabel,
          price: latestPrice,
          note: `Left Rim ${cup.leftRimDate} (₹${cup.leftRimPrice.toFixed(1)}), Bottom ${cup.cupBottomDate} (₹${cup.cupBottomPrice.toFixed(1)}), R²=${cup.roundedness.rSquared.toFixed(2)}`,
        },
      ],
      corporateActionAdjusted: corpAdjusted,
      corporateActionNotes: corpNotes,
    } as DetectedPatternRecord & { distanceToBreakoutPct?: number });
  }

  return {
    patterns: results,
    indicators: indPack.suite,
    sanitizedCandles: candles,
    corporateActionNotes: corpNotes,
  };
}
