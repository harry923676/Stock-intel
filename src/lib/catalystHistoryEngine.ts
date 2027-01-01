import type { NewsIntelligenceEvent, VerificationStatus } from '../types/market.ts';
import { escapeCsvCell, resolveEventSeverityWindow } from './quantEngine.ts';

export type CatalystHistoryDirection = 'Positive' | 'Negative';
export type CatalystHistoryStatus = 'Pending' | 'Evaluated';
export type CatalystHistoryOutcome =
  | 'Pending'
  | 'Target Hit'
  | 'Direction Right'
  | 'Wrong Direction';

export interface OhlcDailyBar {
  date: string; // YYYY-MM-DD (IST trading day)
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface CatalystHistoryRecord {
  // Immutable identity & prediction snapshot
  id: string; // safe alphanumeric/underscore/hyphen doc ID for Firestore + server disk
  symbol: string;
  companyName: string;
  headline: string;
  sourceName: string;
  sourceUrl: string | null;
  verificationStatus: VerificationStatus;
  issuedAt: string; // ISO news publishedAt
  recordedAt: string; // ISO first capture time
  issuedDate: string; // YYYY-MM-DD in IST
  direction: CatalystHistoryDirection;
  entryPrice: number;
  predictedPctLow: number; // e.g. +1.0 (Positive) or -3.0 (Negative)
  predictedPctHigh: number; // e.g. +3.0 (Positive) or -1.0 (Negative)
  targetPriceLow: number; // lower numeric price bound
  targetPriceHigh: number; // upper numeric price bound
  targetPointsLow: number; // signed ₹ move low bound
  targetPointsHigh: number; // signed ₹ move high bound
  horizon: string;
  timeframeSessions: number; // severity-tiered 5..28 NSE trading sessions
  upgradedFromSessions?: number | null; // set when legacy active pending records migrate from <5 sessions

  // Mutable outcome verification fields (updated strictly from real OHLC candles)
  status: CatalystHistoryStatus;
  outcome: CatalystHistoryOutcome;
  fullBandHit: boolean;
  sessionsObserved: number;
  peakHigh: number | null;
  peakLow: number | null;
  mfePct: number | null; // Max Favorable Excursion (%)
  maePct: number | null; // Max Adverse Excursion (%)
  mfePoints: number | null; // Max Favorable Excursion (₹ pts)
  maePoints: number | null; // Max Adverse Excursion (₹ pts)
  actualPct: number | null; // Close return % at hit or final window session
  targetHitDate: string | null; // YYYY-MM-DD when target was touched intraday
  daysToHit: number | null; // 1..timeframeSessions (or 0 if same-day post-entry high/low)
  evaluatedAt: string | null;
  lastCheckedAt: string | null;
}

export interface CatalystHistoryStats {
  totalTracked: number;
  evaluatedCount: number;
  pendingCount: number;
  targetHitCount: number;
  fullBandHitCount: number;
  directionRightCount: number;
  wrongDirectionCount: number;
  targetHitRatePct: number | null;
  directionalAccuracyPct: number | null;
  avgDaysToHit: number | null;
  maePct: number | null; // Mean Absolute Error vs predicted midpoint (%)
  intervalCoveragePct: number | null;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function toIstDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10) || '1970-01-01';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${day}`;
}

function fnv1aHash(str: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Deterministic Firestore-safe ID (`^[a-zA-Z0-9_-]+$`, <= 96 chars) independent of array indices.
 */
export function buildCatalystHistoryId(
  symbol: string,
  issuedAt: string,
  headline: string
): string {
  const safeSym = (symbol || 'UNK').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 16) || 'UNK';
  const dateCompact = toIstDateKey(issuedAt).replace(/-/g, '');
  const normHeadline = (headline || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 64);
  const digest = fnv1aHash(`${safeSym}|${dateCompact}|${normHeadline}`);
  return `cat_${safeSym}_${dateCompact}_${digest}`;
}

/**
 * Strictly accepts ONLY live Price + Trend-Confirmed directional catalysts (`Positive` or `Negative`)
 * whose effective direction strictly matches the live exchange move sign and trend state.
 */
export function isEligibleForHistory(event: NewsIntelligenceEvent): boolean {
  if (event.priceConfirmation !== 'CONFIRMED') return false;
  const dir = event.impactDirection;
  if (dir !== 'Positive' && dir !== 'Negative') return false;
  if (!Number.isFinite(event.currentPrice) || event.currentPrice <= 0) return false;
  if (Number.isFinite(event.dayChangePct)) {
    if (dir === 'Positive' && event.dayChangePct <= 0) return false;
    if (dir === 'Negative' && event.dayChangePct >= 0) return false;
  }
  if (dir === 'Positive' && event.trendState === 'Downtrend') return false;
  if (dir === 'Negative' && event.trendState === 'Uptrend') return false;
  if (event.expectedPctLow === null || event.expectedPctHigh === null) return false;
  if (!Number.isFinite(event.expectedPctLow) || !Number.isFinite(event.expectedPctHigh)) return false;
  if (dir === 'Positive' && event.expectedPctHigh <= 0) return false;
  if (dir === 'Negative' && event.expectedPctLow >= 0) return false;
  if (event.expectedPctLow === 0 && event.expectedPctHigh === 0) return false;
  return true;
}

export function buildCatalystHistoryRecord(
  event: NewsIntelligenceEvent,
  nowIso: string = new Date().toISOString(),
  timeframeSessions?: number
): CatalystHistoryRecord | null {
  if (!isEligibleForHistory(event)) return null;

  const direction = event.impactDirection as CatalystHistoryDirection;
  const entry = round2(event.currentPrice);
  const pctA = Number(event.expectedPctLow);
  const pctB = Number(event.expectedPctHigh);
  const predictedPctLow = round2(Math.min(pctA, pctB));
  const predictedPctHigh = round2(Math.max(pctA, pctB));

  const targetPriceLow = round2(entry * (1 + predictedPctLow / 100));
  const targetPriceHigh = round2(entry * (1 + predictedPctHigh / 100));
  const targetPointsLow = round2(targetPriceLow - entry);
  const targetPointsHigh = round2(targetPriceHigh - entry);

  const severityWin = resolveEventSeverityWindow(predictedPctLow, predictedPctHigh);
  const resolvedSessions =
    typeof timeframeSessions === 'number' && Number.isFinite(timeframeSessions)
      ? Math.max(1, Math.min(28, Math.round(timeframeSessions)))
      : severityWin.sessions;

  const primarySrc = event.sources[0];
  const issuedAt = event.publishedAt || nowIso;

  return {
    id: buildCatalystHistoryId(event.symbol, issuedAt, event.headline),
    symbol: event.symbol.toUpperCase(),
    companyName: event.companyName || event.symbol,
    headline: event.headline.slice(0, 320),
    sourceName: (primarySrc?.name || 'Financial News').slice(0, 80),
    sourceUrl: primarySrc?.url && /^https?:\/\//i.test(primarySrc.url) ? primarySrc.url : null,
    verificationStatus: event.verificationStatus,
    issuedAt,
    recordedAt: nowIso,
    issuedDate: toIstDateKey(issuedAt),
    direction,
    entryPrice: entry,
    predictedPctLow,
    predictedPctHigh,
    targetPriceLow,
    targetPriceHigh,
    targetPointsLow,
    targetPointsHigh,
    horizon:
      typeof timeframeSessions === 'number'
        ? `${resolvedSessions} trading sessions`
        : severityWin.horizon,
    timeframeSessions: resolvedSessions,
    upgradedFromSessions: null,
    status: 'Pending',
    outcome: 'Pending',
    fullBandHit: false,
    sessionsObserved: 0,
    peakHigh: null,
    peakLow: null,
    mfePct: null,
    maePct: null,
    mfePoints: null,
    maePoints: null,
    actualPct: null,
    targetHitDate: null,
    daysToHit: null,
    evaluatedAt: null,
    lastCheckedAt: null,
  };
}

/**
 * Upgrades an active Pending record from the legacy 3-session rule (< 5 sessions)
 * to its severity-tiered 5..28 NSE trading session window.
 * Already Evaluated records remain strictly immutable.
 */
export function upgradePendingRecordWindow(
  record: CatalystHistoryRecord
): { record: CatalystHistoryRecord; upgraded: boolean } {
  if (record.status === 'Evaluated') {
    return { record, upgraded: false };
  }
  const currentSessions = Number(record.timeframeSessions || 0);
  if (currentSessions >= 5 && currentSessions <= 28) {
    return { record, upgraded: false };
  }
  const severityWin = resolveEventSeverityWindow(record.predictedPctLow, record.predictedPctHigh);
  return {
    record: {
      ...record,
      upgradedFromSessions: record.upgradedFromSessions ?? (currentSessions > 0 ? currentSessions : 3),
      timeframeSessions: severityWin.sessions,
      horizon: severityWin.horizon,
    },
    upgraded: true,
  };
}

/**
 * Evaluates a catalyst record against daily OHLC candles using intraday high/low touch.
 * - Positive call: nearest target touched when candle.high >= targetPriceLow (full band >= targetPriceHigh)
 * - Negative call: nearest target touched when candle.low <= targetPriceHigh (full band <= targetPriceLow)
 * Once evaluated as Target Hit or expired past timeframeSessions, record remains immutable.
 */
export function evaluateCatalystOutcome(
  record: CatalystHistoryRecord,
  candles: OhlcDailyBar[],
  nowIso: string = new Date().toISOString(),
  options?: { forceRecheck?: boolean }
): CatalystHistoryRecord {
  if (record.status === 'Evaluated' && !options?.forceRecheck) {
    return record;
  }

  // Strictly post-news trading days (next trading day after news publication date in IST).
  // Eliminates both same-day look-ahead bias and missed trading sessions when capture (recordedAt) occurs later.
  const anchorDate =
    record.issuedDate && /^\d{4}-\d{2}-\d{2}$/.test(record.issuedDate)
      ? record.issuedDate
      : toIstDateKey(record.issuedAt || record.recordedAt);
  const windowBars = candles
    .filter(
      (b) =>
        b &&
        typeof b.date === 'string' &&
        b.date > anchorDate &&
        Number.isFinite(b.high) &&
        Number.isFinite(b.low) &&
        Number.isFinite(b.close) &&
        b.high > 0 &&
        b.low > 0
    )
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, record.timeframeSessions);

  if (windowBars.length === 0) {
    return {
      ...record,
      lastCheckedAt: nowIso,
    };
  }

  const entry = record.entryPrice;
  let peakHigh = -Infinity;
  let peakLow = Infinity;
  let hitDate: string | null = null;
  let daysToHit: number | null = null;
  let fullBandHit = false;
  let hitClosePct: number | null = null;

  for (let i = 0; i < windowBars.length; i += 1) {
    const bar = windowBars[i];
    if (bar.high > peakHigh) peakHigh = bar.high;
    if (bar.low < peakLow) peakLow = bar.low;

    const isPositive = record.direction === 'Positive';
    const touchedNearest = isPositive
      ? bar.high >= record.targetPriceLow
      : bar.low <= record.targetPriceHigh;
    const touchedFull = isPositive
      ? bar.high >= record.targetPriceHigh
      : bar.low <= record.targetPriceLow;

    if (touchedFull) fullBandHit = true;

    if (touchedNearest && !hitDate) {
      hitDate = bar.date;
      daysToHit = i + 1;
      hitClosePct = round2(
        ((isPositive ? Math.max(bar.close, record.targetPriceLow) : Math.min(bar.close, record.targetPriceHigh)) - entry) /
          entry *
          100
      );
      // Note: keep scanning remaining window bars to detect fullBandHit & peak MFE/MAE accurately
    }
  }

  const isPositive = record.direction === 'Positive';
  const mfePrice = isPositive ? peakHigh : peakLow;
  const maePrice = isPositive ? peakLow : peakHigh;
  const mfePoints = round2(mfePrice - entry);
  const maePoints = round2(maePrice - entry);
  const mfePct = round2((mfePoints / entry) * 100);
  const maePct = round2((maePoints / entry) * 100);

  const lastBar = windowBars[windowBars.length - 1];
  const closeReturnPct = round2(((lastBar.close - entry) / entry) * 100);

  const completedWindow = windowBars.length >= record.timeframeSessions;

  if (hitDate) {
    return {
      ...record,
      status: 'Evaluated',
      outcome: 'Target Hit',
      fullBandHit,
      sessionsObserved: windowBars.length,
      peakHigh: round2(peakHigh),
      peakLow: round2(peakLow),
      mfePct,
      maePct,
      mfePoints,
      maePoints,
      actualPct: hitClosePct ?? mfePct,
      targetHitDate: hitDate,
      daysToHit,
      evaluatedAt: nowIso,
      lastCheckedAt: nowIso,
    };
  }

  if (completedWindow) {
    const dirRight = isPositive ? closeReturnPct > 0 : closeReturnPct < 0;
    return {
      ...record,
      status: 'Evaluated',
      outcome: dirRight ? 'Direction Right' : 'Wrong Direction',
      fullBandHit: false,
      sessionsObserved: windowBars.length,
      peakHigh: round2(peakHigh),
      peakLow: round2(peakLow),
      mfePct,
      maePct,
      mfePoints,
      maePoints,
      actualPct: closeReturnPct,
      targetHitDate: null,
      daysToHit: null,
      evaluatedAt: nowIso,
      lastCheckedAt: nowIso,
    };
  }

  // Still inside active window and hasn't touched target yet
  return {
    ...record,
    status: 'Pending',
    outcome: 'Pending',
    fullBandHit: false,
    sessionsObserved: windowBars.length,
    peakHigh: round2(peakHigh),
    peakLow: round2(peakLow),
    mfePct,
    maePct,
    mfePoints,
    maePoints,
    actualPct: closeReturnPct,
    targetHitDate: null,
    daysToHit: null,
    evaluatedAt: null,
    lastCheckedAt: nowIso,
  };
}

function recordProgressRank(r: CatalystHistoryRecord): [number, number, number, number] {
  const statusRank = r.status === 'Evaluated' ? 1 : 0;
  const hitRank = r.outcome === 'Target Hit' ? 2 : r.outcome === 'Direction Right' ? 1 : 0;
  const obsRank = Number.isFinite(r.sessionsObserved) ? r.sessionsObserved : 0;
  const checkedMs = r.lastCheckedAt ? Date.parse(r.lastCheckedAt) || 0 : 0;
  return [statusRank, hitRank, obsRank, checkedMs];
}

function pickMoreProgressedRecord(
  a: CatalystHistoryRecord,
  b: CatalystHistoryRecord
): CatalystHistoryRecord {
  const ra = recordProgressRank(a);
  const rb = recordProgressRank(b);
  for (let i = 0; i < ra.length; i += 1) {
    if (rb[i] > ra[i]) return b;
    if (ra[i] > rb[i]) return a;
  }
  return a;
}

/**
 * Merges two catalyst history arrays by deterministic `id`, always keeping
 * Evaluated / Target Hit / higher observed-session records over stale Pending rows.
 */
export function compareCatalystByIssuedAt(
  a: Pick<CatalystHistoryRecord, 'id' | 'issuedAt' | 'recordedAt'>,
  b: Pick<CatalystHistoryRecord, 'id' | 'issuedAt' | 'recordedAt'>,
  dir: 'desc' | 'asc' = 'desc'
): number {
  const ta = Date.parse(a.issuedAt || a.recordedAt);
  const tb = Date.parse(b.issuedAt || b.recordedAt);
  const na = Number.isFinite(ta) ? ta : 0;
  const nb = Number.isFinite(tb) ? tb : 0;
  if (na !== nb) {
    return dir === 'desc' ? nb - na : na - nb;
  }
  return dir === 'desc' ? b.id.localeCompare(a.id) : a.id.localeCompare(b.id);
}

export function mergeCatalystHistoryRecords(
  primary: CatalystHistoryRecord[],
  secondary: CatalystHistoryRecord[]
): CatalystHistoryRecord[] {
  const byId = new Map<string, CatalystHistoryRecord>();
  for (const item of [...primary, ...secondary]) {
    if (!item || !item.id || !item.symbol) continue;
    const prev = byId.get(item.id);
    byId.set(item.id, prev ? pickMoreProgressedRecord(prev, item) : item);
  }
  return Array.from(byId.values()).sort((a, b) => compareCatalystByIssuedAt(a, b, 'desc'));
}

export function computeCatalystHistoryStats(
  records: CatalystHistoryRecord[]
): CatalystHistoryStats {
  const evaluated = records.filter((r) => r.status === 'Evaluated');
  const pendingCount = records.length - evaluated.length;

  const targetHit = evaluated.filter((r) => r.outcome === 'Target Hit');
  const fullBandHitCount = targetHit.filter((r) => r.fullBandHit).length;
  const directionRight = evaluated.filter((r) => r.outcome === 'Direction Right');
  const wrongDirection = evaluated.filter((r) => r.outcome === 'Wrong Direction');

  if (evaluated.length === 0) {
    return {
      totalTracked: records.length,
      evaluatedCount: 0,
      pendingCount,
      targetHitCount: 0,
      fullBandHitCount: 0,
      directionRightCount: 0,
      wrongDirectionCount: 0,
      targetHitRatePct: null,
      directionalAccuracyPct: null,
      avgDaysToHit: null,
      maePct: null,
      intervalCoveragePct: null,
    };
  }

  const targetHitRatePct = round2((targetHit.length / evaluated.length) * 100);
  const directionalAccuracyPct = round2(
    ((targetHit.length + directionRight.length) / evaluated.length) * 100
  );

  const hitDays = targetHit
    .map((r) => r.daysToHit)
    .filter((d): d is number => typeof d === 'number' && Number.isFinite(d));
  const avgDaysToHit =
    hitDays.length > 0
      ? round2(hitDays.reduce((acc, v) => acc + v, 0) / hitDays.length)
      : null;

  let absErrSum = 0;
  let errCount = 0;
  let covered = 0;
  for (const r of evaluated) {
    const mid = (r.predictedPctLow + r.predictedPctHigh) / 2;
    const realized = r.mfePct ?? r.actualPct;
    if (typeof realized === 'number' && Number.isFinite(realized)) {
      absErrSum += Math.abs(realized - mid);
      errCount += 1;
    }
    if (r.outcome === 'Target Hit') {
      covered += 1;
    }
  }

  return {
    totalTracked: records.length,
    evaluatedCount: evaluated.length,
    pendingCount,
    targetHitCount: targetHit.length,
    fullBandHitCount,
    directionRightCount: directionRight.length,
    wrongDirectionCount: wrongDirection.length,
    targetHitRatePct,
    directionalAccuracyPct,
    avgDaysToHit,
    maePct: errCount > 0 ? round2(absErrSum / errCount) : null,
    intervalCoveragePct: round2((covered / evaluated.length) * 100),
  };
}

export function buildCatalystHistoryCsv(records: CatalystHistoryRecord[]): string {
  const headers = [
    'ID',
    'Symbol',
    'Company',
    'Issued At',
    'Recorded At',
    'Direction',
    'Verification',
    'Entry Price (INR)',
    'Est Move Low (%)',
    'Est Move High (%)',
    'Target Low (INR)',
    'Target High (INR)',
    'Target Points Low (INR)',
    'Target Points High (INR)',
    'Timeframe (Sessions)',
    'Status',
    'Outcome',
    'Full Band Hit',
    'Peak High (INR)',
    'Peak Low (INR)',
    'MFE (%)',
    'MAE (%)',
    'Actual Return (%)',
    'Target Hit Date',
    'Days To Hit',
    'Headline',
    'Source',
    'Source URL',
  ];

  const rows = records.map((r) => [
    r.id,
    r.symbol,
    r.companyName,
    r.issuedAt,
    r.recordedAt,
    r.direction,
    r.verificationStatus,
    r.entryPrice,
    r.predictedPctLow,
    r.predictedPctHigh,
    r.targetPriceLow,
    r.targetPriceHigh,
    r.targetPointsLow,
    r.targetPointsHigh,
    r.timeframeSessions,
    r.status,
    r.outcome,
    r.fullBandHit ? 'Yes' : 'No',
    r.peakHigh ?? '',
    r.peakLow ?? '',
    r.mfePct ?? '',
    r.maePct ?? '',
    r.actualPct ?? '',
    r.targetHitDate ?? '',
    r.daysToHit ?? '',
    r.headline,
    r.sourceName,
    r.sourceUrl ?? '',
  ]);

  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}
