/**
 * Shared NSE/BSE Market-Hours Calendar (Server + Client)
 * Trading window allowing live CMP refreshes: 09:00–15:30 IST (pre-open + regular)
 * on Monday–Friday excluding official NSE/BSE trading holidays.
 */

export type MarketSessionStatus =
  | 'PRE_OPEN'
  | 'MARKET_OPEN'
  | 'PRE_MARKET'
  | 'POST_MARKET'
  | 'WEEKEND_CLOSED'
  | 'HOLIDAY_CLOSED';

export interface MarketSessionSnapshot {
  status: MarketSessionStatus;
  isMarketHours: boolean;
  isHoliday: boolean;
  holidayName?: string;
  isTradingDay: boolean;
  istTime: string;
  istDateIso: string;
  lastTradingDateIso: string;
  nextOpenDateIso: string;
  nextOpenLabel: string;
  statusLabel: string;
}

export const MARKET_PRE_OPEN_MINUTES = 9 * 60; // 09:00 IST
export const MARKET_REGULAR_OPEN_MINUTES = 9 * 60 + 15; // 09:15 IST
export const MARKET_CLOSE_MINUTES = 15 * 60 + 30; // 15:30 IST

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Official weekday NSE/BSE equity trading holidays (2026–2027).
 * Special Muhurat Trading days (e.g. Diwali Laxmi Pujan 2027-10-29) are listed
 * as closed for standard 09:00–15:30 IST polling.
 */
export const NSE_TRADING_HOLIDAYS: Record<string, string> = {
  // 2026
  '2026-01-15': 'Municipal Election - Maharashtra',
  '2026-01-26': 'Republic Day',
  '2026-03-03': 'Holi',
  '2026-03-26': 'Shri Ram Navami',
  '2026-03-31': 'Shri Mahavir Jayanti',
  '2026-04-03': 'Good Friday',
  '2026-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2026-05-01': 'Maharashtra Day',
  '2026-05-28': 'Bakri Id',
  '2026-06-26': 'Muharram',
  '2026-09-14': 'Ganesh Chaturthi',
  '2026-10-02': 'Mahatma Gandhi Jayanti',
  '2026-10-20': 'Dussehra',
  '2026-11-10': 'Diwali-Balipratipada',
  '2026-11-24': 'Prakash Gurpurb Sri Guru Nanak Dev',
  '2026-12-25': 'Christmas',

  // 2027
  '2027-01-26': 'Republic Day',
  '2027-03-10': 'Id-Ul-Fitr (Ramadan Eid)',
  '2027-03-22': 'Holi',
  '2027-03-26': 'Good Friday',
  '2027-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2027-04-15': 'Shri Ram Navami',
  '2027-04-19': 'Shri Mahavir Jayanti',
  '2027-05-17': 'Bakri Id',
  '2027-06-16': 'Muharram',
  '2027-10-29': 'Diwali Laxmi Pujan',
};

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function toIstDateIso(istDate: Date): string {
  return istDate.toISOString().slice(0, 10);
}

export function getNseHolidayName(istDateIso: string): string | undefined {
  return NSE_TRADING_HOLIDAYS[istDateIso];
}

export function isNseTradingDateIso(istDateIso: string): boolean {
  const [y, m, d] = istDateIso.split('-').map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  if (day === 0 || day === 6) return false;
  return !NSE_TRADING_HOLIDAYS[istDateIso];
}

function findPrevTradingDateIso(istDate: Date, includeSelf: boolean): string {
  const cursor = new Date(istDate.getTime());
  if (!includeSelf) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  for (let i = 0; i < 15; i++) {
    const iso = toIstDateIso(cursor);
    if (isNseTradingDateIso(iso)) return iso;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return toIstDateIso(cursor);
}

function findNextTradingDateIso(istDate: Date, includeSelf: boolean): string {
  const cursor = new Date(istDate.getTime());
  if (!includeSelf) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  for (let i = 0; i < 15; i++) {
    const iso = toIstDateIso(cursor);
    if (isNseTradingDateIso(iso)) return iso;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return toIstDateIso(cursor);
}

export function formatShortTradingDate(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  if (!y || !m || !d) return dateIso;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${WEEKDAY_SHORT[dt.getUTCDay()]} ${String(d).padStart(2, '0')} ${MONTH_SHORT[m - 1]}`;
}

export function getMarketSessionSnapshot(now = new Date()): MarketSessionSnapshot {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  const ss = String(ist.getUTCSeconds()).padStart(2, '0');
  const istTime = `${hh}:${mm}:${ss} IST`;
  const istDateIso = toIstDateIso(ist);
  const day = ist.getUTCDay();
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const holidayName = getNseHolidayName(istDateIso);
  const isWeekend = day === 0 || day === 6;
  const isHoliday = !isWeekend && Boolean(holidayName);
  const isTradingDay = !isWeekend && !isHoliday;

  let status: MarketSessionStatus;
  if (isWeekend) {
    status = 'WEEKEND_CLOSED';
  } else if (isHoliday) {
    status = 'HOLIDAY_CLOSED';
  } else if (minutes >= MARKET_REGULAR_OPEN_MINUTES && minutes < MARKET_CLOSE_MINUTES) {
    status = 'MARKET_OPEN';
  } else if (minutes >= MARKET_PRE_OPEN_MINUTES && minutes < MARKET_REGULAR_OPEN_MINUTES) {
    status = 'PRE_OPEN';
  } else if (minutes < MARKET_PRE_OPEN_MINUTES) {
    status = 'PRE_MARKET';
  } else {
    status = 'POST_MARKET';
  }

  const isMarketHours = status === 'PRE_OPEN' || status === 'MARKET_OPEN';
  const lastTradingDateIso =
    status === 'MARKET_OPEN' || status === 'PRE_OPEN' || status === 'POST_MARKET'
      ? istDateIso
      : findPrevTradingDateIso(ist, false);
  const nextOpenDateIso =
    status === 'PRE_MARKET'
      ? istDateIso
      : isMarketHours
        ? istDateIso
        : findNextTradingDateIso(ist, false);

  const nextOpenLabel =
    nextOpenDateIso === istDateIso
      ? 'Today 09:00 IST'
      : `${formatShortTradingDate(nextOpenDateIso)} 09:00 IST`;

  const statusLabel =
    status === 'MARKET_OPEN'
      ? 'Market Open · Live'
      : status === 'PRE_OPEN'
        ? 'Pre-Open · Live'
        : status === 'HOLIDAY_CLOSED'
          ? `Holiday · ${holidayName}`
          : status === 'WEEKEND_CLOSED'
            ? 'Market Closed · Weekend'
            : status === 'PRE_MARKET'
              ? 'Pre-Market · Opens 09:00 IST'
              : 'Market Closed · Post-Close';

  return {
    status,
    isMarketHours,
    isHoliday,
    holidayName,
    isTradingDay,
    istTime,
    istDateIso,
    lastTradingDateIso,
    nextOpenDateIso,
    nextOpenLabel,
    statusLabel,
  };
}

/**
 * True when market is closed AND we have not yet captured the single closing sync
 * for `session.lastTradingDateIso`.
 */
export function shouldRunClosingSync(
  session: MarketSessionSnapshot,
  syncedClosingDateIso?: string | null
): boolean {
  if (session.isMarketHours) return false;
  return syncedClosingDateIso !== session.lastTradingDateIso;
}

/**
 * True when CMP data should be fetched right now:
 * either during live trading hours (09:00–15:30 IST) OR once for the closing sync.
 */
export function shouldRefreshCmpNow(
  session: MarketSessionSnapshot,
  syncedClosingDateIso?: string | null
): boolean {
  return session.isMarketHours || shouldRunClosingSync(session, syncedClosingDateIso);
}

/**
 * Evaluates whether a server-cached snapshot's `fetchedAt` ISO timestamp was
 * captured at or after the closing bell (15:30 IST) of `lastTradingDateIso`
 * (or on a later calendar day). Used to lock closing sync across server restarts.
 */
export function isSnapshotPostCloseSynced(
  fetchedAtIso: string | undefined | null,
  lastTradingDateIso: string
): boolean {
  if (!fetchedAtIso) return false;
  const ms = Date.parse(fetchedAtIso);
  if (!Number.isFinite(ms)) return false;
  const ist = new Date(ms + IST_OFFSET_MS);
  const fetchedDate = toIstDateIso(ist);
  if (fetchedDate > lastTradingDateIso) return true;
  if (fetchedDate < lastTradingDateIso) return false;
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return minutes >= MARKET_CLOSE_MINUTES;
}

export interface MarketSessionResponseMeta {
  status: MarketSessionStatus;
  isMarketHours: boolean;
  isHoliday: boolean;
  holidayName?: string;
  lastTradingDate: string;
  nextOpenLabel: string;
  statusLabel: string;
  closingSyncDone: boolean;
  refreshAllowed: boolean;
}

export function buildMarketSessionResponseMeta(
  session: MarketSessionSnapshot,
  closingSyncDone: boolean
): MarketSessionResponseMeta {
  return {
    status: session.status,
    isMarketHours: session.isMarketHours,
    isHoliday: session.isHoliday,
    holidayName: session.holidayName,
    lastTradingDate: session.lastTradingDateIso,
    nextOpenLabel: session.nextOpenLabel,
    statusLabel: session.statusLabel,
    closingSyncDone,
    refreshAllowed: session.isMarketHours || !closingSyncDone,
  };
}
