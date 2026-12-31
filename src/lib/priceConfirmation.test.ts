import test from 'node:test';
import assert from 'node:assert/strict';
import { applyQuotesToEvents, evaluatePriceConfirmation } from './quoteResolver.ts';
import type { NewsIntelligenceEvent } from '../types/market.ts';

function makeEvent(symbol: string, rawDirection: 'Positive' | 'Negative' | 'Neutral' | 'Mixed'): NewsIntelligenceEvent {
  return {
    id: `ev-${symbol}`,
    publishedAt: '2026-12-31T04:00:00Z',
    firstDisclosureAt: '2026-12-31T04:00:00Z',
    lastUpdatedAt: '2026-12-31T04:00:00Z',
    symbol,
    bseCode: '500001',
    companyName: symbol,
    sector: 'IT',
    industry: 'Services',
    marketCapCategory: 'Large Cap',
    marketCapCr: 100000,
    currentPrice: 100,
    dayChangePct: 0,
    week52High: 120,
    week52Low: 80,
    headline: `${symbol} sample disclosure`,
    summary: 'Test',
    category: 'Order Win',
    verificationStatus: 'Officially confirmed',
    requiresOfficialApproval: false,
    hasOfficialConfirmation: true,
    hasUnresolvedContradiction: false,
    dataStale: false,
    missingVerificationItems: [],
    impactDirection: rawDirection,
    rawNewsDirection: rawDirection,
    impactScore: rawDirection === 'Positive' ? 60 : rawDirection === 'Negative' ? -60 : 0,
    volatilityAdjustedSeverity: 'Elevated',
    expectedPctLow: rawDirection === 'Positive' ? 1 : -4,
    expectedPctHigh: rawDirection === 'Positive' ? 4 : -1,
    expectedPriceLow: 96,
    expectedPriceHigh: 104,
    realizedPctSinceAnnouncement: 0,
    remainingEstimatedPctLow: 1,
    remainingEstimatedPctHigh: 4,
    forecastStartPrice: 100,
    expectedImpactDateStart: null,
    expectedImpactDateEnd: null,
    peakImpactWindow: null,
    nextCatalystDate: '',
    forecastReviewDate: '',
    horizon: '1 to 3 trading sessions',
    upProbability: null,
    downProbability: null,
    neutralProbability: null,
    confidence: 'High',
    technicalOutlook: 'Neutral',
    fundamentalOutlook: 'Stable',
    pricedInStatus: 'Partially anticipated',
    pricedInExplanation: '',
    causeEffectChain: [],
    financialImpactNotes: [],
    businessModel: '',
    valuationLabel: 'Fairly valued',
    valuationMethodology: '',
    ratios: { pe: 0, forwardPe: null, pb: 0, evEbitda: 0, roe: 0, roce: 0, debtToEquity: 0, interestCoverage: 0, currentRatio: 0, dividendYield: 0 },
    annualFinancials: [],
    quarterlyFinancials: [],
    shareholding: { promoter: 0, promoterPledge: 0, fii: 0, dii: 0, mutualFunds: 0, public: 0, fiiChangeQoQ: 0, diiChangeQoQ: 0 },
    peers: [],
    technicals: {
      ema9: 0, ema20: 0, ema50: 0, ema200: 0, sma20: 0, sma50: 0, sma200: 0,
      rsi14: 50, macd: 0, macdSignal: 0, adx14: 0, supertrend: 'Bullish',
      atr14: 0, bollingerUpper: 0, bollingerLower: 0, vwap: 0, deliveryPct: 0,
      relativeVolume: 1, immediateSupport: 0, majorSupport: 0, immediateResistance: 0, majorResistance: 0,
      pcr: 1, oiBuildup: 'Neutral', impliedVolatilityPct: 0, classification: 'Neutral', summary: '',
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
      sourceReliability: 90, verificationQuality: 90, financialDataCompleteness: 50,
      fundamentalStrength: 50, technicalStrength: 50, historicalAdequacy: 50, modelReliability: 60, forecastUncertainty: 40,
    },
    sources: [],
    verificationTimeline: [],
    predictionHistory: [],
  };
}

test('Price confirmation confirms aligned Positive and Negative moves', () => {
  const pos = evaluatePriceConfirmation('Positive', 1.85, true);
  assert.equal(pos.priceConfirmation, 'CONFIRMED');
  assert.equal(pos.effectiveDirection, 'Positive');

  const neg = evaluatePriceConfirmation('Negative', -2.1, true);
  assert.equal(neg.priceConfirmation, 'CONFIRMED');
  assert.equal(neg.effectiveDirection, 'Negative');
});

test('Price confirmation aligns contradicting headlines strictly to live price', () => {
  const sellTheNews = evaluatePriceConfirmation('Positive', -1.45, true);
  assert.equal(sellTheNews.priceConfirmation, 'CONFIRMED');
  assert.equal(sellTheNews.alignmentStatus, 'OVERRIDDEN');
  assert.equal(sellTheNews.effectiveDirection, 'Negative');
  assert.equal(sellTheNews.pricedInOverride, 'Possibly fully priced in');

  const shortCover = evaluatePriceConfirmation('Negative', 2.3, true);
  assert.equal(shortCover.priceConfirmation, 'CONFIRMED');
  assert.equal(shortCover.alignmentStatus, 'OVERRIDDEN');
  assert.equal(shortCover.effectiveDirection, 'Positive');
  assert.equal(shortCover.pricedInOverride, 'Possible market overreaction');
});

test('Price confirmation holds flat moves and missing quotes strictly at Neutral', () => {
  const flat = evaluatePriceConfirmation('Positive', 0.1, true);
  assert.equal(flat.priceConfirmation, 'AWAITING');
  assert.equal(flat.effectiveDirection, 'Neutral');

  const noQuote = evaluatePriceConfirmation('Negative', 0, false);
  assert.equal(noQuote.priceConfirmation, 'UNAVAILABLE');
  assert.equal(noQuote.effectiveDirection, 'Neutral');
});

test('applyQuotesToEvents aligns conflicting stocks strictly to live price without mutating raw direction', () => {
  const events = [makeEvent('POS_DOWN', 'Positive'), makeEvent('NEG_UP', 'Negative'), makeEvent('POS_UP', 'Positive')];
  const out = applyQuotesToEvents(events, {
    POS_DOWN: { symbol: 'POS_DOWN', resolvedSymbol: 'POS_DOWN', price: 98, changePct: -2.0, source: 'market' },
    NEG_UP: { symbol: 'NEG_UP', resolvedSymbol: 'NEG_UP', price: 103, changePct: 3.0, source: 'market' },
    POS_UP: { symbol: 'POS_UP', resolvedSymbol: 'POS_UP', price: 102, changePct: 2.0, source: 'market' },
  });

  assert.equal(out[0].rawNewsDirection, 'Positive');
  assert.equal(out[0].impactDirection, 'Negative');
  assert.equal(out[0].priceConfirmation, 'CONFIRMED');
  assert.equal(out[0].alignmentStatus, 'OVERRIDDEN');

  assert.equal(out[1].rawNewsDirection, 'Negative');
  assert.equal(out[1].impactDirection, 'Positive');
  assert.equal(out[1].priceConfirmation, 'CONFIRMED');
  assert.equal(out[1].alignmentStatus, 'OVERRIDDEN');

  assert.equal(out[2].rawNewsDirection, 'Positive');
  assert.equal(out[2].impactDirection, 'Positive');
  assert.equal(out[2].priceConfirmation, 'CONFIRMED');

  // Verify immutability of input
  assert.equal(events[0].impactDirection, 'Positive');
});
