import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSavedStockDocId,
  DOC_ID_REGEX,
  normalizeSymbolInput,
  sanitizeDocId,
  sanitizePhotoUrl,
  sanitizeStockPayload,
  sanitizeWatchlistName,
} from './firestoreValidation.ts';

test('buildSavedStockDocId produces Firestore-safe IDs even for symbols with & or .', () => {
  const id = buildSavedStockDocId('wl-core', 'M&M');
  assert.equal(id, 'wl-core__M_M');
  assert.ok(DOC_ID_REGEX.test(id));
  assert.ok(id.length <= 128);

  const id2 = buildSavedStockDocId('wl with spaces!', 'BAJAJ-AUTO');
  assert.ok(DOC_ID_REGEX.test(id2));
});

test('normalizeSymbolInput rejects script/injection symbols and uppercases valid tickers', () => {
  assert.equal(normalizeSymbolInput(' m&m '), 'M&M');
  assert.equal(normalizeSymbolInput('BAJAJ-AUTO'), 'BAJAJ-AUTO');
  assert.equal(normalizeSymbolInput('500180'), '500180');
  assert.equal(normalizeSymbolInput('<script>alert(1)</script>'), null);
  assert.equal(normalizeSymbolInput(''), null);
});

test('sanitizeWatchlistName trims and clamps to 80 chars', () => {
  assert.equal(sanitizeWatchlistName('  Defence Picks  '), 'Defence Picks');
  assert.equal(sanitizeWatchlistName('   '), null);
  assert.equal(sanitizeWatchlistName('A'.repeat(120))?.length, 80);
});

test('sanitizePhotoUrl only keeps https URLs', () => {
  assert.equal(sanitizePhotoUrl('https://lh3.googleusercontent.com/avatar.png'), 'https://lh3.googleusercontent.com/avatar.png');
  assert.equal(sanitizePhotoUrl('javascript:alert(1)'), '');
  assert.equal(sanitizePhotoUrl('http://insecure.example.com/a.png'), '');
});

test('sanitizeStockPayload enforces enums, numeric bounds, and optional fields', () => {
  const valid = sanitizeStockPayload({
    symbol: 'carlindia',
    companyName: 'Carlsberg India Limited',
    exchanges: 'NSE+BSE',
    bseCode: '545083',
    isin: 'ine2pjk01022',
    segment: 'MAINBOARD',
    lastClose: 503.8,
    lastChangePct: 18.54,
    tradeDate: '2026-12-24',
  });
  assert.ok(valid);
  assert.equal(valid.symbol, 'CARLINDIA');
  assert.equal(valid.isin, 'INE2PJK01022');
  assert.equal(valid.exchanges, 'NSE+BSE');

  const clamped = sanitizeStockPayload({
    symbol: 'TEST',
    exchanges: 'CRYPTO',
    segment: 'OTC',
    lastClose: -99,
    lastChangePct: 50000,
  });
  assert.ok(clamped);
  assert.equal(clamped.exchanges, 'NSE');
  assert.equal(clamped.segment, 'MAINBOARD');
  assert.equal(clamped.lastClose, 0);
  assert.equal(clamped.lastChangePct, 10000);
  assert.equal(sanitizeDocId('weird id!'), 'weird_id');
});
