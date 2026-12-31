import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTop1000Universe,
  isEligibleMainboardTopUp,
  parseIndexConstituentCsv,
} from './top1000Builder.ts';
import type { ScreenerStock } from './screenerEngine.ts';

function makeStock(overrides: Partial<ScreenerStock> = {}): ScreenerStock {
  return {
    symbol: 'TEST',
    name: 'Test Industries Limited',
    exchanges: 'NSE+BSE',
    segment: 'MAINBOARD',
    isin: 'INE000A01011',
    bseCode: '500001',
    close: 100,
    prevClose: 99,
    changePct: 1,
    volume: 100000,
    turnoverCr: 10,
    nseClose: 100,
    bseClose: 100,
    spreadPct: 0,
    tradeDate: '2026-12-31',
    ...overrides,
  } as ScreenerStock;
}

test('parseIndexConstituentCsv parses official NSE CSVs and skips ETFs/dummy rows', () => {
  const csv = [
    'Company Name,Industry,Symbol,Series,ISIN Code',
    'Reliance Industries Ltd.,Oil Gas & Consumable Fuels,RELIANCE,EQ,INE002A01018',
    'Nippon India ETF Nifty BeES,ETF,NIFTYBEES,EQ,INF204KB14I2',
    'Dummy Corp,IT,DUMMYTEST,EQ,INE999A01011',
    '"Larsen & Toubro Ltd.",Construction,LT,EQ,INE018A01030',
  ].join('\n');
  const parsed = parseIndexConstituentCsv(csv);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].symbol, 'RELIANCE');
  assert.equal(parsed[1].symbol, 'LT');
});

test('isEligibleMainboardTopUp rejects SME, BSE-only, ETF, and non-equity instruments', () => {
  assert.equal(isEligibleMainboardTopUp(makeStock({ symbol: 'INFY' })), true);
  assert.equal(isEligibleMainboardTopUp(makeStock({ symbol: 'SMESTOCK', segment: 'SME' })), false);
  assert.equal(isEligibleMainboardTopUp(makeStock({ symbol: 'BSEONLY', exchanges: 'BSE' })), false);
  assert.equal(
    isEligibleMainboardTopUp(makeStock({ symbol: 'GOLDBEES', name: 'Nippon Gold ETF' })),
    false
  );
  assert.equal(
    isEligibleMainboardTopUp(makeStock({ symbol: 'EMBASSY', name: 'Embassy Office Parks REIT' })),
    false
  );
});

test('buildTop1000Universe prioritizes official index then ranks NSE Mainboard by turnover', () => {
  const official = [
    { symbol: 'RELIANCE', companyName: 'Reliance Industries', industry: 'Energy', isin: 'INE002A01018' },
    { symbol: 'TCS', companyName: 'TCS Ltd', industry: 'IT', isin: 'INE467B01029' },
  ];
  const pool = [
    makeStock({ symbol: 'RELIANCE', turnoverCr: 1500 }),
    makeStock({ symbol: 'LOWLIQ', turnoverCr: 1 }),
    makeStock({ symbol: 'HIGHLIQ', turnoverCr: 500 }),
    makeStock({ symbol: 'MIDLIQ', turnoverCr: 120 }),
    makeStock({ symbol: 'SMEBIG', segment: 'SME', turnoverCr: 9999 }),
  ];

  const res = buildTop1000Universe(official, pool, 4);
  assert.equal(res.totalCount, 4);
  assert.equal(res.officialCount, 2);
  assert.equal(res.topUpCount, 2);
  assert.deepEqual(res.symbols, ['RELIANCE', 'TCS', 'HIGHLIQ', 'MIDLIQ']);
  assert.equal(res.items[0].source, 'OFFICIAL_INDEX');
  assert.equal(res.items[2].source, 'TURNOVER_TOPUP');
});
