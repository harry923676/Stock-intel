import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCatalystHistoryCsv,
  buildCatalystHistoryId,
  buildCatalystHistoryRecord,
  computeCatalystHistoryStats,
  evaluateCatalystOutcome,
  isEligibleForHistory,
  mergeCatalystHistoryRecords,
  upgradePendingRecordWindow,
  type OhlcDailyBar,
} from './catalystHistoryEngine.ts';
import { resolveSeverityTradingSessions } from './quantEngine.ts';
import type { NewsIntelligenceEvent } from '../types/market.ts';

function makeLiveEvent(overrides: Partial<NewsIntelligenceEvent> = {}): NewsIntelligenceEvent {
  return {
    id: 'live-aplltd-2026-12-31-0',
    publishedAt: '2026-12-31T08:48:00.000Z',
    firstDisclosureAt: '2026-12-31T08:48:00.000Z',
    lastUpdatedAt: '2026-12-31T09:00:00.000Z',
    symbol: 'APLLTD',
    bseCode: '533573',
    companyName: 'Alembic Pharmaceuticals Limited',
    sector: 'Pharma',
    industry: 'Regulatory',
    marketCapCategory: 'Large Cap',
    marketCapCr: 0,
    currentPrice: 1000,
    dayChangePct: 1.2,
    quoteSource: 'live',
    week52High: 1200,
    week52Low: 800,
    headline: 'Alembic Pharma gets USFDA final approval',
    summary: 'Approved.',
    category: 'Regulatory',
    verificationStatus: 'Partially verified',
    requiresOfficialApproval: false,
    hasOfficialConfirmation: false,
    hasUnresolvedContradiction: false,
    dataStale: false,
    missingVerificationItems: [],
    impactDirection: 'Positive',
    rawNewsDirection: 'Positive',
    priceConfirmation: 'CONFIRMED',
    confirmationNote: 'Confirmed rising.',
    impactScore: 52,
    volatilityAdjustedSeverity: 'Normal',
    expectedPctLow: 1,
    expectedPctHigh: 3,
    expectedPriceLow: 1010,
    expectedPriceHigh: 1030,
    realizedPctSinceAnnouncement: 0,
    remainingEstimatedPctLow: 1,
    remainingEstimatedPctHigh: 3,
    forecastStartPrice: 1000,
    expectedImpactDateStart: null,
    expectedImpactDateEnd: null,
    peakImpactWindow: null,
    nextCatalystDate: 'Next filing',
    forecastReviewDate: '2026-12-31T09:00:00.000Z',
    horizon: '1 to 3 trading sessions',
    upProbability: null,
    downProbability: null,
    neutralProbability: null,
    confidence: 'Moderate',
    technicalOutlook: 'Neutral',
    fundamentalOutlook: 'Stable',
    pricedInStatus: 'Partially anticipated',
    pricedInExplanation: '',
    causeEffectChain: [],
    financialImpactNotes: [],
    businessModel: '',
    valuationLabel: 'Fairly valued',
    valuationMethodology: '',
    ratios: {
      pe: 0,
      forwardPe: null,
      pb: 0,
      evEbitda: 0,
      roe: 0,
      roce: 0,
      debtToEquity: 0,
      interestCoverage: 0,
      currentRatio: 0,
      dividendYield: 0,
    },
    annualFinancials: [],
    quarterlyFinancials: [],
    shareholding: {
      promoter: 0,
      promoterPledge: 0,
      fii: 0,
      dii: 0,
      mutualFunds: 0,
      public: 0,
      fiiChangeQoQ: 0,
      diiChangeQoQ: 0,
    },
    peers: [],
    technicals: {
      ema9: 0,
      ema20: 0,
      ema50: 0,
      ema200: 0,
      sma20: 0,
      sma50: 0,
      sma200: 0,
      rsi14: 50,
      macd: 0,
      macdSignal: 0,
      adx14: 0,
      supertrend: 'Bullish',
      atr14: 0,
      bollingerUpper: 0,
      bollingerLower: 0,
      vwap: 0,
      deliveryPct: 0,
      relativeVolume: 1,
      immediateSupport: 0,
      majorSupport: 0,
      immediateResistance: 0,
      majorResistance: 0,
      pcr: 1,
      oiBuildup: 'Neutral',
      impliedVolatilityPct: 0,
      classification: 'Neutral',
      summary: '',
    },
    priceHistory: [],
    historicalAnalogs: [],
    historicalStats: null,
    scenarios: null,
    invalidationConditions: [],
    risks: [],
    alternativeExplanations: [],
    relatedEntities: [],
    evidenceScores: {
      sourceReliability: 60,
      verificationQuality: 60,
      financialDataCompleteness: 50,
      fundamentalStrength: 50,
      technicalStrength: 50,
      historicalAdequacy: 30,
      modelReliability: 60,
      forecastUncertainty: 50,
    },
    sources: [
      {
        id: 'src1',
        name: 'Economic Times',
        tier: 2,
        title: 'Alembic approval',
        publishedAt: '2026-12-31T08:48:00.000Z',
        documentDate: '2026-12-31',
        url: 'https://economictimes.indiatimes.com/sample',
        verifiedClaim: 'USFDA approval',
        lastCheckedAt: '2026-12-31T09:00:00.000Z',
        isOfficialConfirmation: false,
      },
    ],
    verificationTimeline: [],
    predictionHistory: [],
    ...overrides,
  };
}

test('isEligibleForHistory strictly accepts only Price-Confirmed Positive/Negative catalysts', () => {
  assert.equal(isEligibleForHistory(makeLiveEvent()), true);
  assert.equal(
    isEligibleForHistory(makeLiveEvent({ priceConfirmation: 'CONFLICT', impactDirection: 'Mixed' })),
    false
  );
  assert.equal(
    isEligibleForHistory(makeLiveEvent({ priceConfirmation: 'AWAITING' })),
    false
  );
  assert.equal(
    isEligibleForHistory(makeLiveEvent({ priceConfirmation: 'UNAVAILABLE' })),
    false
  );
  assert.equal(
    isEligibleForHistory(makeLiveEvent({ currentPrice: 0 })),
    false
  );
  assert.equal(
    isEligibleForHistory(makeLiveEvent({ expectedPctLow: null, expectedPctHigh: null })),
    false
  );
});

test('buildCatalystHistoryRecord computes exact ₹ target prices and points with deterministic ID', () => {
  const pos = buildCatalystHistoryRecord(makeLiveEvent(), '2026-12-31T09:00:00.000Z', 3);
  assert.ok(pos);
  assert.equal(pos.targetPriceLow, 1010);
  assert.equal(pos.targetPriceHigh, 1030);
  assert.equal(pos.targetPointsLow, 10);
  assert.equal(pos.targetPointsHigh, 30);
  assert.equal(
    pos.id,
    buildCatalystHistoryId('aplltd', '2026-12-31T08:48:00.000Z', 'Alembic Pharma gets USFDA final approval')
  );

  const neg = buildCatalystHistoryRecord(
    makeLiveEvent({
      symbol: 'INTERARCH',
      currentPrice: 200,
      dayChangePct: -3.2,
      impactDirection: 'Negative',
      rawNewsDirection: 'Negative',
      expectedPctLow: -3,
      expectedPctHigh: -1,
    }),
    '2026-12-31T09:00:00.000Z',
    3
  );
  assert.ok(neg);
  assert.equal(neg.targetPriceLow, 194);
  assert.equal(neg.targetPriceHigh, 198);
  assert.equal(neg.targetPointsLow, -6);
  assert.equal(neg.targetPointsHigh, -2);
});

test('evaluateCatalystOutcome ignores same-day bars and detects Positive intraday high touch on next sessions', () => {
  const rec = buildCatalystHistoryRecord(makeLiveEvent(), '2026-12-31T09:00:00.000Z', 3)!;
  const bars: OhlcDailyBar[] = [
    // Same-day bar high > target must NOT count (look-ahead bias prevention)
    { date: '2026-12-31', open: 990, high: 1050, low: 985, close: 1000 },
    { date: '2027-01-01', open: 1002, high: 1008, low: 995, close: 1004 },
    { date: '2027-01-04', open: 1005, high: 1035, low: 1001, close: 1021 },
  ];
  const out = evaluateCatalystOutcome(rec, bars, '2027-01-04T12:00:00.000Z');
  assert.equal(out.status, 'Evaluated');
  assert.equal(out.outcome, 'Target Hit');
  assert.equal(out.fullBandHit, true);
  assert.equal(out.targetHitDate, '2027-01-04');
  assert.equal(out.daysToHit, 2);
  assert.equal(out.mfePct, 3.5);
  assert.equal(out.mfePoints, 35);
  assert.equal(out.maePct, -0.5);

  // Subsequent re-evaluation leaves already Evaluated record immutable
  const untouched = evaluateCatalystOutcome(out, [], '2027-01-06T12:00:00.000Z');
  assert.deepEqual(untouched, out);
});

test('evaluateCatalystOutcome detects Negative intraday low touch and expiry miss / wrong direction', () => {
  const negRec = buildCatalystHistoryRecord(
    makeLiveEvent({
      symbol: 'CRIZAC',
      currentPrice: 100,
      dayChangePct: -2.0,
      impactDirection: 'Negative',
      rawNewsDirection: 'Negative',
      expectedPctLow: -3,
      expectedPctHigh: -1,
    }),
    '2026-12-31T09:00:00.000Z',
    3
  )!;

  const hitBars: OhlcDailyBar[] = [
    { date: '2027-01-01', open: 100, high: 101, low: 98.5, close: 99.6 },
  ];
  const hit = evaluateCatalystOutcome(negRec, hitBars, '2027-01-01T12:00:00.000Z');
  assert.equal(hit.outcome, 'Target Hit');
  assert.equal(hit.fullBandHit, false);
  assert.equal(hit.daysToHit, 1);
  assert.equal(hit.mfePct, -1.5);

  const wrongBars: OhlcDailyBar[] = [
    { date: '2027-01-01', open: 100, high: 102, low: 99.5, close: 101 },
    { date: '2027-01-04', open: 101, high: 103, low: 100.5, close: 102 },
    { date: '2027-01-05', open: 102, high: 104, low: 101.2, close: 103 },
  ];
  const wrong = evaluateCatalystOutcome(negRec, wrongBars, '2027-01-05T12:00:00.000Z');
  assert.equal(wrong.status, 'Evaluated');
  assert.equal(wrong.outcome, 'Wrong Direction');
  assert.equal(wrong.actualPct, 3);
});

test('computeCatalystHistoryStats and buildCatalystHistoryCsv calculate metrics and escape CSV formulas', () => {
  const base = buildCatalystHistoryRecord(makeLiveEvent(), '2026-12-31T09:00:00.000Z', 3)!;
  const hit = evaluateCatalystOutcome(
    base,
    [{ date: '2027-01-01', open: 1000, high: 1020, low: 998, close: 1015 }],
    '2027-01-01T12:00:00.000Z'
  );
  const miss = evaluateCatalystOutcome(
    buildCatalystHistoryRecord(
      makeLiveEvent({ symbol: 'TEST2', headline: '=FORMULA attack headline' }),
      '2026-12-31T09:00:00.000Z',
      3
    )!,
    [
      { date: '2027-01-01', open: 1000, high: 1005, low: 999, close: 1003 },
      { date: '2027-01-04', open: 1003, high: 1006, low: 1001, close: 1004 },
      { date: '2027-01-05', open: 1004, high: 1008, low: 1002, close: 1005 },
    ],
    '2027-01-05T12:00:00.000Z'
  );
  const stats = computeCatalystHistoryStats([hit, miss]);
  assert.equal(stats.totalTracked, 2);
  assert.equal(stats.evaluatedCount, 2);
  assert.equal(stats.targetHitCount, 1);
  assert.equal(stats.directionRightCount, 1);
  assert.equal(stats.targetHitRatePct, 50);
  assert.equal(stats.directionalAccuracyPct, 100);
  assert.equal(stats.avgDaysToHit, 1);

  const csv = buildCatalystHistoryCsv([miss]);
  assert.ok(csv.includes(`"'=FORMULA attack headline"`));
});

test('severity-tiered 5-28 trading sessions map accurately and upgrade pending legacy records only', () => {
  assert.equal(resolveSeverityTradingSessions(1.5).sessions, 5);
  assert.equal(resolveSeverityTradingSessions(4.5).sessions, 5);
  assert.equal(resolveSeverityTradingSessions(7.5).sessions, 10);
  assert.equal(resolveSeverityTradingSessions(12.0).sessions, 18);
  assert.equal(resolveSeverityTradingSessions(16.0).sessions, 28);
  assert.equal(resolveSeverityTradingSessions(26.0).sessions, 28);

  const highRec = buildCatalystHistoryRecord(
    makeLiveEvent({ expectedPctLow: 6, expectedPctHigh: 12 }),
    '2026-12-31T09:00:00.000Z'
  )!;
  assert.equal(highRec.timeframeSessions, 18);
  assert.equal(highRec.horizon, '18 trading sessions');

  const critRec = buildCatalystHistoryRecord(
    makeLiveEvent({ expectedPctLow: 10, expectedPctHigh: 18 }),
    '2026-12-31T09:00:00.000Z'
  )!;
  assert.equal(critRec.timeframeSessions, 28);
  assert.equal(critRec.horizon, '28 trading sessions');

  const legacyPending = {
    ...buildCatalystHistoryRecord(
      makeLiveEvent({ expectedPctLow: 3, expectedPctHigh: 7 }),
      '2026-12-31T09:00:00.000Z',
      3
    )!,
  };
  const upgraded = upgradePendingRecordWindow(legacyPending);
  assert.equal(upgraded.upgraded, true);
  assert.equal(upgraded.record.timeframeSessions, 10);
  assert.equal(upgraded.record.horizon, '10 trading sessions');
  assert.equal(upgraded.record.upgradedFromSessions, 3);

  const legacySettled = {
    ...legacyPending,
    status: 'Evaluated' as const,
    outcome: 'Wrong Direction' as const,
  };
  const untouched = upgradePendingRecordWindow(legacySettled);
  assert.equal(untouched.upgraded, false);
  assert.equal(untouched.record.timeframeSessions, 3);
});

test('evaluateCatalystOutcome anchors on news issuedDate even when recordedAt is captured later', () => {
  const interarch = buildCatalystHistoryRecord(
    makeLiveEvent({
      symbol: 'INTERARCH',
      publishedAt: '2026-12-30T13:17:00.000Z', // 2026-12-30 IST
      currentPrice: 260.5,
      dayChangePct: -4.2,
      impactDirection: 'Negative',
      rawNewsDirection: 'Negative',
      expectedPctLow: -3,
      expectedPctHigh: -1,
      headline: 'Interarch tax demand notice',
    }),
    '2026-12-31T12:31:21.275Z', // captured on the NEXT day
    5
  )!;

  assert.equal(interarch.issuedDate, '2026-12-30');
  const bars: OhlcDailyBar[] = [
    { date: '2026-12-30', open: 294.95, high: 298.8, low: 274.4, close: 278.0 },
    { date: '2026-12-31', open: 282.0, high: 282.0, low: 256.0, close: 260.05 },
    { date: '2027-01-01', open: 259.25, high: 288.15, low: 257.5, close: 284.5 },
  ];

  const evaluated = evaluateCatalystOutcome(interarch, bars, '2027-01-01T10:40:00.000Z');
  assert.equal(evaluated.status, 'Evaluated');
  assert.equal(evaluated.outcome, 'Target Hit');
  assert.equal(evaluated.targetHitDate, '2026-12-31');
  assert.equal(evaluated.daysToHit, 1);
  assert.equal(evaluated.sessionsObserved, 2);
});

test('mergeCatalystHistoryRecords prefers Evaluated Target Hit and higher observed sessions', () => {
  const pending = buildCatalystHistoryRecord(makeLiveEvent(), '2026-12-31T09:00:00.000Z', 5)!;
  const hit = evaluateCatalystOutcome(
    pending,
    [{ date: '2027-01-01', open: 1002, high: 1035, low: 999, close: 1020 }],
    '2027-01-01T11:00:00.000Z'
  );
  const merged = mergeCatalystHistoryRecords([pending], [hit]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].status, 'Evaluated');
  assert.equal(merged[0].outcome, 'Target Hit');
});

test('mergeCatalystHistoryRecords sorts by news issuedAt descending even if older news was recorded later', () => {
  const olderCapturedLater = buildCatalystHistoryRecord(
    makeLiveEvent({
      symbol: 'SBIN',
      publishedAt: '2026-12-31T05:20:00.000Z',
      headline: 'SBIN older news captured late',
    }),
    '2027-01-01T10:11:56.000Z',
    5
  )!;
  const newerCapturedEarlier = buildCatalystHistoryRecord(
    makeLiveEvent({
      symbol: 'APLLTD',
      publishedAt: '2026-12-31T08:48:00.000Z',
      headline: 'APLLTD newer news captured earlier',
    }),
    '2026-12-31T12:31:21.000Z',
    5
  )!;
  const newest = buildCatalystHistoryRecord(
    makeLiveEvent({
      symbol: 'MOIL',
      publishedAt: '2027-01-01T05:29:00.000Z',
      headline: 'MOIL newest news',
    }),
    '2027-01-01T10:11:56.000Z',
    5
  )!;

  const merged = mergeCatalystHistoryRecords(
    [olderCapturedLater, newerCapturedEarlier],
    [newest]
  );
  assert.deepEqual(
    merged.map((r) => r.symbol),
    ['MOIL', 'APLLTD', 'SBIN']
  );
});

