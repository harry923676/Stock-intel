import type {
  AbsoluteSeverity,
  ForecastHorizon,
  NewsIntelligenceEvent,
  ScenarioCase,
  SourceReference,
  StockPredictionRecord,
  TimeZoneCode,
} from '../types/market';

export function classifyAbsoluteSeverity(absMovePct: number): AbsoluteSeverity {
  const v = Math.abs(absMovePct);
  if (v < 2) return 'Minimal';
  if (v < 5) return 'Low';
  if (v < 10) return 'Moderate';
  if (v < 15) return 'High';
  if (v < 25) return 'Very High';
  return 'Extreme';
}

export const SEVERITY_SESSION_TIERS = [5, 10, 18, 28] as const;

/**
 * Maps an absolute severity tier to the corresponding NSE trading session window:
 * Minimal / Low -> 5, Moderate -> 10, High -> 18, Very High / Extreme -> 28.
 */
export function getSessionsForSeverityTier(severity: AbsoluteSeverity): 5 | 10 | 18 | 28 {
  switch (severity) {
    case 'Minimal':
    case 'Low':
      return 5;
    case 'Moderate':
      return 10;
    case 'High':
      return 18;
    case 'Very High':
    case 'Extreme':
      return 28;
  }
}

export function resolveSeverityTradingSessions(absMovePct: number): {
  severity: AbsoluteSeverity;
  sessions: 5 | 10 | 18 | 28;
  horizon: ForecastHorizon;
} {
  const safeAbs = Number.isFinite(absMovePct) ? Math.abs(absMovePct) : 0;
  const severity = classifyAbsoluteSeverity(safeAbs);
  const sessions = getSessionsForSeverityTier(severity);
  const horizon: ForecastHorizon = `${sessions} trading sessions` as ForecastHorizon;
  return { severity, sessions, horizon };
}

export function resolveEventSeverityWindow(
  pctLow: number | null | undefined,
  pctHigh: number | null | undefined
): {
  severity: AbsoluteSeverity;
  sessions: 5 | 10 | 18 | 28;
  horizon: ForecastHorizon;
} {
  const maxAbs = Math.max(
    typeof pctLow === 'number' && Number.isFinite(pctLow) ? Math.abs(pctLow) : 0,
    typeof pctHigh === 'number' && Number.isFinite(pctHigh) ? Math.abs(pctHigh) : 0
  );
  return resolveSeverityTradingSessions(maxAbs);
}

export function classifyImpactScore(score: number): string {
  const clamped = Math.max(-100, Math.min(100, Math.round(score)));
  if (clamped <= -81) return 'Extremely negative';
  if (clamped <= -61) return 'Strongly negative';
  if (clamped <= -41) return 'Negative';
  if (clamped <= -21) return 'Moderately negative';
  if (clamped <= 20) return 'Neutral or limited';
  if (clamped <= 40) return 'Moderately positive';
  if (clamped <= 60) return 'Positive';
  if (clamped <= 80) return 'Strongly positive';
  return 'Extremely positive';
}

/**
 * Counts genuinely independent reliable sources (Level 1-3).
 * Multiple syndicated reprints sharing the same wireAgency count as ONE source.
 */
export function countIndependentSources(sources: SourceReference[]): {
  total: number;
  independentReliable: number;
  hasOfficialTier1: boolean;
} {
  const keys = new Set<string>();
  let hasOfficialTier1 = false;
  for (const s of sources) {
    if (s.tier <= 3 && !s.isContradictory) {
      const key = (s.wireAgency ?? s.name).trim().toLowerCase();
      keys.add(key);
      if (s.tier === 1 && s.isOfficialConfirmation) {
        hasOfficialTier1 = true;
      }
    }
  }
  return {
    total: sources.length,
    independentReliable: keys.size,
    hasOfficialTier1,
  };
}

export interface ForecastGateResult {
  allowed: boolean;
  reason?: string;
  missing: string[];
}

const DISQUALIFIED_STATUSES = new Set([
  'Unverified rumour',
  'False or retracted',
  'Disputed',
  'Outdated',
  'Awaiting confirmation',
  'Partially verified',
]);

export function canPublishForecast(event: {
  verificationStatus: string;
  requiresOfficialApproval: boolean;
  hasOfficialConfirmation: boolean;
  hasUnresolvedContradiction: boolean;
  dataStale: boolean;
  sources: SourceReference[];
  missingVerificationItems?: string[];
}): ForecastGateResult {
  const missing: string[] = [...(event.missingVerificationItems ?? [])];
  const counts = countIndependentSources(event.sources);

  if (DISQUALIFIED_STATUSES.has(event.verificationStatus)) {
    if (!missing.length) {
      missing.push(`Verification status is "${event.verificationStatus}".`);
    }
  }
  if (event.requiresOfficialApproval && !event.hasOfficialConfirmation) {
    if (!missing.some((m) => m.toLowerCase().includes('official'))) {
      missing.push('Official exchange or regulatory confirmation is required.');
    }
  }
  if (event.hasUnresolvedContradiction) {
    missing.push('Unresolved material contradiction between sources.');
  }
  if (event.dataStale) {
    missing.push('Market or financial data is stale.');
  }
  if (!counts.hasOfficialTier1 && counts.independentReliable < 2) {
    missing.push('Requires 1 official primary source or at least 2 independent reliable sources.');
  }

  if (missing.length > 0) {
    return {
      allowed: false,
      reason: 'Prediction withheld due to insufficient verified information.',
      missing,
    };
  }
  return { allowed: true, missing: [] };
}

export function validateScenarioProbabilities(scenarios: ScenarioCase[]): {
  valid: boolean;
  sum: number;
} {
  const sum = Math.round(scenarios.reduce((acc, s) => acc + s.probability, 0) * 100) / 100;
  return { valid: Math.abs(sum - 100) < 0.01, sum };
}

export function calculateSMA(values: number[], period: number): Array<number | null> {
  if (period <= 0) return values.map(() => null);
  return values.map((_, idx) => {
    if (idx + 1 < period) return null;
    let sum = 0;
    for (let i = idx + 1 - period; i <= idx; i += 1) {
      sum += values[i];
    }
    return Number((sum / period).toFixed(2));
  });
}

export function calculateEMA(values: number[], period: number): Array<number | null> {
  if (period <= 0 || values.length === 0) return values.map(() => null);
  const k = 2 / (period + 1);
  const out: Array<number | null> = [];
  let prev: number | null = null;

  for (let i = 0; i < values.length; i += 1) {
    if (i + 1 < period) {
      out.push(null);
      continue;
    }
    if (i + 1 === period) {
      let sum = 0;
      for (let j = 0; j < period; j += 1) sum += values[j];
      prev = sum / period;
      out.push(Number(prev.toFixed(2)));
    } else {
      prev = values[i] * k + (prev ?? values[i]) * (1 - k);
      out.push(Number(prev.toFixed(2)));
    }
  }
  return out;
}

export function calculateRSI(values: number[], period = 14): Array<number | null> {
  if (values.length <= period || period <= 0) return values.map(() => null);
  const out: Array<number | null> = [null];
  let gainSum = 0;
  let lossSum = 0;

  for (let i = 1; i <= period; i += 1) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum -= diff;
    if (i < period) out.push(null);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out.push(avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2)));

  for (let i = period + 1; i < values.length; i += 1) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out.push(avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2)));
  }
  return out;
}

export interface PerformanceSummary {
  totalPublished: number;
  evaluatedCount: number;
  withheldCount: number;
  withheldRatePct: number;
  directionalAccuracyPct: number | null;
  maePct: number | null;
  rmsePct: number | null;
  brierScore: number | null;
  intervalCoveragePct: number | null;
}

export function calculatePerformanceMetrics(records: StockPredictionRecord[]): PerformanceSummary {
  const withheldCount = records.filter((r) => r.status === 'Withheld').length;
  const evaluated = records.filter(
    (r) =>
      r.status === 'Evaluated' &&
      typeof r.actualPct === 'number' &&
      r.predictedPctLow !== null &&
      r.predictedPctHigh !== null
  );

  const totalPublished = records.length;
  const withheldRatePct = totalPublished > 0 ? Number(((withheldCount / totalPublished) * 100).toFixed(1)) : 0;

  if (evaluated.length === 0) {
    return {
      totalPublished,
      evaluatedCount: 0,
      withheldCount,
      withheldRatePct,
      directionalAccuracyPct: null,
      maePct: null,
      rmsePct: null,
      brierScore: null,
      intervalCoveragePct: null,
    };
  }

  let dirHits = 0;
  let absErrSum = 0;
  let sqErrSum = 0;
  let brierSum = 0;
  let brierCount = 0;
  let insideInterval = 0;

  for (const r of evaluated) {
    const actual = r.actualPct as number;
    const low = r.predictedPctLow as number;
    const high = r.predictedPctHigh as number;
    const midpoint = (low + high) / 2;

    const err = actual - midpoint;
    absErrSum += Math.abs(err);
    sqErrSum += err * err;

    if (actual >= low && actual <= high) {
      insideInterval += 1;
    }

    const dirMatch =
      (r.predictedDirection === 'Positive' && actual > 0) ||
      (r.predictedDirection === 'Negative' && actual < 0) ||
      (r.predictedDirection === 'Neutral' && Math.abs(actual) <= 1.5);
    if (dirMatch) dirHits += 1;

    if (typeof r.predictedUpProb === 'number') {
      const y = actual > 0 ? 1 : 0;
      const diff = r.predictedUpProb - y;
      brierSum += diff * diff;
      brierCount += 1;
    }
  }

  return {
    totalPublished,
    evaluatedCount: evaluated.length,
    withheldCount,
    withheldRatePct,
    directionalAccuracyPct: Number(((dirHits / evaluated.length) * 100).toFixed(1)),
    maePct: Number((absErrSum / evaluated.length).toFixed(2)),
    rmsePct: Number(Math.sqrt(sqErrSum / evaluated.length).toFixed(2)),
    brierScore: brierCount > 0 ? Number((brierSum / brierCount).toFixed(3)) : null,
    intervalCoveragePct: Number(((insideInterval / evaluated.length) * 100).toFixed(1)),
  };
}

const IANA_MAP: Record<TimeZoneCode, string> = {
  IST: 'Asia/Kolkata',
  UTC: 'UTC',
  EST: 'America/New_York',
};

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDateDDMMMYYYY(iso: string | null, tz: TimeZoneCode = 'IST'): string {
  if (!iso) return 'Unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unavailable';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: IANA_MAP[tz],
    day: '2-digit',
    month: 'numeric',
    year: 'numeric',
  }).formatToParts(d);
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  const monthIdx = Number(parts.find((p) => p.type === 'month')?.value ?? '1') - 1;
  const year = parts.find((p) => p.type === 'year')?.value ?? '';
  return `${day}-${MONTHS_SHORT[monthIdx] ?? 'Jan'}-${year}`;
}

export function formatDateTime(iso: string, tz: TimeZoneCode = 'IST'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unavailable';
  const datePart = formatDateDDMMMYYYY(iso, tz);
  const timePart = new Intl.DateTimeFormat('en-GB', {
    timeZone: IANA_MAP[tz],
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return `${datePart} ${timePart} ${tz}`;
}

export type MarketSessionLabel = 'Pre-market' | 'Market Hours' | 'Post-market' | 'Weekend';

export interface NewsTimestampMeta {
  exact: string;
  relativeAge: string;
  isFresh: boolean;
  session: MarketSessionLabel | null;
  valid: boolean;
}

const FRESH_THRESHOLD_MS = 120 * 60 * 1000;

export function formatRelativeAge(iso: string | null, nowMs: number = Date.now()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMs = nowMs - d.getTime();
  if (diffMs < 60_000) return 'Just now';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

/**
 * Always evaluates NSE/BSE market session in IST (Asia/Kolkata),
 * independent of the user's display timezone setting.
 */
export function getMarketSessionContext(iso: string | null): MarketSessionLabel | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
  if (weekday === 'Sat' || weekday === 'Sun') return 'Weekend';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const totalMinutes = hour * 60 + minute;
  if (totalMinutes < 9 * 60 + 15) return 'Pre-market';
  if (totalMinutes <= 15 * 60 + 30) return 'Market Hours';
  return 'Post-market';
}

export function formatNewsTimestampMeta(
  iso: string | null,
  tz: TimeZoneCode = 'IST',
  nowMs: number = Date.now()
): NewsTimestampMeta {
  if (!iso) {
    return { exact: 'Unavailable', relativeAge: '', isFresh: false, session: null, valid: false };
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return { exact: 'Unavailable', relativeAge: '', isFresh: false, session: null, valid: false };
  }
  const diffMs = nowMs - d.getTime();
  return {
    exact: formatDateTime(iso, tz),
    relativeAge: formatRelativeAge(iso, nowMs),
    isFresh: diffMs >= -5 * 60_000 && diffMs <= FRESH_THRESHOLD_MS,
    session: getMarketSessionContext(iso),
    valid: true,
  };
}

export function formatINR(value: number, decimals = 2): string {
  return `₹${value.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatSignedPct(value: number | null, decimals = 2): string {
  if (value === null || Number.isNaN(value)) return 'Withheld';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(decimals)}%`;
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '""';
  let str = String(value);
  // Protect against spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function buildNewsCsv(events: NewsIntelligenceEvent[], tz: TimeZoneCode = 'IST'): string {
  const headers = [
    'Published',
    'Company',
    'Symbol',
    'CMP (INR)',
    'Headline',
    'Category',
    'Verification',
    'Impact Direction',
    'Impact Severity',
    'Impact Score',
    'Expected Move Low (%)',
    'Expected Move High (%)',
    'Expected Price Low',
    'Expected Price High',
    'Expected Impact Date',
    'Horizon',
    'Confidence',
    'Technical Outlook',
    'Fundamental Outlook',
    'Priced-In Status',
    'Sources',
  ];

  const rows = events.map((ev) => {
    const maxAbs = Math.max(
      Math.abs(ev.expectedPctLow ?? 0),
      Math.abs(ev.expectedPctHigh ?? 0)
    );
    const severity =
      ev.expectedPctLow === null ? 'Withheld' : classifyAbsoluteSeverity(maxAbs);
    return [
      formatDateTime(ev.publishedAt, tz),
      ev.companyName,
      ev.symbol,
      ev.currentPrice.toFixed(2),
      ev.headline,
      ev.category,
      ev.verificationStatus,
      ev.impactDirection,
      severity,
      ev.impactScore,
      ev.expectedPctLow,
      ev.expectedPctHigh,
      ev.expectedPriceLow,
      ev.expectedPriceHigh,
      ev.expectedImpactDateStart ? formatDateDDMMMYYYY(ev.expectedImpactDateStart, tz) : 'Withheld',
      ev.horizon,
      ev.confidence,
      ev.technicalOutlook,
      ev.fundamentalOutlook,
      ev.pricedInStatus,
      ev.sources.length,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
}
