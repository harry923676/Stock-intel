import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDeepVerifyKey,
  deduplicateIndependentOutlets,
  parseNseFiiDiiResponse,
} from './fiiDiiParser.ts';

test('parseNseFiiDiiResponse parses live NSE provisional JSON including negative outflows', () => {
  const sample = [
    { buyValue: '14878.33', category: 'DII', date: '31-Dec-2026', netValue: '1282.5', sellValue: '13595.83' },
    { buyValue: '8,812.41', category: 'FII/FPI', date: '31-Dec-2026', netValue: '-1,492.62', sellValue: '10,305.03' },
  ];
  const parsed = parseNseFiiDiiResponse(sample, '2026-12-31T14:00:00.000Z');
  assert.ok(parsed);
  assert.equal(parsed.date, '31-Dec-2026');
  assert.equal(parsed.fii.buyCr, 8812.41);
  assert.equal(parsed.fii.sellCr, 10305.03);
  assert.equal(parsed.fii.netCr, -1492.62);
  assert.equal(parsed.dii.netCr, 1282.5);
  assert.equal(parsed.combinedNetCr, -210.12);
});

test('parseNseFiiDiiResponse rejects malformed or incomplete payloads without fabricating numbers', () => {
  assert.equal(parseNseFiiDiiResponse([]), null);
  assert.equal(parseNseFiiDiiResponse([{ category: 'DII', buyValue: '100', sellValue: '50' }]), null);
  assert.equal(parseNseFiiDiiResponse({ error: 'blocked' }), null);
});

test('buildDeepVerifyKey and deduplicateIndependentOutlets normalize duplicates deterministically', () => {
  const k1 = buildDeepVerifyKey('aplltd', '2026-12-31T08:00:00Z', 'Alembic Pharma Gets USFDA Approval!');
  const k2 = buildDeepVerifyKey('APLLTD', '2026-12-31T12:00:00Z', 'Alembic Pharma Gets USFDA Approval');
  assert.equal(k1, k2);

  const dedup = deduplicateIndependentOutlets([
    { sourceName: 'Economic Times', url: 'https://economictimes.indiatimes.com/a' },
    { sourceName: 'The Economic Times', url: 'https://economictimes.indiatimes.com/b' },
    { sourceName: 'Business Standard', url: 'https://www.business-standard.com/c' },
    { sourceName: 'Mint', url: 'https://www.livemint.com/d' },
  ]);
  assert.equal(dedup.length, 3);
});
