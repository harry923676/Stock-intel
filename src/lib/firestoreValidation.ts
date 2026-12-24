// Pure validation & sanitization helpers synchronized verbatim with firebase-blueprint.json & firestore.rules.

export const DOC_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
export const SYMBOL_REGEX = /^[A-Z0-9&._-]+$/;

export const MAX_DISPLAY_NAME = 120;
export const MAX_EMAIL = 254;
export const MAX_PHOTO_URL = 500;
export const MAX_WATCHLIST_NAME = 80;
export const MAX_SYMBOL_LEN = 32;
export const MAX_COMPANY_NAME = 160;
export const MAX_BSE_CODE = 16;
export const MAX_ISIN = 20;
export const MAX_TRADE_DATE = 20;
export const MAX_ALERT_LABEL = 140;

export function sanitizeDocId(raw: string, fallbackPrefix = 'id'): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100);
  return cleaned.length > 0 ? cleaned : `${fallbackPrefix}_${Date.now()}`;
}

export function buildSavedStockDocId(watchlistId: string, symbol: string): string {
  const safeWl = sanitizeDocId(watchlistId, 'wl').slice(0, 60);
  const safeSym = sanitizeDocId(symbol.toUpperCase(), 'sym').slice(0, 48);
  return `${safeWl}__${safeSym}`.slice(0, 128);
}

export function normalizeSymbolInput(raw: string): string | null {
  const clean = raw.trim().toUpperCase().slice(0, MAX_SYMBOL_LEN);
  if (!clean || !SYMBOL_REGEX.test(clean)) return null;
  return clean;
}

export function sanitizeWatchlistName(raw: string): string | null {
  const clean = raw.trim().slice(0, MAX_WATCHLIST_NAME);
  return clean.length > 0 ? clean : null;
}

export function sanitizePhotoUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim().slice(0, MAX_PHOTO_URL);
  return trimmed.startsWith('https://') ? trimmed : '';
}

export interface SanitizedStockMetadata {
  symbol: string;
  companyName: string;
  exchanges: 'NSE' | 'BSE' | 'NSE+BSE';
  bseCode?: string;
  isin?: string;
  segment: 'MAINBOARD' | 'SME' | 'OTHER';
  lastClose: number;
  lastChangePct: number;
  tradeDate: string;
}

export function sanitizeStockPayload(input: {
  symbol: string;
  companyName?: string;
  exchanges?: string;
  bseCode?: string;
  isin?: string;
  segment?: string;
  lastClose?: number;
  lastChangePct?: number;
  tradeDate?: string;
}): SanitizedStockMetadata | null {
  const symbol = normalizeSymbolInput(input.symbol);
  if (!symbol) return null;

  const exchanges: 'NSE' | 'BSE' | 'NSE+BSE' =
    input.exchanges === 'NSE' || input.exchanges === 'BSE' || input.exchanges === 'NSE+BSE'
      ? input.exchanges
      : 'NSE';

  const segment: 'MAINBOARD' | 'SME' | 'OTHER' =
    input.segment === 'MAINBOARD' || input.segment === 'SME' || input.segment === 'OTHER'
      ? input.segment
      : 'MAINBOARD';

  const rawClose = Number(input.lastClose ?? 0);
  const lastClose = Number.isFinite(rawClose)
    ? Math.max(0, Math.min(10000000, Math.round(rawClose * 100) / 100))
    : 0;

  const rawPct = Number(input.lastChangePct ?? 0);
  const lastChangePct = Number.isFinite(rawPct)
    ? Math.max(-100, Math.min(10000, Math.round(rawPct * 100) / 100))
    : 0;

  const companyName = (input.companyName?.trim() || symbol).slice(0, MAX_COMPANY_NAME);
  const tradeDate = (input.tradeDate?.trim() || '').slice(0, MAX_TRADE_DATE);

  const out: SanitizedStockMetadata = {
    symbol,
    companyName,
    exchanges,
    segment,
    lastClose,
    lastChangePct,
    tradeDate,
  };

  if (input.bseCode && input.bseCode.trim()) {
    out.bseCode = input.bseCode.trim().slice(0, MAX_BSE_CODE);
  }
  if (input.isin && input.isin.trim()) {
    out.isin = input.isin.trim().toUpperCase().slice(0, MAX_ISIN);
  }

  return out;
}
