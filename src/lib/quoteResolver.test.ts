import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyQuotesToEvents,
  buildQuoteSymbolBatches,
  buildResolvedQuoteMap,
  formatQuoteBadge,
  overlayLiveScreenerStocks,
  resolveQuerySymbol,
} from './quoteResolver.ts';
import type { ScreenerStock } from './screenerEngine.ts';
import type { NewsIntelligenceEvent } from '../types/market.ts';

function makeEod(overrides: Partial<ScreenerStock>): ScreenerStock {
  return {
    id: 'INE000A01001',
    symbol: 'HAL',
    bseSymbol: 'HAL',
    bseCode: '541154',
    isin: 'INE066F01020',
    name: 'Hindustan Aeronautics Limited',
    exchanges: 'NSE+BSE',
    nseSeries: 'EQ',
    bseGroup: 'A',
    segment: 'MAINBOARD',
    listingDate: '2018-03-28',
    faceValue: 5,
    marketLot: 1,
    tradeDate: '2026-12-24',
    open: 5736,
    high: 5776,
    low: 5655,
    close: 5678,
    prevClose: 5727,
    vwap: 5710.21,
    change: -49,
    changePct: -0.86,
    gapPct: 0.16,
    dayRangePct: 19,
    volume: 810659,
    turnoverCr: 463.15,
    trades: 52175,
    deliveryQty: 290955,
    deliveryPct: 44.4,
    nseClose: 5678,
    nseChangePct: -0.86,
    nseTurnoverCr: 374.21,
    bseClose: 5672,
    bseChangePct: -0.93,
    bseTurnoverCr: 88.94,
    ...overrides,
  };
}

test('resolveQuerySymbol maps demerged TATAMOTORS to TMPV', () => {
  assert.equal(resolveQuerySymbol('tatamotors'), 'TMPV');
  assert.equal(resolveQuerySymbol('HAL'), 'HAL');
});

test('buildQuoteSymbolBatches deduplicates, includes alias target, and chunks by maxBatchSize', () => {
  const batches = buildQuoteSymbolBatches(['hal', 'HAL', 'TATAMOTORS', 'TCS'], 2);
  assert.deepEqual(batches, [
    ['HAL', 'TATAMOTORS'],
    ['TMPV', 'TCS'],
  ]);
});

test('buildResolvedQuoteMap enforces Live > Market > EOD > None priority and resolves aliases', () => {
  const eodQuotes: Record<string, ScreenerStock> = {
    HAL: makeEod({ symbol: 'HAL', close: 5678, changePct: -0.86 }),
    TCS: makeEod({ symbol: 'TCS', close: 2474.9, changePct: -1 }),
    INFY: makeEod({ symbol: 'INFY', close: 1850, changePct: 0.4 }),
    TMPV: makeEod({
      symbol: 'TMPV',
      bseCode: '500570',
      name: 'Tata Motors Passenger Vehicles Limited',
      close: 249.75,
      changePct: -1.28,
    }),
  };

  const resolved = buildResolvedQuoteMap({
    requestedSymbols: ['HAL', 'TCS', 'INFY', 'TATAMOTORS', 'UNKNOWNXYZ'],
    liveQuotes: {
      HAL: { ltp: 5712.5, changePct: -0.25, exchange: 'NSE' },
    },
    marketQuotes: {
      HAL: { ltp: 5690, changePct: -0.65, feedTime: '2026-12-25', exchange: 'NSE' },
      INFY: { ltp: 1866.2, changePct: 0.88, feedTime: '2026-12-25', exchange: 'NSE' },
    },
    eodQuotes,
  });

  assert.equal(resolved.HAL.source, 'live');
  assert.equal(resolved.HAL.price, 5712.5);
  assert.equal(resolved.INFY.source, 'market');
  assert.equal(resolved.INFY.price, 1866.2);
  assert.equal(resolved.TCS.source, 'eod');
  assert.equal(resolved.TCS.price, 2474.9);
  assert.equal(resolved.TATAMOTORS.source, 'eod');
  assert.equal(resolved.TATAMOTORS.resolvedSymbol, 'TMPV');
  assert.equal(resolved.TATAMOTORS.price, 249.75);
  assert.equal(resolved.UNKNOWNXYZ.source, 'none');
  assert.equal(resolved.UNKNOWNXYZ.price, 0);
});

test('overlayLiveScreenerStocks overlays live LTP and recalculates day change safely', () => {
  const rows = [makeEod({ symbol: 'HAL', close: 5678, prevClose: 5727 })];
  const overlaid = overlayLiveScreenerStocks(rows, {
    HAL: { ltp: 5750, prevClose: 5727, changePct: 0.4, open: 5730, high: 5765, low: 5710 },
  });
  assert.equal(overlaid[0].close, 5750);
  assert.equal(overlaid[0].change, 23);
  assert.equal(overlaid[0].isLiveQuote, true);
  assert.equal(rows[0].close, 5678);
});

test('applyQuotesToEvents updates CMP, dayChangePct, and re-anchors price targets without mutating input', () => {
  const sampleEvent = {
    id: 'tcs-1',
    symbol: 'TCS',
    currentPrice: 4224.3,
    dayChangePct: 1.46,
    expectedPctLow: 2,
    expectedPctHigh: 5,
    expectedPriceLow: 4308.79,
    expectedPriceHigh: 4435.52,
    scenarios: [
      {
        label: 'Base' as const,
        priceLow: 4308.79,
        priceHigh: 4435.52,
        returnPctLow: 2,
        returnPctHigh: 5,
        probability: 100,
        timeframe: '5D',
        factors: [],
        requiredConditions: [],
      },
    ],
  } as unknown as NewsIntelligenceEvent;

  const resolved = buildResolvedQuoteMap({
    requestedSymbols: ['TCS'],
    eodQuotes: {
      TCS: makeEod({ symbol: 'TCS', close: 2500, changePct: -1.0, tradeDate: '2026-12-24' }),
    },
  });

  const [updated] = applyQuotesToEvents([sampleEvent], resolved);
  assert.equal(sampleEvent.currentPrice, 4224.3); // original unmutated
  assert.equal(updated.currentPrice, 2500);
  assert.equal(updated.dayChangePct, -1.0);
  assert.equal(updated.quoteSource, 'eod');
  assert.equal(updated.expectedPriceLow, 2550);
  assert.equal(updated.expectedPriceHigh, 2625);
  assert.equal(updated.scenarios?.[0].priceLow, 2550);
  assert.equal(updated.scenarios?.[0].priceHigh, 2625);
});

test('formatQuoteBadge formats live, market, EOD, alias, and pending labels cleanly', () => {
  assert.equal(
    formatQuoteBadge({ source: 'live', exchange: 'NSE', displaySymbol: 'HAL', resolvedSymbol: 'HAL' }),
    'Live · NSE'
  );
  assert.equal(
    formatQuoteBadge({
      source: 'market',
      exchange: 'NSE',
      tradeDate: '2026-12-25',
      displaySymbol: 'HAL',
      resolvedSymbol: 'HAL',
    }),
    'Market · NSE · 25 Dec'
  );
  assert.equal(
    formatQuoteBadge({
      source: 'eod',
      exchange: 'NSE+BSE',
      tradeDate: '2026-12-24',
      displaySymbol: 'TATAMOTORS',
      resolvedSymbol: 'TMPV',
    }),
    'NSE EOD · 24 Dec (TMPV)'
  );
  assert.equal(
    formatQuoteBadge({
      source: 'market',
      provider: 'nse-live',
      exchange: 'NSE',
      tradeDate: '2026-12-25',
      displaySymbol: 'HAL',
      resolvedSymbol: 'HAL',
    }),
    'NSE Live · 25 Dec'
  );
  assert.equal(
    formatQuoteBadge({ source: 'none', displaySymbol: 'XYZ' }),
    'Quote pending'
  );
});
