import {
  DEFAULT_PATTERN_FILTER_STATE,
  DEFAULT_PATTERN_SCANNER_CONFIG,
  type DetectedPatternRecord,
  type PatternFilterState,
  type PatternScannerPreset,
} from '../types/patterns.ts';

export type PatternDashboardTab =
  | 'ALL_PATTERNS'
  | 'DOUBLE_TOP'
  | 'CUP_FORMATION'
  | 'CUP_AND_HANDLE'
  | 'EARLY_RADAR'
  | 'NEAR_BREAKOUT'
  | 'NEAR_BREAKDOWN'
  | 'CONFIRMED_BREAKOUTS'
  | 'CONFIRMED_BREAKDOWNS'
  | 'FAILED_PATTERNS'
  | 'WATCHLIST'
  | 'HISTORICAL_PERFORMANCE'
  | 'SCANNER_SETTINGS';

export type PatternSortField =
  | 'opportunityScore'
  | 'qualityScore'
  | 'symbol'
  | 'companyName'
  | 'sector'
  | 'latestPrice'
  | 'dayChangePct'
  | 'peakDiffPct'
  | 'cupDepthPct'
  | 'cupRecoveryPct'
  | 'roundedness'
  | 'distanceToTriggerPct'
  | 'potentialMovePct'
  | 'patternDurationBars'
  | 'rsi14'
  | 'relativeVolume'
  | 'rsVsNifty500Pct'
  | 'detectionDate'
  | 'triggerPrice'
  | 'theoreticalTarget';

export const BUILT_IN_PATTERN_PRESETS: PatternScannerPreset[] = [
  {
    id: 'preset-best-dt',
    name: 'Best Double Tops',
    description: 'High-quality bearish Double Tops (>=75 score) with peak diff <=2.5%',
    isBuiltIn: true,
    savedAt: '2026-01-01',
    config: DEFAULT_PATTERN_SCANNER_CONFIG,
    filters: {
      ...DEFAULT_PATTERN_FILTER_STATE,
      patternFamily: 'DOUBLE_TOP',
      minQualityScore: 75,
      maxPeakDiffPct: 2.5,
      activePresetId: 'preset-best-dt',
    },
  },
  {
    id: 'preset-best-cup',
    name: 'Best Cup Formations',
    description: 'Rounded Cups & Cup-with-Handles with quality >=75 and strong recovery',
    isBuiltIn: true,
    savedAt: '2026-01-01',
    config: DEFAULT_PATTERN_SCANNER_CONFIG,
    filters: {
      ...DEFAULT_PATTERN_FILTER_STATE,
      patternFamily: 'CUP',
      minQualityScore: 75,
      minCupRecoveryPct: 75,
      activePresetId: 'preset-best-cup',
    },
  },
  {
    id: 'preset-hq-80',
    name: 'High Quality Patterns Above 80',
    description: 'All bullish and bearish structures scoring 80/100 or higher',
    isBuiltIn: true,
    savedAt: '2026-01-01',
    config: DEFAULT_PATTERN_SCANNER_CONFIG,
    filters: {
      ...DEFAULT_PATTERN_FILTER_STATE,
      minQualityScore: 80,
      activePresetId: 'preset-hq-80',
    },
  },
  {
    id: 'preset-ready-breakout',
    name: 'Almost Ready for Breakout',
    description: 'Cups & Cup-with-Handles within 3% of resistance trigger',
    isBuiltIn: true,
    savedAt: '2026-01-01',
    config: DEFAULT_PATTERN_SCANNER_CONFIG,
    filters: {
      ...DEFAULT_PATTERN_FILTER_STATE,
      minCupRecoveryPct: 85,
      maxDistanceBreakoutPct: 3.0,
      activePresetId: 'preset-ready-breakout',
    },
  },
  {
    id: 'preset-ready-breakdown',
    name: 'Almost Ready for Breakdown',
    description: 'Double Tops within 3% above neckline support trigger',
    isBuiltIn: true,
    savedAt: '2026-01-01',
    config: DEFAULT_PATTERN_SCANNER_CONFIG,
    filters: {
      ...DEFAULT_PATTERN_FILTER_STATE,
      patternFamily: 'DOUBLE_TOP',
      maxDistanceNecklinePct: 3.0,
      activePresetId: 'preset-ready-breakdown',
    },
  },
  {
    id: 'preset-strong-vol',
    name: 'Strong Volume Confirmation',
    description: 'Patterns with relative volume >= 1.5x 20-day average',
    isBuiltIn: true,
    savedAt: '2026-01-01',
    config: DEFAULT_PATTERN_SCANNER_CONFIG,
    filters: {
      ...DEFAULT_PATTERN_FILTER_STATE,
      minRelativeVolume: 1.5,
      volumeConfirmedOnly: true,
      activePresetId: 'preset-strong-vol',
    },
  },
  {
    id: 'preset-today',
    name: 'Newly Detected Today',
    description: 'Signals becoming identifiable on the latest trading session',
    isBuiltIn: true,
    savedAt: '2026-01-01',
    config: DEFAULT_PATTERN_SCANNER_CONFIG,
    filters: {
      ...DEFAULT_PATTERN_FILTER_STATE,
      detectionWindow: 'TODAY',
      activePresetId: 'preset-today',
    },
  },
  {
    id: 'preset-cup-90',
    name: 'Cup Recovery Above 90%',
    description: 'Cups near right-rim completion (>=90% recovery)',
    isBuiltIn: true,
    savedAt: '2026-01-01',
    config: DEFAULT_PATTERN_SCANNER_CONFIG,
    filters: {
      ...DEFAULT_PATTERN_FILTER_STATE,
      minCupRecoveryPct: 90,
      activePresetId: 'preset-cup-90',
    },
  },
  {
    id: 'preset-dt-2pct',
    name: 'Double Top Difference Below 2%',
    description: 'Tight P1-P2 horizontal symmetry within 2%',
    isBuiltIn: true,
    savedAt: '2026-01-01',
    config: DEFAULT_PATTERN_SCANNER_CONFIG,
    filters: {
      ...DEFAULT_PATTERN_FILTER_STATE,
      patternFamily: 'DOUBLE_TOP',
      maxPeakDiffPct: 2.0,
      activePresetId: 'preset-dt-2pct',
    },
  },
  {
    id: 'preset-within-2pct',
    name: 'Within 2% of Critical Price',
    description: 'Bullish or bearish setups within 2% of breakout or neckline trigger',
    isBuiltIn: true,
    savedAt: '2026-01-01',
    config: DEFAULT_PATTERN_SCANNER_CONFIG,
    filters: {
      ...DEFAULT_PATTERN_FILTER_STATE,
      proximityBand: '2%',
      activePresetId: 'preset-within-2pct',
    },
  },
  {
    id: 'preset-both-verified',
    name: 'Both Candle and Price Verified',
    description: 'Strict dual-engine agreement (Daily Candlestick + Closing Price)',
    isBuiltIn: true,
    savedAt: '2026-01-01',
    config: DEFAULT_PATTERN_SCANNER_CONFIG,
    filters: {
      ...DEFAULT_PATTERN_FILTER_STATE,
      dualVerifiedOnly: true,
      verificationClass: 'Candle and Closing Price Verified',
      activePresetId: 'preset-both-verified',
    },
  },
];

function tradingDaysAge(latestDate: string, targetDate: string): number {
  const diffMs = Date.parse(latestDate) - Date.parse(targetDate);
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 0;
  // Approximate trading days from calendar days (5/7)
  return Math.round((diffMs / 86_400_000) * (5 / 7));
}

export function filterPatternsByTab(
  patterns: DetectedPatternRecord[],
  tab: PatternDashboardTab,
  watchlistSymbols: string[]
): DetectedPatternRecord[] {
  const wlSet = new Set(watchlistSymbols.map((s) => s.toUpperCase()));
  switch (tab) {
    case 'DOUBLE_TOP':
      return patterns.filter((p) => p.patternFamily === 'DOUBLE_TOP');
    case 'CUP_FORMATION':
      return patterns.filter(
        (p) => p.patternFamily === 'CUP' || p.patternFamily === 'CUP_AND_HANDLE'
      );
    case 'CUP_AND_HANDLE':
      return patterns.filter(
        (p) => p.patternFamily === 'CUP_AND_HANDLE' || Boolean(p.cup?.handle.detected)
      );
    case 'EARLY_RADAR':
      return patterns.filter((p) => p.isEarlyRadar);
    case 'NEAR_BREAKOUT':
      return patterns.filter(
        (p) =>
          p.bias === 'BULLISH' &&
          !p.cup?.breakoutConfirmed &&
          !p.cup?.failedBreakout &&
          p.distanceToTriggerPct >= -0.5 &&
          p.distanceToTriggerPct <= 5.0
      );
    case 'NEAR_BREAKDOWN':
      return patterns.filter(
        (p) =>
          p.bias === 'BEARISH' &&
          !p.doubleTop?.breakdownConfirmed &&
          !p.doubleTop?.failedBreakdown &&
          !p.doubleTop?.invalidatedBeforeBreakdown &&
          p.distanceToTriggerPct >= -0.5 &&
          p.distanceToTriggerPct <= 5.0
      );
    case 'CONFIRMED_BREAKOUTS':
      return patterns.filter(
        (p) =>
          p.verificationStatus !== 'Invalidated Structure' &&
          p.patternLabel !== 'Failed Cup breakout' &&
          (p.patternLabel === 'Confirmed Cup breakout' ||
            p.patternLabel === 'Cup and Handle breakout' ||
            Boolean(p.cup?.breakoutConfirmed && !p.cup.failedBreakout))
      );
    case 'CONFIRMED_BREAKDOWNS':
      return patterns.filter(
        (p) =>
          p.verificationStatus !== 'Invalidated Structure' &&
          p.patternLabel !== 'Failed Double Top' &&
          (p.patternLabel === 'Confirmed Double Top breakdown' ||
            Boolean(
              p.doubleTop?.breakdownConfirmed &&
                !p.doubleTop.failedBreakdown &&
                !p.doubleTop.invalidatedBeforeBreakdown
            ))
      );
    case 'FAILED_PATTERNS':
      return patterns.filter(
        (p) =>
          p.patternLabel === 'Failed Double Top' ||
          p.patternLabel === 'Failed Cup breakout' ||
          p.verificationStatus === 'Invalidated Structure'
      );
    case 'WATCHLIST':
      return patterns.filter((p) => wlSet.has(p.symbol.toUpperCase()));
    case 'ALL_PATTERNS':
    default:
      return patterns;
  }
}

export function applyPatternFilters(
  patterns: DetectedPatternRecord[],
  filters: PatternFilterState,
  latestMarketDate?: string
): DetectedPatternRecord[] {
  const q = filters.search.trim().toLowerCase();
  const refDate = latestMarketDate || patterns[0]?.dataFreshness || new Date().toISOString().slice(0, 10);

  return patterns.filter((p) => {
    if (q) {
      const hay = `${p.symbol} ${p.companyName} ${p.sector} ${p.industry} ${p.patternLabel}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (filters.dualVerifiedOnly) {
      if (p.verificationStatus !== 'Candle and Closing Price Verified') return false;
    }
    if (filters.verificationClass !== 'ALL' && p.verificationStatus !== filters.verificationClass) {
      return false;
    }
    if (filters.patternType !== 'ALL' && p.patternLabel !== filters.patternType) {
      return false;
    }
    if (filters.patternFamily !== 'ALL') {
      if (filters.patternFamily === 'CUP') {
        if (p.patternFamily !== 'CUP' && p.patternFamily !== 'CUP_AND_HANDLE') return false;
      } else if (p.patternFamily !== filters.patternFamily) {
        return false;
      }
    }
    if (filters.patternStage !== 'ALL' && p.stage !== filters.patternStage) return false;
    if (filters.sector !== 'ALL' && p.sector !== filters.sector) return false;
    if (filters.industry !== 'ALL' && p.industry !== filters.industry) return false;
    if (filters.marketCap !== 'ALL' && p.marketCapCategory !== filters.marketCap) return false;

    if (filters.minPrice !== null && p.latestPrice < filters.minPrice) return false;
    if (filters.maxPrice !== null && p.latestPrice > filters.maxPrice) return false;
    if (filters.minQualityScore !== null && p.qualityScore < filters.minQualityScore) return false;
    if (filters.minDurationBars !== null && p.patternDurationBars < filters.minDurationBars) {
      return false;
    }
    if (filters.maxDurationBars !== null && p.patternDurationBars > filters.maxDurationBars) {
      return false;
    }

    if (filters.detectionWindow !== 'ALL') {
      const age = tradingDaysAge(refDate, p.detectionDate);
      if (filters.detectionWindow === 'TODAY' && p.detectionDate !== refDate && age > 0) return false;
      if (filters.detectionWindow === '5D' && age > 5) return false;
      if (filters.detectionWindow === '10D' && age > 10) return false;
      if (filters.detectionWindow === '30D' && age > 30) return false;
    }

    if (filters.minCupDepthPct !== null) {
      if (!p.cup || p.cup.cupDepthPct < filters.minCupDepthPct) return false;
    }
    if (filters.maxCupDepthPct !== null) {
      if (!p.cup || p.cup.cupDepthPct > filters.maxCupDepthPct) return false;
    }
    if (filters.minCupRecoveryPct !== null) {
      if (!p.cup || p.cup.cupRecoveryPct < filters.minCupRecoveryPct) return false;
    }
    if (filters.maxPeakDiffPct !== null) {
      if (!p.doubleTop || p.doubleTop.peakDiffPct > filters.maxPeakDiffPct) return false;
    }
    if (filters.maxDistanceNecklinePct !== null) {
      if (
        !p.doubleTop ||
        p.doubleTop.distanceToNecklinePct < -0.5 ||
        p.doubleTop.distanceToNecklinePct > filters.maxDistanceNecklinePct
      ) {
        return false;
      }
    }
    if (filters.maxDistanceBreakoutPct !== null) {
      if (
        !p.cup ||
        p.cup.distanceToBreakoutPct < -0.5 ||
        p.cup.distanceToBreakoutPct > filters.maxDistanceBreakoutPct
      ) {
        return false;
      }
    }

    if (filters.minRsi !== null) {
      if (p.indicators.rsi14 === null || p.indicators.rsi14 < filters.minRsi) return false;
    }
    if (filters.maxRsi !== null) {
      if (p.indicators.rsi14 === null || p.indicators.rsi14 > filters.maxRsi) return false;
    }
    if (filters.minRelativeVolume !== null) {
      if (
        p.indicators.relativeVolume === null ||
        p.indicators.relativeVolume < filters.minRelativeVolume
      ) {
        return false;
      }
    }
    if (filters.minDeliveryPct !== null) {
      if (p.indicators.deliveryPct === null || p.indicators.deliveryPct < filters.minDeliveryPct) {
        return false;
      }
    }
    if (filters.minRelativeStrength !== null) {
      const rs = p.indicators.rsVsNifty500Pct ?? p.indicators.rsVsNifty50Pct;
      if (rs === null || rs < filters.minRelativeStrength) return false;
    }
    if (filters.volumeConfirmedOnly) {
      const volConf =
        Boolean(p.cup?.volumeConfirmedBreakout) ||
        Boolean(p.doubleTop?.volumeConfirmedBreakdown) ||
        (p.indicators.relativeVolume !== null && p.indicators.relativeVolume >= 1.5);
      if (!volConf) return false;
    }
    if (filters.bullishDivergenceOnly && !p.indicators.bullishDivergence) return false;
    if (filters.bearishDivergenceOnly && !p.indicators.bearishDivergence) return false;

    if (filters.ema200Position === 'ABOVE') {
      if (p.indicators.ema200 === null || p.latestPrice <= p.indicators.ema200) return false;
    } else if (filters.ema200Position === 'BELOW') {
      if (p.indicators.ema200 === null || p.latestPrice >= p.indicators.ema200) return false;
    }

    if (filters.proximityBand !== 'ALL') {
      const maxPct = Number(filters.proximityBand.replace('%', ''));
      if (p.distanceToTriggerPct < -0.5 || p.distanceToTriggerPct > maxPct) return false;
    }

    return true;
  });
}

function getNumericSortVal(p: DetectedPatternRecord, field: PatternSortField): number | null {
  switch (field) {
    case 'opportunityScore':
      return p.opportunityScore;
    case 'qualityScore':
      return p.qualityScore;
    case 'latestPrice':
      return p.latestPrice;
    case 'dayChangePct':
      return p.dayChangePct;
    case 'peakDiffPct':
      return p.doubleTop?.peakDiffPct ?? null;
    case 'cupDepthPct':
      return p.cup?.cupDepthPct ?? null;
    case 'cupRecoveryPct':
      return p.cup?.cupRecoveryPct ?? null;
    case 'roundedness':
      return p.cup?.roundedness.rSquared ?? null;
    case 'distanceToTriggerPct':
      return p.distanceToTriggerPct;
    case 'potentialMovePct':
      return p.potentialMovePct;
    case 'patternDurationBars':
      return p.patternDurationBars;
    case 'rsi14':
      return p.indicators.rsi14;
    case 'relativeVolume':
      return p.indicators.relativeVolume;
    case 'rsVsNifty500Pct':
      return p.indicators.rsVsNifty500Pct ?? p.indicators.rsVsNifty50Pct;
    case 'triggerPrice':
      return p.triggerPrice;
    case 'theoreticalTarget':
      return p.theoreticalTarget;
    default:
      return null;
  }
}

/**
 * Sorts cleanly with numerical ordering (never lexicographical for numbers) and deterministic tie-breakers:
 * 1. Primary sort key
 * 2. Opportunity score desc
 * 3. Quality score desc
 * 4. Latest detection date desc
 * 5. Symbol asc
 * Recalculates visibleRank 1..N after sorting!
 */
export function sortAndRankPatterns(
  patterns: DetectedPatternRecord[],
  sortField: PatternSortField = 'opportunityScore',
  sortDir: 'asc' | 'desc' = 'desc',
  options?: { excludeFailedFromActiveDefault?: boolean }
): DetectedPatternRecord[] {
  const base = options?.excludeFailedFromActiveDefault
    ? patterns.filter(
        (p) =>
          p.patternLabel !== 'Failed Double Top' &&
          p.patternLabel !== 'Failed Cup breakout' &&
          p.verificationStatus !== 'Invalidated Structure'
      )
    : [...patterns];

  const dir = sortDir === 'asc' ? 1 : -1;

  base.sort((a, b) => {
    if (sortField === 'symbol' || sortField === 'companyName' || sortField === 'sector' || sortField === 'detectionDate') {
      const sa = String(a[sortField] ?? '');
      const sb = String(b[sortField] ?? '');
      const cmp = sa.localeCompare(sb) * dir;
      if (cmp !== 0) return cmp;
    } else {
      const na = getNumericSortVal(a, sortField);
      const nb = getNumericSortVal(b, sortField);
      if (na === null && nb !== null) return 1;
      if (na !== null && nb === null) return -1;
      if (na !== null && nb !== null && na !== nb) {
        return (na - nb) * dir;
      }
    }

    // Deterministic tie-breakers
    if (b.opportunityScore !== a.opportunityScore) return b.opportunityScore - a.opportunityScore;
    if (b.qualityScore !== a.qualityScore) return b.qualityScore - a.qualityScore;
    const dateCmp = b.detectionDate.localeCompare(a.detectionDate);
    if (dateCmp !== 0) return dateCmp;
    return a.symbol.localeCompare(b.symbol);
  });

  return base.map((p, idx) => ({
    ...p,
    visibleRank: idx + 1,
  }));
}
