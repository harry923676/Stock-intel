import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStockHistoryFromYahoo,
  buildUnifiedMarketIndices,
  parseNseIndexCloseCsv,
  parseYahooChartQuote,
} from './marketFeedEngine.ts';
import type { MarketIndex } from '../types/market.ts';

test('parseNseIndexCloseCsv extracts official NSE index values, points change, and % change', () => {
  const sampleCsv = [
    'Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,Points Change,Change(%),Volume,Turnover (Rs. Cr.),P/E,P/B,Div Yield',
    'Nifty 50,24-12-2026,25490.45,25496.25,25253,25280.4,-245.6,-.96,201792784,19347.86,20.59,3.1,1.35',
    'Nifty Bank,24-12-2026,62907.85,63235.45,62666,62977.1,-13.4,-.02,595264428,6694.92,13.92,1.9,.99',
    'India VIX,24-12-2026,14.1,14.8,13.6,13.95,-0.15,-1.06,-,-,-,-,-',
  ].join('\n');

  const rows = parseNseIndexCloseCsv(sampleCsv);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].indexName, 'Nifty 50');
  assert.equal(rows[0].indexDate, '2026-12-24');
  assert.equal(rows[0].close, 25280.4);
  assert.equal(rows[0].change, -245.6);
  assert.equal(rows[0].changePct, -0.96);
  assert.equal(rows[2].indexName, 'India VIX');
  assert.equal(rows[2].close, 13.95);
});

test('parseYahooChartQuote uses true 1-day previous bar close instead of 5d chartPreviousClose', () => {
  const payload = {
    chart: {
      result: [
        {
          meta: {
            symbol: '^NSEI',
            exchangeName: 'NSI',
            regularMarketTime: 1798107068,
            regularMarketPrice: 25280.4,
            chartPreviousClose: 25728.55, // 5-day ago close (must NOT be used when prev bar exists)
            regularMarketDayHigh: 25496.25,
            regularMarketDayLow: 25253.0,
            fiftyTwoWeekHigh: 26373.2,
            fiftyTwoWeekLow: 22179.9,
          },
          timestamp: [1797997500, 1798083900],
          indicators: {
            quote: [
              {
                open: [25600, 25490.45],
                high: [25650, 25496.25],
                low: [25480, 25253],
                close: [25526.0, 25280.4],
                volume: [220400, 201800],
              },
            ],
          },
        },
      ],
    },
  };

  const parsed = parseYahooChartQuote(payload);
  assert.ok(parsed);
  assert.equal(parsed.price, 25280.4);
  assert.equal(parsed.prevClose, 25526.0);
  assert.equal(parsed.change, -245.6);
  assert.equal(parsed.changePct, -0.96);
  assert.equal(parsed.week52High, 26373.2);
  assert.equal(parsed.week52Low, 22179.9);
});

test('buildUnifiedMarketIndices enforces SmartAPI Live > Real Delayed/NSE EOD across all 10 slots', () => {
  const smartIndices: MarketIndex[] = [
    {
      id: 'idx-nifty',
      symbol: 'NIFTY 50',
      name: 'NIFTY 50',
      region: 'India',
      value: 25350.0,
      change: 69.6,
      changePct: 0.28,
      status: 'Live',
      updatedAt: '2026-12-26T04:00:00Z',
    },
  ];
  const nseRows = parseNseIndexCloseCsv(
    [
      'Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,Points Change,Change(%),Volume,Turnover (Rs. Cr.),P/E,P/B,Div Yield',
      'Nifty 50,24-12-2026,25490.45,25496.25,25253,25280.4,-245.6,-.96,201792784,19347.86,20.59,3.1,1.35',
      'Nifty Bank,24-12-2026,62907.85,63235.45,62666,62977.1,-13.4,-.02,595264428,6694.92,13.92,1.9,.99',
    ].join('\n')
  );

  const merged = buildUnifiedMarketIndices({
    smartApiIndices: smartIndices,
    nseIndexRows: nseRows,
    yahooBySymbol: {
      '^BSESN': {
        yahooSymbol: '^BSESN',
        exchange: 'BSE',
        price: 83412.5,
        prevClose: 84000,
        change: -587.5,
        changePct: -0.7,
        open: 83900,
        high: 84100,
        low: 83200,
        volume: 0,
        week52High: 86000,
        week52Low: 74000,
        updatedAt: '2026-12-24T10:00:00Z',
        tradeDate: '2026-12-24',
      },
      'USDINR=X': {
        yahooSymbol: 'USDINR=X',
        exchange: 'CCY',
        price: 92.93,
        prevClose: 92.83,
        change: 0.1,
        changePct: 0.11,
        open: 92.85,
        high: 93.0,
        low: 92.8,
        volume: 0,
        week52High: 97,
        week52Low: 85,
        updatedAt: '2026-12-26T04:00:00Z',
        tradeDate: '2026-12-26',
      },
    },
    niftyFutures: {
      price: 25390,
      prevClose: 25580,
      change: -190,
      changePct: -0.74,
      tradeDate: '2026-12-24',
    },
  });

  const nifty = merged.find((m) => m.symbol === 'NIFTY 50');
  const sensex = merged.find((m) => m.symbol === 'SENSEX');
  const banknifty = merged.find((m) => m.symbol === 'BANKNIFTY');
  const niftyFut = merged.find((m) => m.symbol === 'NIFTY FUT');
  const usd = merged.find((m) => m.symbol === 'USD/INR');

  assert.equal(nifty?.status, 'Live');
  assert.equal(nifty?.value, 25350);
  assert.equal(sensex?.status, 'Delayed');
  assert.equal(sensex?.value, 83412.5);
  assert.equal(banknifty?.status, 'NSE EOD');
  assert.equal(banknifty?.value, 62977.1);
  assert.equal(niftyFut?.value, 25390);
  assert.equal(usd?.value, 92.93);
});

test('buildStockHistoryFromYahoo builds chronological OHLC candles and derives EMA/SMA/RSI/ATR/52W bounds', () => {
  const baseTs = 1796000000;
  const count = 25;
  const timestamps = Array.from({ length: count }, (_, i) => baseTs + i * 86400);
  const closes = Array.from({ length: count }, (_, i) => 5500 + i * 10);
  const payload = {
    chart: {
      result: [
        {
          meta: {
            symbol: 'HAL.NS',
            exchangeName: 'NSI',
            regularMarketTime: timestamps[count - 1],
            regularMarketPrice: closes[count - 1],
            previousClose: closes[count - 2],
            regularMarketVolume: 900000,
            fiftyTwoWeekHigh: 5950,
            fiftyTwoWeekLow: 4100,
          },
          timestamp: timestamps,
          indicators: {
            quote: [
              {
                open: closes.map((c) => c - 15),
                high: closes.map((c) => c + 25),
                low: closes.map((c) => c - 25),
                close: closes,
                volume: closes.map(() => 600000),
              },
            ],
          },
        },
      ],
    },
  };

  const hist = buildStockHistoryFromYahoo({
    symbol: 'HAL',
    resolvedSymbol: 'HAL',
    payload,
  });

  assert.ok(hist);
  assert.equal(hist.candles.length, 25);
  assert.equal(hist.latestPrice, 5740);
  assert.equal(hist.week52High, 5950);
  assert.equal(hist.week52Low, 4100);
  assert.ok(hist.ema9 !== null && hist.ema9 > 5600);
  assert.ok(hist.sma20 !== null && hist.sma20 > 5500);
  assert.ok(hist.rsi14 !== null && hist.rsi14 > 70);
  assert.equal(hist.atr14, 50);
  assert.equal(hist.relativeVolume, 1.5);
});

test('buildUnifiedMarketIndices prioritizes NSE Live over Yahoo/EOD when SmartAPI is disconnected', () => {
  const nseRows = parseNseIndexCloseCsv(
    [
      'Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,Points Change,Change(%),Volume,Turnover (Rs. Cr.),P/E,P/B,Div Yield',
      'Nifty 50,24-12-2026,25490.45,25496.25,25253,25280.4,-245.6,-.96,201792784,19347.86,20.59,3.1,1.35',
    ].join('\n')
  );

  const merged = buildUnifiedMarketIndices({
    nseLiveByName: {
      'NIFTY 50': {
        indexName: 'NIFTY 50',
        value: 25390.2,
        prevClose: 25280.4,
        change: 109.8,
        changePct: 0.43,
        open: 25310,
        high: 25405,
        low: 25275,
        tradeDate: '2026-12-26',
        updatedAt: '2026-12-26T05:00:00Z',
      },
    },
    nseIndexRows: nseRows,
  });

  const nifty = merged.find((m) => m.symbol === 'NIFTY 50');
  assert.equal(nifty?.status, 'NSE Live');
  assert.equal(nifty?.value, 25390.2);
  assert.equal(nifty?.changePct, 0.43);
});

