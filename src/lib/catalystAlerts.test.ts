import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectNewCatalystAlerts,
  getCatalystAlertKey,
  isQualifyingVerificationStatus,
} from './catalystAlerts';
import type { NewsIntelligenceEvent, VerificationStatus } from '../types/market';

function makeEvent(overrides: Partial<NewsIntelligenceEvent> = {}): NewsIntelligenceEvent {
  return {
    id: 'live-aplltd-2026-12-31-0',
    publishedAt: '2026-12-31T08:48:00.000Z',
    firstDisclosureAt: '2026-12-31T08:48:00.000Z',
    lastUpdatedAt: '2026-12-31T08:50:00.000Z',
    symbol: 'APLLTD',
    bseCode: '533573',
    companyName: 'Alembic Pharmaceuticals Limited',
    sector: 'Pharma',
    industry: 'Regulatory',
    marketCapCategory: 'Large Cap',
    marketCapCr: 0,
    currentPrice: 1148,
    dayChangePct: 0.67,
    week52High: 1300,
    week52Low: 800,
    headline: 'Alembic Pharma Gets USFDA Final Approval for Teriparatide Injection',
    summary: 'USFDA final approval.',
    category: 'Regulatory',
    verificationStatus: 'Partially verified',
    requiresOfficialApproval: false,
    hasOfficialConfirmation: false,
    hasUnresolvedContradiction: false,
    dataStale: false,
    missingVerificationItems: [],
    impactDirection: 'Positive',
    impactScore: 45,
    volatilityAdjustedSeverity: 'Normal',
    expectedPctLow: 1,
    expectedPctHigh: 3,
    expectedPriceLow: null,
    expectedPriceHigh: null,
    realizedPctSinceAnnouncement: 0,
    remainingEstimatedPctLow: 1,
    remainingEstimatedPctHigh: 3,
    forecastStartPrice: 1148,
    expectedImpactDateStart: null,
    expectedImpactDateEnd: null,
    peakImpactWindow: null,
    nextCatalystDate: 'Next filing',
    forecastReviewDate: '2026-12-31T08:50:00.000Z',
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
    sources: [],
    verificationTimeline: [],
    predictionHistory: [],
    ...overrides,
  };
}

test('getCatalystAlertKey is deterministic and independent of array-index IDs', () => {
  const a = makeEvent({ id: 'live-aplltd-2026-12-31-0' });
  const b = makeEvent({ id: 'live-aplltd-2026-12-31-14', symbol: 'aplltd' });
  assert.equal(getCatalystAlertKey(a), getCatalystAlertKey(b));
});

test('isQualifyingVerificationStatus allows only Official, Independent, and Partial tiers', () => {
  const allowed: VerificationStatus[] = [
    'Officially confirmed',
    'Independently verified',
    'Partially verified',
  ];
  const blocked: VerificationStatus[] = [
    'Unverified rumour',
    'Disputed',
    'False or retracted',
    'Already disclosed',
    'Awaiting confirmation',
  ];
  for (const s of allowed) assert.equal(isQualifyingVerificationStatus(s), true, s);
  for (const s of blocked) assert.equal(isQualifyingVerificationStatus(s), false, s);
});

test('detectNewCatalystAlerts suppresses first-load baseline and deduplicates subsequent scans', () => {
  const ev1 = makeEvent({ symbol: 'APLLTD', headline: 'Alembic USFDA approval' });
  const ev2 = makeEvent({
    id: 'live-vedl-2026-12-31-1',
    symbol: 'VEDL',
    headline: 'Vedanta announces buyback offer',
    verificationStatus: 'Officially confirmed',
  });
  const rumour = makeEvent({
    id: 'live-xyz-2026-12-31-2',
    symbol: 'XYZ',
    headline: 'Unverified chatter',
    verificationStatus: 'Unverified rumour',
  });

  // First load: baseline seeding produces zero alerts
  const baseline = detectNewCatalystAlerts([ev1, rumour], [], true, '2026-12-31T09:00:00Z');
  assert.equal(baseline.newAlerts.length, 0);
  assert.equal(baseline.updatedSeenKeys.length, 1);

  // Subsequent scan: ev1 shifted index (should NOT re-alert), ev2 is new (SHOULD alert), rumour ignored
  const shiftedEv1 = { ...ev1, id: 'live-aplltd-2026-12-31-7' };
  const next = detectNewCatalystAlerts(
    [ev2, shiftedEv1, rumour],
    baseline.updatedSeenKeys,
    false,
    '2026-12-31T09:05:00Z'
  );
  assert.equal(next.newAlerts.length, 1);
  assert.equal(next.newAlerts[0].symbol, 'VEDL');
  assert.equal(next.newAlerts[0].verificationStatus, 'Officially confirmed');

  // Repeated scan: zero duplicates
  const repeat = detectNewCatalystAlerts(
    [ev2, shiftedEv1],
    next.updatedSeenKeys,
    false,
    '2026-12-31T09:10:00Z'
  );
  assert.equal(repeat.newAlerts.length, 0);
});

test('detectNewCatalystAlerts caps stored seen keys to maxSeen', () => {
  const existing = Array.from({ length: 5 }, (_, i) => `OLD${i}|2026-12-30|old-${i}`);
  const ev = makeEvent({ symbol: 'NEWCO', headline: 'Fresh official filing' });
  const res = detectNewCatalystAlerts([ev], existing, false, '2026-12-31T09:05:00Z', 4);
  assert.equal(res.updatedSeenKeys.length, 4);
  assert.equal(res.updatedSeenKeys[3], getCatalystAlertKey(ev));
  assert.equal(res.newAlerts.length, 1);
});
