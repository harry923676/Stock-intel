import type { MarketIndex } from '../types/market';

export const SMARTAPI_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export interface SmartApiIndexSpec {
  id: string;
  symbol: string;
  name: string;
  exchange: 'NSE' | 'BSE';
  token: string;
}

// Verified Angel One SmartAPI AMXIDX / BSE index symbol tokens.
export const SMARTAPI_INDICES: SmartApiIndexSpec[] = [
  { id: 'idx-nifty', symbol: 'NIFTY 50', name: 'NIFTY 50', exchange: 'NSE', token: '99926000' },
  { id: 'idx-sensex', symbol: 'SENSEX', name: 'BSE SENSEX', exchange: 'BSE', token: '99919000' },
  { id: 'idx-banknifty', symbol: 'BANKNIFTY', name: 'NIFTY BANK', exchange: 'NSE', token: '99926009' },
  { id: 'idx-niftyit', symbol: 'NIFTY IT', name: 'NIFTY IT', exchange: 'NSE', token: '99926008' },
  { id: 'idx-vix', symbol: 'INDIA VIX', name: 'INDIA VIX', exchange: 'NSE', token: '99926017' },
];

export interface SmartApiRawQuote {
  exchange?: string;
  tradingSymbol?: string;
  symbolToken?: string;
  ltp?: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  percentChange?: number;
  netChange?: number;
  tradeVolume?: number;
  avgPrice?: number;
  opnInterest?: number;
  upperCircuit?: number;
  lowerCircuit?: number;
  exchFeedTime?: string;
}

export interface NormalizedSmartApiQuote {
  exchange: 'NSE' | 'BSE';
  symbolToken: string;
  tradingSymbol: string;
  ltp: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  change: number;
  changePct: number;
  volume: number;
  avgPrice: number;
  feedTime: string;
}

export function maskSecret(value: string, visiblePrefix = 2, visibleSuffix = 2): string {
  const clean = value.trim();
  if (!clean) return '';
  if (clean.length <= visiblePrefix + visibleSuffix) {
    return '*'.repeat(Math.max(4, clean.length));
  }
  const hiddenCount = Math.max(4, Math.min(8, clean.length - visiblePrefix - visibleSuffix));
  return `${clean.slice(0, visiblePrefix)}${'*'.repeat(hiddenCount)}${clean.slice(-visibleSuffix)}`;
}

export function isSessionActive(expiresAtMs: number, nowMs = Date.now()): boolean {
  return Number.isFinite(expiresAtMs) && expiresAtMs > nowMs;
}

export function formatRemainingDuration(expiresAtMs: number, nowMs = Date.now()): string {
  const remainingMs = Math.max(0, expiresAtMs - nowMs);
  if (remainingMs === 0) return 'Expired';
  const totalMinutes = Math.floor(remainingMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${Math.max(1, minutes)}m`;
}

export function normalizeSmartApiQuote(raw: SmartApiRawQuote): NormalizedSmartApiQuote | null {
  const exchange: 'NSE' | 'BSE' = raw.exchange === 'BSE' ? 'BSE' : 'NSE';
  const token = String(raw.symbolToken ?? '').trim();
  const ltp = Number(raw.ltp ?? 0);
  if (!token || !Number.isFinite(ltp) || ltp <= 0) return null;

  const prevClose = Number.isFinite(Number(raw.close)) && Number(raw.close) > 0 ? Number(raw.close) : ltp;
  const open = Number.isFinite(Number(raw.open)) ? Number(raw.open) : prevClose;
  const high = Number.isFinite(Number(raw.high)) ? Number(raw.high) : Math.max(open, ltp);
  const low = Number.isFinite(Number(raw.low)) ? Number(raw.low) : Math.min(open, ltp);

  const rawChange = Number(raw.netChange);
  const change = Number.isFinite(rawChange)
    ? Math.round(rawChange * 100) / 100
    : Math.round((ltp - prevClose) * 100) / 100;

  const rawPct = Number(raw.percentChange);
  const changePct = Number.isFinite(rawPct)
    ? Math.round(rawPct * 100) / 100
    : prevClose > 0
    ? Math.round(((ltp - prevClose) / prevClose) * 10000) / 100
    : 0;

  return {
    exchange,
    symbolToken: token,
    tradingSymbol: String(raw.tradingSymbol ?? '').trim(),
    ltp: Math.round(ltp * 100) / 100,
    open: Math.round(open * 100) / 100,
    high: Math.round(high * 100) / 100,
    low: Math.round(low * 100) / 100,
    prevClose: Math.round(prevClose * 100) / 100,
    change,
    changePct,
    volume: Number.isFinite(Number(raw.tradeVolume)) ? Math.max(0, Math.round(Number(raw.tradeVolume))) : 0,
    avgPrice: Number.isFinite(Number(raw.avgPrice)) ? Math.round(Number(raw.avgPrice) * 100) / 100 : ltp,
    feedTime: String(raw.exchFeedTime ?? new Date().toISOString()),
  };
}

export function mapRawIndicesToMarketIndices(
  fetched: SmartApiRawQuote[],
  updatedAt = new Date().toISOString()
): MarketIndex[] {
  const byToken = new Map<string, NormalizedSmartApiQuote>();
  for (const raw of fetched) {
    const norm = normalizeSmartApiQuote(raw);
    if (norm) byToken.set(`${norm.exchange}:${norm.symbolToken}`, norm);
  }

  const out: MarketIndex[] = [];
  for (const spec of SMARTAPI_INDICES) {
    const q = byToken.get(`${spec.exchange}:${spec.token}`);
    if (!q) continue;
    out.push({
      id: spec.id,
      symbol: spec.symbol,
      name: spec.name,
      region: 'India',
      value: q.ltp,
      change: q.change,
      changePct: q.changePct,
      status: 'Live',
      updatedAt: q.feedTime || updatedAt,
    });
  }
  return out;
}

export interface ScripMasterEntry {
  token: string;
  symbol: string;
  name: string;
  exch_seg: string;
  instrumenttype?: string;
}

export function buildEquityTokenMap(entries: ScripMasterEntry[]): Map<string, { exchange: 'NSE' | 'BSE'; token: string; tradingSymbol: string }> {
  const map = new Map<string, { exchange: 'NSE' | 'BSE'; token: string; tradingSymbol: string }>();

  // Pass 1: prefer NSE -EQ cash equities.
  for (const e of entries) {
    if (e.exch_seg !== 'NSE' || !e.token || !e.symbol) continue;
    if (e.symbol.endsWith('-EQ')) {
      const base = e.symbol.slice(0, -3).toUpperCase();
      map.set(base, { exchange: 'NSE', token: String(e.token), tradingSymbol: e.symbol });
    }
  }

  // Pass 2: add NSE SME / other series if not already mapped.
  for (const e of entries) {
    if (e.exch_seg !== 'NSE' || !e.token || !e.symbol) continue;
    const base = e.symbol.replace(/-[A-Z0-9]+$/, '').toUpperCase();
    if (!map.has(base) && (!e.instrumenttype || e.instrumenttype === '')) {
      map.set(base, { exchange: 'NSE', token: String(e.token), tradingSymbol: e.symbol });
    }
  }

  // Pass 3: add BSE equities (map by both symbol and numeric token/code).
  for (const e of entries) {
    if (e.exch_seg !== 'BSE' || !e.token || !e.symbol) continue;
    const sym = e.symbol.toUpperCase();
    if (!map.has(sym)) {
      map.set(sym, { exchange: 'BSE', token: String(e.token), tradingSymbol: e.symbol });
    }
    if (!map.has(String(e.token))) {
      map.set(String(e.token), { exchange: 'BSE', token: String(e.token), tradingSymbol: e.symbol });
    }
  }

  return map;
}

export function normalizeBase64Url(input: string): string {
  return input.replace(/-/g, '+').replace(/_/g, '/');
}

export function parseTotpInput(raw: string): string | null {
  const digits = raw.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(digits)) return null;
  return digits;
}

export function isSmartApiAuthError(errorCode: string | undefined, message: string | undefined): boolean {
  const code = (errorCode ?? '').toUpperCase();
  if (code === 'AG8001' || code === 'AG8002' || code === 'AG8003' || code === 'AB8050' || code === 'AB8051') {
    return true;
  }
  const msg = (message ?? '').toLowerCase();
  return msg.includes('invalid token') || msg.includes('token expired') || msg.includes('jwt');
}
