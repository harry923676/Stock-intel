import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateEMA,
  calculatePerformanceMetrics,
  calculateRSI,
  calculateSMA,
  canPublishForecast,
  classifyAbsoluteSeverity,
  classifyImpactScore,
  countIndependentSources,
  escapeCsvCell,
  formatDateDDMMMYYYY,
  formatNewsTimestampMeta,
  formatRelativeAge,
  getMarketSessionContext,
  validateScenarioProbabilities,
} from './quantEngine';
import type { SourceReference, StockPredictionRecord } from '../types/market';

const makeSource = (overrides: Partial<SourceReference> = {}): SourceReference => ({
  id: 's1',
  name: 'NSE India',
  tier: 1,
  title: 'Corporate Announcement',
  publishedAt: '2026-12-23T09:00:00Z',
  documentDate: '2026-12-23',
  url: 'https://www.nseindia.com',
  verifiedClaim: 'Order confirmed',
  lastCheckedAt: '2026-12-23T10:00:00Z',
  isOfficialConfirmation: true,
  ...overrides,
});

test('classifyAbsoluteSeverity follows Section 11 thresholds', () => {
  assert.equal(classifyAbsoluteSeverity(0.5), 'Minimal');
  assert.equal(classifyAbsoluteSeverity(-1.99), 'Minimal');
  assert.equal(classifyAbsoluteSeverity(2.0), 'Low');
  assert.equal(classifyAbsoluteSeverity(5.0), 'Moderate');
  assert.equal(classifyAbsoluteSeverity(10.0), 'High');
  assert.equal(classifyAbsoluteSeverity(15.0), 'Very High');
  assert.equal(classifyAbsoluteSeverity(25.0), 'Extreme');
});

test('classifyImpactScore maps -100..+100 bands accurately', () => {
  assert.equal(classifyImpactScore(-90), 'Extremely negative');
  assert.equal(classifyImpactScore(-70), 'Strongly negative');
  assert.equal(classifyImpactScore(-50), 'Negative');
  assert.equal(classifyImpactScore(-30), 'Moderately negative');
  assert.equal(classifyImpactScore(0), 'Neutral or limited');
  assert.equal(classifyImpactScore(25), 'Moderately positive');
  assert.equal(classifyImpactScore(50), 'Positive');
  assert.equal(classifyImpactScore(70), 'Strongly positive');
  assert.equal(classifyImpactScore(95), 'Extremely positive');
});

test('countIndependentSources deduplicates syndicated copies of the same wire agency', () => {
  const sources: SourceReference[] = [
    makeSource({ id: 'a', name: 'ET Markets', tier: 2, wireAgency: 'PTI', isOfficialConfirmation: false }),
    makeSource({ id: 'b', name: 'Mint', tier: 2, wireAgency: 'PTI', isOfficialConfirmation: false }),
    makeSource({ id: 'c', name: 'X Rumour', tier: 4, isOfficialConfirmation: false }),
  ];
  const res = countIndependentSources(sources);
  assert.equal(res.total, 3);
  assert.equal(res.independentReliable, 1);
  assert.equal(res.hasOfficialTier1, false);
});

test('canPublishForecast withholds unverified rumours and unresolved contradictions', () => {
  const withheldRumour = canPublishForecast({
    verificationStatus: 'Unverified rumour',
    requiresOfficialApproval: true,
    hasOfficialConfirmation: false,
    hasUnresolvedContradiction: false,
    dataStale: false,
    sources: [makeSource({ tier: 4, isOfficialConfirmation: false })],
  });
  assert.equal(withheldRumour.allowed, false);
  assert.match(withheldRumour.reason ?? '', /withheld/i);
  assert.ok(withheldRumour.missing.length >= 2);

  const allowedOfficial = canPublishForecast({
    verificationStatus: 'Officially confirmed',
    requiresOfficialApproval: true,
    hasOfficialConfirmation: true,
    hasUnresolvedContradiction: false,
    dataStale: false,
    sources: [makeSource()],
  });
  assert.equal(allowedOfficial.allowed, true);
  assert.equal(allowedOfficial.missing.length, 0);
});

test('validateScenarioProbabilities checks 100% sum constraint', () => {
  assert.equal(
    validateScenarioProbabilities([
      { label: 'Bull', priceLow: 105, priceHigh: 110, returnPctLow: 5, returnPctHigh: 10, probability: 25, timeframe: '5D', factors: [], requiredConditions: [] },
      { label: 'Base', priceLow: 101, priceHigh: 105, returnPctLow: 1, returnPctHigh: 5, probability: 55, timeframe: '5D', factors: [], requiredConditions: [] },
      { label: 'Bear', priceLow: 95, priceHigh: 100, returnPctLow: -5, returnPctHigh: 0, probability: 20, timeframe: '5D', factors: [], requiredConditions: [] },
    ]).valid,
    true
  );
  assert.equal(
    validateScenarioProbabilities([
      { label: 'Bull', priceLow: 105, priceHigh: 110, returnPctLow: 5, returnPctHigh: 10, probability: 40, timeframe: '5D', factors: [], requiredConditions: [] },
      { label: 'Base', priceLow: 101, priceHigh: 105, returnPctLow: 1, returnPctHigh: 5, probability: 50, timeframe: '5D', factors: [], requiredConditions: [] },
      { label: 'Bear', priceLow: 95, priceHigh: 100, returnPctLow: -5, returnPctHigh: 0, probability: 20, timeframe: '5D', factors: [], requiredConditions: [] },
    ]).valid,
    false
  );
});

test('technical indicators SMA, EMA, and RSI compute deterministic values', () => {
  const sma = calculateSMA([10, 20, 30, 40, 50], 3);
  assert.deepEqual(sma, [null, null, 20, 30, 40]);

  const ema = calculateEMA([10, 20, 30, 40, 50], 3);
  assert.equal(ema[0], null);
  assert.equal(ema[1], null);
  assert.equal(ema[2], 20);
  assert.equal(ema[3], 30);
  assert.equal(ema[4], 40);

  const rising = Array.from({ length: 20 }, (_, i) => 100 + i * 2);
  const rsi = calculateRSI(rising, 14);
  assert.equal(rsi[rsi.length - 1], 100);
});

test('calculatePerformanceMetrics computes accuracy, MAE, RMSE, Brier, and withheld rate', () => {
  const records: StockPredictionRecord[] = [
    {
      id: '1',
      eventTitle: 'E1',
      symbol: 'TCS',
      companyName: 'TCS',
      sector: 'IT',
      category: 'Order Win',
      issuedAt: '2026-11-01T10:00:00Z',
      forecastPrice: 4000,
      horizon: '4 to 7 trading sessions',
      predictedDirection: 'Positive',
      predictedPctLow: 2,
      predictedPctHigh: 6,
      predictedPriceLow: 4080,
      predictedPriceHigh: 4240,
      confidence: 'High',
      predictedUpProb: 0.75,
      modelVersion: 'Quant-v1',
      status: 'Evaluated',
      actualPct: 4,
      outcome: 'Accurate',
    },
    {
      id: '2',
      eventTitle: 'E2',
      symbol: 'INFY',
      companyName: 'Infosys',
      sector: 'IT',
      category: 'Results',
      issuedAt: '2026-11-05T10:00:00Z',
      forecastPrice: 1800,
      horizon: '4 to 7 trading sessions',
      predictedDirection: 'Positive',
      predictedPctLow: 1,
      predictedPctHigh: 5,
      predictedPriceLow: 1818,
      predictedPriceHigh: 1890,
      confidence: 'Moderate',
      predictedUpProb: 0.6,
      modelVersion: 'Quant-v1',
      status: 'Evaluated',
      actualPct: -3,
      outcome: 'Missed',
    },
    {
      id: '3',
      eventTitle: 'E3',
      symbol: 'XYZ',
      companyName: 'XYZ',
      sector: 'Telecom',
      category: 'Rumour',
      issuedAt: '2026-11-10T10:00:00Z',
      forecastPrice: 100,
      horizon: 'Immediate',
      predictedDirection: 'Neutral',
      predictedPctLow: null,
      predictedPctHigh: null,
      predictedPriceLow: null,
      predictedPriceHigh: null,
      confidence: 'Insufficient evidence',
      predictedUpProb: null,
      modelVersion: 'Quant-v1',
      status: 'Withheld',
      outcome: 'Withheld',
    },
  ];

  const stats = calculatePerformanceMetrics(records);
  assert.equal(stats.totalPublished, 3);
  assert.equal(stats.evaluatedCount, 2);
  assert.equal(stats.withheldCount, 1);
  assert.equal(stats.withheldRatePct, 33.3);
  assert.equal(stats.directionalAccuracyPct, 50);
  assert.equal(stats.maePct, 3);
  assert.equal(stats.rmsePct, 4.24);
  assert.equal(stats.intervalCoveragePct, 50);
  assert.equal(stats.brierScore, 0.211);
});

test('formatDateDDMMMYYYY formats IST properly and escapeCsvCell guards formulas', () => {
  // 2026-12-23T20:00:00Z is 2026-12-24 01:30 IST
  assert.equal(formatDateDDMMMYYYY('2026-12-23T20:00:00Z', 'IST'), '24-Dec-2026');
  assert.equal(formatDateDDMMMYYYY('2026-12-23T20:00:00Z', 'UTC'), '23-Dec-2026');
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
  assert.equal(escapeCsvCell('Hello "World"'), `"Hello ""World"""`);
});

test('getMarketSessionContext enforces IST NSE/BSE hours independent of display timezone', () => {
  // Wednesday 2026-12-30 IST boundaries
  // 09:14 IST = 03:44 UTC -> Pre-market
  assert.equal(getMarketSessionContext('2026-12-30T03:44:00Z'), 'Pre-market');
  // 09:15 IST = 03:45 UTC -> Market Hours
  assert.equal(getMarketSessionContext('2026-12-30T03:45:00Z'), 'Market Hours');
  // 15:30 IST = 10:00 UTC -> Market Hours (inclusive)
  assert.equal(getMarketSessionContext('2026-12-30T10:00:00Z'), 'Market Hours');
  // 15:31 IST = 10:01 UTC -> Post-market
  assert.equal(getMarketSessionContext('2026-12-30T10:01:00Z'), 'Post-market');
  // Saturday 2026-12-26 11:00 IST = 05:30 UTC -> Weekend
  assert.equal(getMarketSessionContext('2026-12-26T05:30:00Z'), 'Weekend');
  // Session label stays Market Hours even when formatted in UTC or EST
  const utcMeta = formatNewsTimestampMeta(
    '2026-12-30T05:00:00Z',
    'UTC',
    Date.parse('2026-12-30T06:00:00Z')
  );
  assert.equal(utcMeta.session, 'Market Hours');
  assert.equal(utcMeta.exact, '30-Dec-2026 05:00 UTC');
  assert.equal(utcMeta.isFresh, true);
});

test('formatRelativeAge and formatNewsTimestampMeta handle rounding, Fresh cutoff, and invalid dates', () => {
  const baseIso = '2026-12-31T08:00:00Z';
  const baseMs = Date.parse(baseIso);
  assert.equal(formatRelativeAge(baseIso, baseMs + 30_000), 'Just now');
  assert.equal(formatRelativeAge(baseIso, baseMs + 14 * 60_000), '14m ago');
  assert.equal(formatRelativeAge(baseIso, baseMs + 120 * 60_000), '2h ago');
  assert.equal(formatRelativeAge(baseIso, baseMs + 36 * 60 * 60_000), '1d ago');

  // Fresh cutoff is inclusive at 120m and false at 121m
  assert.equal(formatNewsTimestampMeta(baseIso, 'IST', baseMs + 120 * 60_000).isFresh, true);
  assert.equal(formatNewsTimestampMeta(baseIso, 'IST', baseMs + 121 * 60_000).isFresh, false);

  // Invalid / null date fallback
  const bad = formatNewsTimestampMeta('not-a-date', 'IST', baseMs);
  assert.equal(bad.valid, false);
  assert.equal(bad.exact, 'Unavailable');
  assert.equal(bad.session, null);
});
