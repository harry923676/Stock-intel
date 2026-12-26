import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEquityTokenMap,
  chunkExchangeTokens,
  classifySmartApiFailure,
  formatRemainingDuration,
  isPublicIpAddress,
  isSessionActive,
  isSmartApiAuthError,
  mapRawIndicesToMarketIndices,
  maskRelayHost,
  maskSecret,
  normalizeSmartApiQuote,
  parseAndValidateRelayUrl,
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

test('chunkExchangeTokens splits multi-exchange token lists into <=50-token batches', () => {
  const tokens = Array.from({ length: 120 }, (_, i) => String(1000 + i));
  const chunks = chunkExchangeTokens({ NFO: tokens, NSE: ['99926000'] }, 50);
  assert.equal(chunks.length, 3);
  const totalCount = chunks.reduce(
    (sum, c) => sum + (c.NFO?.length ?? 0) + (c.NSE?.length ?? 0),
    0
  );
  assert.equal(totalCount, 121);
  assert.equal((chunks[0].NFO?.length ?? 0) + (chunks[0].NSE?.length ?? 0), 50);
  assert.equal((chunks[1].NFO?.length ?? 0) + (chunks[1].NSE?.length ?? 0), 50);
  assert.equal((chunks[2].NFO?.length ?? 0) + (chunks[2].NSE?.length ?? 0), 21);
});

test('parseAndValidateRelayUrl and isPublicIpAddress accept valid HTTPS relays and block internal targets', () => {
  assert.deepEqual(parseAndValidateRelayUrl('  '), { ok: true, normalizedUrl: '', hostname: '' });
  const valid = parseAndValidateRelayUrl('https://angel-relay.example.in/proxy/');
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.normalizedUrl, 'https://angel-relay.example.in/proxy');
    assert.equal(maskRelayHost(valid.normalizedUrl), 'angel-relay.example.in');
  }

  assert.equal(parseAndValidateRelayUrl('http://angel-relay.example.in').ok, false);
  assert.equal(parseAndValidateRelayUrl('https://user:pass@angel-relay.example.in').ok, false);
  assert.equal(parseAndValidateRelayUrl('https://localhost:8443').ok, false);
  assert.equal(parseAndValidateRelayUrl('https://internal.local').ok, false);
  assert.equal(parseAndValidateRelayUrl('https://127.0.0.1').ok, false);
  assert.equal(parseAndValidateRelayUrl('https://169.254.169.254').ok, false);
  assert.equal(parseAndValidateRelayUrl('https://10.0.0.5').ok, false);
  assert.equal(parseAndValidateRelayUrl('https://192.168.1.10').ok, false);

  assert.equal(isPublicIpAddress('103.82.178.77'), true);
  assert.equal(isPublicIpAddress('127.0.0.1'), false);
  assert.equal(isPublicIpAddress('169.254.169.254'), false);
  assert.equal(isPublicIpAddress('172.18.0.1'), false);
  assert.equal(isPublicIpAddress('::1'), false);
  assert.equal(isPublicIpAddress('fe80::1'), false);
});

test('classifySmartApiFailure separates timeout, WAF 403, DNS/TLS, and broker rejections cleanly', () => {
  const timeoutErr = new Error('The operation was aborted due to timeout');
  timeoutErr.name = 'TimeoutError';
  const resTimeout = classifySmartApiFailure({ err: timeoutErr, isRelay: false });
  assert.equal(resTimeout.code, 'timeout');
  assert.match(resTimeout.message, /timed out/i);

  const resWaf = classifySmartApiFailure({
    httpStatus: 403,
    bodyText: '<HTML><TITLE>Access Denied</TITLE></HTML>',
    isRelay: false,
  });
  assert.equal(resWaf.code, 'waf_block');

  const dnsErr = Object.assign(new Error('getaddrinfo ENOTFOUND bad.relay.example'), {
    code: 'ENOTFOUND',
  });
  const resDns = classifySmartApiFailure({
    err: dnsErr,
    isRelay: true,
    targetHost: 'bad.relay.example',
  });
  assert.equal(resDns.code, 'dns_tls');

  const resBroker = classifySmartApiFailure({
    httpStatus: 200,
    apiMessage: 'Invalid TOTP',
  });
  assert.equal(resBroker.code, 'broker_rejected');
  assert.equal(resBroker.message, 'Invalid TOTP');
});

