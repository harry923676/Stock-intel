import type {
  BmpConfirmationStatus,
  BmpCorporateActionAdjustment,
  BmpDirectionVerdict,
  BmpEventCategory,
  BmpEvidenceItem,
  BmpFactorBreakdown,
  BmpInstrumentBucket,
  BmpPriorityBand,
  BmpRuleCheckItem,
  BmpScannerSettings,
  BmpScanMode,
  BmpScoreResult,
  BmpUniformRuleResult,
  BmpVerificationStatus,
} from '../types/bmp.ts';

export const BMP_RULE_VERSION = 'bmp-rules-1.0.0';
export const BMP_MODEL_VERSION = 'bmp-model-unvalidated-0.1.0';
export const BMP_PROBABILITY_NOTICE = 'Probability unavailable — model not validated';
export const BMP_EMPTY_OPPORTUNITIES_MSG = 'No verified qualifying opportunities found.';

export const EVENT_CATEGORY_LABELS: Record<BmpEventCategory, string> = {
  A_FINANCIAL_RESULTS: 'A. Financial Results & Guidance',
  B_ORDER_CONTRACT: 'B. Orders, Contracts & Awards',
  C_CORPORATE_ACTIONS: 'C. Corporate Actions & Capital',
  D_MERGERS_ACQUISITIONS: 'D. M&A, Stake & Restructuring',
  E_MANAGEMENT_GOVERNANCE: 'E. Management, Auditor & Governance',
  F_REGULATORY_LEGAL: 'F. Regulatory, Legal & Enforcement',
  G_BUSINESS_OPERATIONS: 'G. Business Operations & Facilities',
  H_MARKET_STRUCTURE: 'H. Market Structure & Institutional',
  I_MACRO_SECTOR: 'I. Macro, Commodity & Policy',
};

export const VERIFICATION_LABELS: Record<BmpVerificationStatus, string> = {
  OFFICIALLY_CONFIRMED: 'Officially confirmed',
  INDEPENDENTLY_VERIFIED: 'Independently verified',
  PARTIALLY_VERIFIED: 'Partially verified',
  AWAITING_CONFIRMATION: 'Awaiting confirmation',
  DISPUTED: 'Disputed',
  UNVERIFIED: 'Unverified rumour',
  FALSE_RETRACTED: 'False / retracted',
  ALREADY_DISCLOSED: 'Already disclosed',
};

export const DEFAULT_BMP_SETTINGS: BmpScannerSettings = {
  mode: 'BALANCED',
  targetMovementPct: 10,
  minSharePrice: 20,
  minMedianDailyTurnoverCr: 5,
  minTradingHistorySessions: 20,
  minActiveSessions: 18,
  maxBidAskSpreadPct: 0.5,
  minFundamentalEpsImpactPct: 3,
  minHighPriorityScore: 75,
  highestPriorityScore: 85,
  preMarketCutoffIst: '08:45',
  targetHorizon: 'Upcoming trading session',
  requireVerifiedEvidence: true,
  excludeAlreadyMoved: true,
  excludeUnresolvedCorporateActions: true,
  includeSmeInStrictMode: false,
  includeRecentlyListedInStrictMode: false,
  enableHistoricalComparison: true,
  enableTechnicalConfirmation: true,
  enableMissedOpportunityAnalysis: true,
  enableScheduledScanning: false,
  enableAutomaticTrading: false,
};

export const MODE_DEFAULT_PRESETS: Record<BmpScanMode, BmpScannerSettings> = {
  STRICT: {
    ...DEFAULT_BMP_SETTINGS,
    mode: 'STRICT',
    minSharePrice: 50,
    minMedianDailyTurnoverCr: 15,
    minTradingHistorySessions: 60,
    minActiveSessions: 19,
    maxBidAskSpreadPct: 0.35,
    minFundamentalEpsImpactPct: 5,
    minHighPriorityScore: 80,
    highestPriorityScore: 88,
    requireVerifiedEvidence: true,
    excludeAlreadyMoved: true,
    excludeUnresolvedCorporateActions: true,
    includeSmeInStrictMode: false,
    includeRecentlyListedInStrictMode: false,
  },
  BALANCED: {
    ...DEFAULT_BMP_SETTINGS,
    mode: 'BALANCED',
  },
  AGGRESSIVE: {
    ...DEFAULT_BMP_SETTINGS,
    mode: 'AGGRESSIVE',
    minSharePrice: 20,
    minMedianDailyTurnoverCr: 5,
    minTradingHistorySessions: 20,
    minActiveSessions: 18,
    maxBidAskSpreadPct: 0.5,
    minFundamentalEpsImpactPct: 2,
    minHighPriorityScore: 68,
    highestPriorityScore: 80,
    requireVerifiedEvidence: true,
    excludeAlreadyMoved: false,
    excludeUnresolvedCorporateActions: true,
    includeSmeInStrictMode: false,
    includeRecentlyListedInStrictMode: false,
  },
};

// ---------------------------------------------------------------------------
// 1. Exact Unrounded Market Math
// ---------------------------------------------------------------------------

export function calcDailyReturnPct(currentPrice: number, previousAdjustedClose: number): number | null {
  if (!Number.isFinite(currentPrice) || !Number.isFinite(previousAdjustedClose) || previousAdjustedClose <= 0) {
    return null;
  }
  return ((currentPrice - previousAdjustedClose) / previousAdjustedClose) * 100;
}

export function calcIntradayUpsidePct(dayHigh: number, previousAdjustedClose: number): number | null {
  if (!Number.isFinite(dayHigh) || !Number.isFinite(previousAdjustedClose) || previousAdjustedClose <= 0) {
    return null;
  }
  return ((dayHigh - previousAdjustedClose) / previousAdjustedClose) * 100;
}

export function calcIntradayDownsidePct(dayLow: number, previousAdjustedClose: number): number | null {
  if (!Number.isFinite(dayLow) || !Number.isFinite(previousAdjustedClose) || previousAdjustedClose <= 0) {
    return null;
  }
  return ((dayLow - previousAdjustedClose) / previousAdjustedClose) * 100;
}

export function calcOpeningGapPct(openPrice: number, previousAdjustedClose: number): number | null {
  if (!Number.isFinite(openPrice) || !Number.isFinite(previousAdjustedClose) || previousAdjustedClose <= 0) {
    return null;
  }
  return ((openPrice - previousAdjustedClose) / previousAdjustedClose) * 100;
}

export function calcRemainingMoveToTarget(
  currentPrice: number,
  previousAdjustedClose: number,
  targetPct = 10
): { remainingToPlusTargetPct: number; remainingToMinusTargetPct: number } {
  if (!Number.isFinite(currentPrice) || currentPrice <= 0 || !Number.isFinite(previousAdjustedClose) || previousAdjustedClose <= 0) {
    return { remainingToPlusTargetPct: 0, remainingToMinusTargetPct: 0 };
  }
  const bullTarget = previousAdjustedClose * (1 + targetPct / 100);
  const bearTarget = previousAdjustedClose * (1 - targetPct / 100);
  return {
    remainingToPlusTargetPct: ((bullTarget - currentPrice) / currentPrice) * 100,
    remainingToMinusTargetPct: ((bearTarget - currentPrice) / currentPrice) * 100,
  };
}

export function adjustPriceForCorporateAction(
  previousClose: number,
  action: BmpCorporateActionAdjustment
): { adjustedClose: number; adjustmentFactor: number; applied: boolean; note: string } {
  if (!Number.isFinite(previousClose) || previousClose <= 0) {
    return { adjustedClose: previousClose, adjustmentFactor: 1, applied: false, note: 'Invalid base price.' };
  }
  switch (action.type) {
    case 'SPLIT': {
      // e.g. 1 share split into 5 => numerator = 5, denominator = 1 => price / 5
      const num = action.ratioNumerator ?? 1;
      const den = action.ratioDenominator ?? 1;
      if (num <= 0 || den <= 0) {
        return { adjustedClose: previousClose, adjustmentFactor: 1, applied: false, note: 'Invalid split ratio.' };
      }
      const factor = den / num;
      return {
        adjustedClose: previousClose * factor,
        adjustmentFactor: factor,
        applied: true,
        note: `Split ${den}:${num} adjustment factor ${factor.toFixed(6)}.`,
      };
    }
    case 'BONUS': {
      // e.g. 1 bonus share for 1 held => numerator = 1, denominator = 1 => total shares = 2
      const bonusShares = action.ratioNumerator ?? 0;
      const heldShares = action.ratioDenominator ?? 1;
      if (bonusShares <= 0 || heldShares <= 0) {
        return { adjustedClose: previousClose, adjustmentFactor: 1, applied: false, note: 'Invalid bonus ratio.' };
      }
      const factor = heldShares / (heldShares + bonusShares);
      return {
        adjustedClose: previousClose * factor,
        adjustmentFactor: factor,
        applied: true,
        note: `Bonus ${bonusShares}:${heldShares} adjustment factor ${factor.toFixed(6)}.`,
      };
    }
    case 'RIGHTS': {
      // TERP = (held * P + rights * R) / (held + rights)
      const rightsShares = action.ratioNumerator ?? 0;
      const heldShares = action.ratioDenominator ?? 1;
      const issuePrice = action.rightsIssuePrice ?? previousClose;
      if (rightsShares <= 0 || heldShares <= 0 || issuePrice <= 0) {
        return { adjustedClose: previousClose, adjustmentFactor: 1, applied: false, note: 'Invalid rights terms.' };
      }
      const terp = (heldShares * previousClose + rightsShares * issuePrice) / (heldShares + rightsShares);
      const factor = terp / previousClose;
      return {
        adjustedClose: terp,
        adjustmentFactor: factor,
        applied: true,
        note: `Rights ${rightsShares}:${heldShares} @ ₹${issuePrice.toFixed(2)} TERP ₹${terp.toFixed(2)}.`,
      };
    }
    case 'DEMERGER': {
      const df = action.demergerFactor;
      if (!df || df <= 0 || df > 1) {
        return { adjustedClose: previousClose, adjustmentFactor: 1, applied: false, note: 'Pending verified demerger cost ratio.' };
      }
      return {
        adjustedClose: previousClose * df,
        adjustmentFactor: df,
        applied: true,
        note: `Demerger retained-value factor ${df.toFixed(6)}.`,
      };
    }
    case 'DIVIDEND': {
      const cash = action.cashAmountPerShare ?? 0;
      if (cash <= 0 || cash >= previousClose) {
        return { adjustedClose: previousClose, adjustmentFactor: 1, applied: false, note: 'No special dividend adjustment applied.' };
      }
      const adj = previousClose - cash;
      return {
        adjustedClose: adj,
        adjustmentFactor: adj / previousClose,
        applied: true,
        note: `Special cash dividend adjustment -₹${cash.toFixed(2)}.`,
      };
    }
    case 'CAPITAL_RESTRUCTURE':
      return {
        adjustedClose: previousClose,
        adjustmentFactor: 1,
        applied: false,
        note: 'Unresolved capital restructuring — flagged for manual review before scoring.',
      };
    default:
      return { adjustedClose: previousClose, adjustmentFactor: 1, applied: false, note: 'No corporate action.' };
  }
}

export function formatExactPct(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Insufficient data';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(decimals)}%`;
}

export function formatInr(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';
  return `₹${value.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

export function formatCr(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';
  return `₹${value.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} Cr`;
}

// ---------------------------------------------------------------------------
// 2. Instrument Classification & Pre-Market Cutoff
// ---------------------------------------------------------------------------

export function countTradingDaysSince(listingDateIso: string | undefined, refDateIso?: string): number | null {
  if (!listingDateIso) return null;
  const start = Date.parse(listingDateIso);
  const end = refDateIso ? Date.parse(refDateIso) : Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  // Approximate weekdays between dates
  let count = 0;
  const cur = new Date(start);
  cur.setUTCHours(0, 0, 0, 0);
  const stop = new Date(end);
  stop.setUTCHours(0, 0, 0, 0);
  while (cur <= stop && count < 1000) {
    const day = cur.getUTCDay();
    if (day !== 0 && day !== 6) count += 1;
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return count;
}

export function classifyInstrumentBucket(input: {
  segment: 'MAINBOARD' | 'SME' | 'OTHER';
  isSuspended?: boolean;
  hasUnresolvedCorporateAction?: boolean;
  rawAbsChangePct?: number;
  tradingHistorySessions?: number | null;
  priceBandPct?: number | null;
  medianDailyTurnoverCr?: number | null;
  currentPrice?: number;
  settings: BmpScannerSettings;
}): { bucket: BmpInstrumentBucket; reasons: string[] } {
  const reasons: string[] = [];
  if (input.isSuspended) {
    return { bucket: 'SUSPENDED', reasons: ['Instrument appears suspended or non-trading.'] };
  }
  if (input.hasUnresolvedCorporateAction) {
    return {
      bucket: 'CORPORATE_ACTION_REVIEW',
      reasons: ['Unresolved corporate action requires manual price-adjustment verification.'],
    };
  }
  if (input.rawAbsChangePct !== undefined && input.rawAbsChangePct > 25) {
    return {
      bucket: 'CORPORATE_ACTION_REVIEW',
      reasons: [`Unadjusted move ${input.rawAbsChangePct.toFixed(2)}% exceeds 25% — possible split, bonus, demerger, or capital restructure.`],
    };
  }
  if (input.segment === 'SME') {
    reasons.push('SME segment — separated from standard Mainboard strict rankings.');
    if (!input.settings.includeSmeInStrictMode && input.settings.mode === 'STRICT') {
      return { bucket: 'SME', reasons };
    }
    return { bucket: 'SME', reasons };
  }
  if (
    input.tradingHistorySessions !== null &&
    input.tradingHistorySessions !== undefined &&
    input.tradingHistorySessions < input.settings.minTradingHistorySessions
  ) {
    return {
      bucket: 'NEWLY_LISTED',
      reasons: [`Only ${input.tradingHistorySessions} trading sessions available (minimum ${input.settings.minTradingHistorySessions}).`],
    };
  }
  if (input.priceBandPct !== null && input.priceBandPct !== undefined && input.priceBandPct <= input.settings.targetMovementPct) {
    return {
      bucket: 'CIRCUIT_RESTRICTED',
      reasons: [`Exchange price band (${input.priceBandPct}%) does not allow a move strictly greater than ${input.settings.targetMovementPct}%.`],
    };
  }
  if (input.currentPrice !== undefined && input.currentPrice < input.settings.minSharePrice) {
    reasons.push(`Share price ₹${input.currentPrice.toFixed(2)} below minimum ₹${input.settings.minSharePrice}.`);
  }
  if (
    input.medianDailyTurnoverCr !== null &&
    input.medianDailyTurnoverCr !== undefined &&
    input.medianDailyTurnoverCr < input.settings.minMedianDailyTurnoverCr
  ) {
    reasons.push(`Daily turnover ₹${input.medianDailyTurnoverCr.toFixed(2)} Cr below minimum ₹${input.settings.minMedianDailyTurnoverCr} Cr.`);
  }
  if (reasons.length > 0) {
    return { bucket: 'LOW_LIQUIDITY', reasons };
  }
  return { bucket: 'ELIGIBLE', reasons: [] };
}

export function isEligibleBeforeCutoff(publishedAtIso: string, cutoffIso: string): boolean {
  const pub = Date.parse(publishedAtIso);
  const cut = Date.parse(cutoffIso);
  if (!Number.isFinite(pub) || !Number.isFinite(cut)) return false;
  return pub <= cut;
}

export function deduplicateByIsin<T extends { isin?: string; symbol: string; exchange: string; turnoverCr: number }>(
  items: T[]
): T[] {
  const byKey = new Map<string, T>();
  for (const item of items) {
    const key = (item.isin && item.isin.trim().toUpperCase()) || item.symbol.trim().toUpperCase();
    const existing = byKey.get(key);
    if (!existing || item.turnoverCr > existing.turnoverCr || (existing.exchange === 'BSE' && item.exchange.includes('NSE'))) {
      byKey.set(key, item);
    }
  }
  return Array.from(byKey.values());
}

// ---------------------------------------------------------------------------
// 3. Liquidity & Execution Feasibility Filter (Section 10)
// ---------------------------------------------------------------------------

export interface LiquidityCheckInput {
  sharePrice: number | null;
  tradingHistorySessions: number | null;
  activeSessionsLast20: number | null;
  medianDailyTurnoverCr: number | null;
  bidAskSpreadPct: number | null;
  priceBandPct: number | null; // null = unavailable, never substitute 0
  circuitLocked?: boolean;
  isSuspended?: boolean;
  settings: BmpScannerSettings;
}

export interface LiquidityCheckResult {
  status: 'PASS' | 'FAIL' | 'INSUFFICIENT_DATA';
  failureReasons: string[];
  missingFields: string[];
}

export function evaluateLiquidityFilter(input: LiquidityCheckInput): LiquidityCheckResult {
  const failureReasons: string[] = [];
  const missingFields: string[] = [];

  if (input.isSuspended) {
    failureReasons.push('Stock is suspended or halted.');
  }
  if (input.circuitLocked) {
    failureReasons.push('Stock is currently locked in upper or lower circuit.');
  }

  if (input.sharePrice === null || !Number.isFinite(input.sharePrice)) {
    missingFields.push('sharePrice');
  } else if (input.sharePrice < input.settings.minSharePrice) {
    failureReasons.push(`Price ₹${input.sharePrice.toFixed(2)} < ₹${input.settings.minSharePrice} minimum.`);
  }

  if (input.tradingHistorySessions === null || !Number.isFinite(input.tradingHistorySessions)) {
    missingFields.push('tradingHistorySessions');
  } else if (input.tradingHistorySessions < input.settings.minTradingHistorySessions) {
    failureReasons.push(`Trading history ${input.tradingHistorySessions} sessions < ${input.settings.minTradingHistorySessions} minimum.`);
  }

  if (input.activeSessionsLast20 === null || !Number.isFinite(input.activeSessionsLast20)) {
    missingFields.push('activeSessionsLast20');
  } else if (input.activeSessionsLast20 < input.settings.minActiveSessions) {
    failureReasons.push(`Active sessions ${input.activeSessionsLast20}/20 < ${input.settings.minActiveSessions}/20 minimum.`);
  }

  if (input.medianDailyTurnoverCr === null || !Number.isFinite(input.medianDailyTurnoverCr)) {
    missingFields.push('medianDailyTurnoverCr');
  } else if (input.medianDailyTurnoverCr < input.settings.minMedianDailyTurnoverCr) {
    failureReasons.push(
      `Median daily value ₹${input.medianDailyTurnoverCr.toFixed(2)} Cr < ₹${input.settings.minMedianDailyTurnoverCr} Cr minimum.`
    );
  }

  if (input.bidAskSpreadPct === null || !Number.isFinite(input.bidAskSpreadPct)) {
    missingFields.push('bidAskSpreadPct');
  } else if (input.bidAskSpreadPct > input.settings.maxBidAskSpreadPct) {
    failureReasons.push(`Bid-ask spread ${input.bidAskSpreadPct.toFixed(2)}% > ${input.settings.maxBidAskSpreadPct}% maximum.`);
  }

  // Exact 5% and 10% price bands cannot satisfy a strictly >10% single-session move target.
  if (input.priceBandPct === null || !Number.isFinite(input.priceBandPct)) {
    missingFields.push('priceBandPct');
  } else if (input.priceBandPct <= input.settings.targetMovementPct) {
    failureReasons.push(
      `Exchange price band (${input.priceBandPct}%) is not strictly above ${input.settings.targetMovementPct}%.`
    );
  }

  if (failureReasons.length > 0) {
    return { status: 'FAIL', failureReasons, missingFields };
  }
  if (missingFields.length > 0) {
    return { status: 'INSUFFICIENT_DATA', failureReasons: [], missingFields };
  }
  return { status: 'PASS', failureReasons: [], missingFields: [] };
}

// ---------------------------------------------------------------------------
// 4. Advance Movement Detection Status (Section 12)
// ---------------------------------------------------------------------------

export function classifyConfirmationStatus(input: {
  currentMovementPct: number | null;
  openingGapPct?: number | null;
  targetPct?: number;
  circuitLocked?: boolean;
  liquidityStatus: 'PASS' | 'FAIL' | 'INSUFFICIENT_DATA';
  catalystInvalidated?: boolean;
  predictedDirection?: BmpDirectionVerdict;
}): {
  status: BmpConfirmationStatus;
  achievableBeforeOpen: boolean;
  note: string;
} {
  const target = input.targetPct ?? 10;
  if (input.catalystInvalidated) {
    return { status: 'INVALIDATED', achievableBeforeOpen: false, note: 'Catalyst was retracted, denied, or invalidated.' };
  }
  if (input.circuitLocked) {
    return { status: 'LOCKED_CIRCUIT', achievableBeforeOpen: false, note: 'Locked in price circuit — execution unavailable.' };
  }
  if (input.liquidityStatus === 'FAIL') {
    return { status: 'INSUFFICIENT_LIQUIDITY', achievableBeforeOpen: false, note: 'Failed liquidity or tradability gate.' };
  }
  const move = input.currentMovementPct ?? 0;
  const absMove = Math.abs(move);
  const gapAbs = Math.abs(input.openingGapPct ?? 0);

  if (gapAbs >= target) {
    return {
      status: 'TARGET_ALREADY_REACHED',
      achievableBeforeOpen: false,
      note: `Opening gap (${formatExactPct(input.openingGapPct)}) already reached/exceeded ±${target}% before executable entry.`,
    };
  }
  if (absMove >= target) {
    return {
      status: 'TARGET_ALREADY_REACHED',
      achievableBeforeOpen: false,
      note: `Move (${formatExactPct(move)}) already reached ±${target}% — excluded from advance-warning lists.`,
    };
  }
  if (absMove >= 6) {
    return {
      status: 'MOVEMENT_IN_PROGRESS',
      achievableBeforeOpen: false,
      note: `Large move already underway (${formatExactPct(move)}). Late for advance discovery.`,
    };
  }
  if (absMove >= 3) {
    return {
      status: 'EARLY_MOVEMENT',
      achievableBeforeOpen: true,
      note: `Early directional movement (${formatExactPct(move)}) detected; monitor continuation carefully.`,
    };
  }
  return {
    status: 'PRE_MOVE',
    achievableBeforeOpen: true,
    note: `Still within pre-move zone (${formatExactPct(move)}) relative to ±${target}% target.`,
  };
}

// ---------------------------------------------------------------------------
// 5. Evidence Deduplication (Section 6)
// ---------------------------------------------------------------------------

export function buildEvidenceFingerprint(item: {
  symbol: string;
  category: BmpEventCategory;
  title: string;
  publishedAt: string;
}): string {
  const datePart = item.publishedAt.slice(0, 10);
  const normalizedTitle = item.title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 10)
    .join('_');
  return `${item.symbol.toUpperCase()}|${item.category}|${datePart}|${normalizedTitle}`;
}

export function deduplicateEvidenceItems(items: BmpEvidenceItem[]): BmpEvidenceItem[] {
  const grouped = new Map<string, BmpEvidenceItem>();
  for (const item of items) {
    const key =
      item.fingerprint ||
      buildEvidenceFingerprint({
        symbol: item.symbol,
        category: item.category,
        title: item.title,
        publishedAt: item.publishedAt,
      });
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, item);
      continue;
    }
    // Prefer lower sourcePriority number (1 = official filing over 2/3)
    const isBetter =
      item.sourcePriority < existing.sourcePriority ||
      (item.sourcePriority === existing.sourcePriority &&
        Date.parse(item.publishedAt) < Date.parse(existing.publishedAt));
    if (isBetter) {
      grouped.set(key, {
        ...item,
        firstObservedAt:
          Date.parse(existing.firstObservedAt) < Date.parse(item.firstObservedAt)
            ? existing.firstObservedAt
            : item.firstObservedAt,
      });
    }
  }
  return Array.from(grouped.values()).sort(
    (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
  );
}

// ---------------------------------------------------------------------------
// 6. Fundamental Impact Calculators (Section 7 & 8)
// ---------------------------------------------------------------------------

export function calcOrderMateriality(input: {
  orderValueCr: number;
  ttmRevenueCr: number;
  marketCapCr?: number | null;
  executionYears?: number;
  expectedMarginPct?: number;
  currentPatCr?: number | null;
  taxRatePct?: number;
  orderBookCr?: number | null;
  prevYearOrderValueCr?: number | null;
}): {
  annualizedRevenueCr: number;
  pctOfTtmRevenue: number | null;
  annualizedPctOfTtmRevenue: number | null;
  pctOfMarketCap: number | null;
  pctOfOrderBook: number | null;
  estimatedAnnualPatCr: number | null;
  estimatedEpsImpactPct: number | null;
  orderRunRateGrowthPct: number | null;
} {
  const years = Math.max(0.25, input.executionYears ?? 1);
  const tax = Math.min(50, Math.max(0, input.taxRatePct ?? 25.17));
  const margin = input.expectedMarginPct ?? 0;
  const annualizedRevenueCr = input.orderValueCr / years;
  const pctOfTtmRevenue = input.ttmRevenueCr > 0 ? (input.orderValueCr / input.ttmRevenueCr) * 100 : null;
  const annualizedPctOfTtmRevenue =
    input.ttmRevenueCr > 0 ? (annualizedRevenueCr / input.ttmRevenueCr) * 100 : null;
  const pctOfMarketCap =
    input.marketCapCr && input.marketCapCr > 0 ? (input.orderValueCr / input.marketCapCr) * 100 : null;
  const pctOfOrderBook =
    input.orderBookCr && input.orderBookCr > 0 ? (input.orderValueCr / input.orderBookCr) * 100 : null;

  const estimatedAnnualPatCr = margin !== 0 ? annualizedRevenueCr * (margin / 100) * (1 - tax / 100) : null;
  const estimatedEpsImpactPct =
    estimatedAnnualPatCr !== null && input.currentPatCr && Math.abs(input.currentPatCr) > 0
      ? (estimatedAnnualPatCr / Math.abs(input.currentPatCr)) * 100
      : null;

  const orderRunRateGrowthPct =
    input.prevYearOrderValueCr && input.prevYearOrderValueCr > 0
      ? ((input.orderValueCr - input.prevYearOrderValueCr) / input.prevYearOrderValueCr) * 100
      : null;

  return {
    annualizedRevenueCr,
    pctOfTtmRevenue,
    annualizedPctOfTtmRevenue,
    pctOfMarketCap,
    pctOfOrderBook,
    estimatedAnnualPatCr,
    estimatedEpsImpactPct,
    orderRunRateGrowthPct,
  };
}

export function calcEarningsSurprise(input: {
  actualRevenueCr: number;
  expectedRevenueCr?: number | null;
  actualPatCr: number;
  expectedPatCr?: number | null;
  actualEbitdaMarginPct?: number | null;
  prevYearEbitdaMarginPct?: number | null;
  oneOffItemCr?: number;
  prevYearPatCr?: number | null;
  prevQuarterPatCr?: number | null;
}): {
  normalizedPatCr: number;
  revenueSurprisePct: number | null;
  patSurprisePct: number | null;
  yoyPatGrowthPct: number | null;
  qoqPatGrowthPct: number | null;
  marginChangeBps: number | null;
} {
  const normalizedPatCr = input.actualPatCr - (input.oneOffItemCr ?? 0);
  const revenueSurprisePct =
    input.expectedRevenueCr && input.expectedRevenueCr > 0
      ? ((input.actualRevenueCr - input.expectedRevenueCr) / input.expectedRevenueCr) * 100
      : null;
  const patSurprisePct =
    input.expectedPatCr && Math.abs(input.expectedPatCr) > 0
      ? ((normalizedPatCr - input.expectedPatCr) / Math.abs(input.expectedPatCr)) * 100
      : null;
  const yoyPatGrowthPct =
    input.prevYearPatCr && Math.abs(input.prevYearPatCr) > 0
      ? ((normalizedPatCr - input.prevYearPatCr) / Math.abs(input.prevYearPatCr)) * 100
      : null;
  const qoqPatGrowthPct =
    input.prevQuarterPatCr && Math.abs(input.prevQuarterPatCr) > 0
      ? ((normalizedPatCr - input.prevQuarterPatCr) / Math.abs(input.prevQuarterPatCr)) * 100
      : null;
  const marginChangeBps =
    input.actualEbitdaMarginPct !== null &&
    input.actualEbitdaMarginPct !== undefined &&
    input.prevYearEbitdaMarginPct !== null &&
    input.prevYearEbitdaMarginPct !== undefined
      ? (input.actualEbitdaMarginPct - input.prevYearEbitdaMarginPct) * 100
      : null;

  return {
    normalizedPatCr,
    revenueSurprisePct,
    patSurprisePct,
    yoyPatGrowthPct,
    qoqPatGrowthPct,
    marginChangeBps,
  };
}

export function calcDilutionImpact(input: {
  existingSharesCr: number;
  newSharesCr: number;
  issuePrice: number;
  currentPrice: number;
  currentAnnualPatCr: number;
  expectedIncrementalPatCr?: number;
}): {
  shareCountIncreasePct: number;
  discountToMarketPct: number;
  proceedsCr: number;
  newEps: number;
  oldEps: number;
  epsImpactPct: number;
} {
  const proceedsCr = input.newSharesCr * input.issuePrice;
  const shareCountIncreasePct =
    input.existingSharesCr > 0 ? (input.newSharesCr / input.existingSharesCr) * 100 : 0;
  const discountToMarketPct =
    input.currentPrice > 0 ? ((input.currentPrice - input.issuePrice) / input.currentPrice) * 100 : 0;
  const oldEps = input.existingSharesCr > 0 ? input.currentAnnualPatCr / input.existingSharesCr : 0;
  const totalShares = input.existingSharesCr + input.newSharesCr;
  const newEps =
    totalShares > 0
      ? (input.currentAnnualPatCr + (input.expectedIncrementalPatCr ?? 0)) / totalShares
      : 0;
  const epsImpactPct = Math.abs(oldEps) > 0 ? ((newEps - oldEps) / Math.abs(oldEps)) * 100 : 0;

  return {
    shareCountIncreasePct,
    discountToMarketPct,
    proceedsCr,
    newEps,
    oldEps,
    epsImpactPct,
  };
}

export function calcDebtDefaultImpact(input: {
  amountCr: number;
  totalDebtCr: number;
  netWorthCr: number;
  cashAndLiquidCr: number;
  interestExpenseAnnualCr?: number;
  rateChangeBps?: number;
}): {
  pctOfTotalDebt: number | null;
  pctOfNetWorth: number | null;
  cashCoverageRatio: number | null;
  annualInterestImpactCr: number | null;
} {
  return {
    pctOfTotalDebt: input.totalDebtCr > 0 ? (input.amountCr / input.totalDebtCr) * 100 : null,
    pctOfNetWorth: input.netWorthCr > 0 ? (input.amountCr / input.netWorthCr) * 100 : null,
    cashCoverageRatio: input.amountCr > 0 ? input.cashAndLiquidCr / input.amountCr : null,
    annualInterestImpactCr:
      input.rateChangeBps !== undefined ? input.totalDebtCr * (input.rateChangeBps / 10000) : null,
  };
}

export function calcPenaltyLegalImpact(input: {
  penaltyCr: number;
  annualPatCr: number;
  netWorthCr: number;
  marketCapCr: number;
  affectedRevenueCr?: number;
  totalRevenueCr?: number;
  cashCr: number;
}): {
  pctOfPat: number | null;
  pctOfNetWorth: number | null;
  pctOfMarketCap: number | null;
  pctOfCash: number | null;
  revenueAtRiskPct: number | null;
} {
  return {
    pctOfPat: Math.abs(input.annualPatCr) > 0 ? (input.penaltyCr / Math.abs(input.annualPatCr)) * 100 : null,
    pctOfNetWorth: input.netWorthCr > 0 ? (input.penaltyCr / input.netWorthCr) * 100 : null,
    pctOfMarketCap: input.marketCapCr > 0 ? (input.penaltyCr / input.marketCapCr) * 100 : null,
    pctOfCash: input.cashCr > 0 ? (input.penaltyCr / input.cashCr) * 100 : null,
    revenueAtRiskPct:
      input.affectedRevenueCr !== undefined && input.totalRevenueCr && input.totalRevenueCr > 0
        ? (input.affectedRevenueCr / input.totalRevenueCr) * 100
        : null,
  };
}

export function calcCommodityFxImpact(input: {
  annualExposureCr: number;
  priceMovePct: number;
  passThroughPct: number; // 0..100
  annualPatCr: number;
  taxRatePct?: number;
  isCostExposure: boolean;
}): {
  netAnnualEbitdaImpactCr: number;
  netAnnualPatImpactCr: number;
  epsImpactPct: number | null;
} {
  const tax = Math.min(50, Math.max(0, input.taxRatePct ?? 25.17));
  const retainedFraction = 1 - Math.min(100, Math.max(0, input.passThroughPct)) / 100;
  const rawMoveCr = input.annualExposureCr * (input.priceMovePct / 100) * retainedFraction;
  const netAnnualEbitdaImpactCr = input.isCostExposure ? -rawMoveCr : rawMoveCr;
  const netAnnualPatImpactCr = netAnnualEbitdaImpactCr * (1 - tax / 100);
  const epsImpactPct =
    Math.abs(input.annualPatCr) > 0 ? (netAnnualPatImpactCr / Math.abs(input.annualPatCr)) * 100 : null;
  return { netAnnualEbitdaImpactCr, netAnnualPatImpactCr, epsImpactPct };
}

export function evaluateBankNbfcFramework(input: {
  gnpaPct: number | null;
  prevGnpaPct: number | null;
  nnpaPct: number | null;
  nimPct: number | null;
  prevNimPct: number | null;
  cet1Pct: number | null;
  depositGrowthYoYPct: number | null;
  creditCostBps: number | null;
  pcrPct: number | null;
}): {
  flags: string[];
  gnpaChangeBps: number | null;
  nimChangeBps: number | null;
  overallTone: 'POSITIVE' | 'NEGATIVE' | 'MIXED' | 'INSUFFICIENT_DATA';
} {
  const flags: string[] = [];
  let pos = 0;
  let neg = 0;
  const gnpaChangeBps =
    input.gnpaPct !== null && input.prevGnpaPct !== null ? (input.gnpaPct - input.prevGnpaPct) * 100 : null;
  const nimChangeBps =
    input.nimPct !== null && input.prevNimPct !== null ? (input.nimPct - input.prevNimPct) * 100 : null;

  if (gnpaChangeBps !== null) {
    if (gnpaChangeBps <= -20) {
      pos += 1;
      flags.push(`GNPA improved by ${Math.abs(gnpaChangeBps).toFixed(0)} bps.`);
    } else if (gnpaChangeBps >= 30) {
      neg += 1;
      flags.push(`GNPA worsened by +${gnpaChangeBps.toFixed(0)} bps.`);
    }
  }
  if (nimChangeBps !== null) {
    if (nimChangeBps >= 10) {
      pos += 1;
      flags.push(`NIM expanded by +${nimChangeBps.toFixed(0)} bps.`);
    } else if (nimChangeBps <= -15) {
      neg += 1;
      flags.push(`NIM compressed by ${nimChangeBps.toFixed(0)} bps.`);
    }
  }
  if (input.cet1Pct !== null) {
    if (input.cet1Pct < 10.5) {
      neg += 1;
      flags.push(`Low CET1 buffer (${input.cet1Pct.toFixed(2)}%).`);
    } else if (input.cet1Pct >= 14) {
      pos += 1;
      flags.push(`Strong CET1 ratio (${input.cet1Pct.toFixed(2)}%).`);
    }
  }
  if (input.pcrPct !== null && input.pcrPct < 60) {
    neg += 1;
    flags.push(`Provision coverage ratio below 60% (${input.pcrPct.toFixed(1)}%).`);
  }
  if (input.creditCostBps !== null && input.creditCostBps > 250) {
    neg += 1;
    flags.push(`Elevated credit cost (${input.creditCostBps.toFixed(0)} bps).`);
  }
  if (input.depositGrowthYoYPct !== null) {
    if (input.depositGrowthYoYPct >= 15) {
      pos += 1;
      flags.push(`Healthy deposit growth (${input.depositGrowthYoYPct.toFixed(1)}% YoY).`);
    } else if (input.depositGrowthYoYPct < 6) {
      neg += 1;
      flags.push(`Sluggish deposit growth (${input.depositGrowthYoYPct.toFixed(1)}% YoY).`);
    }
  }

  const overallTone =
    pos === 0 && neg === 0
      ? 'INSUFFICIENT_DATA'
      : pos > 0 && neg === 0
      ? 'POSITIVE'
      : neg > 0 && pos === 0
      ? 'NEGATIVE'
      : 'MIXED';
  return { flags, gnpaChangeBps, nimChangeBps, overallTone };
}

// ---------------------------------------------------------------------------
// 7. Uniform 10-Point Fundamental Rule (Section 8)
// ---------------------------------------------------------------------------

export function evaluateUniformFundamentalRule(input: {
  sourceVerified: boolean;
  publishedWithinWindow: boolean;
  hasOfficialOrLevel2Corroboration: boolean;
  bearEpsImpactPct: number | null;
  baseEpsImpactPct: number | null;
  bullEpsImpactPct: number | null;
  minAbsEpsThresholdPct: number;
  alreadyDisclosedOrPricedIn: boolean;
  hasBalanceSheetRedFlag: boolean;
  isOneOffOnly: boolean;
  cashFlowConsistent: boolean | null;
  governanceClean: boolean | null;
  priceMoveMatchesDirection: boolean | null; // null = pre-move
  marketAlreadyAbsorbedPct?: number | null;
  isFinancialSector?: boolean;
  isLossMaking?: boolean;
  lossAlternativeMaterial?: boolean | null;
}): BmpUniformRuleResult {
  const reasons: string[] = [];
  const frameworkUsed = input.isFinancialSector
    ? 'BANK_NBFC'
    : input.isLossMaking
    ? 'LOSS_MAKING_ALTERNATIVE'
    : 'STANDARD_EPS';

  const vals = [input.bearEpsImpactPct, input.baseEpsImpactPct, input.bullEpsImpactPct].filter(
    (v): v is number => v !== null && Number.isFinite(v)
  );

  // Conservative estimate = value closest to zero
  let conservativeEpsImpactPct: number | null = null;
  let crossesZero = false;
  if (vals.length > 0) {
    const hasPos = vals.some((v) => v > 0);
    const hasNeg = vals.some((v) => v < 0);
    crossesZero = hasPos && hasNeg;
    conservativeEpsImpactPct = crossesZero
      ? 0
      : vals.reduce((best, cur) => (Math.abs(cur) < Math.abs(best) ? cur : best), vals[0]);
  }

  const c1 = input.sourceVerified;
  const c2 = input.hasOfficialOrLevel2Corroboration;
  const c3 = input.publishedWithinWindow;
  const c4 = !input.alreadyDisclosedOrPricedIn;
  const c5 =
    input.isLossMaking && input.lossAlternativeMaterial !== undefined
      ? input.lossAlternativeMaterial
      : conservativeEpsImpactPct !== null && !crossesZero
      ? Math.abs(conservativeEpsImpactPct) >= input.minAbsEpsThresholdPct
      : null;
  const c6 = !input.isOneOffOnly;
  const c7 = input.cashFlowConsistent;
  const c8 = !input.hasBalanceSheetRedFlag;
  const c9 = input.governanceClean;
  const c10 =
    input.marketAlreadyAbsorbedPct !== null && input.marketAlreadyAbsorbedPct !== undefined
      ? Math.abs(input.marketAlreadyAbsorbedPct) < 10
      : input.priceMoveMatchesDirection;

  const checks: BmpRuleCheckItem[] = [
    { id: 1, label: 'Event verified from reliable source', passed: c1, detail: c1 ? 'Confirmed source present' : 'Missing verified source' },
    { id: 2, label: 'Official or Level 2 corroboration', passed: c2, detail: c2 ? 'Corroborated' : 'Lacks primary/Level 2 confirmation' },
    { id: 3, label: 'Published within valid catalyst window', passed: c3, detail: c3 ? 'Fresh disclosure' : 'Outside scanning cutoff window' },
    { id: 4, label: 'Genuinely new (not already disclosed/priced in)', passed: c4, detail: c4 ? 'Not flagged as old/recycled' : 'Already disclosed or priced in' },
    {
      id: 5,
      label: `Materiality ≥ ±${input.minAbsEpsThresholdPct}% (conservative)`,
      passed: c5,
      detail: crossesZero
        ? 'Bear–Bull range crosses zero — indeterminate direction'
        : conservativeEpsImpactPct !== null
        ? `Conservative EPS impact ${formatExactPct(conservativeEpsImpactPct)}`
        : 'Insufficient fundamental data',
    },
    { id: 6, label: 'Recurring / structural (not purely one-off)', passed: c6, detail: c6 ? 'Not purely one-off' : 'Driven by non-recurring/one-off item' },
    {
      id: 7,
      label: 'Cash flow / working capital consistency',
      passed: c7,
      detail: c7 === null ? 'Insufficient data' : c7 ? 'Consistent' : 'Divergence detected',
    },
    { id: 8, label: 'No severe balance sheet / solvency red flag', passed: c8, detail: c8 ? 'No acute red flag' : 'Debt/solvency red flag present' },
    {
      id: 9,
      label: 'No adverse governance / auditor red flag',
      passed: c9,
      detail: c9 === null ? 'Not verified' : c9 ? 'Clean' : 'Governance flag present',
    },
    {
      id: 10,
      label: 'Not already fully absorbed by price move',
      passed: c10,
      detail: c10 === null ? 'Pre-move / awaiting session' : c10 ? 'Move still open' : 'Already absorbed ≥10%',
    },
  ];

  if (!c1 || !c2) {
    reasons.push('Source verification failed — prediction withheld.');
    return { verdict: 'SKIP', conservativeEpsImpactPct, bearEpsImpactPct: input.bearEpsImpactPct, baseEpsImpactPct: input.baseEpsImpactPct, bullEpsImpactPct: input.bullEpsImpactPct, checks, reasons, frameworkUsed };
  }
  if (!c4) {
    reasons.push('Event appears previously disclosed or already priced in.');
    return { verdict: 'SKIP', conservativeEpsImpactPct, bearEpsImpactPct: input.bearEpsImpactPct, baseEpsImpactPct: input.baseEpsImpactPct, bullEpsImpactPct: input.bullEpsImpactPct, checks, reasons, frameworkUsed };
  }
  if (crossesZero) {
    reasons.push('EPS impact range crosses zero (mixed bear/bull outcomes) — classified as WATCH.');
    return { verdict: 'WATCH', conservativeEpsImpactPct, bearEpsImpactPct: input.bearEpsImpactPct, baseEpsImpactPct: input.baseEpsImpactPct, bullEpsImpactPct: input.bullEpsImpactPct, checks, reasons, frameworkUsed };
  }
  if (conservativeEpsImpactPct === null && !input.isLossMaking) {
    reasons.push('Insufficient financial numbers to compute conservative EPS impact.');
    return { verdict: 'WATCH', conservativeEpsImpactPct, bearEpsImpactPct: input.bearEpsImpactPct, baseEpsImpactPct: input.baseEpsImpactPct, bullEpsImpactPct: input.bullEpsImpactPct, checks, reasons, frameworkUsed };
  }
  if (c5 === false) {
    reasons.push(`Conservative EPS impact below ±${input.minAbsEpsThresholdPct}% materiality threshold.`);
    return { verdict: 'SKIP', conservativeEpsImpactPct, bearEpsImpactPct: input.bearEpsImpactPct, baseEpsImpactPct: input.baseEpsImpactPct, bullEpsImpactPct: input.bullEpsImpactPct, checks, reasons, frameworkUsed };
  }

  const isPositive = (conservativeEpsImpactPct ?? 0) > 0;
  const anyCriticalFailure = !c3 || !c6 || !c8 || c9 === false || c7 === false || c10 === false;
  if (anyCriticalFailure) {
    reasons.push('Material catalyst exists, but one or more quality/governance/execution checks failed — downgraded to WATCH.');
    return { verdict: 'WATCH', conservativeEpsImpactPct, bearEpsImpactPct: input.bearEpsImpactPct, baseEpsImpactPct: input.baseEpsImpactPct, bullEpsImpactPct: input.bullEpsImpactPct, checks, reasons, frameworkUsed };
  }

  reasons.push(
    isPositive
      ? `All checked mandatory bullish criteria passed (conservative ${formatExactPct(conservativeEpsImpactPct)}).`
      : `All checked mandatory bearish criteria passed (conservative ${formatExactPct(conservativeEpsImpactPct)}).`
  );
  return {
    verdict: isPositive ? 'UP' : 'DOWN',
    conservativeEpsImpactPct,
    bearEpsImpactPct: input.bearEpsImpactPct,
    baseEpsImpactPct: input.baseEpsImpactPct,
    bullEpsImpactPct: input.bullEpsImpactPct,
    checks,
    reasons,
    frameworkUsed,
  };
}

// ---------------------------------------------------------------------------
// 8. Multi-Factor Transparent Scoring Engine (Section 14, exact weights = 100)
// ---------------------------------------------------------------------------

export interface ScoreEngineInput {
  direction: BmpDirectionVerdict;
  fundamentalPts: number | null; // max 25
  eventMaterialityPts: number | null; // max 15
  verificationPts: number | null; // max 15
  surpriseNoveltyPts: number | null; // max 10
  earningsQualityPts: number | null; // max 10
  technicalPts: number | null; // max 10
  liquidityPts: number | null; // max 5
  historicalSimilarityPts: number | null; // max 5
  sectorMarketPts: number | null; // max 5
  sourceNote?: string;
  penalties?: Array<{ reason: string; points: number }>;
  eligibilityFailed?: boolean;
  eligibilityReason?: string;
  settings: BmpScannerSettings;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function getPriorityBand(score: number, settings: BmpScannerSettings): BmpPriorityBand {
  if (score >= settings.highestPriorityScore) return 'Highest research priority';
  if (score >= settings.minHighPriorityScore) return 'High research priority';
  if (score >= 65) return 'Moderate research priority';
  if (score >= 50) return 'Watchlist';
  return 'Low research priority';
}

export function calculateMultiFactorScore(input: ScoreEngineInput): BmpScoreResult {
  const src = input.sourceNote ?? 'Deterministic BMP Engine';
  const specs: Array<{ key: string; label: string; val: number | null; max: number; desc: string }> = [
    { key: 'fundamental', label: 'Fundamental Impact Magnitude', val: input.fundamentalPts, max: 25, desc: 'Normalized EPS, cash-flow, balance sheet & valuation materiality.' },
    { key: 'materiality', label: 'Event Materiality vs Company Size', val: input.eventMaterialityPts, max: 15, desc: 'Order/event value relative to revenue, market cap & order book.' },
    { key: 'verification', label: 'Source Quality & Verification', val: input.verificationPts, max: 15, desc: 'Level 1 official filing & independent Level 2 corroboration.' },
    { key: 'surprise', label: 'Surprise Value & Novelty', val: input.surpriseNoveltyPts, max: 10, desc: 'Unexpectedness vs consensus and prior disclosures.' },
    { key: 'quality', label: 'Earnings / Balance Sheet Quality', val: input.earningsQualityPts, max: 10, desc: 'Recurring quality, cash conversion, leverage & governance.' },
    { key: 'technical', label: 'Technical Setup & Momentum', val: input.technicalPts, max: 10, desc: 'EMA structure, RSI, MACD, breakout, relative volume & RS.' },
    { key: 'liquidity', label: 'Liquidity & Execution Feasibility', val: input.liquidityPts, max: 5, desc: 'Turnover, bid-ask spread, price band & circuit freedom.' },
    { key: 'historical', label: 'Historical Event Similarity', val: input.historicalSimilarityPts, max: 5, desc: 'Comparable event hit rate and sample size (0 if insufficient).' },
    { key: 'sector', label: 'Sector & Market Environment', val: input.sectorMarketPts, max: 5, desc: 'Broad market breadth, NIFTY trend & sector tailwind.' },
  ];

  const factors: BmpFactorBreakdown[] = specs.map((s) => {
    const missing = s.val === null || !Number.isFinite(s.val);
    const pts = missing ? 0 : clamp(s.val as number, 0, s.max);
    return {
      key: s.key,
      label: s.label,
      rawInput: missing ? 'Missing data' : `${pts.toFixed(1)} / ${s.max}`,
      calculatedValue: missing ? '0 (not imputed)' : `${((pts / s.max) * 100).toFixed(0)}%`,
      assignedPoints: Number(pts.toFixed(2)),
      maxPoints: s.max,
      source: src,
      explanation: missing ? 'No verified input available; scored 0 without fabrication.' : s.desc,
      missingData: missing,
    };
  });

  const rawTotal = factors.reduce((acc, f) => acc + f.assignedPoints, 0);
  const penaltiesApplied = (input.penalties ?? []).filter((p) => p.points > 0);
  const totalPenalty = penaltiesApplied.reduce((acc, p) => acc + p.points, 0);
  const finalScore = clamp(Number((rawTotal - totalPenalty).toFixed(1)), 0, 100);

  if (input.eligibilityFailed) {
    return {
      bullishScore: 0,
      bearishScore: 0,
      directionalScore: 0,
      priorityBand: 'Low research priority',
      penaltiesApplied,
      factors,
      eligibilityOverride: true,
      overrideReason: input.eligibilityReason ?? 'Mandatory eligibility or verification rule failed.',
    };
  }

  return {
    bullishScore: input.direction === 'UP' ? finalScore : 0,
    bearishScore: input.direction === 'DOWN' ? finalScore : 0,
    directionalScore: finalScore,
    priorityBand: getPriorityBand(finalScore, input.settings),
    penaltiesApplied,
    factors,
    eligibilityOverride: false,
  };
}

// ---------------------------------------------------------------------------
// 9. Safe CSV Export & Authorized Import Templates (Sections 20 & 22)
// ---------------------------------------------------------------------------

export function escapeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  // Neutralize spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvDocument(headers: string[], rows: Array<Array<unknown>>): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const dataLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return [headerLine, ...dataLines].join('\n');
}

export type BmpTemplateKind =
  | 'daily_prices'
  | 'corporate_announcements'
  | 'financial_statements'
  | 'market_liquidity'
  | 'corporate_actions'
  | 'historical_events';

export const BMP_CSV_TEMPLATES: Record<BmpTemplateKind, { filename: string; headers: string[]; sampleRow: string[]; description: string }> = {
  daily_prices: {
    filename: 'bmp_template_daily_prices.csv',
    headers: ['symbol', 'isin', 'exchange', 'trade_date', 'open', 'high', 'low', 'close', 'prev_close', 'adjusted_prev_close', 'volume', 'turnover_cr', 'delivery_pct'],
    sampleRow: ['EXAMPLE', 'INE000A01010', 'NSE', '2026-12-30', '100.00', '105.00', '99.20', '104.50', '100.00', '100.00', '1250000', '12.80', '48.5'],
    description: 'Historical OHLCV & adjusted previous close data for backtesting and technical analysis.',
  },
  corporate_announcements: {
    filename: 'bmp_template_corporate_announcements.csv',
    headers: ['symbol', 'company_name', 'isin', 'category', 'title', 'published_at_iso', 'source_name', 'original_url', 'verification_status', 'direction', 'confirmed', 'evidence_excerpt'],
    sampleRow: ['EXAMPLE', 'Example Industries Ltd', 'INE000A01010', 'B_ORDER_CONTRACT', 'Awarded Rs 250 Cr EPC contract', '2026-12-30T08:10:00+05:30', 'NSE Filing', 'https://www.nseindia.com/', 'OFFICIALLY_CONFIRMED', 'Positive', 'true', 'Official filing states 24-month execution.'],
    description: 'Authorized NSE/BSE filing feed or analyst-curated announcement log.',
  },
  financial_statements: {
    filename: 'bmp_template_financial_statements.csv',
    headers: ['symbol', 'period_end', 'period_type', 'revenue_cr', 'ebitda_cr', 'ebitda_margin_pct', 'pat_cr', 'eps', 'operating_cash_flow_cr', 'total_debt_cr', 'net_worth_cr', 'cash_cr', 'market_cap_cr'],
    sampleRow: ['EXAMPLE', '2026-09-30', 'Q2FY27', '1200.00', '180.00', '15.0', '110.00', '8.25', '135.00', '220.00', '950.00', '190.00', '4500.00'],
    description: 'Quarterly/annual financial metrics for materiality, leverage, and EPS impact checks.',
  },
  market_liquidity: {
    filename: 'bmp_template_market_liquidity.csv',
    headers: ['symbol', 'trade_date', 'median_daily_turnover_cr', 'active_sessions_last_20', 'bid_ask_spread_pct', 'price_band_pct', 'circuit_locked', 'segment'],
    sampleRow: ['EXAMPLE', '2026-12-30', '18.50', '20', '0.18', '20', 'false', 'MAINBOARD'],
    description: 'Exchange price bands, bid-ask spreads, and 20-session liquidity statistics.',
  },
  corporate_actions: {
    filename: 'bmp_template_corporate_actions.csv',
    headers: ['symbol', 'isin', 'ex_date', 'action_type', 'ratio_numerator', 'ratio_denominator', 'cash_amount', 'rights_issue_price', 'demerger_factor', 'description'],
    sampleRow: ['EXAMPLE', 'INE000A01010', '2026-12-31', 'SPLIT', '5', '1', '', '', '', 'Subdivision from Rs 10 to Rs 2 face value'],
    description: 'Splits, bonuses, rights issues, demergers, and special dividends for price adjustments.',
  },
  historical_events: {
    filename: 'bmp_template_historical_events.csv',
    headers: ['symbol', 'event_date', 'category', 'event_title', 'market_cap_cr', 'eps_impact_pct', 'next_day_return_pct', 'intraday_high_pct', 'intraday_low_pct', 'source_url'],
    sampleRow: ['EXAMPLE', '2025-11-12', 'B_ORDER_CONTRACT', 'Major export contract win', '4500', '6.2', '8.4', '11.2', '-0.8', 'https://www.bseindia.com/'],
    description: 'Historical labeled events for similarity matching, calibration, and walk-forward validation.',
  },
};

export function triggerBrowserDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------
// 10. Volatility + Technical + Catalyst Heuristic Likelihood Estimator
// ---------------------------------------------------------------------------
// Uses the reflection-principle barrier touch approximation over T sessions:
//   P(max_{0<=t<=T} X_t >= d) ≈ 2 * (1 - Φ(d / (σ * √T)))
// adjusted with transparent bounded skews from real technical, volume, delivery,
// squeeze, and grounded catalyst evidence. Always clearly labeled Heuristic
// (NOT an ML-calibrated guarantee).

function normalCdf(z: number): number {
  // Abramowitz & Stegun 7.1.26 approximation (error < 1.5e-7)
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

export interface LikelihoodEstimatorInput {
  currentMovementPct: number;
  remainingToPlusTargetPct: number;
  remainingToMinusTargetPct: number; // negative number when below target
  targetPct?: number;
  horizonSessions?: number;
  atrPct?: number | null;
  intradayRangePct?: number | null;
  historicalVolatilityPct?: number | null; // annualized
  closeLocationPct?: number | null; // 0..100 within day low..high
  relativeVolume?: number | null;
  deliveryPct?: number | null;
  isFoEligible?: boolean;
  rsi14?: number | null;
  bbWidthPct?: number | null;
  obvTrend?: 'Rising' | 'Falling' | 'Flat' | 'Insufficient Data' | null;
  technicalScoreBullish?: number | null; // 0..10
  technicalScoreBearish?: number | null; // 0..10
  hasTechnicalHistory?: boolean;
  catalyst?: {
    title: string;
    direction: 'Positive' | 'Negative' | 'Mixed' | 'Neutral';
    verified: boolean;
    categoryLabel?: string;
  } | null;
  turnoverCr?: number;
}

export interface LikelihoodEstimatorResult {
  probPlus10Pct: number;
  probMinus10Pct: number;
  direction: BmpDirectionVerdict;
  researchScore: number; // 0..100
  priorityBand: BmpPriorityBand;
  expectedMoveRange: string;
  dailyVolatilityPct: number;
  confidenceTier: 'HIGH' | 'MEDIUM' | 'LOW';
  setupLabel: string;
  keyDriver: string;
  probabilityBasis: string[];
  bullishPts: number;
  bearishPts: number;
}

export function estimateBigMoveLikelihood(
  input: LikelihoodEstimatorInput
): LikelihoodEstimatorResult {
  const target = input.targetPct ?? 10;
  const horizon = Math.max(1, Math.min(10, input.horizonSessions ?? 3));
  const basis: string[] = [];

  // 1. Real daily volatility baseline (prefers ATR% > annualized HV/√252 > intraday range%)
  let dailyVolPct: number;
  let volSource: string;
  if (input.atrPct !== null && input.atrPct !== undefined && Number.isFinite(input.atrPct) && input.atrPct > 0.2) {
    dailyVolPct = input.atrPct;
    volSource = `ATR(14) ${dailyVolPct.toFixed(2)}%/day`;
  } else if (
    input.historicalVolatilityPct !== null &&
    input.historicalVolatilityPct !== undefined &&
    Number.isFinite(input.historicalVolatilityPct) &&
    input.historicalVolatilityPct > 5
  ) {
    dailyVolPct = input.historicalVolatilityPct / Math.sqrt(252);
    volSource = `20D Hist Vol ${dailyVolPct.toFixed(2)}%/day`;
  } else if (
    input.intradayRangePct !== null &&
    input.intradayRangePct !== undefined &&
    Number.isFinite(input.intradayRangePct) &&
    input.intradayRangePct > 0.3
  ) {
    // Intraday range overstates close-to-close sigma slightly — scale by 0.65 (Parkinson-inspired)
    dailyVolPct = input.intradayRangePct * 0.65;
    volSource = `Day range est. σ ${dailyVolPct.toFixed(2)}%/day`;
  } else {
    dailyVolPct = 2.0;
    volSource = 'Fallback baseline σ 2.00%/day (low history)';
  }

  const sigmaHorizon = Math.max(0.5, dailyVolPct * Math.sqrt(horizon));
  const distUp = Math.max(0.5, input.remainingToPlusTargetPct);
  const distDown = Math.max(0.5, Math.abs(input.remainingToMinusTargetPct));

  // Terminal-close normal CDF probability P(close reaches ±target% within horizon)
  // Avoids inflating already-moved stocks into a flat 78% ceiling
  const rawCloseUp = Math.min(0.68, Math.max(0.01, 1 - normalCdf(distUp / sigmaHorizon))) * 100;
  const rawCloseDown = Math.min(0.68, Math.max(0.01, 1 - normalCdf(distDown / sigmaHorizon))) * 100;

  let probUp = rawCloseUp;
  let probDown = rawCloseDown;
  basis.push(
    `Close-target base (${volSource}, ${horizon}D σ=${sigmaHorizon.toFixed(1)}%): +${target}% room ${distUp.toFixed(1)}% → ${rawCloseUp.toFixed(1)}%, −${target}% room ${distDown.toFixed(1)}% → ${rawCloseDown.toFixed(1)}%.`
  );

  let bullScore = 0;
  let bearScore = 0;
  const drivers: string[] = [];

  // 2. Volatility & Squeeze readiness (0..16 pts)
  const volPts = Math.min(12, dailyVolPct * 2.1);
  bullScore += volPts;
  bearScore += volPts;
  if (input.bbWidthPct !== null && input.bbWidthPct !== undefined && input.bbWidthPct < 11) {
    probUp += 4;
    probDown += 4;
    bullScore += 6;
    bearScore += 6;
    drivers.push(`Tight squeeze (${input.bbWidthPct.toFixed(1)}% BB)`);
    basis.push(`Bollinger squeeze (${input.bbWidthPct.toFixed(1)}% width): +4.0% expansion likelihood both sides.`);
  }

  // 3. Technical Structure (0..26 pts)
  if (input.hasTechnicalHistory) {
    const tBull = input.technicalScoreBullish ?? 0;
    const tBear = input.technicalScoreBearish ?? 0;
    bullScore += tBull * 2.4;
    bearScore += tBear * 2.4;
    const techSkew = (tBull - tBear) * 1.4;
    if (Math.abs(techSkew) >= 0.5) {
      probUp += Math.max(-6, Math.min(10, techSkew));
      probDown += Math.max(-6, Math.min(10, -techSkew));
      basis.push(
        `Technical confluence (Bull ${tBull}/10 vs Bear ${tBear}/10): ${techSkew >= 0 ? '+' : ''}${techSkew.toFixed(1)}% upside skew.`
      );
    }
    if (tBull >= 6 && tBull > tBear + 1) drivers.push(`Tech ${tBull}/10 bullish`);
    if (tBear >= 6 && tBear > tBull + 1) drivers.push(`Tech ${tBear}/10 bearish`);
  }

  // 4. Price momentum & close location within day range (0..18 pts)
  const move = input.currentMovementPct;
  const clp = input.closeLocationPct;
  if (move >= 2.0 && move < target) {
    const momBoost = Math.min(7, move * 0.9);
    probUp += momBoost;
    probDown -= momBoost * 0.4;
    bullScore += Math.min(12, move * 1.6);
    basis.push(`Upward momentum (+${move.toFixed(2)}%): +${momBoost.toFixed(1)}% upside skew.`);
  } else if (move <= -2.0 && move > -target) {
    const momBoost = Math.min(7, Math.abs(move) * 0.9);
    probDown += momBoost;
    probUp -= momBoost * 0.4;
    bearScore += Math.min(12, Math.abs(move) * 1.6);
    basis.push(`Downward momentum (${move.toFixed(2)}%): +${momBoost.toFixed(1)}% downside skew.`);
  }

  if (clp !== null && clp !== undefined && Number.isFinite(clp)) {
    if (clp >= 78 && move > 0.5) {
      probUp += 3;
      bullScore += 6;
      drivers.push(`Strong close (${clp.toFixed(0)}% of range)`);
      basis.push(`Closed near day high (${clp.toFixed(0)}% of range): +3.0% upside bias.`);
    } else if (clp <= 22 && move < -0.5) {
      probDown += 3;
      bearScore += 6;
      drivers.push(`Weak close (${clp.toFixed(0)}% of range)`);
      basis.push(`Closed near day low (${clp.toFixed(0)}% of range): +3.0% downside bias.`);
    }
  }

  // 5. Volume, Delivery & F&O participation (0..16 pts)
  if (input.relativeVolume !== null && input.relativeVolume !== undefined && input.relativeVolume >= 1.4) {
    const rvBoost = Math.min(8, (input.relativeVolume - 1) * 3.5);
    if (move >= 0) {
      probUp += rvBoost;
      bullScore += Math.min(10, rvBoost * 1.3);
    } else {
      probDown += rvBoost;
      bearScore += Math.min(10, rvBoost * 1.3);
    }
    drivers.push(`RelVol ${input.relativeVolume.toFixed(1)}×`);
    basis.push(`Volume surge (${input.relativeVolume.toFixed(2)}× 20D avg): +${rvBoost.toFixed(1)}% ${move >= 0 ? 'upside' : 'downside'} momentum boost.`);
  }

  if (input.deliveryPct !== null && input.deliveryPct !== undefined && input.deliveryPct >= 50) {
    if (move >= 0) {
      probUp += 2.5;
      bullScore += 5;
      basis.push(`High delivery (${input.deliveryPct.toFixed(1)}%): +2.5% accumulation conviction.`);
    } else {
      probDown += 2.5;
      bearScore += 5;
      basis.push(`High delivery on selloff (${input.deliveryPct.toFixed(1)}%): +2.5% distribution conviction.`);
    }
    drivers.push(`Delivery ${input.deliveryPct.toFixed(0)}%`);
  }

  if (input.isFoEligible) {
    bullScore += 4;
    bearScore += 4;
  }

  if ((input.turnoverCr ?? 0) >= 25) {
    bullScore += 4;
    bearScore += 4;
  } else if ((input.turnoverCr ?? 0) >= 10) {
    bullScore += 2;
    bearScore += 2;
  }

  // 6. Grounded Gemini / Official Catalyst boost (0..28 pts)
  if (input.catalyst) {
    const catBoost = input.catalyst.verified ? 14 : 7;
    if (input.catalyst.direction === 'Positive') {
      probUp += catBoost;
      probDown -= 2;
      bullScore += input.catalyst.verified ? 26 : 14;
      drivers.unshift(`Catalyst: ${input.catalyst.title.slice(0, 62)}`);
      basis.push(
        `${input.catalyst.verified ? 'Verified' : 'Reported'} positive catalyst: +${catBoost.toFixed(1)}% upside likelihood.`
      );
    } else if (input.catalyst.direction === 'Negative') {
      probDown += catBoost;
      probUp -= 2;
      bearScore += input.catalyst.verified ? 26 : 14;
      drivers.unshift(`Catalyst: ${input.catalyst.title.slice(0, 62)}`);
      basis.push(
        `${input.catalyst.verified ? 'Verified' : 'Reported'} negative catalyst: +${catBoost.toFixed(1)}% downside likelihood.`
      );
    } else {
      probUp += catBoost * 0.45;
      probDown += catBoost * 0.45;
      bullScore += 10;
      bearScore += 10;
      drivers.unshift(`Event: ${input.catalyst.title.slice(0, 62)}`);
      basis.push(`Mixed/uncertain catalyst event: +${(catBoost * 0.45).toFixed(1)}% two-sided volatility boost.`);
    }
  }

  // Clamp honestly (never claim 0% certainty or 90%+ guarantee)
  const finalProbUp = Math.round(clamp(probUp, 1, 78) * 10) / 10;
  const finalProbDown = Math.round(clamp(probDown, 1, 78) * 10) / 10;
  const finalBullScore = Math.round(clamp(bullScore, 0, 100));
  const finalBearScore = Math.round(clamp(bearScore, 0, 100));

  let direction: BmpDirectionVerdict;
  let researchScore: number;
  if (finalBullScore > finalBearScore + 4 && finalProbUp >= finalProbDown) {
    direction = 'UP';
    researchScore = finalBullScore;
  } else if (finalBearScore > finalBullScore + 4 && finalProbDown > finalProbUp) {
    direction = 'DOWN';
    researchScore = finalBearScore;
  } else if (finalProbUp - finalProbDown >= 4) {
    direction = 'UP';
    researchScore = finalBullScore;
  } else if (finalProbDown - finalProbUp >= 4) {
    direction = 'DOWN';
    researchScore = finalBearScore;
  } else {
    direction = 'WATCH';
    researchScore = Math.max(finalBullScore, finalBearScore);
  }

  const confidenceTier: 'HIGH' | 'MEDIUM' | 'LOW' =
    input.catalyst?.verified && input.hasTechnicalHistory
      ? 'HIGH'
      : input.hasTechnicalHistory
      ? 'MEDIUM'
      : 'LOW';

  const priorityBand: BmpPriorityBand =
    researchScore >= 82
      ? 'Highest research priority'
      : researchScore >= 70
      ? 'High research priority'
      : researchScore >= 58
      ? 'Moderate research priority'
      : researchScore >= 45
      ? 'Watchlist'
      : 'Low research priority';

  // ATR-scaled realistic expected range over selected horizon
  const lowBand = Math.max(1.5, dailyVolPct * Math.sqrt(horizon) * 0.55);
  const highBand = Math.min(24, dailyVolPct * Math.sqrt(horizon) * 1.65 + (input.catalyst?.verified ? 3.0 : 0));
  const expectedMoveRange =
    direction === 'UP'
      ? `+${lowBand.toFixed(1)}% to +${highBand.toFixed(1)}%`
      : direction === 'DOWN'
      ? `−${highBand.toFixed(1)}% to −${lowBand.toFixed(1)}%`
      : `±${lowBand.toFixed(1)}% to ±${highBand.toFixed(1)}%`;

  const absMove = Math.abs(move);
  let setupLabel: string;
  if (input.catalyst?.verified && direction === 'UP') setupLabel = 'Bullish Catalyst Setup';
  else if (input.catalyst?.verified && direction === 'DOWN') setupLabel = 'Bearish Catalyst Setup';
  else if (absMove >= target) setupLabel = 'Already Moved ≥10%';
  else if (direction === 'UP' && absMove >= 3) setupLabel = 'Early Bullish Momentum';
  else if (direction === 'DOWN' && absMove >= 3) setupLabel = 'Early Bearish Momentum';
  else if (direction === 'UP') setupLabel = 'Bullish Pre-Move Watch';
  else if (direction === 'DOWN') setupLabel = 'Bearish Pre-Move Watch';
  else setupLabel = 'Two-Way Volatility Watch';

  const keyDriver =
    drivers.length > 0
      ? drivers.slice(0, 2).join(' · ')
      : `${volSource} · ${move >= 0 ? 'Positive' : 'Negative'} EOD flow`;

  return {
    probPlus10Pct: finalProbUp,
    probMinus10Pct: finalProbDown,
    direction,
    researchScore,
    priorityBand,
    expectedMoveRange,
    dailyVolatilityPct: Number(dailyVolPct.toFixed(2)),
    confidenceTier,
    setupLabel,
    keyDriver,
    probabilityBasis: basis,
    bullishPts: finalBullScore,
    bearishPts: finalBearScore,
  };
}

