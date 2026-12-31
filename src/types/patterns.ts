import type { OhlcvCandle } from '../lib/bmpTechnical.ts';

export type PatternLabel =
  | 'Double Top'
  | 'Double Top under formation'
  | 'Double Top near neckline breakdown'
  | 'Confirmed Double Top breakdown'
  | 'Cup Formation'
  | 'Cup under formation'
  | 'Cup approaching resistance'
  | 'Confirmed Cup breakout'
  | 'Cup and Handle Formation'
  | 'Cup and Handle breakout'
  | 'Failed Double Top'
  | 'Failed Cup breakout';

export type PatternFamily = 'DOUBLE_TOP' | 'CUP' | 'CUP_AND_HANDLE';
export type PatternBias = 'BULLISH' | 'BEARISH';

export type VerificationStatusClass =
  | 'Candle and Closing Price Verified'
  | 'Candlestick Verified Only'
  | 'Closing Price Verified Only'
  | 'Developing Structure'
  | 'Invalidated Structure';

export type DoubleTopStage =
  | 'STAGE 1 — Potential Double Top'
  | 'STAGE 2 — Double Top Formed'
  | 'STAGE 3 — Approaching Breakdown'
  | 'STAGE 4 — Breakdown Confirmed'
  | 'STAGE 5 — Volume Confirmed Breakdown'
  | 'STAGE 6 — Neckline Retest'
  | 'STAGE 7 — Failed Breakdown'
  | 'STAGE 7 — Invalidated Setup';

export type CupStage =
  | 'STAGE 1 — Early Cup Formation'
  | 'STAGE 2 — Developing Cup'
  | 'STAGE 3 — Advanced Cup Formation'
  | 'STAGE 4 — Near Completion'
  | 'STAGE 5 — Cup Completed'
  | 'STAGE 6 — Breakout Confirmed'
  | 'STAGE 7 — Volume Confirmed Breakout'
  | 'STAGE 8 — Breakout Retest'
  | 'STAGE 9 — Failed Breakout';

export type HandleStage =
  | 'None'
  | 'Cup completed, awaiting handle'
  | 'Handle forming'
  | 'Handle completed'
  | 'Handle breakout approaching'
  | 'Handle breakout confirmed'
  | 'Handle breakout with strong volume'
  | 'Failed handle breakout';

export type QualityClassification =
  | 'Exceptional Structure'
  | 'Very Strong Structure'
  | 'Strong Structure'
  | 'Moderate Structure'
  | 'Weak Structure'
  | 'Low Quality';

export type PeakSymmetryClass =
  | 'Excellent symmetry'
  | 'Strong symmetry'
  | 'Acceptable symmetry'
  | 'Weak or approximate formation'
  | 'Rejected';

export type CupDepthClass =
  | 'Shallow structure'
  | 'Shallow Cup'
  | 'Standard Cup'
  | 'Deep Cup'
  | 'High-risk or unusual structure';

export type CupRecoveryClass =
  | 'Early recovery'
  | 'Developing Cup'
  | 'Strong recovery'
  | 'Advanced formation'
  | 'Near completion'
  | 'Right rim zone'
  | 'Breakout zone';

export type AnalysisEngineKind = 'CANDLE' | 'CLOSE';

export interface AdjustedOhlcvCandle extends OhlcvCandle {
  rawOpen?: number;
  rawHigh?: number;
  rawLow?: number;
  rawClose?: number;
  adjClose?: number;
  adjustmentFactor?: number;
  corporateActionNote?: string;
}

export interface PivotPoint {
  index: number;
  date: string;
  price: number;
  type: 'HIGH' | 'LOW';
  identifiableIndex: number;
  identifiableDate: string;
  provisional: boolean;
  pctSwingFromPrev: number;
  atrSwingFromPrev: number;
  engine: AnalysisEngineKind;
}

export interface PatternScannerConfig {
  // Swing detection
  pivotLeftBars: number; // default 5
  pivotRightBars: number; // default 5
  minSwingPct: number; // default 3.0
  atrPeriod: number; // default 14
  minAtrMultiple: number; // default 1.5

  // Dual verification matching
  enginePivotMaxSessionDiff: number; // default 5
  engineLevelTolerancePct: number; // default 1.5
  requireDualVerificationDefault: boolean; // default true

  // Double Top settings
  dtMinPriorUptrendPct: number; // default 15
  dtPriorUptrendMinBars: number; // default 20
  dtPriorUptrendMaxBars: number; // default 120
  dtMaxPeakDiffPct: number; // default 3.0 (allow up to 5 when loosened)
  dtMinSeparationBars: number; // default 10
  dtMaxSeparationBars: number; // default 150
  dtMinCorrectionPct: number; // default 5.0
  dtMaxCorrectionPct: number; // default 35.0
  dtBreakdownBufferPct: number; // default 0.5
  dtInvalidationBufferPct: number; // default 0.5
  dtFailureMonitorBars: number; // default 15
  dtVolumeConfirmMultiplier: number; // default 1.5

  // Cup settings
  cupMinDepthPct: number; // default 8.0
  cupMaxDepthPct: number; // default 50.0
  cupMinDurationBars: number; // default 30
  cupMaxDurationBars: number; // default 500
  cupMinRSquared: number; // default 0.70
  cupBottomZonePct: number; // default 15.0
  cupMinBottomDwellPct: number; // default 10.0
  cupMaxRimDiffPct: number; // default 5.0
  cupBreakoutBufferPct: number; // default 0.5
  cupFailureBufferPct: number; // default 0.5
  cupFailureMonitorBars: number; // default 15
  cupVolumeConfirmMultiplier: number; // default 1.5

  // Handle settings
  handleMinBars: number; // default 5
  handleMaxBars: number; // default 30
  handleMinDepthPct: number; // default 3.0
  handleMaxDepthPct: number; // default 15.0
}

export const DEFAULT_PATTERN_SCANNER_CONFIG: PatternScannerConfig = {
  pivotLeftBars: 5,
  pivotRightBars: 5,
  minSwingPct: 3.0,
  atrPeriod: 14,
  minAtrMultiple: 1.5,

  enginePivotMaxSessionDiff: 5,
  engineLevelTolerancePct: 1.5,
  requireDualVerificationDefault: true,

  dtMinPriorUptrendPct: 15,
  dtPriorUptrendMinBars: 20,
  dtPriorUptrendMaxBars: 120,
  dtMaxPeakDiffPct: 3.0,
  dtMinSeparationBars: 10,
  dtMaxSeparationBars: 150,
  dtMinCorrectionPct: 5.0,
  dtMaxCorrectionPct: 35.0,
  dtBreakdownBufferPct: 0.5,
  dtInvalidationBufferPct: 0.5,
  dtFailureMonitorBars: 15,
  dtVolumeConfirmMultiplier: 1.5,

  cupMinDepthPct: 8.0,
  cupMaxDepthPct: 50.0,
  cupMinDurationBars: 30,
  cupMaxDurationBars: 500,
  cupMinRSquared: 0.70,
  cupBottomZonePct: 15.0,
  cupMinBottomDwellPct: 10.0,
  cupMaxRimDiffPct: 5.0,
  cupBreakoutBufferPct: 0.5,
  cupFailureBufferPct: 0.5,
  cupFailureMonitorBars: 15,
  cupVolumeConfirmMultiplier: 1.5,

  handleMinBars: 5,
  handleMaxBars: 30,
  handleMinDepthPct: 3.0,
  handleMaxDepthPct: 15.0,
};

export interface ScoreComponentItem {
  key: string;
  label: string;
  score: number;
  maxScore: number;
  available: boolean;
  formulaNote: string;
  reason: string;
}

export interface PatternScoreBreakdown {
  totalScore: number;
  maxPossibleAvailable: number;
  evidenceCoveragePct: number;
  classification: QualityClassification;
  unavailableMeasurements: string[];
  components: ScoreComponentItem[];
}

export interface OpportunityRankingBreakdown {
  opportunityScore: number; // 0-100 composite (NOT a statistical probability)
  isConfirmedMode: boolean;
  components: Array<{
    key: string;
    label: string;
    weightPct: number;
    normalizedValue: number; // 0-100
    weightedContribution: number;
    detail: string;
  }>;
  explanationSummary: string;
}

export interface TechnicalIndicatorSuite {
  asOfDate: string;
  latestPrice: number;
  prevClose: number;
  dayChangePct: number;

  // Trend
  ema9: number | null;
  ema20: number | null;
  ema50: number | null;
  ema100: number | null;
  ema200: number | null;
  sma50: number | null;
  sma50Rising: boolean;
  sma200: number | null;
  adx14: number | null;
  plusDi14: number | null;
  minusDi14: number | null;

  // Momentum
  rsi14: number | null;
  rsiImproving: boolean;
  rsiWeakening: boolean;
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  macdImproving: boolean;
  macdWeakening: boolean;
  stochRsiK: number | null;
  stochRsiD: number | null;
  roc12: number | null;
  bullishDivergence: boolean;
  bearishDivergence: boolean;
  divergenceDetail: string | null;

  // Volume
  currentVolume: number;
  avgVolume20: number | null;
  relativeVolume: number | null;
  obvLatest: number | null;
  obvTrend: 'Rising' | 'Falling' | 'Flat' | 'Insufficient Data';
  mfi14: number | null;
  adLineTrend: 'Accumulation' | 'Distribution' | 'Neutral' | 'Insufficient Data';
  cmf20: number | null;
  deliveryVolume: number | null;
  deliveryPct: number | null;

  // Volatility
  atr14: number | null;
  atrPct: number | null;
  bbUpper: number | null;
  bbMiddle: number | null;
  bbLower: number | null;
  bbWidthPct: number | null;
  historicalVolatility20Pct: number | null;
  volatilityContraction: boolean;

  // Market Comparison
  rsVsNifty50Pct: number | null;
  rsVsNifty500Pct: number | null;
  rsVsSectorPct: number | null;
  rsImproving: boolean;
  rsDeclining: boolean;
  sectorTrend: 'Bullish' | 'Bearish' | 'Neutral' | 'Unavailable';
  marketTrend: 'Bullish' | 'Bearish' | 'Neutral' | 'Unavailable';
}

export interface DoubleTopMetrics {
  p1Price: number;
  p1Date: string;
  p1Index: number;
  p1IdentifiableDate: string;
  p2Price: number;
  p2Date: string;
  p2Index: number;
  p2IdentifiableDate: string;
  p2Provisional: boolean;
  valleyPrice: number;
  valleyDate: string;
  valleyIndex: number;
  candleNecklinePrice: number;
  candleNecklineDate: string;
  closeNecklinePrice: number;
  closeNecklineDate: string;
  effectiveNecklinePrice: number;
  peakDiffPct: number;
  symmetryClass: PeakSymmetryClass;
  separationBars: number;
  priorUptrendPct: number;
  priorUptrendBars: number;
  correctionPct: number;
  resistanceZoneLow: number;
  resistanceZoneHigh: number;
  patternHeight: number;
  breakdownTriggerPrice: number;
  breakdownConfirmed: boolean;
  breakdownConfirmDate: string | null;
  breakdownConfirmCandlePrice: number | null;
  volumeConfirmedBreakdown: boolean;
  retestingNeckline: boolean;
  failedBreakdown: boolean;
  invalidatedBeforeBreakdown: boolean;
  invalidationPrice: number;
  theoreticalDownsideTarget: number | null;
  distanceToNecklinePct: number;
  potentialDownsidePct: number | null;
  rejectionSignals: string[];
  stage: DoubleTopStage;
}

export interface QuadraticFitResult {
  a: number;
  b: number;
  c: number;
  rSquared: number;
  vShapeRSquared: number;
  vFitAdvantage: number;
  estimatedMinNormalizedX: number;
  bottomDwellPct: number;
  hasDecliningLeftLeg: boolean;
  hasRecoveringRightLeg: boolean;
  isValidRoundedCurve: boolean;
  rejectionReason: string | null;
  curvePoints: Array<{ index: number; date: string; fittedPrice: number }>;
}

export interface HandleMetrics {
  detected: boolean;
  stage: HandleStage;
  handleStartDate: string | null;
  handleStartIndex: number | null;
  handleEndDate: string | null;
  handleEndIndex: number | null;
  handleHigh: number | null;
  handleLow: number | null;
  handleDepthPct: number | null;
  handleDurationBars: number | null;
  handleResistance: number | null;
  handleSupport: number | null;
  decliningVolume: boolean;
  volumeRatio: number | null;
  sidewaysOrDownDrift: boolean;
  excessiveVolatility: boolean;
  upperHalfOfCup: boolean;
  underOneThirdCupDepth: boolean;
  breakoutTriggerPrice: number | null;
  distanceToBreakoutPct: number | null;
  theoreticalTarget: number | null;
  invalidationLevel: number | null;
  upperTrendlineSlope: number | null;
  lowerTrendlineSlope: number | null;
}

export interface CupMetrics {
  leftRimPrice: number;
  leftRimDate: string;
  leftRimIndex: number;
  leftRimIdentifiableDate: string;
  cupBottomPrice: number;
  cupBottomDate: string;
  cupBottomIndex: number;
  rightRimPrice: number;
  rightRimDate: string;
  rightRimIndex: number;
  rightRimProvisional: boolean;
  cupDepthPct: number;
  depthClass: CupDepthClass;
  cupRecoveryPct: number;
  recoveryClass: CupRecoveryClass;
  cupDurationBars: number;
  rimDiffPct: number;
  roundedness: QuadraticFitResult;
  volumeDryUpAtBottom: boolean;
  volumeAccumulationOnRecovery: boolean;
  breakoutLevel: number;
  breakoutTriggerPrice: number;
  breakoutConfirmed: boolean;
  breakoutConfirmDate: string | null;
  breakoutConfirmCandlePrice: number | null;
  volumeConfirmedBreakout: boolean;
  retestingResistance: boolean;
  failedBreakout: boolean;
  invalidatedSetup: boolean;
  invalidationPrice: number;
  theoreticalUpsideTarget: number;
  distanceToBreakoutPct: number;
  potentialUpsidePct: number;
  stage: CupStage;
  handle: HandleMetrics;
}

export interface PatternStatusHistoryEntry {
  timestamp: string;
  stage: string;
  label: PatternLabel;
  price: number;
  note: string;
}

export interface DetectedPatternRecord {
  id: string; // symbol:1D:family:anchorDates
  symbol: string;
  companyName: string;
  sector: string;
  industry: string;
  isin: string;
  marketCapCr: number | null;
  marketCapCategory: 'Large Cap' | 'Mid Cap' | 'Small Cap' | 'Unknown';

  patternFamily: PatternFamily;
  patternLabel: PatternLabel;
  bias: PatternBias;
  liveAlignmentStatus?: 'ALIGNED' | 'COUNTER_PRICE' | 'FLAT' | 'UNAVAILABLE';
  liveAlignmentNote?: string;
  liveTrendState?: 'Uptrend' | 'Downtrend' | 'Sideways' | 'Unavailable';
  stage: DoubleTopStage | CupStage;
  verificationStatus: VerificationStatusClass;
  candleVerified: boolean;
  closingVerified: boolean;
  dualEngineSessionDelta: number | null;
  dualEngineLevelDiffPct: number | null;

  timeframe: '1D';
  latestPrice: number;
  prevClose: number;
  dayChangePct: number;
  triggerPrice: number;
  distanceToTriggerPct: number; // positive = away from trigger (or signed normalized)
  theoreticalTarget: number | null;
  potentialMovePct: number | null;
  invalidationPrice: number;
  patternDurationBars: number;
  detectionDate: string; // identifiable date
  firstDetectedAt: string;
  confirmedAt: string | null;
  invalidatedAt: string | null;
  provisionalIntraday: boolean;
  dataSource: 'yahoo-adjusted' | 'smartapi+yahoo' | 'nse-bhavcopy';
  dataFreshness: string;

  isEarlyRadar: boolean;
  earlyRadarReasons: string[];
  nearTriggerBand: '1%' | '2%' | '3%' | '5%' | null;

  doubleTop: DoubleTopMetrics | null;
  cup: CupMetrics | null;
  indicators: TechnicalIndicatorSuite;
  scoreBreakdown: PatternScoreBreakdown;
  qualityScore: number;
  ranking: OpportunityRankingBreakdown;
  opportunityScore: number;
  visibleRank?: number;

  statusHistory: PatternStatusHistoryEntry[];
  corporateActionAdjusted: boolean;
  corporateActionNotes: string[];
}

export interface Nifty500Constituent {
  symbol: string;
  companyName: string;
  industry: string;
  sector: string;
  series: string;
  isin: string;
}

export interface StockMarketDataRecord {
  symbol: string;
  companyName: string;
  sector: string;
  industry: string;
  isin: string;
  marketCapCr: number | null;
  deliveryQty: number | null;
  deliveryPct: number | null;
  latestPrice: number | null;
  prevClose: number | null;
  dayChangePct: number | null;
  tradeDate: string | null;
  source: 'yahoo-adjusted' | 'unavailable';
  errorReason?: string;
  corporateActionNotes: string[];
  candles: AdjustedOhlcvCandle[];
}

export interface UniverseScanSummary {
  scanId: string;
  scannedAt: string;
  constituentUpdatedAt: string | null;
  constituentSource: string;
  totalConstituents: number;
  stocksScanned: number;
  stocksSucceeded: number;
  stocksFailed: number;
  stocksSkipped: number;
  dataUnavailableCount: number;
  unavailableSymbols: Array<{ symbol: string; reason: string }>;
  doubleTopsDetected: number;
  confirmedBreakdowns: number;
  cupsDetected: number;
  cupAndHandlesDetected: number;
  confirmedBreakouts: number;
  nearBreakoutCount: number;
  nearBreakdownCount: number;
  failedPatternsCount: number;
  earlyRadarCount: number;
  durationMs: number;
  isProvisionalIntraday: boolean;
  marketTrend: 'Bullish' | 'Bearish' | 'Neutral' | 'Unavailable';
  configUsed: PatternScannerConfig;
  schedulerLastRunAt: string | null;
  schedulerNextRunIst: string;
}

export interface ScanJobStatus {
  jobId: string;
  status: 'idle' | 'running' | 'completed' | 'cancelled' | 'failed';
  startedAt: string | null;
  finishedAt: string | null;
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  currentSymbol: string | null;
  estimatedRemainingSec: number | null;
  cancelRequested: boolean;
  errorMessage: string | null;
}

export type PatternAlertTriggerType =
  | 'NEW_DOUBLE_TOP'
  | 'NEW_CUP'
  | 'CUP_80_RECOVERY'
  | 'CUP_90_RECOVERY'
  | 'CUP_AND_HANDLE_FORMED'
  | 'WITHIN_3PCT_BREAKOUT'
  | 'WITHIN_1PCT_BREAKOUT'
  | 'WITHIN_3PCT_BREAKDOWN'
  | 'WITHIN_1PCT_BREAKDOWN'
  | 'CONFIRMED_BREAKOUT'
  | 'CONFIRMED_BREAKDOWN'
  | 'PATTERN_INVALIDATED'
  | 'FAILED_BREAKOUT_OR_BREAKDOWN';

export interface PatternAlertItem {
  id: string;
  fingerprint: string;
  symbol: string;
  companyName: string;
  patternId: string;
  patternLabel: PatternLabel;
  triggerType: PatternAlertTriggerType;
  triggerCondition: string;
  triggerPrice: number;
  currentPrice: number;
  qualityScore: number;
  stage: string;
  triggeredAt: string;
  read: boolean;
  dismissed: boolean;
  isWatchlistMatch: boolean;
  channelsSent: string[];
}

export interface PatternScannerPreset {
  id: string;
  name: string;
  description: string;
  isBuiltIn: boolean;
  savedAt: string;
  config: PatternScannerConfig;
  filters: PatternFilterState;
}

export interface PatternFilterState {
  search: string;
  patternType: 'ALL' | PatternLabel;
  patternFamily: 'ALL' | PatternFamily;
  patternStage: string;
  sector: string;
  industry: string;
  marketCap: 'ALL' | 'Large Cap' | 'Mid Cap' | 'Small Cap';
  minPrice: number | null;
  maxPrice: number | null;
  minQualityScore: number | null;
  minDurationBars: number | null;
  maxDurationBars: number | null;
  detectionWindow: 'ALL' | 'TODAY' | '5D' | '10D' | '30D';
  minCupDepthPct: number | null;
  maxCupDepthPct: number | null;
  minCupRecoveryPct: number | null;
  maxPeakDiffPct: number | null;
  maxDistanceNecklinePct: number | null;
  maxDistanceBreakoutPct: number | null;
  minRsi: number | null;
  maxRsi: number | null;
  minRelativeVolume: number | null;
  minDeliveryPct: number | null;
  minRelativeStrength: number | null;
  volumeConfirmedOnly: boolean;
  bullishDivergenceOnly: boolean;
  bearishDivergenceOnly: boolean;
  dualVerifiedOnly: boolean;
  verificationClass: 'ALL' | VerificationStatusClass;
  ema200Position: 'ALL' | 'ABOVE' | 'BELOW';
  proximityBand: 'ALL' | '1%' | '2%' | '3%' | '5%';
  activePresetId: string | null;
}

export const DEFAULT_PATTERN_FILTER_STATE: PatternFilterState = {
  search: '',
  patternType: 'ALL',
  patternFamily: 'ALL',
  patternStage: 'ALL',
  sector: 'ALL',
  industry: 'ALL',
  marketCap: 'ALL',
  minPrice: null,
  maxPrice: null,
  minQualityScore: null,
  minDurationBars: null,
  maxDurationBars: null,
  detectionWindow: 'ALL',
  minCupDepthPct: null,
  maxCupDepthPct: null,
  minCupRecoveryPct: null,
  maxPeakDiffPct: null,
  maxDistanceNecklinePct: null,
  maxDistanceBreakoutPct: null,
  minRsi: null,
  maxRsi: null,
  minRelativeVolume: null,
  minDeliveryPct: null,
  minRelativeStrength: null,
  volumeConfirmedOnly: false,
  bullishDivergenceOnly: false,
  bearishDivergenceOnly: false,
  dualVerifiedOnly: true,
  verificationClass: 'ALL',
  ema200Position: 'ALL',
  proximityBand: 'ALL',
  activePresetId: null,
};

export interface BacktestOccurrence {
  symbol: string;
  sector: string;
  marketCapCategory: 'Large Cap' | 'Mid Cap' | 'Small Cap' | 'Unknown';
  patternFamily: PatternFamily;
  patternLabel: PatternLabel;
  stage: string;
  signalDate: string;
  entryPrice: number;
  triggerPrice: number;
  targetPrice: number;
  invalidationPrice: number;
  qualityScore: number;
  volumeConfirmed: boolean;
  marketRegime: 'Bullish' | 'Bearish' | 'Neutral';
  netReturnByHorizon: Record<1 | 3 | 5 | 10 | 20 | 30 | 60, number | null>;
  mfePct: number;
  maePct: number;
  targetAchievedBeforeInvalidation: 'TARGET_FIRST' | 'INVALIDATED_FIRST' | 'AMBIGUOUS_SAME_BAR' | 'OPEN';
  daysToTarget: number | null;
  hitAbove5Pct: boolean;
  hitAbove10Pct: boolean;
  hitAbove15Pct: boolean;
}

export interface BacktestGroupSummary {
  groupKey: string;
  groupLabel: string;
  sampleSize: number;
  sufficientSample: boolean; // >= 50
  probabilityDisplay: string; // e.g., "62.4% (95% CI: 51.8%–72.0%)" or "Insufficient Historical Sample"
  targetWinRatePct: number | null;
  ci95LowPct: number | null;
  ci95HighPct: number | null;
  invalidationRatePct: number | null;
  ambiguousCount: number;
  avgDaysToTarget: number | null;
  avgForwardReturnByHorizon: Record<1 | 3 | 5 | 10 | 20 | 30 | 60, number | null>;
  medianForwardReturnByHorizon: Record<1 | 3 | 5 | 10 | 20 | 30 | 60, number | null>;
  avgMfePct: number | null;
  avgMaePct: number | null;
  above5PctRate: number | null;
  above10PctRate: number | null;
  above15PctRate: number | null;
}

export interface BacktestSummary {
  runAt: string;
  lookbackLabel: string;
  symbolsTested: number;
  slippageAndCostBps: number; // default 15 bps (0.15%) per round trip
  totalOccurrences: number;
  cupOccurrences: number;
  doubleTopOccurrences: number;
  successfulBreakouts: number;
  successfulBreakdowns: number;
  failedBreakouts: number;
  failedBreakdowns: number;
  falseBreakoutRatePct: number | null;
  falseBreakdownRatePct: number | null;
  overallCupStats: BacktestGroupSummary;
  overallDoubleTopStats: BacktestGroupSummary;
  byPatternType: BacktestGroupSummary[];
  byStage: BacktestGroupSummary[];
  byQualityBand: BacktestGroupSummary[];
  bySector: BacktestGroupSummary[];
  byMarketCap: BacktestGroupSummary[];
  byVolumeConfirmation: BacktestGroupSummary[];
  byMarketRegime: BacktestGroupSummary[];
  sampleWarningNote: string;
  occurrences: BacktestOccurrence[];
}

export interface PatternAiExplanation {
  symbol: string;
  patternId: string;
  generatedAt: string;
  model: string;
  sections: Array<{
    number: number;
    question: string;
    answer: string;
  }>;
  disclaimer: string;
}
