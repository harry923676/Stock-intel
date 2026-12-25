import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEquityTokenMap,
  formatRemainingDuration,
  isSessionActive,
  isSmartApiAuthError,
  mapRawIndicesToMarketIndices,
  maskSecret,
  normalizeSmartApiQuote,
  parseTotpInput,
  SMARTAPI_SESSION_TTL_MS,
} from './smartApiEngine.ts';

test('maskSecret obscures middle characters safely', () => {
  assert.equal(maskSecret('A12345678'), 'A1*****78');
  assert.equal(maskSecret('ab12'), '****');
  assert.equal(maskSecret(''), '');
});

test('isSessionActive and formatRemainingDuration enforce 24h window', () => {
  const now = 1_700_000_000_000;
  const expires = now + SMARTAPI_SESSION_TTL_MS;
  assert.equal(isSessionActive(expires, now), true);
  assert.equal(isSessionActive(expires, expires), false);
  assert.equal(isSessionActive(expires, expires + 1000), false);
  assert.equal(formatRemainingDuration(now + 23 * 3600_000 + 45 * 60_000, now), '23h 45m');
  assert.equal(formatRemainingDuration(now + 12 * 60_000, now), '12m');
  assert.equal(formatRemainingDuration(now - 5000, now), 'Expired');
});

test('parseTotpInput validates strictly 6 numeric digits', () => {
  assert.equal(parseTotpInput('123456'), '123456');
  assert.equal(parseTotpInput('123 456'), '123456');
  assert.equal(parseTotpInput('12345'), null);
  assert.equal(parseTotpInput('1234567'), null);
  assert.equal(parseTotpInput('12a456'), null);
});

test('normalizeSmartApiQuote calculates change and percent fallback accurately', () => {
  const q = normalizeSmartApiQuote({
    exchange: 'NSE',
    symbolToken: '3045',
    tradingSymbol: 'SBIN-EQ',
    ltp: 820,
    open: 805,
    high: 825,
    low: 802,
    close: 800,
    tradeVolume: 1200000,
  });
  assert.ok(q);
  assert.equal(q.change, 20);
  assert.equal(q.changePct, 2.5);
  assert.equal(q.prevClose, 800);
  assert.equal(normalizeSmartApiQuote({ exchange: 'NSE', symbolToken: '1', ltp: 0 }), null);
});

test('mapRawIndicesToMarketIndices maps Angel One index tokens to MarketIndex array', () => {
  const result = mapRawIndicesToMarketIndices([
    { exchange: 'NSE', symbolToken: '99926000', ltp: 24910.5, close: 24800, netChange: 110.5, percentChange: 0.45 },
    { exchange: 'BSE', symbolToken: '99919000', ltp: 82100.2, close: 81750, netChange: 350.2, percentChange: 0.43 },
  ]);
  assert.equal(result.length, 2);
  assert.equal(result[0].symbol, 'NIFTY 50');
  assert.equal(result[0].value, 24910.5);
  assert.equal(result[1].symbol, 'SENSEX');
});

test('buildEquityTokenMap prefers NSE -EQ over other series and maps BSE fallback', () => {
  const map = buildEquityTokenMap([
    { token: '11536', symbol: 'TCS-EQ', name: 'TCS', exch_seg: 'NSE' },
    { token: '11537', symbol: 'TCS-BE', name: 'TCS', exch_seg: 'NSE' },
    { token: '532540', symbol: 'TCS', name: 'TCS', exch_seg: 'BSE' },
    { token: '500112', symbol: 'BSEONLY', name: 'BSE Only Co', exch_seg: 'BSE' },
  ]);
  assert.deepEqual(map.get('TCS'), { exchange: 'NSE', token: '11536', tradingSymbol: 'TCS-EQ' });
  assert.deepEqual(map.get('BSEONLY'), { exchange: 'BSE', token: '500112', tradingSymbol: 'BSEONLY' });
  assert.deepEqual(map.get('500112'), { exchange: 'BSE', token: '500112', tradingSymbol: 'BSEONLY' });
});

test('isSmartApiAuthError detects expired token codes and messages', () => {
  assert.equal(isSmartApiAuthError('AG8001', ''), true);
  assert.equal(isSmartApiAuthError('', 'Invalid Token provided'), true);
  assert.equal(isSmartApiAuthError('AB1004', 'Too many requests'), false);
});
