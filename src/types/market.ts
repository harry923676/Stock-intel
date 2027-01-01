export type VerificationStatus =
  | 'Officially confirmed'
  | 'Independently verified'
  | 'Partially verified'
  | 'Awaiting confirmation'
  | 'Disputed'
  | 'Unverified rumour'
  | 'False or retracted'
  | 'Outdated'
  | 'Already disclosed';

export type ImpactDirection = 'Positive' | 'Negative' | 'Neutral' | 'Mixed';

export type PriceConfirmationStatus = 'CONFIRMED' | 'AWAITING' | 'CONFLICT' | 'UNAVAILABLE';
export type TrendState = 'Uptrend' | 'Downtrend' | 'Sideways' | 'Unavailable';
export type DirectionAlignmentStatus = 'CONFIRMED' | 'OVERRIDDEN' | 'CONFLICT' | 'AWAITING' | 'UNAVAILABLE';

export type AbsoluteSeverity =
  | 'Minimal'
  | 'Low'
  | 'Moderate'
  | 'High'
  | 'Very High'
  | 'Extreme';

export type TechnicalOutlook =
  | 'Strong bullish'
  | 'Bullish'
  | 'Weak bullish'
  | 'Neutral'
  | 'Weak bearish'
  | 'Bearish'
  | 'Strong bearish';

export type ValuationLabel =
  | 'Significantly undervalued'
  | 'Moderately undervalued'
  | 'Fairly valued'
  | 'Moderately overvalued'
  | 'Significantly overvalued';

export type PricedInStatus =
  | 'Largely unexpected'
  | 'Partially anticipated'
  | 'Substantially anticipated'
  | 'Possibly fully priced in'
  | 'Possible market overreaction'
  | 'Possible market underreaction'
  | 'Insufficient evidence';

export type ConfidenceCategory =
  | 'Very High'
  | 'High'
  | 'Moderate'
  | 'Low'
  | 'Insufficient evidence';

export type SourceTier = 1 | 2 | 3 | 4;

export type ForecastHorizon =
  | 'Immediate'
  | 'Next trading session'
  | '1 to 3 trading sessions'
  | '4 to 7 trading sessions'
  | '5 trading sessions'
  | '10 trading sessions'
  | '18 trading sessions'
  | '28 trading sessions'
  | '2 to 4 weeks'
  | '1 to 3 months'
  | '3 to 6 months'
  | '6 to 12 months'
  | 'Long-term structural impact';

export type TimeZoneCode = 'IST' | 'UTC' | 'EST';

export type NavView =
  | 'dashboard'
  | 'bmp'
  | 'patterns'
  | 'screener'
  | 'options'
  | 'news'
  | 'analysis'
  | 'assistant'
  | 'calendar'
  | 'watchlist'
  | 'performance'
  | 'settings';

export interface MarketIndex {
  id: string;
  symbol: string;
  name: string;
  region: 'India' | 'Global' | 'Macro' | 'Commodity';
  value: number;
  change: number;
  changePct: number;
  status: 'Live' | 'NSE Live' | 'Market' | 'NSE EOD' | 'Demo Data' | 'Delayed';
  updatedAt: string;
  tradeDate?: string;
}

export interface MarketBreadthData {
  advancing: number;
  declining: number;
  unchanged: number;
  total: number;
  sentimentScore: number;
  sentimentLabel: string;
  sourceLabel: string;
  tradeDate?: string | null;
}

export interface StockHistoryData {
  symbol: string;
  resolvedSymbol: string;
  candles: PriceCandle[];
  latestPrice: number;
  prevClose: number;
  change: number;
  changePct: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  week52High: number | null;
  week52Low: number | null;
  ema9: number | null;
  ema20: number | null;
  sma20: number | null;
  rsi14: number | null;
  atr14: number | null;
  immediateSupport: number | null;
  immediateResistance: number | null;
  relativeVolume: number | null;
  source: 'yahoo' | 'eod';
  asOf: string;
}

export interface SourceReference {
  id: string;
  name: string;
  tier: SourceTier;
  wireAgency?: string; // Used for syndication deduplication
  title: string;
  publishedAt: string;
  documentDate: string;
  url: string;
  pageRef?: string;
  verifiedClaim: string;
  lastCheckedAt: string;
  isOfficialConfirmation?: boolean;
  isContradictory?: boolean;
}

export interface PriceCandle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  eventLabel?: string;
}

export interface ScenarioCase {
  label: 'Bull' | 'Base' | 'Bear';
  priceLow: number;
  priceHigh: number;
  returnPctLow: number;
  returnPctHigh: number;
  probability: number; // 0..100, Bull + Base + Bear must sum to 100
  timeframe: string;
  factors: string[];
  requiredConditions: string[];
}

export interface HistoricalAnalog {
  id: string;
  eventDate: string;
  company: string;
  summary: string;
  return1D: number;
  return3D: number;
  return5D: number;
  return20D: number;
  return3M: number;
  daysToPeak: number;
  benchmarkAdjusted5D: number;
}

export interface RelatedEntity {
  symbol: string;
  name: string;
  relationship:
    | 'Directly affected'
    | 'Indirectly affected'
    | 'Competitor'
    | 'Supplier'
    | 'Customer'
    | 'Subsidiary'
    | 'Parent'
    | 'Sector beneficiary'
    | 'Sector loser';
  confirmed: boolean;
  expectedDirection: ImpactDirection;
  rationale: string;
}

export interface FinancialPeriod {
  period: string;
  revenueCr: number;
  ebitdaCr: number;
  netProfitCr: number;
  eps: number;
  operatingMarginPct: number;
}

export interface ShareholdingBreakdown {
  promoter: number;
  promoterPledge: number;
  fii: number;
  dii: number;
  mutualFunds: number;
  public: number;
  fiiChangeQoQ: number;
  diiChangeQoQ: number;
}

export interface EvidenceScores {
  sourceReliability: number;
  verificationQuality: number;
  financialDataCompleteness: number;
  fundamentalStrength: number;
  technicalStrength: number;
  historicalAdequacy: number;
  modelReliability: number;
  forecastUncertainty: number;
}

export interface StockPredictionRecord {
  id: string;
  eventTitle: string;
  symbol: string;
  companyName: string;
  sector: string;
  category: string;
  issuedAt: string;
  forecastPrice: number;
  horizon: ForecastHorizon;
  predictedDirection: ImpactDirection;
  predictedPctLow: number | null;
  predictedPctHigh: number | null;
  predictedPriceLow: number | null;
  predictedPriceHigh: number | null;
  confidence: ConfidenceCategory;
  predictedUpProb: number | null; // 0..1
  modelVersion: string;
  status: 'Evaluated' | 'Active' | 'Withheld';
  actualPct?: number;
  actualPrice?: number;
  outcome?: 'Accurate' | 'Partial' | 'Missed' | 'Pending' | 'Withheld';
  revisionNote?: string;
}

export interface TechnicalIndicatorsSnapshot {
  ema9: number;
  ema20: number;
  ema50: number;
  ema200: number;
  sma20: number;
  sma50: number;
  sma200: number;
  rsi14: number;
  macd: number;
  macdSignal: number;
  adx14: number;
  supertrend: 'Bullish' | 'Bearish';
  atr14: number;
  bollingerUpper: number;
  bollingerLower: number;
  vwap: number;
  deliveryPct: number;
  relativeVolume: number;
  immediateSupport: number;
  majorSupport: number;
  immediateResistance: number;
  majorResistance: number;
  pcr: number;
  oiBuildup: 'Long buildup' | 'Short buildup' | 'Short covering' | 'Long unwinding' | 'Neutral';
  impliedVolatilityPct: number;
  classification: TechnicalOutlook;
  summary: string;
}

export interface NewsIntelligenceEvent {
  id: string;
  publishedAt: string;
  firstDisclosureAt: string;
  lastUpdatedAt: string;
  symbol: string;
  bseCode: string;
  companyName: string;
  sector: string;
  industry: string;
  marketCapCategory: 'Large Cap' | 'Mid Cap' | 'Small Cap';
  marketCapCr: number;
  currentPrice: number;
  dayChangePct: number;
  quoteSource?: 'live' | 'market' | 'eod' | 'none';
  quoteProvider?: 'angelone' | 'nse-live' | 'yahoo';
  quoteDate?: string;
  quoteExchange?: string;
  resolvedSymbol?: string;
  quotePrevClose?: number;
  quoteOpen?: number;
  quoteHigh?: number;
  quoteLow?: number;
  quoteCompanyName?: string;
  quoteBseCode?: string;
  quoteIsin?: string;
  week52High: number;
  week52Low: number;
  headline: string;
  summary: string;
  category: string;
  verificationStatus: VerificationStatus;
  requiresOfficialApproval: boolean;
  hasOfficialConfirmation: boolean;
  hasUnresolvedContradiction: boolean;
  dataStale: boolean;
  missingVerificationItems: string[];
  impactDirection: ImpactDirection;
  rawNewsDirection?: ImpactDirection;
  priceConfirmation?: PriceConfirmationStatus;
  alignmentStatus?: DirectionAlignmentStatus;
  directionOverridden?: boolean;
  trendState?: TrendState;
  trendSlope5dPct?: number | null;
  trendEma20?: number | null;
  confirmationNote?: string;
  deepVerification?: DeepVerificationResult;
  isLiveCatalyst?: boolean;
  dataAvailabilityNote?: string;
  impactScore: number; // -100 to +100
  volatilityAdjustedSeverity: 'Normal' | 'Elevated' | 'Unusual' | 'Extreme Outlier';
  expectedPctLow: number | null;
  expectedPctHigh: number | null;
  expectedPriceLow: number | null;
  expectedPriceHigh: number | null;
  realizedPctSinceAnnouncement: number;
  remainingEstimatedPctLow: number | null;
  remainingEstimatedPctHigh: number | null;
  forecastStartPrice: number;
  expectedImpactDateStart: string | null;
  expectedImpactDateEnd: string | null;
  peakImpactWindow: string | null;
  nextCatalystDate: string;
  forecastReviewDate: string;
  horizon: ForecastHorizon;
  upProbability: number | null;
  downProbability: number | null;
  neutralProbability: number | null;
  confidence: ConfidenceCategory;
  technicalOutlook: TechnicalOutlook;
  fundamentalOutlook: 'Strong' | 'Constructive' | 'Stable' | 'Cautious' | 'Weak';
  pricedInStatus: PricedInStatus;
  pricedInExplanation: string;
  causeEffectChain: string[];
  financialImpactNotes: {
    metric: string;
    estimate: string;
    assumption: string;
  }[];
  businessModel: string;
  valuationLabel: ValuationLabel;
  valuationMethodology: string;
  ratios: {
    pe: number;
    forwardPe: number | null;
    pb: number;
    evEbitda: number;
    roe: number;
    roce: number;
    debtToEquity: number;
    interestCoverage: number;
    currentRatio: number;
    dividendYield: number;
  };
  annualFinancials: FinancialPeriod[];
  quarterlyFinancials: FinancialPeriod[];
  shareholding: ShareholdingBreakdown;
  peers: {
    symbol: string;
    name: string;
    pe: number;
    roe: number;
    marketCapCr: number;
    dayChangePct: number;
  }[];
  technicals: TechnicalIndicatorsSnapshot;
  priceHistory: PriceCandle[];
  historicalAnalogs: HistoricalAnalog[];
  historicalStats: {
    sampleSize: number;
    avgReturn5D: number;
    medianReturn5D: number;
    maxFavourablePct: number;
    maxAdversePct: number;
    positiveFreqPct: number;
    avgDaysToPeak: number;
    limitationNote: string;
  } | null;
  scenarios: ScenarioCase[] | null;
  invalidationConditions: string[];
  risks: {
    category: 'Financial' | 'Regulatory' | 'Market' | 'Execution' | 'Liquidity' | 'Contradictory';
    detail: string;
  }[];
  alternativeExplanations: string[];
  relatedEntities: RelatedEntity[];
  evidenceScores: EvidenceScores;
  sources: SourceReference[];
  verificationTimeline: {
    time: string;
    event: string;
    status: string;
  }[];
  predictionHistory: StockPredictionRecord[];
  isGlobalMacroDriver?: boolean;
}

export interface CalendarEvent {
  id: string;
  date: string;
  dateStatus: 'Confirmed' | 'Estimated';
  title: string;
  category:
    | 'Quarterly Results'
    | 'RBI / Central Bank'
    | 'US Fed'
    | 'Dividend / Action'
    | 'F&O Expiry'
    | 'Macro Data'
    | 'IPO'
    | 'Policy';
  importance: 'High' | 'Medium' | 'Low';
  affectedStocks: string[];
  affectedSectors: string[];
  expectation: string;
  historicalReaction: string;
  scenarios: string;
  sourceName: string;
  sourceUrl: string;
}

export interface Watchlist {
  id: string;
  name: string;
  symbols: string[];
}

export interface AlertRule {
  id: string;
  label: string;
  enabled: boolean;
  minImpactPct: number;
  minConfidence: ConfidenceCategory;
  channel: 'Web' | 'Push' | 'Email' | 'Telegram';
  frequency: 'Instant' | 'Hourly Digest' | 'End of Day';
}

export interface SectorHeatmapItem {
  sector: string;
  dayChangePct: number;
  impactScore: number;
  verifiedEvents: number;
  leadingStock: string;
  tone: ImpactDirection;
}

export interface DeepVerificationFiling {
  exchange: 'NSE' | 'BSE';
  category: string;
  summary: string;
  filedAt: string;
  attachmentUrl: string | null;
  matchLevel?: 'direct' | 'related';
  matchScore?: number;
}

export interface DeepVerificationNewsSource {
  title: string;
  sourceName: string;
  url: string;
  publishedAt: string;
  matchLevel?: 'direct' | 'related';
  matchScore?: number;
}

export interface DeepVerificationAiCitation {
  title: string;
  url: string;
}

export interface DeepVerificationResult {
  key: string;
  symbol: string;
  checkedAt: string;
  overallStatus: 'VERIFIED_STRONG' | 'VERIFIED_PARTIAL' | 'SINGLE_SOURCE' | 'CONTRADICTED';
  officialFilingsCount: number;
  independentNewsCount: number;
  directMatchesCount?: number;
  aiGroundedStatus: 'CONFIRMED' | 'MIXED' | 'CONTRADICTED' | 'UNAVAILABLE';
  aiVerificationMode?: 'google_search' | 'live_evidence' | 'none';
  aiStagePending?: boolean;
  aiSummary: string;
  contradictions: string[];
  filings: DeepVerificationFiling[];
  newsSources: DeepVerificationNewsSource[];
  aiCitations: DeepVerificationAiCitation[];
}
