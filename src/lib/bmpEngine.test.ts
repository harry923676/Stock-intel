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
  computeRocAuc,
  evaluateSideMetrics,
  fitLogisticWithPlatt,
  predictCalibratedTouchProbs,
  scoreLogisticModel,
  trainWalkForwardCalibration,
} from './bmpCalibrator.ts';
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

test('Direction fix: exhausted gainers/losers are EXCLUDED and fresh-price baseline removes +10% chasing bias', () => {
  const pumpedBull = estimateBigMoveLikelihood({
    currentMovementPct: 7.26,
    remainingToPlusTargetPct: 2.6,
    remainingToMinusTargetPct: -16.1,
    horizonSessions: 3,
    atrPct: 4.0,
    rsi14: 72,
    closeLocationPct: 90,
    hasTechnicalHistory: true,
    trendState: 'UP',
    technicalScoreBullish: 6.0,
    technicalScoreBearish: 1.0,
    turnoverCr: 40,
  });
  assert.equal(pumpedBull.direction, 'WATCH');
  assert.equal(pumpedBull.gateStatus, 'EXCLUDED_EXHAUSTED');
  assert.equal(pumpedBull.probabilityBaseline, 'CURRENT_PRICE');
  assert.ok(pumpedBull.probPlus10Pct < 35, `Expected fresh-price prob < 35%, got ${pumpedBull.probPlus10Pct}`);

  const crashedBear = estimateBigMoveLikelihood({
    currentMovementPct: -8.17,
    remainingToPlusTargetPct: 19.8,
    remainingToMinusTargetPct: -2.0,
    horizonSessions: 3,
    atrPct: 3.75,
    rsi14: 19.1,
    closeLocationPct: 12,
    hasTechnicalHistory: true,
    trendState: 'DOWN',
    technicalScoreBullish: 0.5,
    technicalScoreBearish: 6.0,
    turnoverCr: 60,
  });
  assert.equal(crashedBear.direction, 'WATCH');
  assert.equal(crashedBear.gateStatus, 'EXCLUDED_EXHAUSTED');
  assert.ok(crashedBear.probMinus10Pct < 35, `Expected fresh-price prob < 35%, got ${crashedBear.probMinus10Pct}`);

  // Fresh-price symmetry: equal inputs with different remaining distance vs yesterday yield identical base
  const nearPrev = estimateBigMoveLikelihood({
    currentMovementPct: 0.2,
    remainingToPlusTargetPct: 2.0,
    remainingToMinusTargetPct: -18.0,
    horizonSessions: 3,
    atrPct: 3.0,
    hasTechnicalHistory: false,
  });
  const flatPrev = estimateBigMoveLikelihood({
    currentMovementPct: 0.2,
    remainingToPlusTargetPct: 9.8,
    remainingToMinusTargetPct: -10.2,
    horizonSessions: 3,
    atrPct: 3.0,
    hasTechnicalHistory: false,
  });
  assert.equal(nearPrev.probPlus10Pct, flatPrev.probPlus10Pct);
  assert.equal(nearPrev.probMinus10Pct, flatPrev.probMinus10Pct);
});

test('Direction fix: clean aligned pre-move Bullish and Bearish setups PASS strict gates; conflicts stay WATCH', () => {
  const alignedBull = estimateBigMoveLikelihood({
    currentMovementPct: 1.8,
    remainingToPlusTargetPct: 8.2,
    remainingToMinusTargetPct: -11.8,
    horizonSessions: 3,
    atrPct: 3.1,
    rsi14: 58,
    closeLocationPct: 84,
    relativeVolume: 1.6,
    deliveryPct: 56,
    rsVsNiftyPct: 4.5,
    trendState: 'STRONG_UP',
    hasTechnicalHistory: true,
    technicalScoreBullish: 7.5,
    technicalScoreBearish: 1.0,
    isFoEligible: true,
    turnoverCr: 80,
  });
  assert.equal(alignedBull.direction, 'UP');
  assert.equal(alignedBull.gateStatus, 'PASSED_BULL');
  assert.ok(alignedBull.probPlus10Pct > alignedBull.probMinus10Pct + 10);
  assert.ok(alignedBull.researchScore >= 52);

  const alignedBear = estimateBigMoveLikelihood({
    currentMovementPct: -1.8,
    remainingToPlusTargetPct: 11.8,
    remainingToMinusTargetPct: -8.2,
    horizonSessions: 3,
    atrPct: 3.1,
    rsi14: 42,
    closeLocationPct: 16,
    relativeVolume: 1.6,
    deliveryPct: 56,
    rsVsNiftyPct: -4.5,
    trendState: 'STRONG_DOWN',
    hasTechnicalHistory: true,
    technicalScoreBullish: 1.0,
    technicalScoreBearish: 7.5,
    isFoEligible: true,
    turnoverCr: 80,
  });
  assert.equal(alignedBear.direction, 'DOWN');
  assert.equal(alignedBear.gateStatus, 'PASSED_BEAR');
  assert.ok(alignedBear.probMinus10Pct > alignedBear.probPlus10Pct + 10);
  assert.ok(alignedBear.researchScore >= 52);

  const conflictBounce = estimateBigMoveLikelihood({
    currentMovementPct: 2.1,
    remainingToPlusTargetPct: 7.9,
    remainingToMinusTargetPct: -12.1,
    horizonSessions: 3,
    atrPct: 3.0,
    rsi14: 48,
    closeLocationPct: 75,
    trendState: 'STRONG_DOWN',
    hasTechnicalHistory: true,
    technicalScoreBullish: 5.0,
    technicalScoreBearish: 3.0,
    turnoverCr: 40,
  });
  assert.equal(conflictBounce.direction, 'WATCH');
  assert.equal(conflictBounce.gateStatus, 'EXCLUDED_CONFLICT');
});

test('Technical analyzer flags oversold crashes without adding bullish trend points', () => {
  const falling = Array.from({ length: 220 }, (_, i) => ({
    date: `2026-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
    open: 300 - i * 0.9,
    high: 301 - i * 0.9,
    low: 298 - i * 0.9,
    close: 299 - i * 0.9,
    volume: 100000 + i * 200,
  }));
  const snap = analyzeTechnicalSnapshot('CRASH', falling, 'imported');
  assert.ok(snap.ema200 !== null);
  assert.equal(snap.trendState, 'STRONG_DOWN');
  assert.equal(snap.exhaustionFlag, 'OVERSOLD');
  assert.equal(snap.technicalScoreBullish, 0);
});

test('ML calibrator: ROC-AUC, Platt logistic convergence, and reliability bin math', () => {
  // Exact rank-order AUC checks
  assert.equal(computeRocAuc([0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1]), 1);
  assert.equal(computeRocAuc([0.9, 0.8, 0.2, 0.1], [0, 0, 1, 1]), 0);
  assert.equal(computeRocAuc([0.5, 0.5, 0.5, 0.5], [0, 1, 0, 1]), 0.5);

  // Separable synthetic dataset: high feature 0 => y=1
  const trainX: number[][] = [];
  const trainY: Array<0 | 1> = [];
  const calX: number[][] = [];
  const calY: Array<0 | 1> = [];
  for (let i = 0; i < 120; i++) {
    const pos = i % 2 === 0;
    const x = [pos ? 3 + (i % 5) * 0.1 : -3 - (i % 5) * 0.1, ((i * 7) % 11) - 5];
    if (i < 80) {
      trainX.push(x);
      trainY.push(pos ? 1 : 0);
    } else {
      calX.push(x);
      calY.push(pos ? 1 : 0);
    }
  }
  const model = fitLogisticWithPlatt(trainX, trainY, calX, calY, ['f0', 'f1'], {
    epochs: 120,
    lr: 0.08,
    l2: 0.01,
  });
  const pPos = scoreLogisticModel(model, [3.2, 0]);
  const pNeg = scoreLogisticModel(model, [-3.2, 0]);
  assert.ok(pPos > 0.75, `Expected positive score > 0.75, got ${pPos}`);
  assert.ok(pNeg < 0.25, `Expected negative score < 0.25, got ${pNeg}`);

  const metrics = evaluateSideMetrics([0.04, 0.08, 0.15, 0.30, 0.65, 0.85], [0, 0, 0, 0, 1, 1]);
  assert.ok(metrics.brierScore < metrics.baselineBrierScore);
  assert.equal(metrics.rocAuc, 1);
  assert.ok(metrics.calibrationBins.length >= 4);
});

test('ML calibrator: walk-forward split respects strict chronological order and estimateBigMoveLikelihood uses calibrated probs', () => {
  // Deterministic synthetic multi-stock candles with mild volatility regimes
  const series = Array.from({ length: 6 }, (_, sIdx) => ({
    symbol: `SYN${sIdx}`,
    candles: Array.from({ length: 280 }, (_, d) => {
      const date = new Date(Date.UTC(2024, 0, 1 + d)).toISOString().slice(0, 10);
      const base = 100 + sIdx * 20 + Math.sin(d / 12 + sIdx) * 8;
      const swing = (d % 9 === 0 && sIdx % 2 === 0) ? 12 : 1.5;
      return {
        date,
        open: base,
        high: base + swing,
        low: Math.max(10, base - (d % 11 === 0 ? 11 : 1.2)),
        close: base + (d % 2 === 0 ? 0.4 : -0.3),
        volume: 100000 + d * 100,
      };
    }),
  }));

  const artifact = trainWalkForwardCalibration(series, {
    targetPct: 10,
    horizons: [1, 3, 5],
    step: 4,
  });
  assert.ok(artifact.trainSamples > 0 && artifact.calSamples > 0 && artifact.oosSamples > 0);
  const trainEnd = artifact.trainDateRange.split(' → ')[1];
  const calStart = artifact.calDateRange.split(' → ')[0];
  const calEnd = artifact.calDateRange.split(' → ')[1];
  const testStart = artifact.testDateRange.split(' → ')[0];
  assert.ok(trainEnd < calStart, `Expected purge gap: trainEnd=${trainEnd} < calStart=${calStart}`);
  assert.ok(calEnd < testStart, `Expected purge gap: calEnd=${calEnd} < testStart=${testStart}`);

  const pred = predictCalibratedTouchProbs(artifact, 3, new Array(17).fill(0));
  assert.ok(pred.probPlusPct >= 0.5 && pred.probPlusPct <= 95);
  assert.ok(pred.probMinusPct >= 0.5 && pred.probMinusPct <= 95);

  // Verify estimateBigMoveLikelihood uses calibrated probabilities and sets ML_CALIBRATED_LOGISTIC
  const est = estimateBigMoveLikelihood({
    currentMovementPct: 1.5,
    remainingToPlusTargetPct: 8.5,
    remainingToMinusTargetPct: -11.5,
    horizonSessions: 3,
    atrPct: 3.1,
    rsi14: 58,
    closeLocationPct: 82,
    relativeVolume: 1.4,
    rsVsNiftyPct: 3.5,
    trendState: 'STRONG_UP',
    hasTechnicalHistory: true,
    technicalScoreBullish: 7.0,
    technicalScoreBearish: 1.0,
    turnoverCr: 80,
    calibratedProbUp: 24.5,
    calibratedProbDown: 8.2,
    calibratedOosCount: 15000,
    calibratedBrierNote: 'Brier +0.061 / −0.054, AUC 0.78/0.79',
  });
  assert.equal(est.probabilityMethod, 'ML_CALIBRATED_LOGISTIC');
  assert.equal(est.probPlus10Pct, 24.5);
  assert.equal(est.probMinus10Pct, 8.2);
  assert.equal(est.direction, 'UP');
  assert.equal(est.gateStatus, 'PASSED_BULL');
  assert.equal(est.confidenceTier, 'HIGH');
});
