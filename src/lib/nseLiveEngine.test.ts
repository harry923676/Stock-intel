import assert from 'node:assert/strict';
import test from 'node:test';
import {
  convertNseOptionChainV3ToOverlay,
  formatIsoToNseExpiry,
  nseEquityQuoteToMarketInput,
  parseNseAllIndices,
  parseNseNextEquityQuote,
  parseNseTimestampToIsoDate,
} from './nseLiveEngine.ts';

test('formatIsoToNseExpiry and parseNseTimestampToIsoDate convert dates cleanly', () => {
  assert.equal(formatIsoToNseExpiry('2026-12-29'), '29-Dec-2026');
  assert.equal(formatIsoToNseExpiry('2027-01-05'), '05-Jan-2027');
  assert.equal(parseNseTimestampToIsoDate('24-Dec-2026 15:45:00'), '2026-12-24');
  assert.equal(parseNseTimestampToIsoDate('invalid'), '');
});

test('parseNseAllIndices extracts NSE Live index prices and changes', () => {
  const parsed = parseNseAllIndices({
    timestamp: '26-Dec-2026 11:30',
    data: [
      {
        index: 'NIFTY 50',
        indexSymbol: 'NIFTY 50',
        last: 25410.25,
        variation: 129.85,
        percentChange: 0.51,
        open: 25320,
        high: 25430,
        low: 25295,
        previousClose: 25280.4,
      },
      {
        index: 'INDIA VIX',
        last: 12.66,
        variation: -0.41,
        percentChange: -3.19,
        previousClose: 13.07,
      },
    ],
  });

  assert.equal(parsed['NIFTY 50']?.value, 25410.25);
  assert.equal(parsed['NIFTY 50']?.change, 129.85);
  assert.equal(parsed['NIFTY 50']?.tradeDate, '2026-12-26');
  assert.equal(parsed['INDIA VIX']?.value, 12.66);
});

test('parseNseNextEquityQuote extracts live equity LTP and maps provider nse-live', () => {
  const parsed = parseNseNextEquityQuote({
    equityResponse: [
      {
        lastUpdateTime: '24-Dec-2026 15:59:00',
        metaData: {
          symbol: 'HAL',
          companyName: 'Hindustan Aeronautics Limited',
          isinCode: 'INE066F01020',
          open: 5736,
          dayHigh: 5776,
          dayLow: 5655,
          previousClose: 5727,
          closePrice: 5678,
          change: -49,
          pChange: -0.86,
        },
        tradeInfo: {
          lastPrice: 5678,
          totalTradedVolume: 655329,
          deliveryToTradedQuantity: 44.4,
        },
      },
    ],
  });

  assert.ok(parsed);
  assert.equal(parsed.symbol, 'HAL');
  assert.equal(parsed.ltp, 5678);
  assert.equal(parsed.volume, 655329);
  assert.equal(parsed.tradeDate, '2026-12-24');

  const input = nseEquityQuoteToMarketInput(parsed);
  assert.equal(input.provider, 'nse-live');
  assert.equal(input.ltp, 5678);
});

test('convertNseOptionChainV3ToOverlay scales lots to shares and skips stale LTP on zero-volume strikes', () => {
  const res = convertNseOptionChainV3ToOverlay({
    lotSize: 65,
    payload: {
      records: {
        timestamp: '26-Dec-2026 11:15:00',
        underlyingValue: 25280.4,
        data: [
          {
            strikePrice: 25300,
            CE: {
              strikePrice: 25300,
              lastPrice: 185.5,
              change: 22.0,
              totalTradedVolume: 1000,
              openInterest: 2000,
              changeinOpenInterest: 300,
              impliedVolatility: 14.2,
              buyPrice1: 185.1,
              sellPrice1: 185.8,
            },
            PE: {
              strikePrice: 25300,
              lastPrice: 999.0, // stale LTP on 0-volume strike must NOT overwrite settlement
              change: 0,
              totalTradedVolume: 0,
              openInterest: 500,
              changeinOpenInterest: 0,
              impliedVolatility: 0,
              buyPrice1: 192.0,
              sellPrice1: 195.0,
            },
          },
        ],
      },
    },
  });

  assert.ok(res);
  assert.equal(res.spotPrice, 25280.4);
  assert.equal(res.tradeDate, '2026-12-26');
  assert.equal(res.overlay.length, 2);

  const ce = res.overlay.find((o) => o.optionType === 'CE');
  assert.ok(ce);
  assert.equal(ce.ltp, 185.5);
  assert.equal(ce.prevClose, 163.5);
  assert.equal(ce.oi, 130000);
  assert.equal(ce.oiChange, 19500);
  assert.equal(ce.volume, 65000);
  assert.equal(ce.ivPct, 14.2);

  const pe = res.overlay.find((o) => o.optionType === 'PE');
  assert.ok(pe);
  assert.equal(pe.ltp, undefined);
  assert.equal(pe.oi, 32500);
  assert.equal(pe.bidPrice, 192);
  assert.equal(pe.askPrice, 195);
});
