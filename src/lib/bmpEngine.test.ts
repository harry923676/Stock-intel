import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustPriceForCorporateAction,
  buildEvidenceFingerprint,
  calculateMultiFactorScore,
  calcCommodityFxImpact,
  calcDailyReturnPct,
  calcDebtDefaultImpact,
  calcDilutionImpact,
  calcEarningsSurprise,
  calcIntradayDownsidePct,
  calcIntradayUpsidePct,
  calcOrderMateriality,
  calcPenaltyLegalImpact,
  calcRemainingMoveToTarget,
  classifyConfirmationStatus,
  classifyInstrumentBucket,
  deduplicateByIsin,
  deduplicateEvidenceItems,
  DEFAULT_BMP_SETTINGS,
  escapeCsvCell,
  estimateBigMoveLikelihood,
  evaluateBankNbfcFramework,
  evaluateLiquidityFilter,
  evaluateUniformFundamentalRule,
  isEligibleBeforeCutoff,
  MODE_DEFAULT_PRESETS,
} from './bmpCore.ts';
import { analyzeTechnicalSnapshot, calcEmaSeries, calcRsi14 } from './bmpTechnical.ts';
import {
  BMP_IST_SCHEDULE,
  classifyMissedOpportunity,
  computeBacktestMetrics,
  computeEventSimilarity,
  evaluatePredictionOutcome,
  getIstClockSnapshot,
  REGRESSION_RESEARCH_CASES,
} from './bmpAnalytics.ts';
import type { BmpEvidenceItem, BmpImmutablePrediction } from '../types/bmp.ts';

// ---------------------------------------------------------------------------
// 17 Mandatory QA Scenarios (Section 29)
// ---------------------------------------------------------------------------

test('QA-1: Unverified rumour produces SKIP verdict & eligibility override', () => {
  const rule = evaluateUniformFundamentalRule({
    sourceVerified: false,
    hasOfficialOrLevel2Corroboration: false,
    publishedWithinWindow: true,
    alreadyDisclosedOrPricedIn: false,
    bearEpsImpactPct: 12,
    baseEpsImpactPct: 15,
    bullEpsImpactPct: 20,
    minAbsEpsThresholdPct: 3,
    isOneOffOnly: false,
    cashFlowConsistent: true,
    hasBalanceSheetRedFlag: false,
    governanceClean: true,
    priceMoveMatchesDirection: null,
  });
  assert.equal(rule.verdict, 'SKIP');

  const score = calculateMultiFactorScore({
    direction: 'UP',
    fundamentalPts: 25,
    eventMaterialityPts: 15,
    verificationPts: 0,
    surpriseNoveltyPts: 10,
    earningsQualityPts: 10,
    technicalPts: 10,
    liquidityPts: 5,
    historicalSimilarityPts: 5,
    sectorMarketPts: 5,
    eligibilityFailed: true,
    eligibilityReason: 'Unverified rumour',
    settings: DEFAULT_BMP_SETTINGS,
  });
  assert.equal(score.directionalScore, 0);
  assert.equal(score.eligibilityOverride, true);
});

test('QA-2: Confirmed positive high-materiality order yields UP verdict', () => {
  const mat = calcOrderMateriality({
    orderValueCr: 600,
    ttmRevenueCr: 1000,
    marketCapCr: 2500,
    executionYears: 1.5,
    expectedMarginPct: 15,
    currentPatCr: 100,
    orderBookCr: 1200,
  });
  assert.ok((mat.estimatedEpsImpactPct ?? 0) > 10);

  const rule = evaluateUniformFundamentalRule({
    sourceVerified: true,
    hasOfficialOrLevel2Corroboration: true,
    publishedWithinWindow: true,
    alreadyDisclosedOrPricedIn: false,
    bearEpsImpactPct: 6,
    baseEpsImpactPct: 10,
    bullEpsImpactPct: 14,
    minAbsEpsThresholdPct: 3,
    isOneOffOnly: false,
    cashFlowConsistent: true,
    hasBalanceSheetRedFlag: false,
    governanceClean: true,
    priceMoveMatchesDirection: null,
    marketAlreadyAbsorbedPct: 1.2,
  });
  assert.equal(rule.verdict, 'UP');
  assert.equal(rule.conservativeEpsImpactPct, 6);
});

test('QA-3: Confirmed severe negative legal/penalty yields DOWN verdict', () => {
  const pen = calcPenaltyLegalImpact({
    penaltyCr: 90,
    annualPatCr: 200,
    netWorthCr: 800,
    marketCapCr: 2500,
    cashCr: 70,
    affectedRevenueCr: 300,
    totalRevenueCr: 1000,
  });
  assert.equal(pen.pctOfPat, 45);
  assert.ok((pen.pctOfCash ?? 0) > 100);

  const rule = evaluateUniformFundamentalRule({
    sourceVerified: true,
    hasOfficialOrLevel2Corroboration: true,
    publishedWithinWindow: true,
    alreadyDisclosedOrPricedIn: false,
    bearEpsImpactPct: -25,
    baseEpsImpactPct: -18,
    bullEpsImpactPct: -10,
    minAbsEpsThresholdPct: 3,
    isOneOffOnly: false,
    cashFlowConsistent: true,
    hasBalanceSheetRedFlag: false,
    governanceClean: true,
    priceMoveMatchesDirection: null,
    marketAlreadyAbsorbedPct: -1.5,
  });
  assert.equal(rule.verdict, 'DOWN');
  assert.equal(rule.conservativeEpsImpactPct, -10);
});

test('QA-4: Mixed EPS range crossing zero yields WATCH verdict', () => {
  const rule = evaluateUniformFundamentalRule({
    sourceVerified: true,
    hasOfficialOrLevel2Corroboration: true,
    publishedWithinWindow: true,
    alreadyDisclosedOrPricedIn: false,
    bearEpsImpactPct: -4,
    baseEpsImpactPct: 2,
    bullEpsImpactPct: 9,
    minAbsEpsThresholdPct: 3,
    isOneOffOnly: false,
    cashFlowConsistent: true,
    hasBalanceSheetRedFlag: false,
    governanceClean: true,
    priceMoveMatchesDirection: null,
  });
  assert.equal(rule.verdict, 'WATCH');
  assert.equal(rule.conservativeEpsImpactPct, 0);
});

test('QA-5: Previously disclosed / already priced-in event yields SKIP', () => {
  const rule = evaluateUniformFundamentalRule({
    sourceVerified: true,
    hasOfficialOrLevel2Corroboration: true,
    publishedWithinWindow: true,
    alreadyDisclosedOrPricedIn: true,
    bearEpsImpactPct: 8,
    baseEpsImpactPct: 12,
    bullEpsImpactPct: 16,
    minAbsEpsThresholdPct: 3,
    isOneOffOnly: false,
    cashFlowConsistent: true,
    hasBalanceSheetRedFlag: false,
    governanceClean: true,
    priceMoveMatchesDirection: null,
  });
  assert.equal(rule.verdict, 'SKIP');
});

test('QA-6: Low-liquidity / penny stock fails liquidity filter', () => {
  const liq = evaluateLiquidityFilter({
    sharePrice: 12.5,
    tradingHistorySessions: 120,
    activeSessionsLast20: 14,
    medianDailyTurnoverCr: 0.9,
    bidAskSpreadPct: 1.4,
    priceBandPct: 20,
    settings: DEFAULT_BMP_SETTINGS,
  });
  assert.equal(liq.status, 'FAIL');
  assert.ok(liq.failureReasons.length >= 4);
});

test('QA-7: Exact 5% and 10% price bands fail strict >10% target check', () => {
  for (const band of [5, 10]) {
    const liq = evaluateLiquidityFilter({
      sharePrice: 150,
      tradingHistorySessions: 100,
      activeSessionsLast20: 20,
      medianDailyTurnoverCr: 30,
      bidAskSpreadPct: 0.1,
      priceBandPct: band,
      settings: DEFAULT_BMP_SETTINGS,
    });
    assert.equal(liq.status, 'FAIL');
  }
  const pass20 = evaluateLiquidityFilter({
    sharePrice: 150,
    tradingHistorySessions: 100,
    activeSessionsLast20: 20,
    medianDailyTurnoverCr: 30,
    bidAskSpreadPct: 0.1,
    priceBandPct: 20,
    settings: DEFAULT_BMP_SETTINGS,
  });
  assert.equal(pass20.status, 'PASS');
});

test('QA-8: Missing fields yield INSUFFICIENT_DATA rather than substituting 0', () => {
  const liq = evaluateLiquidityFilter({
    sharePrice: 200,
    tradingHistorySessions: 120,
    activeSessionsLast20: null,
    medianDailyTurnoverCr: 25,
    bidAskSpreadPct: null,
    priceBandPct: null,
    settings: DEFAULT_BMP_SETTINGS,
  });
  assert.equal(liq.status, 'INSUFFICIENT_DATA');
  assert.deepEqual(liq.missingFields.sort(), ['activeSessionsLast20', 'bidAskSpreadPct', 'priceBandPct']);
});

test('QA-9: Corporate action adjustments (Split, Bonus, Rights, Demerger, Dividend)', () => {
  assert.equal(adjustPriceForCorporateAction(500, { type: 'SPLIT', ratioNumerator: 5, ratioDenominator: 1, description: '1:5 split' }).adjustedClose, 100);
  assert.equal(adjustPriceForCorporateAction(200, { type: 'BONUS', ratioNumerator: 1, ratioDenominator: 1, description: '1:1 bonus' }).adjustedClose, 100);
  assert.equal(adjustPriceForCorporateAction(100, { type: 'RIGHTS', ratioNumerator: 1, ratioDenominator: 1, rightsIssuePrice: 50, description: '1:1 rights' }).adjustedClose, 75);
  assert.equal(adjustPriceForCorporateAction(400, { type: 'DEMERGER', demergerFactor: 0.75, description: 'Demerger' }).adjustedClose, 300);
  assert.equal(adjustPriceForCorporateAction(250, { type: 'DIVIDEND', cashAmountPerShare: 25, description: 'Special dividend' }).adjustedClose, 225);

  const bucket = classifyInstrumentBucket({
    segment: 'MAINBOARD',
    rawAbsChangePct: 48,
    settings: DEFAULT_BMP_SETTINGS,
  });
  assert.equal(bucket.bucket, 'CORPORATE_ACTION_REVIEW');
});

test('QA-10: SME & Newly Listed (<20 sessions) separated from strict Mainboard', () => {
  const sme = classifyInstrumentBucket({
    segment: 'SME',
    currentPrice: 120,
    medianDailyTurnoverCr: 20,
    settings: MODE_DEFAULT_PRESETS.STRICT,
  });
  assert.equal(sme.bucket, 'SME');

  const ipo = classifyInstrumentBucket({
    segment: 'MAINBOARD',
    tradingHistorySessions: 8,
    currentPrice: 400,
    medianDailyTurnoverCr: 50,
    settings: DEFAULT_BMP_SETTINGS,
  });
  assert.equal(ipo.bucket, 'NEWLY_LISTED');
});

test('QA-11: Already moved >=10% or opening gap >=10% excluded from advance alerts', () => {
  const moved = classifyConfirmationStatus({
    currentMovementPct: 11.4,
    openingGapPct: 2,
    liquidityStatus: 'PASS',
  });
  assert.equal(moved.status, 'TARGET_ALREADY_REACHED');
  assert.equal(moved.achievableBeforeOpen, false);

  const gapped = classifyConfirmationStatus({
    currentMovementPct: 10.5,
    openingGapPct: 10.2,
    liquidityStatus: 'PASS',
  });
  assert.equal(gapped.status, 'TARGET_ALREADY_REACHED');
  assert.equal(gapped.achievableBeforeOpen, false);

  const preMove = classifyConfirmationStatus({
    currentMovementPct: 1.1,
    openingGapPct: 0.4,
    liquidityStatus: 'PASS',
  });
  assert.equal(preMove.status, 'PRE_MOVE');
  assert.equal(preMove.achievableBeforeOpen, true);
});

test('QA-12: Pre-market cutoff rejects intraday disclosures', () => {
  assert.equal(isEligibleBeforeCutoff('2026-12-30T08:15:00+05:30', '2026-12-30T08:45:00+05:30'), true);
  assert.equal(isEligibleBeforeCutoff('2026-12-30T09:10:00+05:30', '2026-12-30T08:45:00+05:30'), false);
});

test('QA-13: Deduplication keeps official filing over media copy and dedupes ISIN', () => {
  const base: BmpEvidenceItem = {
    id: '1',
    companyName: 'Test Co',
    symbol: 'TESTCO',
    sourceName: 'Wire Media',
    originalUrl: 'https://example.com/news',
    title: 'Test Co wins major Rs 500 Cr railway order',
    category: 'B_ORDER_CONTRACT',
    publishedAt: '2026-12-30T08:05:00+05:30',
    firstObservedAt: '2026-12-30T08:05:00+05:30',
    lastUpdatedAt: '2026-12-30T08:05:00+05:30',
    retrievedAt: '2026-12-30T08:06:00+05:30',
    sourcePriority: 2,
    verificationStatus: 'INDEPENDENTLY_VERIFIED',
    extractedNumbers: {},
    evidenceExcerpt: 'Media copy',
    fingerprint: buildEvidenceFingerprint({
      symbol: 'TESTCO',
      category: 'B_ORDER_CONTRACT',
      title: 'Test Co wins major Rs 500 Cr railway order',
      publishedAt: '2026-12-30T08:05:00+05:30',
    }),
    aiExtractionConfidence: null,
    contradictoryEvidence: [],
    previouslyDisclosed: false,
    direction: 'Positive',
    confirmed: true,
    genuinelyNew: true,
    expectedness: 'Unexpected',
    materialityNote: 'High',
    risksAndCounterarguments: [],
  };
  const official: BmpEvidenceItem = { ...base, id: '2', sourceName: 'NSE Filing', sourcePriority: 1, verificationStatus: 'OFFICIALLY_CONFIRMED' };
  const deduped = deduplicateEvidenceItems([base, official]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].sourcePriority, 1);

  const cross = deduplicateByIsin([
    { isin: 'INE123A01010', symbol: 'TESTCO', exchange: 'BSE', turnoverCr: 10 },
    { isin: 'INE123A01010', symbol: 'TESTCO', exchange: 'NSE+BSE', turnoverCr: 55 },
  ]);
  assert.equal(cross.length, 1);
  assert.equal(cross[0].turnoverCr, 55);
});

test('QA-14: Historical similarity reports Insufficient historical evidence for n < 5', () => {
  const low = computeEventSimilarity([4.5, 11.2, -1.2]);
  assert.equal(low.status, 'INSUFFICIENT_HISTORICAL_EVIDENCE');
  assert.equal(low.message, 'Insufficient historical evidence');

  const ok = computeEventSimilarity([12, 11, 14, -2, 6, 10.5]);
  assert.equal(ok.status, 'OK');
  assert.ok(ok.bullishHitRatePct !== null && ok.bullishHitRatePct > 60);
});

test('QA-15: Exact unrounded return math & remaining move to ±10%', () => {
  assert.ok(Math.abs((calcDailyReturnPct(110, 100) ?? 0) - 10) < 1e-9);
  assert.ok(Math.abs((calcIntradayUpsidePct(112, 100) ?? 0) - 12) < 1e-9);
  assert.ok(Math.abs((calcIntradayDownsidePct(89, 100) ?? 0) + 11) < 1e-9);
  const rem = calcRemainingMoveToTarget(105, 100, 10);
  // Target 110 from 105 => +4.7619%; Bear target 90 from 105 => -14.2857%
  assert.ok(Math.abs(rem.remainingToPlusTargetPct - ((110 - 105) / 105) * 100) < 1e-9);
  assert.ok(Math.abs(rem.remainingToMinusTargetPct - ((90 - 105) / 105) * 100) < 1e-9);
});

test('QA-16: Immutable outcome evaluation & backtest math + missed classifier', () => {
  const pred: BmpImmutablePrediction = {
    predictionId: 'p1',
    scanId: 's1',
    symbol: 'TESTCO',
    companyName: 'Test Co',
    exchange: 'NSE',
    mode: 'BALANCED',
    target: 'TARGET_A_BULLISH_CLOSE',
    predictionTimestamp: '2026-12-30T03:00:00Z',
    informationCutoff: '08:45 IST',
    targetSession: '2026-12-30',
    previousAdjustedClose: 100,
    predictedDirection: 'UP',
    eventCategory: 'B_ORDER_CONTRACT',
    eventId: null,
    eventTitle: 'Order win',
    researchScore: 82,
    probPlus10Pct: null,
    probMinus10Pct: null,
    estimatedReturnRange: '+6% to +12%',
    expectedEpsImpactPct: 7,
    sourceReferences: [],
    modelVersion: '0.1',
    ruleVersion: '1.0',
    eligibilityStatus: 'ELIGIBLE',
    rejectionReasons: [],
    settingsSnapshot: DEFAULT_BMP_SETTINGS,
    dataKind: 'EOD_EXCHANGE',
  };
  const out = evaluatePredictionOutcome(pred, { openPrice: 102, dayHigh: 112, dayLow: 101, closePrice: 110.5 });
  assert.equal(out.targetTouched, true);
  assert.equal(out.closingTargetAchieved, true);
  assert.equal(out.movedBeforeExecutableEntry, false);
  assert.equal(pred.previousAdjustedClose, 100); // Original untouched

  const btLow = computeBacktestMetrics({ mode: 'BALANCED', strategy: 'Test', predictions: [pred], outcomes: [out] });
  assert.equal(btLow.status, 'INSUFFICIENT_DATA');

  const missedCorp = classifyMissedOpportunity({ dailyReturnPct: 35, turnoverCr: 20, minTurnoverCr: 5, isSme: false, hasCorporateActionAdjustment: false });
  assert.equal(missedCorp.rootCause, 'CORPORATE_ACTION_ADJUSTMENT');
  const missedLiq = classifyMissedOpportunity({ dailyReturnPct: 14, turnoverCr: 1.2, minTurnoverCr: 5, isSme: false, hasCorporateActionAdjustment: false });
  assert.equal(missedLiq.rootCause, 'LOW_LIQUIDITY_PRICE_MOVEMENT');
  const missedNone = classifyMissedOpportunity({ dailyReturnPct: 12, turnoverCr: 25, minTurnoverCr: 5, isSme: false, hasCorporateActionAdjustment: false });
  assert.equal(missedNone.rootCause, 'NO_IDENTIFIABLE_PUBLIC_CATALYST');
});

test('QA-17: Additional calculators, technical engine, IST schedule, regression specs & CSV injection guard', () => {
  const earn = calcEarningsSurprise({ actualRevenueCr: 500, expectedRevenueCr: 450, actualPatCr: 80, expectedPatCr: 60, oneOffItemCr: 10 });
  assert.equal(earn.normalizedPatCr, 70);

  const dil = calcDilutionImpact({ existingSharesCr: 10, newSharesCr: 2, issuePrice: 90, currentPrice: 100, currentAnnualPatCr: 100 });
  assert.ok(dil.epsImpactPct < 0);

  const debt = calcDebtDefaultImpact({ amountCr: 50, totalDebtCr: 200, netWorthCr: 400, cashAndLiquidCr: 25, rateChangeBps: 100 });
  assert.equal(debt.cashCoverageRatio, 0.5);
  assert.equal(debt.annualInterestImpactCr, 2);

  const cmd = calcCommodityFxImpact({ annualExposureCr: 200, priceMovePct: 10, passThroughPct: 50, annualPatCr: 100, isCostExposure: true });
  assert.ok(cmd.netAnnualEbitdaImpactCr < 0);

  const bank = evaluateBankNbfcFramework({ gnpaPct: 2.1, prevGnpaPct: 2.6, nnpaPct: 0.6, nimPct: 4.2, prevNimPct: 4.0, cet1Pct: 15, depositGrowthYoYPct: 18, creditCostBps: 80, pcrPct: 75 });
  assert.equal(bank.overallTone, 'POSITIVE');

  const closes = Array.from({ length: 60 }, (_, i) => 100 + i * 0.8 + Math.sin(i) * 2);
  const candles = closes.map((c, i) => ({
    date: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`,
    open: c - 0.5,
    high: c + 1.5,
    low: c - 1.5,
    close: c,
    volume: 100000 + i * 5000,
  }));
  assert.ok(calcEmaSeries(closes, 20)[59] !== null);
  assert.ok(calcRsi14(closes) !== null);
  const snap = analyzeTechnicalSnapshot('SYNTH', candles, 'imported');
  assert.equal(snap.candleCount, 60);
  assert.ok(snap.technicalScoreBullish > 0);

  assert.equal(BMP_IST_SCHEDULE.length, 11);
  assert.ok(getIstClockSnapshot(new Date('2026-12-30T03:00:00Z')).istTime.includes('IST'));
  assert.equal(REGRESSION_RESEARCH_CASES.length, 6);
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
});

test('Heuristic big-move likelihood scales accurately with volatility, horizon, and catalyst', () => {
  const calm = estimateBigMoveLikelihood({
    currentMovementPct: 0.4,
    remainingToPlusTargetPct: 9.6,
    remainingToMinusTargetPct: -10.4,
    horizonSessions: 1,
    atrPct: 1.2,
    hasTechnicalHistory: true,
    technicalScoreBullish: 3,
    technicalScoreBearish: 3,
  });
  const coiledBull = estimateBigMoveLikelihood({
    currentMovementPct: 3.4,
    remainingToPlusTargetPct: 6.4,
    remainingToMinusTargetPct: -12.9,
    horizonSessions: 3,
    atrPct: 4.5,
    bbWidthPct: 8.2,
    relativeVolume: 2.3,
    deliveryPct: 61,
    closeLocationPct: 89,
    hasTechnicalHistory: true,
    technicalScoreBullish: 8,
    technicalScoreBearish: 1,
    catalyst: { title: 'Major Rs 900 Cr EPC order filing', direction: 'Positive', verified: true },
    turnoverCr: 45,
    isFoEligible: true,
  });
  assert.ok(calm.probPlus10Pct < 10);
  assert.ok(coiledBull.probPlus10Pct > 40);
  assert.equal(coiledBull.direction, 'UP');
  assert.equal(coiledBull.confidenceTier, 'HIGH');
  assert.ok(coiledBull.probabilityBasis.length >= 4);
  assert.ok(coiledBull.researchScore > calm.researchScore + 30);
});
