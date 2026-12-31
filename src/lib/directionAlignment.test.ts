import assert from 'node:assert/strict';
import test from 'node:test';
import {
  alignExpectedPctBand,
  computeTrendStateFromCloses,
  evaluatePatternLiveAlignment,
  evaluatePriceTrendAlignment,
} from './directionAlignment.ts';

test('computeTrendStateFromCloses classifies Uptrend, Downtrend, and Unavailable accurately', () => {
  const up = Array.from({ length: 55 }, (_, i) => 100 + i * 2);
  const upTrend = computeTrendStateFromCloses(up);
  assert.equal(upTrend.trendState, 'Uptrend');
  assert.ok((upTrend.slope5dPct ?? 0) > 0);

  const down = Array.from({ length: 55 }, (_, i) => 300 - i * 2);
  const downTrend = computeTrendStateFromCloses(down);
  assert.equal(downTrend.trendState, 'Downtrend');
  assert.ok((downTrend.slope5dPct ?? 0) < 0);

  const short = computeTrendStateFromCloses([100, 102, 104]);
  assert.equal(short.trendState, 'Unavailable');
});

test('evaluatePriceTrendAlignment confirms aligned moves and overrides contradicting headlines to live price + trend', () => {
  const confirmedPos = evaluatePriceTrendAlignment({
    rawDirection: 'Positive',
    dayChangePct: 2.1,
    hasQuote: true,
    trendState: 'Uptrend',
    trendSlope5dPct: 4.2,
  });
  assert.equal(confirmedPos.effectiveDirection, 'Positive');
  assert.equal(confirmedPos.priceConfirmation, 'CONFIRMED');
  assert.equal(confirmedPos.alignmentStatus, 'CONFIRMED');
  assert.equal(confirmedPos.directionOverridden, false);

  const confirmedNeg = evaluatePriceTrendAlignment({
    rawDirection: 'Negative',
    dayChangePct: -3.2,
    hasQuote: true,
    trendState: 'Downtrend',
    trendSlope5dPct: -5.0,
  });
  assert.equal(confirmedNeg.effectiveDirection, 'Negative');
  assert.equal(confirmedNeg.priceConfirmation, 'CONFIRMED');
  assert.equal(confirmedNeg.alignmentStatus, 'CONFIRMED');
  assert.equal(confirmedNeg.directionOverridden, false);

  // IDEA case: Negative headline while market is UP + Uptrend -> strictly Positive (market-aligned)
  const negHeadlineRally = evaluatePriceTrendAlignment({
    rawDirection: 'Negative',
    dayChangePct: 2.21,
    hasQuote: true,
    trendState: 'Uptrend',
    trendSlope5dPct: 3.1,
  });
  assert.equal(negHeadlineRally.effectiveDirection, 'Positive');
  assert.equal(negHeadlineRally.priceConfirmation, 'CONFIRMED');
  assert.equal(negHeadlineRally.alignmentStatus, 'OVERRIDDEN');
  assert.equal(negHeadlineRally.directionOverridden, true);

  // Sell-the-news: Positive headline while market is DOWN + Downtrend -> strictly Negative
  const posHeadlineDrop = evaluatePriceTrendAlignment({
    rawDirection: 'Positive',
    dayChangePct: -2.4,
    hasQuote: true,
    trendState: 'Downtrend',
    trendSlope5dPct: -4.1,
  });
  assert.equal(posHeadlineDrop.effectiveDirection, 'Negative');
  assert.equal(posHeadlineDrop.priceConfirmation, 'CONFIRMED');
  assert.equal(posHeadlineDrop.alignmentStatus, 'OVERRIDDEN');
  assert.equal(posHeadlineDrop.directionOverridden, true);
});

test('evaluatePriceTrendAlignment holds Neutral on flat moves, missing quotes, or price-vs-trend conflicts', () => {
  const flat = evaluatePriceTrendAlignment({
    rawDirection: 'Positive',
    dayChangePct: 0.12,
    hasQuote: true,
    trendState: 'Uptrend',
  });
  assert.equal(flat.effectiveDirection, 'Neutral');
  assert.equal(flat.priceConfirmation, 'AWAITING');

  const noQuote = evaluatePriceTrendAlignment({
    rawDirection: 'Negative',
    dayChangePct: -2.0,
    hasQuote: false,
  });
  assert.equal(noQuote.effectiveDirection, 'Neutral');
  assert.equal(noQuote.priceConfirmation, 'UNAVAILABLE');

  const bounceInDowntrend = evaluatePriceTrendAlignment({
    rawDirection: 'Negative',
    dayChangePct: 1.5,
    hasQuote: true,
    trendState: 'Downtrend',
    trendSlope5dPct: -6.0,
  });
  assert.equal(bounceInDowntrend.effectiveDirection, 'Neutral');
  assert.equal(bounceInDowntrend.priceConfirmation, 'CONFLICT');

  const dipInUptrend = evaluatePriceTrendAlignment({
    rawDirection: 'Positive',
    dayChangePct: -1.2,
    hasQuote: true,
    trendState: 'Uptrend',
    trendSlope5dPct: 5.5,
  });
  assert.equal(dipInUptrend.effectiveDirection, 'Neutral');
  assert.equal(dipInUptrend.priceConfirmation, 'CONFLICT');
});

test('alignExpectedPctBand and evaluatePatternLiveAlignment maintain strict sign parity', () => {
  assert.deepEqual(alignExpectedPctBand('Positive', 1, 3), { low: 1, high: 3 });
  assert.deepEqual(alignExpectedPctBand('Negative', 1, 3), { low: -3, high: -1 });
  assert.deepEqual(alignExpectedPctBand('Neutral', 1, 3), { low: null, high: null });

  assert.equal(evaluatePatternLiveAlignment('BULLISH', -1.8, true, 'Sideways').status, 'COUNTER_PRICE');
  assert.equal(evaluatePatternLiveAlignment('BULLISH', 1.4, true, 'Uptrend').status, 'ALIGNED');
  assert.equal(evaluatePatternLiveAlignment('BEARISH', 2.2, true, 'Sideways').status, 'COUNTER_PRICE');
  assert.equal(evaluatePatternLiveAlignment('BEARISH', -2.0, true, 'Downtrend').status, 'ALIGNED');
});
