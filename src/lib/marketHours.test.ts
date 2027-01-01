import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getMarketSessionSnapshot,
  isSnapshotPostCloseSynced,
  shouldRefreshCmpNow,
  shouldRunClosingSync,
} from './marketHours.ts';

function ist(isoNoOffset: string): Date {
  return new Date(`${isoNoOffset}+05:30`);
}

test('allows pre-open from 09:00 to 09:14 IST on trading weekday', () => {
  const s = getMarketSessionSnapshot(ist('2027-01-04T09:00:00'));
  assert.equal(s.status, 'PRE_OPEN');
  assert.equal(s.isMarketHours, true);
  assert.equal(s.lastTradingDateIso, '2027-01-04');
  assert.equal(shouldRefreshCmpNow(s, '2027-01-01'), true);
});

test('allows regular market from 09:15 to 15:29 IST', () => {
  const s = getMarketSessionSnapshot(ist('2027-01-04T12:30:00'));
  assert.equal(s.status, 'MARKET_OPEN');
  assert.equal(s.isMarketHours, true);
  assert.equal(shouldRunClosingSync(s, null), false);
});

test('closes at exactly 15:30 IST and permits exactly one closing sync', () => {
  const s = getMarketSessionSnapshot(ist('2027-01-04T15:30:00'));
  assert.equal(s.status, 'POST_MARKET');
  assert.equal(s.isMarketHours, false);
  assert.equal(s.lastTradingDateIso, '2027-01-04');
  assert.equal(shouldRunClosingSync(s, '2027-01-01'), true);
  assert.equal(shouldRefreshCmpNow(s, '2027-01-01'), true);
  assert.equal(shouldRunClosingSync(s, '2027-01-04'), false);
  assert.equal(shouldRefreshCmpNow(s, '2027-01-04'), false);
});

test('marks weekends closed with previous Friday as lastTradingDateIso', () => {
  const sat = getMarketSessionSnapshot(ist('2027-01-02T11:00:00'));
  assert.equal(sat.status, 'WEEKEND_CLOSED');
  assert.equal(sat.isMarketHours, false);
  assert.equal(sat.lastTradingDateIso, '2027-01-01');
  assert.equal(sat.nextOpenDateIso, '2027-01-04');
});

test('marks official NSE holiday closed with holiday name and skips to next weekday', () => {
  const rep = getMarketSessionSnapshot(ist('2027-01-26T10:30:00'));
  assert.equal(rep.status, 'HOLIDAY_CLOSED');
  assert.equal(rep.isHoliday, true);
  assert.equal(rep.holidayName, 'Republic Day');
  assert.equal(rep.isMarketHours, false);
  assert.equal(rep.lastTradingDateIso, '2027-01-25');
  assert.equal(rep.nextOpenDateIso, '2027-01-27');
});

test('detects post-close synced timestamps accurately across restarts', () => {
  assert.equal(isSnapshotPostCloseSynced('2027-01-01T09:59:00Z', '2027-01-01'), false); // 15:29 IST
  assert.equal(isSnapshotPostCloseSynced('2027-01-01T10:00:00Z', '2027-01-01'), true); // 15:30 IST
  assert.equal(isSnapshotPostCloseSynced('2027-01-02T05:00:00Z', '2027-01-01'), true); // Next day
  assert.equal(isSnapshotPostCloseSynced('2026-12-31T11:00:00Z', '2027-01-01'), false); // Older day
});
