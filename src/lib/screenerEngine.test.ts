import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildScreenerCsv,
  classifySegment,
  computeUniverseCounts,
  filterAndSortStocks,
  getRecentIstTradingDates,
  mergeExchangeData,
  parseBseBhavCsv,
  parseCsvLine,
  parseNseBhavCsv,
  parseNseMasterCsv,
} from './screenerEngine.ts';

test('parseCsvLine handles quoted commas and escaped double quotes', () => {
  const row = parseCsvLine('500001,"Acme, ""Global"" Ltd.",EQ,100');
  assert.deepEqual(row, ['500001', 'Acme, "Global" Ltd.', 'EQ', '100']);
});

test('parseNseMasterCsv parses symbols, names, listing dates, and ISINs', () => {
  const csv = [
    'SYMBOL,NAME OF COMPANY, SERIES, DATE OF LISTING, PAID UP VALUE, MARKET LOT, ISIN NUMBER, FACE VALUE',
    'HAL,Hindustan Aeronautics Limited,EQ,28-MAR-2018,5,1,INE066F01020,5',
    'THEJO,Thejo Engineering Limited,SM,18-SEP-2012,10,300,INE121N01019,10',
  ].join('\n');
  const rows = parseNseMasterCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].symbol, 'HAL');
  assert.equal(rows[0].isin, 'INE066F01020');
  assert.equal(rows[0].listingDate, '2018-03-28');
  assert.equal(rows[1].faceValue, 10);
});

test('parseNseBhavCsv converts turnover from lacs to crores and handles missing delivery', () => {
  const csv = [
    'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER',
    '360ONE, EQ, 24-Dec-2026, 1262.00, 1262.00, 1263.90, 1233.30, 1233.70, 1233.70, 1245.21, 517379, 6442.46, 13967, 307595, 59.45',
    '21STCENMGM, BE, 24-Dec-2026, 50.64, 52.90, 52.95, 48.96, 50.99, 50.96, 50.75, 6830, 3.47, 26, -, -',
  ].join('\n');
  const rows = parseNseBhavCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].tradeDate, '2026-12-24');
  assert.equal(rows[0].turnoverCr, 64.425);
  assert.equal(rows[0].deliveryPct, 59.45);
  assert.equal(rows[1].deliveryPct, null);
  assert.equal(rows[1].deliveryQty, null);
});

test('parseBseBhavCsv extracts BSE UDiFF STK rows and converts INR turnover to crores', () => {
  const csv = [
    'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4',
    '2026-12-24,2026-12-24,CM,BSE,STK,500002,INE117A01022,ABB,A,,,,,ABB INDIA LIMITED,7543.45,7610.55,7535.05,7572.00,7572.00,7560.00,,7570.00,,,2822,21355001.00,370,F1,1,,,,,',
    '2026-12-24,2026-12-24,CM,BSE,BND,999999,INE999A00000,BOND1,F,,,,,IGNORED BOND,100,100,100,100,100,100,,100,,,10,1000.00,1,F1,1,,,,,',
  ].join('\n');
  const rows = parseBseBhavCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bseCode, '500002');
  assert.equal(rows[0].turnoverCr, 2.136);
});

test('mergeExchangeData deduplicates dual-listed stocks by ISIN and keeps NSE-only and BSE-only', () => {
  const nseMaster = parseNseMasterCsv(
    [
      'SYMBOL,NAME OF COMPANY, SERIES, DATE OF LISTING, PAID UP VALUE, MARKET LOT, ISIN NUMBER, FACE VALUE',
      'ABB,ABB India Limited,EQ,08-FEB-1995,2,1,INE117A01022,2',
      'ONLYNSE,Only NSE Limited,EQ,01-JAN-2024,10,1,INE000A01001,10',
    ].join('\n')
  );
  const nseBhav = parseNseBhavCsv(
    [
      'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER',
      'ABB, EQ, 24-Dec-2026, 7560, 7550, 7610, 7530, 7575, 7575, 7570, 100000, 7570, 4000, 62000, 62.00',
      'ABB, BE, 24-Dec-2026, 7560, 7550, 7560, 7550, 7555, 7555, 7555, 50, 3.7, 2, -, -',
      'ONLYNSE, EQ, 24-Dec-2026, 100, 104, 108, 102, 106, 106, 105, 50000, 52.5, 900, 35000, 70.00',
    ].join('\n')
  );
  const bseBhav = parseBseBhavCsv(
    [
      'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4',
      '2026-12-24,2026-12-24,CM,BSE,STK,500002,INE117A01022,ABB,A,,,,,ABB INDIA LIMITED,7543,7610,7535,7572,7572,7560,,7570,,,10000,75700000.00,400,F1,1,,,,,',
      '2026-12-24,2026-12-24,CM,BSE,STK,531234,INE111B01011,ONLYBSE,X,,,,,ONLY BSE LIMITED,200,205,190,192,192,200,,192,,,2000,384000.00,50,F1,1,,,,,',
    ].join('\n')
  );

  const merged = mergeExchangeData(nseMaster, nseBhav, bseBhav);
  assert.equal(merged.length, 3);

  const abb = merged.find((s) => s.symbol === 'ABB')!;
  assert.equal(abb.exchanges, 'NSE+BSE');
  assert.equal(abb.bseCode, '500002');
  assert.equal(abb.bseGroup, 'A');
  assert.equal(abb.nseSeries, 'EQ');
  assert.equal(abb.volume, 110000);
  assert.equal(abb.nseClose, 7575);
  assert.equal(abb.bseClose, 7572);

  const onlyNse = merged.find((s) => s.symbol === 'ONLYNSE')!;
  assert.equal(onlyNse.exchanges, 'NSE');
  assert.equal(onlyNse.gapPct, 4);

  const onlyBse = merged.find((s) => s.symbol === 'ONLYBSE')!;
  assert.equal(onlyBse.exchanges, 'BSE');
  assert.equal(onlyBse.changePct, -4);

  const counts = computeUniverseCounts(merged);
  assert.equal(counts.dualListed, 1);
  assert.equal(counts.nseOnly, 1);
  assert.equal(counts.bseOnly, 1);
  assert.equal(counts.total, 3);
});

test('filterAndSortStocks applies exchange, delivery, trend, and search filters accurately', () => {
  const nseMaster = parseNseMasterCsv(
    [
      'SYMBOL,NAME OF COMPANY, SERIES, DATE OF LISTING, PAID UP VALUE, MARKET LOT, ISIN NUMBER, FACE VALUE',
      'ALPHA,Alpha Defence Ltd,EQ,01-JAN-2020,10,1,INE100A01001,10',
      'BETA,Beta Power Ltd,SM,01-JAN-2021,10,100,INE200A01002,10',
    ].join('\n')
  );
  const nseBhav = parseNseBhavCsv(
    [
      'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER',
      'ALPHA, EQ, 24-Dec-2026, 100, 101, 110, 100, 109.5, 109.5, 106, 200000, 21200, 5000, 140000, 70',
      'BETA, SM, 24-Dec-2026, 50, 50, 51, 45, 45.5, 45.5, 48, 20000, 96, 120, 8000, 40',
    ].join('\n')
  );
  const bseBhav = parseBseBhavCsv(
    [
      'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4',
      '2026-12-24,2026-12-24,CM,BSE,STK,540001,INE300A01003,GAMMA,F,,,,,GAMMA BOND,100,100,100,100,100,100,,100,,,1000,100000,5,F1,1,,,,,',
    ].join('\n')
  );

  const stocks = mergeExchangeData(nseMaster, nseBhav, bseBhav);
  assert.equal(classifySegment(undefined, 'F'), 'OTHER');

  const equityRes = filterAndSortStocks(stocks, { segment: 'EQUITY' });
  assert.equal(equityRes.total, 2);
  assert.equal(equityRes.summary.advancers, 1);
  assert.equal(equityRes.summary.decliners, 1);

  const nearHigh = filterAndSortStocks(stocks, { segment: 'EQUITY', trend: 'NEAR_HIGH', minDeliveryPct: 60 });
  assert.equal(nearHigh.total, 1);
  assert.equal(nearHigh.items[0].symbol, 'ALPHA');

  const smeOnly = filterAndSortStocks(stocks, { segment: 'SME' });
  assert.equal(smeOnly.total, 1);
  assert.equal(smeOnly.items[0].symbol, 'BETA');

  const allRes = filterAndSortStocks(stocks, { segment: 'ALL', bseGroup: 'F' });
  assert.equal(allRes.total, 1);
  assert.equal(allRes.items[0].symbol, 'GAMMA');
});

test('getRecentIstTradingDates skips weekends', () => {
  // Sunday 27 Dec 2026 UTC 06:00 -> Sunday IST
  const dates = getRecentIstTradingDates(new Date('2026-12-27T06:00:00Z'), 3);
  assert.equal(dates.length, 3);
  assert.equal(dates[0].iso, '2026-12-25');
  assert.equal(dates[0].nseDdMmYyyy, '25122026');
  assert.equal(dates[0].bseYyMmDd, '20261225');
});

test('buildScreenerCsv protects against formula injection while keeping numbers numeric', () => {
  const nseBhav = parseNseBhavCsv(
    [
      'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER',
      'TESTCO, EQ, 24-Dec-2026, 100, 100, 101, 90, 95, 95, 96, 1000, 10, 5, 500, 50',
    ].join('\n')
  );
  const stocks = mergeExchangeData(
    [{ symbol: 'TESTCO', name: '=cmd|calc!A0', series: 'EQ', listingDate: '2020-01-01', isin: 'INE123' }],
    nseBhav,
    []
  );
  const csv = buildScreenerCsv(stocks);
  assert.ok(csv.includes("'=cmd|calc!A0"));
  assert.ok(csv.includes(',-5,'));
  assert.ok(!csv.includes("'-5"));
});
