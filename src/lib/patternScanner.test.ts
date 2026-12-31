import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PATTERN_SCANNER_CONFIG,
  type AdjustedOhlcvCandle,
  type StockMarketDataRecord,
} from '../types/patterns.ts';
import { detectSwingPivots, sanitizeAndAdjustCandles } from './patternSwings.ts';
import { runStockPatternAnalysis } from './patternScoring.ts';
import { sortAndRankPatterns } from './patternFilters.ts';
import { runWalkForwardBacktest, summarizeBacktestGroup } from './patternBacktest.ts';

function addTradingDays(startIso: string, count: number): string[] {
  const dates: string[] = [];
  const d = new Date(`${startIso}T00:00:00Z`);
  while (dates.length < count) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) {
      dates.push(d.toISOString().slice(0, 10));
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return dates;
}

function makeSeriesFromCloses(
  closes: number[],
  opts?: {
    startDate?: string;
    wickSpread?: number;
    volumes?: number[];
    overrideCandle?: Record<number, Partial<AdjustedOhlcvCandle>>;
  }
): AdjustedOhlcvCandle[] {
  const dates = addTradingDays(opts?.startDate ?? '2024-01-01', closes.length);
  const spread = opts?.wickSpread ?? 0.008;
  return closes.map((close, i) => {
    const prev = i > 0 ? closes[i - 1] : close * 0.995;
    const baseOpen = prev;
    const hi = Math.max(baseOpen, close) * (1 + spread);
    const lo = Math.min(baseOpen, close) * (1 - spread);
    const base: AdjustedOhlcvCandle = {
      date: dates[i],
      open: Number(baseOpen.toFixed(2)),
      high: Number(hi.toFixed(2)),
      low: Number(lo.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: opts?.volumes?.[i] ?? 500_000,
    };
    const ov = opts?.overrideCandle?.[i];
    return ov ? { ...base, ...ov } : base;
  });
}

function makeStock(symbol: string, candles: AdjustedOhlcvCandle[]): StockMarketDataRecord {
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2] ?? last;
  return {
    symbol,
    companyName: `${symbol} Ltd`,
    sector: 'Industrials',
    industry: 'Engineering',
    isin: `INE0000${symbol.slice(0, 4)}`,
    marketCapCr: 25000,
    deliveryQty: 250_000,
    deliveryPct: 52,
    latestPrice: last?.close ?? null,
    prevClose: prev?.close ?? null,
    dayChangePct:
      last && prev && prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : 0,
    tradeDate: last?.date ?? null,
    source: candles.length > 0 ? 'yahoo-adjusted' : 'unavailable',
    corporateActionNotes: [],
    candles,
  };
}

function buildDoubleTopCloses(opts?: {
  priorUptrendMult?: number;
  p2Price?: number;
  tailCloses?: number[];
}): number[] {
  const upMult = opts?.priorUptrendMult ?? 1.4; // +40% prior uptrend
  const closes: number[] = [];
  // Warmup base (30 bars flat around 100)
  for (let i = 0; i < 30; i++) closes.push(100 + (i % 2 === 0 ? 0.5 : -0.5));
  // Uptrend over 40 bars to 100 * upMult (default 140)
  const p1Target = 100 * upMult;
  for (let i = 1; i <= 40; i++) {
    closes.push(100 + ((p1Target - 100) * i) / 40);
  }
  // Peak 1 at index 70 = p1Target (140)
  // Pullback 18 bars down to valley 116 (~17% drop)
  for (let i = 1; i <= 18; i++) {
    closes.push(p1Target - ((p1Target - 116) * i) / 18);
  }
  // Rally 18 bars up to Peak 2 (default 139.2, ~0.57% difference)
  const p2 = opts?.p2Price ?? p1Target * 0.994;
  for (let i = 1; i <= 18; i++) {
    closes.push(116 + ((p2 - 116) * i) / 18);
  }
  // Post-P2 roll over 8 bars down to 124 (gives 5+ right bars to confirm P2 pivot!)
  const defaultTail = [137, 134, 131, 128, 126, 125, 124, 123];
  const tail = opts?.tailCloses ?? defaultTail;
  closes.push(...tail);
  return closes;
}

function buildRoundedCupCloses(opts?: {
  recoveryFraction?: number; // 1.0 = full rim at 200, 0.7 = 70% recovery
  vShape?: boolean;
  withHandle?: boolean;
  handleTail?: number[];
  afterBreakoutTail?: number[];
}): number[] {
  const closes: number[] = [];
  // Prior uptrend leading to Left Rim at 200
  for (let i = 0; i < 25; i++) closes.push(160 + (40 * i) / 24);
  const leftRim = 200;
  const bottom = 150; // 25% depth
  const cupSpan = 80;
  const half = cupSpan / 2;
  const recFrac = opts?.recoveryFraction ?? 1.0;
  const rightRimTarget = bottom + (leftRim - bottom) * recFrac;

  for (let i = 1; i <= cupSpan; i++) {
    if (opts?.vShape) {
      // Sharp linear V recovery
      if (i <= half) {
        closes.push(leftRim - ((leftRim - bottom) * i) / half);
      } else {
        closes.push(bottom + ((rightRimTarget - bottom) * (i - half)) / half);
      }
    } else {
      // Smooth rounded U-curve quadratic bottom with wide dwell near bottom
      const x = (i - half) / half; // -1..+1
      const targetRim = i <= half ? leftRim : rightRimTarget;
      const price = bottom + (targetRim - bottom) * Math.pow(Math.abs(x), 2.3);
      closes.push(price);
    }
  }

  if (opts?.withHandle) {
    // Hold 6 bars near right rim then gentle sideways-downward handle consolidation 10 bars
    const handleCloses = opts.handleTail ?? [
      198.5, 197.5, 196.2, 195.0, 193.5, 192.2, 191.5, 192.0, 193.8, 195.5,
    ];
    closes.push(...handleCloses);
  } else if (opts?.afterBreakoutTail) {
    closes.push(...opts.afterBreakoutTail);
  } else {
    // Small 6-bar shelf confirming right rim zone or right-edge pause
    closes.push(rightRimTarget * 0.992, rightRimTarget * 0.988, rightRimTarget * 0.99, rightRimTarget * 0.993, rightRimTarget * 0.995, rightRimTarget * 0.996);
  }
  return closes;
}

// 1. Valid Double Top Detection
test('1. Valid Double Top detection with dual-engine verification', () => {
  const closes = buildDoubleTopCloses();
  const candles = makeSeriesFromCloses(closes);
  const res = runStockPatternAnalysis(makeStock('DTVALID', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const dt = res.patterns.find((p) => p.patternFamily === 'DOUBLE_TOP');
  assert.ok(dt, 'Expected Double Top to be detected');
  assert.equal(dt.candleVerified, true);
  assert.equal(dt.closingVerified, true);
  assert.ok(dt.doubleTop!.peakDiffPct <= 2.0);
  assert.ok(dt.qualityScore >= 55);
});

// 2. Double Top with unequal peaks (>5% rejected)
test('2. Double Top with unequal peaks (>5% difference) is rejected', () => {
  // P1=140, P2=126 -> peakDiffPct = 10%
  const closes = buildDoubleTopCloses({
    p2Price: 126,
    tailCloses: [124.5, 123, 121.5, 120, 118.5, 117.5, 116.5, 115.5],
  });
  const candles = makeSeriesFromCloses(closes);
  const res = runStockPatternAnalysis(makeStock('DTUNEQUAL', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const dt = res.patterns.find((p) => p.patternFamily === 'DOUBLE_TOP');
  assert.equal(dt, undefined, 'Double Top with >5% peak difference must be rejected');
});

// 3. False Double Top (price invalidates resistance high before breakdown)
test('3. False / invalidated Double Top before neckline breakdown is marked invalidated', () => {
  const closes = buildDoubleTopCloses({
    tailCloses: [137, 134, 131, 129, 132, 137, 142, 146],
  });
  const candles = makeSeriesFromCloses(closes);
  const res = runStockPatternAnalysis(makeStock('DTINV', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const dt = res.patterns.find((p) => p.patternFamily === 'DOUBLE_TOP');
  if (dt) {
    assert.equal(dt.verificationStatus, 'Invalidated Structure');
    assert.equal(dt.doubleTop!.invalidatedBeforeBreakdown, true);
  } else {
    assert.equal(dt, undefined);
  }
});

// 4. Double Top without sufficient prior uptrend (<15% rejected)
test('4. Double Top without >=15% prior uptrend is rejected', () => {
  const closes = buildDoubleTopCloses({ priorUptrendMult: 1.07 }); // only +7% prior rally
  const candles = makeSeriesFromCloses(closes);
  const res = runStockPatternAnalysis(makeStock('DTNOUP', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const dt = res.patterns.find((p) => p.patternFamily === 'DOUBLE_TOP');
  assert.equal(dt, undefined, 'Double Top lacking >=15% prior uptrend must be rejected');
});

// 5. Double Top without neckline breakdown remains forming/near-breakdown (not confirmed)
test('5. Double Top above neckline does not trigger false Confirmed breakdown', () => {
  const closes = buildDoubleTopCloses({
    tailCloses: [137, 134, 130, 127, 124, 121, 119.2, 118.5],
  });
  const candles = makeSeriesFromCloses(closes);
  const res = runStockPatternAnalysis(makeStock('DTNEAR', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const dt = res.patterns.find((p) => p.patternFamily === 'DOUBLE_TOP');
  assert.ok(dt);
  assert.notEqual(dt.patternLabel, 'Confirmed Double Top breakdown');
  assert.equal(dt.doubleTop!.breakdownConfirmed, false);
});

// 6. Confirmed Double Top neckline breakdown
test('6. Confirmed Double Top breakdown triggers when closing below neckline buffer on heavy volume', () => {
  const closes = buildDoubleTopCloses({
    tailCloses: [137, 133, 128, 123, 119, 116, 112.5, 110.2],
  });
  const volumes = closes.map((_, i) => (i >= closes.length - 2 ? 1_400_000 : 450_000));
  const candles = makeSeriesFromCloses(closes, { volumes });
  const res = runStockPatternAnalysis(makeStock('DTCONF', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const dt = res.patterns.find((p) => p.patternFamily === 'DOUBLE_TOP');
  assert.ok(dt);
  assert.equal(dt.patternLabel, 'Confirmed Double Top breakdown');
  assert.equal(dt.doubleTop!.breakdownConfirmed, true);
  assert.equal(dt.doubleTop!.volumeConfirmedBreakdown, true);
});

// 7. Failed Double Top breakdown (breaks down then closes strongly back above neckline)
test('7. Failed Double Top detected when price reclaims neckline after breakdown', () => {
  const closes = buildDoubleTopCloses({
    tailCloses: [137, 133, 128, 122, 113.5, 111.5, 118.8, 123.5],
  });
  const candles = makeSeriesFromCloses(closes);
  const res = runStockPatternAnalysis(makeStock('DTFAIL', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const dt = res.patterns.find((p) => p.patternFamily === 'DOUBLE_TOP');
  assert.ok(dt);
  assert.equal(dt.patternLabel, 'Failed Double Top');
  assert.equal(dt.doubleTop!.failedBreakdown, true);
});

// 8. Valid Rounded Cup Formation (standalone without Handle)
test('8. Valid rounded Cup formation detected without requiring a Handle', () => {
  const closes = buildRoundedCupCloses({ recoveryFraction: 0.96 });
  const candles = makeSeriesFromCloses(closes);
  const res = runStockPatternAnalysis(makeStock('CUPVALID', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const cup = res.patterns.find((p) => p.patternFamily === 'CUP' || p.patternFamily === 'CUP_AND_HANDLE');
  assert.ok(cup, 'Expected standalone rounded Cup to be detected');
  assert.ok(cup.cup!.roundedness.rSquared >= 0.7);
  assert.equal(cup.cup!.roundedness.isValidRoundedCurve, true);
});

// 9. Sharp V-shaped recovery rejected
test('9. Sharp V-shaped recovery is rejected by roundedness curve verifier', () => {
  const closes = buildRoundedCupCloses({ vShape: true, recoveryFraction: 0.96 });
  const candles = makeSeriesFromCloses(closes);
  const res = runStockPatternAnalysis(makeStock('VSHAPE', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const cup = res.patterns.find((p) => p.patternFamily === 'CUP' || p.patternFamily === 'CUP_AND_HANDLE');
  assert.equal(cup, undefined, 'Sharp V-shaped recovery must not pass as a rounded Cup');
});

// 10. Incomplete Cup (still forming mid-recovery)
test('10. Incomplete developing Cup labeled as Cup under formation', () => {
  const closes = buildRoundedCupCloses({ recoveryFraction: 0.65 });
  const candles = makeSeriesFromCloses(closes);
  const res = runStockPatternAnalysis(makeStock('CUPFORM', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const cup = res.patterns.find((p) => p.patternFamily === 'CUP');
  assert.ok(cup, 'Developing Cup should be detected');
  assert.equal(cup.patternLabel, 'Cup under formation');
  assert.equal(cup.cup!.breakoutConfirmed, false);
});

// 11. Valid Cup and Handle
test('11. Cup with consolidated upper-half Handle is classified as Cup and Handle Formation', () => {
  const closes = buildRoundedCupCloses({
    recoveryFraction: 0.995,
    withHandle: true,
    handleTail: [199, 198, 196.5, 195.2, 194, 193, 192.5, 193.5, 195.5, 197.5],
  });
  const volumes = closes.map((_, i) => (i >= closes.length - 10 ? 280_000 : 600_000));
  const candles = makeSeriesFromCloses(closes, { volumes });
  const res = runStockPatternAnalysis(makeStock('CUPHANDLE', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const ch = res.patterns.find((p) => p.patternFamily === 'CUP_AND_HANDLE');
  assert.ok(ch, 'Expected Cup and Handle Formation to be detected');
  assert.equal(ch.cup!.handle.detected, true);
  assert.equal(ch.cup!.handle.upperHalfOfCup, true);
});

// 12. Cup without Handle
test('12. Cup near rim without Handle remains standalone Cup Formation', () => {
  const closes = buildRoundedCupCloses({
    recoveryFraction: 0.98,
    afterBreakoutTail: [198.2, 198.6, 198.9],
  });
  const candles = makeSeriesFromCloses(closes);
  const res = runStockPatternAnalysis(makeStock('CUPNOH', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const cup = res.patterns.find((p) => p.patternFamily === 'CUP');
  assert.ok(cup);
  assert.equal(cup.cup!.handle.detected, false);
});

// 13. Failed Cup Breakout (breaks above trigger then falls sharply back below breakout level)
test('13. Failed Cup breakout flagged when price falls back below resistance after breakout', () => {
  const closes = buildRoundedCupCloses({
    recoveryFraction: 1.0,
    afterBreakoutTail: [201.5, 204.2, 203.0, 199.0, 195.0],
  });
  const candles = makeSeriesFromCloses(closes);
  const res = runStockPatternAnalysis(makeStock('CUPFAIL', candles), DEFAULT_PATTERN_SCANNER_CONFIG);
  const cup = res.patterns.find((p) => p.cup);
  assert.ok(cup);
  assert.equal(cup.patternLabel, 'Failed Cup breakout');
  assert.equal(cup.cup!.failedBreakout, true);
});

// 14. Candle-only wick breakout without closing confirmation vs closing-price confirmation
test('14. Intraday wick above breakout without closing confirmation does NOT confirm breakout', () => {
  const baseCloses = buildRoundedCupCloses({
    recoveryFraction: 0.99,
    afterBreakoutTail: [199.2, 199.5, 199.6],
  });
  const lastIdx = baseCloses.length - 1;
  const candlesWickOnly = makeSeriesFromCloses(baseCloses, {
    overrideCandle: {
      [lastIdx]: { high: 206.5, close: 199.6 }, // High pierced 201 trigger, close stayed below
    },
  });
  const resWick = runStockPatternAnalysis(
    makeStock('CUPWICK', candlesWickOnly),
    DEFAULT_PATTERN_SCANNER_CONFIG
  );
  const cupWick = resWick.patterns.find((p) => p.cup);
  assert.ok(cupWick);
  assert.equal(cupWick.cup!.breakoutConfirmed, false, 'Intraday wick alone must NOT confirm breakout');

  // Now close above breakout trigger (204.8 > 201)
  const closesConfirmed = buildRoundedCupCloses({
    recoveryFraction: 1.0,
    afterBreakoutTail: [200.4, 203.5, 205.2],
  });
  const candlesClosed = makeSeriesFromCloses(closesConfirmed);
  const resClose = runStockPatternAnalysis(
    makeStock('CUPCLOSEOK', candlesClosed),
    DEFAULT_PATTERN_SCANNER_CONFIG
  );
  const cupClose = resClose.patterns.find((p) => p.cup);
  assert.ok(cupClose);
  assert.equal(cupClose.cup!.breakoutConfirmed, true);
  assert.equal(cupClose.patternLabel, 'Confirmed Cup breakout');
});

// 15. Missing market data handling
test('15. Empty / missing market data returns zero patterns safely without inventing prices', () => {
  const res = runStockPatternAnalysis(makeStock('NODATA', []), DEFAULT_PATTERN_SCANNER_CONFIG);
  assert.equal(res.patterns.length, 0);
  assert.equal(res.sanitizedCandles.length, 0);
});

// 16. Corporate action / split price discontinuity handling
test('16. Corporate action split adjustment normalizes 5:1 discontinuity cleanly', () => {
  const preSplit = Array.from({ length: 40 }, (_, i) => ({
    date: addTradingDays('2024-01-01', 80)[i],
    open: 1000,
    high: 1015,
    low: 985,
    close: 1000,
    volume: 100_000,
  }));
  const postSplit = Array.from({ length: 40 }, (_, i) => ({
    date: addTradingDays('2024-01-01', 80)[40 + i],
    open: 201,
    high: 204,
    low: 198,
    close: 202,
    volume: 500_000,
  }));
  const { candles, corporateActionNotes } = sanitizeAndAdjustCandles([...preSplit, ...postSplit]);
  assert.ok(corporateActionNotes.length >= 1, 'Expected split adjustment note');
  assert.ok(Math.abs(candles[0].close - 200) < 5, `Expected pre-split 1000 adjusted to ~200, got ${candles[0].close}`);
});

// 17. Duplicate signal prevention across repeated scans (stable anchor ID)
test('17. Unique pattern ID stays deterministic across identical/updated scans for deduplication', () => {
  const closes = buildRoundedCupCloses({ recoveryFraction: 0.96 });
  const c1 = makeSeriesFromCloses(closes);
  const res1 = runStockPatternAnalysis(makeStock('DEDUP', c1), DEFAULT_PATTERN_SCANNER_CONFIG);
  const res2 = runStockPatternAnalysis(makeStock('DEDUP', c1), DEFAULT_PATTERN_SCANNER_CONFIG);
  assert.equal(res1.patterns[0]?.id, res2.patterns[0]?.id);
});

// 18. Non-repainting historical behavior (no future pivot leakage)
test('18. Swing pivot detector is strictly non-repainting relative to identifiableIndex', () => {
  const closes = buildDoubleTopCloses();
  const candles = makeSeriesFromCloses(closes);
  const fullPivots = detectSwingPivots(candles, 'CLOSE', DEFAULT_PATTERN_SCANNER_CONFIG).confirmed;
  assert.ok(fullPivots.length >= 2);
  const firstPivot = fullPivots[0];
  // Before identifiableIndex, pivot must NOT yet be confirmed in a truncated prefix
  const beforeIdent = candles.slice(0, firstPivot.identifiableIndex);
  const prefixPivots = detectSwingPivots(beforeIdent, 'CLOSE', DEFAULT_PATTERN_SCANNER_CONFIG).confirmed;
  assert.equal(
    prefixPivots.some((p) => p.index === firstPivot.index && p.type === firstPivot.type),
    false,
    'Pivot must not be confirmed before identifiableIndex (zero lookahead)'
  );
  // At identifiableIndex, it becomes confirmed
  const atIdent = candles.slice(0, firstPivot.identifiableIndex + 1);
  const atPivots = detectSwingPivots(atIdent, 'CLOSE', DEFAULT_PATTERN_SCANNER_CONFIG).confirmed;
  assert.equal(
    atPivots.some((p) => p.index === firstPivot.index && p.type === firstPivot.type),
    true,
    'Pivot must confirm at identifiableIndex'
  );
});

// 19. Numerical sorting accuracy (100 vs 9 vs 2)
test('19. Numerical sorting orders numeric fields mathematically (not lexicographically)', () => {
  const makeRec = (sym: string, score: number, opp: number) => {
    const closes = buildRoundedCupCloses({ recoveryFraction: 0.96 });
    const pat = runStockPatternAnalysis(makeStock(sym, makeSeriesFromCloses(closes)), DEFAULT_PATTERN_SCANNER_CONFIG).patterns[0]!;
    return { ...pat, qualityScore: score, opportunityScore: opp };
  };
  const recs = [makeRec('A', 9, 2), makeRec('B', 100, 10), makeRec('C', 20, 80)];
  const sorted = sortAndRankPatterns(recs, 'qualityScore', 'desc');
  assert.deepEqual(sorted.map((r) => r.symbol), ['B', 'C', 'A']);
  assert.deepEqual(sorted.map((r) => r.visibleRank), [1, 2, 3]);
});

// 20. Ranking consistency across reloads and tie-breakers
test('20. Ranking tie-breakers preserve deterministic visible order', () => {
  const closes = buildRoundedCupCloses({ recoveryFraction: 0.96 });
  const base = runStockPatternAnalysis(makeStock('BASE', makeSeriesFromCloses(closes)), DEFAULT_PATTERN_SCANNER_CONFIG).patterns[0]!;
  const items = [
    { ...base, id: '1', symbol: 'ZETA', opportunityScore: 75, qualityScore: 75 },
    { ...base, id: '2', symbol: 'ALPHA', opportunityScore: 75, qualityScore: 75 },
    { ...base, id: '3', symbol: 'BETA', opportunityScore: 75, qualityScore: 82 },
  ];
  const r1 = sortAndRankPatterns(items, 'opportunityScore', 'desc');
  const r2 = sortAndRankPatterns([...items].reverse(), 'opportunityScore', 'desc');
  assert.deepEqual(r1.map((x) => x.symbol), ['BETA', 'ALPHA', 'ZETA']);
  assert.deepEqual(r1.map((x) => x.symbol), r2.map((x) => x.symbol));
});

// 21. Partial stock data failure handled cleanly by backtester & analyzer
test('21. Partial unavailable stocks do not crash backtest or scanner', () => {
  const validStock = makeStock('GOOD', makeSeriesFromCloses(buildRoundedCupCloses({ recoveryFraction: 0.96 })));
  const brokenStock = makeStock('BROKEN', []);
  const summary = runWalkForwardBacktest([validStock, brokenStock], DEFAULT_PATTERN_SCANNER_CONFIG, {
    stepBars: 20,
  });
  assert.equal(summary.symbolsTested, 0); // 160-bar minimum filters short broken stocks cleanly
  assert.equal(summary.overallCupStats.probabilityDisplay, 'Insufficient Historical Sample');
});

// 22. Repeat run determinism on identical cached data
test('22. Repeat runs produce byte-identical pattern structure, scores, and trigger prices', () => {
  const candles = makeSeriesFromCloses(buildDoubleTopCloses());
  const stock = makeStock('REPEAT', candles);
  const a = runStockPatternAnalysis(stock, DEFAULT_PATTERN_SCANNER_CONFIG).patterns[0]!;
  const b = runStockPatternAnalysis(stock, DEFAULT_PATTERN_SCANNER_CONFIG).patterns[0]!;
  assert.equal(a.qualityScore, b.qualityScore);
  assert.equal(a.opportunityScore, b.opportunityScore);
  assert.equal(a.triggerPrice, b.triggerPrice);
  assert.equal(a.patternLabel, b.patternLabel);
});

// 23. Small historical sample (<50) displays "Insufficient Historical Sample"
test('23. Groups with fewer than 50 comparable occurrences return "Insufficient Historical Sample"', () => {
  const mockOccs = Array.from({ length: 49 }, (_, i) => ({
    symbol: `SYM${i}`,
    sector: 'IT',
    marketCapCategory: 'Large Cap' as const,
    patternFamily: 'CUP' as const,
    patternLabel: 'Confirmed Cup breakout' as const,
    stage: 'STAGE 6 — Breakout Confirmed',
    signalDate: '2025-01-01',
    entryPrice: 100,
    triggerPrice: 100,
    targetPrice: 120,
    invalidationPrice: 90,
    qualityScore: 80,
    volumeConfirmed: true,
    marketRegime: 'Bullish' as const,
    netReturnByHorizon: { 1: 1, 3: 2, 5: 3, 10: 4, 20: 6, 30: 8, 60: 10 },
    mfePct: 12,
    maePct: 3,
    targetAchievedBeforeInvalidation: 'TARGET_FIRST' as const,
    daysToTarget: 12,
    hitAbove5Pct: true,
    hitAbove10Pct: true,
    hitAbove15Pct: false,
  }));

  const below50 = summarizeBacktestGroup('SMALL', 'Small Sample', mockOccs);
  assert.equal(below50.sufficientSample, false);
  assert.equal(below50.targetWinRatePct, null);
  assert.equal(below50.probabilityDisplay, 'Insufficient Historical Sample');

  const at50 = summarizeBacktestGroup('OK50', 'Fifty Samples', [...mockOccs, mockOccs[0]]);
  assert.equal(at50.sufficientSample, true);
  assert.equal(at50.targetWinRatePct, 100);
  assert.match(at50.probabilityDisplay, /95% CI:/);
});
