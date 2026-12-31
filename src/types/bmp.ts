export type BmpTargetId =
  | 'TARGET_A_BULLISH_CLOSE'
  | 'TARGET_B_BEARISH_CLOSE'
  | 'TARGET_C_INTRADAY_EXTREME'
  | 'TARGET_D_EARLY_CONTINUATION';

export type BmpScanMode = 'STRICT' | 'BALANCED' | 'AGGRESSIVE';

export type BmpDirectionVerdict = 'UP' | 'DOWN' | 'WATCH' | 'SKIP';

export type BmpConfirmationStatus =
  | 'PRE_MOVE'
  | 'EARLY_MOVEMENT'
  | 'MOVEMENT_IN_PROGRESS'
  | 'TARGET_ALREADY_REACHED'
  | 'INVALIDATED'
  | 'LOCKED_CIRCUIT'
  | 'INSUFFICIENT_LIQUIDITY';

export type BmpTrendState = 'STRONG_UP' | 'UP' | 'NEUTRAL' | 'DOWN' | 'STRONG_DOWN';

export type BmpExhaustionFlag =
  | 'NONE'
  | 'OVERBOUGHT'
  | 'OVERSOLD'
  | 'EXTENDED_UP'
  | 'EXTENDED_DOWN'
  | 'WICK_REJECTION';

export type BmpGateStatus =
  | 'PASSED_BULL'
  | 'PASSED_BEAR'
  | 'EXCLUDED_EXHAUSTED'
  | 'EXCLUDED_CONFLICT'
  | 'EXCLUDED_LOW_SCORE'
  | 'WATCH';

export type BmpProviderHealthState =
  | 'CONNECTED'
  | 'NOT_CONFIGURED'
  | 'AUTHENTICATION_FAILED'
  | 'RATE_LIMITED'
  | 'DELAYED_DATA'
  | 'STALE_DATA'
  | 'UNAVAILABLE';

export type BmpEventCategory =
  | 'A_FINANCIAL_RESULTS'
  | 'B_ORDER_CONTRACT'
  | 'C_CORPORATE_ACTIONS'
  | 'D_MERGERS_ACQUISITIONS'
  | 'E_MANAGEMENT_GOVERNANCE'
  | 'F_REGULATORY_LEGAL'
  | 'G_BUSINESS_OPERATIONS'
  | 'H_MARKET_STRUCTURE'
  | 'I_MACRO_SECTOR';

export type BmpVerificationStatus =
  | 'OFFICIALLY_CONFIRMED'
  | 'INDEPENDENTLY_VERIFIED'
  | 'PARTIALLY_VERIFIED'
  | 'AWAITING_CONFIRMATION'
  | 'DISPUTED'
  | 'UNVERIFIED'
  | 'FALSE_RETRACTED'
  | 'ALREADY_DISCLOSED';

export type BmpImpactHorizon =
  | 'Upcoming trading session'
  | 'Next 1–3 trading sessions'
  | 'Next 3–5 trading sessions'
  | 'Next 5 trading sessions'
  | 'Next 5–10 trading sessions'
  | 'Next 10 trading sessions'
  | 'Next 18 trading sessions'
  | 'Next 28 trading sessions'
  | 'Event-date dependent'
  | 'Timing uncertain';

export type BmpPriorityBand =
  | 'Highest research priority'
  | 'High research priority'
  | 'Moderate research priority'
  | 'Watchlist'
  | 'Low research priority';

export type BmpMissedCategory =
  | 'DISCOVERABLE_BEFORE_OPEN'
  | 'DISCOVERABLE_ONLY_DURING_MARKET_HOURS'
  | 'SCHEDULED_EVENT_UNKNOWN_DIRECTION'
  | 'LOW_LIQUIDITY_PRICE_MOVEMENT'
  | 'UNVERIFIED_MARKET_MOVEMENT'
  | 'CORPORATE_ACTION_ADJUSTMENT'
  | 'DATA_QUALITY_FAILURE'
  | 'MODEL_FAILURE'
  | 'NO_IDENTIFIABLE_PUBLIC_CATALYST';

export type BmpSubsectionId =
  | 'dashboard'
  | 'premarket'
  | 'bullish'
  | 'bearish'
  | 'event-radar'
  | 'breaking-news'
  | 'fundamentals'
  | 'momentum'
  | 'calendar'
  | 'history'
  | 'backtest'
  | 'missed'
  | 'alerts'
  | 'health'
  | 'settings';

export type BmpInstrumentBucket =
  | 'ELIGIBLE'
  | 'LOW_LIQUIDITY'
  | 'SME'
  | 'NEWLY_LISTED'
  | 'CIRCUIT_RESTRICTED'
  | 'SUSPENDED'
  | 'CORPORATE_ACTION_REVIEW';

export interface BmpScannerSettings {
  mode: BmpScanMode;
  targetMovementPct: number;
  minSharePrice: number;
  minMedianDailyTurnoverCr: number;
  minTradingHistorySessions: number;
  minActiveSessions: number;
  maxBidAskSpreadPct: number;
  minFundamentalEpsImpactPct: number;
  minHighPriorityScore: number;
  highestPriorityScore: number;
  preMarketCutoffIst: string; // HH:MM e.g. "08:45"
  targetHorizon: BmpImpactHorizon;
  requireVerifiedEvidence: boolean;
  excludeAlreadyMoved: boolean;
  excludeUnresolvedCorporateActions: boolean;
  includeSmeInStrictMode: boolean;
  includeRecentlyListedInStrictMode: boolean;
  enableHistoricalComparison: boolean;
  enableTechnicalConfirmation: boolean;
  enableMissedOpportunityAnalysis: boolean;
  enableScheduledScanning: boolean;
  enableAutomaticTrading: false;
}

export interface BmpScannerPreset {
  id: string;
  name: string;
  settings: BmpScannerSettings;
  savedAt: string;
}

export interface BmpCorporateActionAdjustment {
  type: 'SPLIT' | 'BONUS' | 'RIGHTS' | 'DEMERGER' | 'DIVIDEND' | 'CAPITAL_RESTRUCTURE' | 'NONE';
  ratioNumerator?: number;
  ratioDenominator?: number;
  cashAmountPerShare?: number;
  rightsIssuePrice?: number;
  demergerFactor?: number;
  description: string;
  exDate?: string;
}

export interface BmpEvidenceItem {
  id: string;
  companyName: string;
  symbol: string;
  bseCode?: string;
  isin?: string;
  sourceName: string;
  wireAgency?: string;
  originalUrl: string;
  documentUrl?: string;
  title: string;
  category: BmpEventCategory;
  subCategory?: string;
  publishedAt: string; // ISO
  exchangeDisseminationAt?: string;
  firstObservedAt: string;
  lastUpdatedAt: string;
  retrievedAt: string;
  eventEffectiveDate?: string;
  sourcePriority: 1 | 2 | 3;
  verificationStatus: BmpVerificationStatus;
  extractedNumbers: Record<string, number | string>;
  relevantPage?: string;
  evidenceExcerpt: string;
  fingerprint: string;
  aiExtractionConfidence: number | null; // 0..1, null if manual
  contradictoryEvidence: string[];
  previouslyDisclosed: boolean;
  direction: 'Positive' | 'Negative' | 'Mixed' | 'Neutral';
  confirmed: boolean;
  genuinelyNew: boolean;
  expectedness: 'Expected' | 'Unexpected' | 'Unknown';
  materialityNote: string;
  risksAndCounterarguments: string[];
  isSynthetic?: boolean;
}

export interface BmpFactorBreakdown {
  key: string;
  label: string;
  rawInput: string;
  calculatedValue: string;
  assignedPoints: number;
  maxPoints: number;
  source: string;
  explanation: string;
  missingData: boolean;
}

export interface BmpScoreResult {
  bullishScore: number;
  bearishScore: number;
  directionalScore: number;
  priorityBand: BmpPriorityBand;
  penaltiesApplied: Array<{ reason: string; points: number }>;
  factors: BmpFactorBreakdown[];
  eligibilityOverride: boolean;
  overrideReason?: string;
}

export interface BmpRuleCheckItem {
  id: number;
  label: string;
  passed: boolean | null; // null = insufficient data
  detail: string;
}

export interface BmpUniformRuleResult {
  verdict: BmpDirectionVerdict;
  conservativeEpsImpactPct: number | null;
  bearEpsImpactPct: number | null;
  baseEpsImpactPct: number | null;
  bullEpsImpactPct: number | null;
  checks: BmpRuleCheckItem[];
  reasons: string[];
  frameworkUsed: 'STANDARD_EPS' | 'BANK_NBFC' | 'LOSS_MAKING_ALTERNATIVE';
}

export interface BmpTechnicalSnapshot {
  symbol: string;
  candleCount: number;
  asOfDate: string;
  close: number;
  ema5: number | null;
  ema10: number | null;
  ema20: number | null;
  ema50: number | null;
  ema100: number | null;
  ema200: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  adx14: number | null;
  atr14: number | null;
  atrPct: number | null;
  bbUpper: number | null;
  bbMiddle: number | null;
  bbLower: number | null;
  bbWidthPct: number | null;
  historicalVolatilityPct: number | null;
  volatilityPercentile: number | null;
  rsVsNiftyPct: number | null;
  rsVsNifty5dPct?: number | null;
  return5dPct?: number | null;
  return20dPct?: number | null;
  ema20SlopePct?: number | null;
  ema50SlopePct?: number | null;
  closeLocationPct?: number | null;
  upperWickRatio?: number | null;
  lowerWickRatio?: number | null;
  trendState?: BmpTrendState;
  exhaustionFlag?: BmpExhaustionFlag;
  exhaustionReason?: string | null;
  high20d: number | null;
  low20d: number | null;
  high52w: number | null;
  low52w: number | null;
  support: number | null;
  resistance: number | null;
  relativeVolume: number | null;
  volumeContraction: boolean;
  obvTrend: 'Rising' | 'Falling' | 'Flat' | 'Insufficient Data';
  bullishSetups: string[];
  bearishSetups: string[];
  technicalScoreBullish: number; // 0..10
  technicalScoreBearish: number; // 0..10
  source: 'yahoo' | 'imported' | 'insufficient';
  candles: Array<{
    date: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    ema20?: number | null;
    ema50?: number | null;
  }>;
}

export interface BmpRelatedCompanyEdge {
  symbol: string;
  name: string;
  relationshipType:
    | 'DIRECT_FINANCIAL_EXPOSURE'
    | 'INDIRECT_BUSINESS_EXPOSURE'
    | 'OWNERSHIP_RELATIONSHIP'
    | 'SECTOR_SENTIMENT_EXPOSURE'
    | 'UNCONFIRMED_ASSOCIATION';
  label: string;
  sourceUrl?: string;
  sourceName: string;
  rationale: string;
  confirmed: boolean;
}

export interface BmpHistoricalSimilarityResult {
  sampleSize: number;
  status: 'OK' | 'INSUFFICIENT_HISTORICAL_EVIDENCE';
  message: string;
  bullishHitRatePct: number | null;
  bearishHitRatePct: number | null;
  medianReturnPct: number | null;
  meanReturnPct: number | null;
  p10ReturnPct: number | null;
  p90ReturnPct: number | null;
  ci95LowPct: number | null;
  ci95HighPct: number | null;
  limitations: string[];
}

export interface BmpCandidate {
  id: string;
  rank: number;
  companyName: string;
  symbol: string;
  bseCode?: string;
  isin?: string;
  exchange: 'NSE' | 'BSE' | 'NSE+BSE';
  segment: 'MAINBOARD' | 'SME' | 'OTHER';
  isFoEligible: boolean;
  sector: string;
  marketCapCr: number | null;
  prevClose: number;
  adjustedPrevClose: number;
  currentPrice: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  turnoverCr: number;
  deliveryPct: number | null;
  tradeDate: string;
  currentMovementPct: number;
  remainingToPlus10Pct: number;
  remainingToMinus10Pct: number;
  target: BmpTargetId;
  predictedDirection: BmpDirectionVerdict;
  confirmationStatus: BmpConfirmationStatus;
  bucket: BmpInstrumentBucket;
  eventCategory: BmpEventCategory | null;
  eventTitle: string | null;
  eventTimestamp: string | null;
  eventMaterialityPct: number | null;
  expectedEpsImpactPct: number | null;
  fundamentalScore: number; // 0..25
  technicalScore: number; // 0..10
  researchScore: number; // 0..100
  priorityBand: BmpPriorityBand;
  historicalComparableCount: number;
  historicalHitRatePct: number | null;
  probPlus10Pct: number | null;
  probMinus10Pct: number | null;
  probabilityMethod?: 'ML_CALIBRATED_LOGISTIC' | 'HEURISTIC_VOL_TECH_CATALYST' | 'UNVALIDATED';
  probabilityBaseline?: 'CURRENT_PRICE';
  probabilityBasis?: string[];
  horizonSessions?: number;
  dailyVolatilityPct?: number | null;
  confidenceTier?: 'HIGH' | 'MEDIUM' | 'LOW';
  setupLabel?: string;
  keyDriver?: string;
  rsi14?: number | null;
  atrPct?: number | null;
  relativeVolume?: number | null;
  bbWidthPct?: number | null;
  obvTrend?: string | null;
  ema20?: number | null;
  ema50?: number | null;
  ema200?: number | null;
  return5dPct?: number | null;
  rsVsNiftyPct?: number | null;
  closeLocationPct?: number | null;
  trendState?: BmpTrendState;
  exhaustionFlag?: BmpExhaustionFlag;
  gateStatus?: BmpGateStatus;
  gateReason?: string;
  expectedMoveRange: string;
  expectedImpactHorizon: BmpImpactHorizon;
  liquidityStatus: 'PASS' | 'FAIL' | 'INSUFFICIENT_DATA';
  priceBandPct: number | null; // null when unavailable
  evidenceQuality: BmpVerificationStatus | 'NO_CATALYST';
  predictionStatus: BmpConfirmationStatus | 'WITHHELD' | 'WATCHLIST';
  riskLevel: 'Low' | 'Moderate' | 'High' | 'Very High';
  rejectionReasons: string[];
  missingDataFields: string[];
  sourceLinks: Array<{ title: string; url: string; tier: 1 | 2 | 3 }>;
  scoreBreakdown?: BmpScoreResult;
  corporateActionFlag?: string;
  dataKind: 'EOD_EXCHANGE' | 'LIVE_MARKET' | 'IMPORTED' | 'SYNTHETIC_DEMO';
  explanationSummary: string;
  isRecentlyListed: boolean;
}

export interface BmpScanRunSummary {
  scanId: string;
  mode: BmpScanMode;
  targetDate: string;
  runAt: string;
  nseDate: string | null;
  bseDate: string | null;
  foDate: string | null;
  totalStocksScanned: number;
  verifiedEventsDetected: number;
  bullishCandidatesCount: number;
  bearishCandidatesCount: number;
  watchCandidatesCount: number;
  highPriorityCount: number;
  lowLiquidityExcluded: number;
  smeCount: number;
  newlyListedCount: number;
  corporateActionReviewCount: number;
  missingDataExcluded: number;
  alreadyMovedCount: number;
  activeAlertsCount: number;
  modelValidationStatus: 'VALIDATED' | 'NOT_VALIDATED';
  probabilityNotice: string;
  dataStatus: 'LIVE' | 'DELAYED' | 'EOD_HISTORICAL' | 'UNAVAILABLE';
  executiveSummary?: string;
  aiCatalystsChecked?: boolean;
  technicalsEnrichedCount?: number;
  horizonSessions?: number;
  historyRange?: '1y' | '3mo';
  probabilityBaseline?: 'CURRENT_PRICE';
  excludedExhaustedCount?: number;
  excludedConflictCount?: number;
  excludedLowScoreCount?: number;
  calibration?: BmpCalibrationSummary | null;
  note: string;
}

export interface BmpCalibrationBin {
  bucketLabel: string;
  predictedMeanPct: number;
  actualRatePct: number;
  count: number;
}

export interface BmpLogisticModel {
  featureNames: string[];
  means: number[];
  stds: number[];
  weights: number[];
  bias: number;
  plattA: number;
  plattB: number;
}

export interface BmpSideMetrics {
  oosCount: number;
  baseRatePct: number;
  brierScore: number;
  baselineBrierScore: number;
  brierSkillScore: number;
  logLoss: number;
  rocAuc: number;
  meanPredictedPct: number;
  topDecileHitRatePct: number | null;
  topDecileLift: number | null;
  calibrationBins: BmpCalibrationBin[];
}

export interface BmpHorizonCalibration {
  horizonSessions: number;
  targetPct: number;
  upside: BmpLogisticModel;
  downside: BmpLogisticModel;
  upsideMetrics: BmpSideMetrics;
  downsideMetrics: BmpSideMetrics;
}

export interface BmpCalibrationArtifact {
  version: string;
  trainedAt: string;
  status: 'VALIDATED' | 'UNVALIDATED';
  targetDefinition: 'INTRADAY_HIGH_LOW_TOUCH';
  symbolsTrained: number;
  totalSamples: number;
  trainSamples: number;
  calSamples: number;
  oosSamples: number;
  trainDateRange: string;
  calDateRange: string;
  testDateRange: string;
  horizons: Record<string, BmpHorizonCalibration>;
  summaryText: string;
}

export interface BmpCalibrationSummary {
  version: string;
  trainedAt: string;
  status: 'VALIDATED' | 'UNVALIDATED';
  targetDefinition: 'INTRADAY_HIGH_LOW_TOUCH';
  symbolsTrained: number;
  totalSamples: number;
  trainSamples: number;
  calSamples: number;
  oosSamples: number;
  trainDateRange: string;
  calDateRange: string;
  testDateRange: string;
  summaryText: string;
  horizons: Record<
    string,
    {
      horizonSessions: number;
      targetPct: number;
      upsideMetrics: BmpSideMetrics;
      downsideMetrics: BmpSideMetrics;
    }
  >;
}

export interface BmpImmutablePrediction {
  predictionId: string;
  scanId: string;
  symbol: string;
  companyName: string;
  isin?: string;
  exchange: 'NSE' | 'BSE' | 'NSE+BSE';
  mode: BmpScanMode;
  target: BmpTargetId;
  predictionTimestamp: string; // ISO
  informationCutoff: string; // ISO or HH:MM IST
  targetSession: string; // YYYY-MM-DD
  previousAdjustedClose: number;
  predictedDirection: BmpDirectionVerdict;
  eventCategory: BmpEventCategory | null;
  eventId: string | null;
  eventTitle: string | null;
  researchScore: number;
  probPlus10Pct: number | null;
  probMinus10Pct: number | null;
  estimatedReturnRange: string;
  expectedEpsImpactPct: number | null;
  sourceReferences: Array<{ title: string; url: string; tier: 1 | 2 | 3 }>;
  modelVersion: string;
  ruleVersion: string;
  eligibilityStatus: 'ELIGIBLE' | 'WATCH' | 'SKIP' | 'WITHHELD';
  rejectionReasons: string[];
  settingsSnapshot: BmpScannerSettings;
  dataKind: 'EOD_EXCHANGE' | 'LIVE_MARKET' | 'IMPORTED' | 'MANUAL';
}

export interface BmpPredictionOutcome {
  outcomeId: string;
  predictionId: string;
  evaluatedAt: string;
  targetSession: string;
  openPrice: number;
  dayHigh: number;
  dayLow: number;
  closePrice: number;
  prevAdjustedClose: number;
  openingGapPct: number;
  actualDailyReturnPct: number;
  maxFavourableExcursionPct: number;
  maxAdverseExcursionPct: number;
  targetTouched: boolean;
  closingTargetAchieved: boolean;
  directionCorrect: boolean;
  movedBeforeExecutableEntry: boolean;
  invalidated: boolean;
  achievableReturnPct: number | null;
  executionNote: string;
}

export interface BmpMissedOpportunity {
  symbol: string;
  companyName: string;
  exchange: 'NSE' | 'BSE' | 'NSE+BSE';
  segment: 'MAINBOARD' | 'SME' | 'OTHER';
  tradeDate: string;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  close: number;
  dailyReturnPct: number;
  turnoverCr: number;
  volume: number;
  wasInPreMarketPredictions: boolean;
  rootCause: BmpMissedCategory;
  explanation: string;
  suggestedResearchCheck: string;
}

export interface BmpBacktestMetrics {
  status: 'VALIDATED' | 'INSUFFICIENT_DATA';
  sampleSize: number;
  dateRange: string | null;
  mode: BmpScanMode;
  strategy: string;
  totalPredictions: number;
  correctPredictions: number;
  incorrectPredictions: number;
  missedOpportunities: number;
  falsePositives: number;
  falseNegatives: number;
  bullishPrecisionPct: number | null;
  bearishPrecisionPct: number | null;
  recallPct: number | null;
  f1Score: number | null;
  prAuc: number | null;
  brierScore: number | null;
  baseRatePct: number | null;
  liftOverBaseRate: number | null;
  avgFavourableMovePct: number | null;
  avgAdverseMovePct: number | null;
  maxDrawdownPct: number | null;
  netOfCostReturnPct: number | null;
  costAssumptions: {
    brokerageBps: number;
    sttAndTaxesBps: number;
    slippageBps: number;
    spreadBps: number;
  };
  calibrationBins: Array<{
    bucketLabel: string;
    predictedMeanPct: number;
    actualRatePct: number;
    count: number;
  }>;
  message: string;
}

export interface BmpAlertItem {
  id: string;
  fingerprint: string;
  symbol: string;
  direction: BmpDirectionVerdict;
  triggerType: string;
  triggerEvent: string;
  eventTime: string;
  financialImpact: string;
  researchPriority: BmpPriorityBand;
  currentMovementPct: number;
  evidenceUrl?: string;
  riskWarning: string;
  predictionTimestamp: string;
  read: boolean;
  dismissed: boolean;
}

export interface BmpProviderHealth {
  id: string;
  name: string;
  category: 'AI' | 'Exchange' | 'Market Data' | 'Broker' | 'Fundamentals' | 'Announcements' | 'Notifications';
  status: BmpProviderHealthState;
  detail: string;
  envHint?: string;
  lastCheckedAt: string;
}

export interface BmpScheduleSlot {
  timeIst: string;
  label: string;
  description: string;
  phase: 'POST_MARKET' | 'OVERNIGHT' | 'PRE_MARKET' | 'PRE_OPEN' | 'INTRADAY';
  requiresScheduler: boolean;
}

export interface BmpAiResearchReport {
  symbol: string;
  checkedAt: string;
  model: string;
  dataStatus: 'VERIFIED_GROUNDED' | 'UNVERIFIED_OR_INSUFFICIENT';
  summarySimpleEnglish: string;
  verifiedFacts: string[];
  calculatedValues: string[];
  modelEstimates: string[];
  analystAssumptions: string[];
  unverifiedInformation: string[];
  detectedEvents: Array<{
    title: string;
    category: BmpEventCategory;
    direction: 'Positive' | 'Negative' | 'Mixed' | 'Neutral';
    publishedDate: string;
    confirmed: boolean;
    genuinelyNew: boolean;
    financialMateriality: string;
    risks: string;
    sourceUrl?: string;
    sourceName?: string;
  }>;
  strongestCounterarguments: string[];
  invalidationConditions: string[];
  missingInformation: string[];
  expectedHorizon: BmpImpactHorizon;
  stillEligibleAdvanceAlert: boolean;
  sources: Array<{ url: string; title?: string }>;
  rawModelNote?: string;
}

export interface BmpRegressionCase {
  id: string;
  symbol: string;
  reportedMoveApprox: string;
  scenarioTitle: string;
  eventTiming: string;
  expectedSystemBehavior: string[];
  keyLesson: string;
  isSyntheticRegressionSpec: true;
}
