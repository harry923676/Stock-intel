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

/**
 * Splits a multi-exchange token map `{ NFO: [...], NSE: [...] }` into batches whose
 * total token count never exceeds `maxPerCall` (Angel One limit = 50 tokens/request).
 */
export function chunkExchangeTokens(
  exchangeTokens: Record<string, string[]>,
  maxPerCall = 50
): Array<Record<string, string[]>> {
  const safeMax = Math.max(1, Math.min(50, Math.floor(maxPerCall)));
  const flat: Array<{ ex: string; token: string }> = [];
  for (const [ex, list] of Object.entries(exchangeTokens)) {
    for (const token of list) {
      if (token) flat.push({ ex, token });
    }
  }
  if (flat.length === 0) return [];

  const chunks: Array<Record<string, string[]>> = [];
  for (let i = 0; i < flat.length; i += safeMax) {
    const slice = flat.slice(i, i + safeMax);
    const chunk: Record<string, string[]> = {};
    for (const item of slice) {
      if (!chunk[item.ex]) chunk[item.ex] = [];
      chunk[item.ex].push(item.token);
    }
    chunks.push(chunk);
  }
  return chunks;
}

export type SmartApiDiagnosticCode =
  | 'ok'
  | 'timeout'
  | 'waf_block'
  | 'dns_tls'
  | 'invalid_relay'
  | 'broker_rejected'
  | 'http_error';

export interface SmartApiDiagnosticResult {
  code: SmartApiDiagnosticCode;
  message: string;
  hint: string;
}

function isIpv4InCidr(ip: string, a: number, b?: number): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  if (parts[0] !== a) return false;
  if (b !== undefined && parts[1] !== b) return false;
  return true;
}

/**
 * Checks whether a resolved IPv4 or IPv6 literal belongs to the public internet
 * (blocking loopback, link-local / cloud metadata, and RFC1918/ULA private space).
 */
export function isPublicIpAddress(ipRaw: string): boolean {
  const ip = ipRaw.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return false;

  // Handle IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1
  if (ip.startsWith('::ffff:')) {
    const v4 = ip.slice(7);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) {
      return isPublicIpAddress(v4);
    }
    return false;
  }

  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    const parts = ip.split('.').map((n) => Number(n));
    if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    if (isIpv4InCidr(ip, 0)) return false; // 0.0.0.0/8
    if (isIpv4InCidr(ip, 10)) return false; // 10.0.0.0/8
    if (isIpv4InCidr(ip, 127)) return false; // 127.0.0.0/8 loopback
    if (isIpv4InCidr(ip, 169, 254)) return false; // 169.254.0.0/16 link-local & cloud metadata
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return false; // 172.16.0.0/12
    if (isIpv4InCidr(ip, 192, 168)) return false; // 192.168.0.0/16
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return false; // 100.64.0.0/10 CGNAT
    if (parts[0] >= 224) return false; // Multicast & reserved
    return true;
  }

  // IPv6 checks
  if (ip === '::' || ip === '::1') return false;
  const firstHex = ip.split(':')[0] || '';
  if (firstHex.startsWith('fc') || firstHex.startsWith('fd')) return false; // ULA fc00::/7
  if (firstHex.startsWith('fe8') || firstHex.startsWith('fe9') || firstHex.startsWith('fea') || firstHex.startsWith('feb')) {
    return false; // Link-local fe80::/10
  }
  if (firstHex.startsWith('ff')) return false; // Multicast
  return ip.includes(':');
}

/**
 * Validates and normalizes an optional custom HTTPS Angel One relay base URL.
 * Rejects plain HTTP, embedded credentials, query/hash params, loopback, and private hosts.
 */
export function parseAndValidateRelayUrl(rawUrl: string):
  | { ok: true; normalizedUrl: string; hostname: string }
  | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: true, normalizedUrl: '', hostname: '' };
  }
  if (trimmed.length > 256) {
    return { ok: false, error: 'Relay URL must be 256 characters or fewer.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid HTTPS relay URL (for example https://relay.yourdomain.com).' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Custom Angel One relay URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Relay URL must not include embedded credentials.' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: 'Relay URL must be a clean base URL without query strings or fragments.' };
  }

  const host = parsed.hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) {
    return { ok: false, error: 'Relay URL must specify a valid public hostname.' };
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home') ||
    host.endsWith('.lan')
  ) {
    return { ok: false, error: 'Local or private network hostnames are not permitted for relay URLs.' };
  }

  // If hostname is a numeric IP literal (v4 or v6), validate it is strictly public.
  const bareHost = host.replace(/^\[|\]$/g, '');
  const looksLikeIpLiteral = /^\d+\.\d+\.\d+\.\d+$/.test(bareHost) || bareHost.includes(':');
  if (looksLikeIpLiteral && !isPublicIpAddress(bareHost)) {
    return { ok: false, error: 'Private, loopback, or reserved IP addresses are not permitted for relay URLs.' };
  }

  // Preserve an optional path prefix without trailing slash (e.g. https://relay.example.com/angel)
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const normalizedUrl = `${parsed.origin}${cleanPath}`;
  return { ok: true, normalizedUrl, hostname: host };
}

export function maskRelayHost(rawUrl: string): string {
  const res = parseAndValidateRelayUrl(rawUrl);
  if (!res.ok || !res.normalizedUrl) return '';
  try {
    const u = new URL(res.normalizedUrl);
    return u.host;
  } catch {
    return '';
  }
}

/**
 * Classifies SmartAPI transport, firewall, and broker API failures into exact user-facing causes
 * and actionable next steps.
 */
export function classifySmartApiFailure(params: {
  err?: unknown;
  httpStatus?: number;
  bodyText?: string;
  apiMessage?: string;
  isRelay?: boolean;
  targetHost?: string;
}): SmartApiDiagnosticResult {
  const target = params.targetHost || (params.isRelay ? 'your relay server' : 'apiconnect.angelone.in');

  if (params.err) {
    const errObj = params.err as {
      name?: string;
      message?: string;
      code?: string;
      cause?: { code?: string; message?: string };
    };
    const name = String(errObj?.name ?? '');
    const msg = String(errObj?.message ?? '');
    const code = String(errObj?.code ?? errObj?.cause?.code ?? '');
    const combined = `${name} ${code} ${msg}`.toLowerCase();

    if (
      name === 'TimeoutError' ||
      name === 'AbortError' ||
      combined.includes('timeout') ||
      combined.includes('aborted') ||
      combined.includes('etimedout')
    ) {
      return {
        code: 'timeout',
        message: params.isRelay
          ? `Connection to relay ${target} timed out waiting for a response.`
          : `Connection to ${target} timed out (Angel One drops requests from non-Indian cloud IPs).`,
        hint: params.isRelay
          ? 'Verify your HTTPS relay service is running, resolves Angel One upstream, and responds within 12 seconds.'
          : 'Configure a custom Indian-IP HTTPS Relay URL below (or SMARTAPI_RELAY_URL on the server). Meanwhile, live NSE fallback remains active.',
      };
    }

    if (
      combined.includes('enotfound') ||
      combined.includes('eai_again') ||
      combined.includes('econnrefused') ||
      combined.includes('econnreset') ||
      combined.includes('cert') ||
      combined.includes('tls') ||
      combined.includes('ssl')
    ) {
      return {
        code: 'dns_tls',
        message: `Network or TLS handshake error reaching ${target} (${code || name || 'connection failed'}).`,
        hint: params.isRelay
          ? 'Confirm the relay domain DNS record and valid HTTPS TLS certificate are active.'
          : 'Check upstream DNS/TLS connectivity or route SmartAPI traffic through a custom HTTPS Relay URL.',
      };
    }
  }

  const bodyLower = (params.bodyText ?? '').toLowerCase();
  if (
    params.httpStatus === 403 ||
    bodyLower.includes('access denied') ||
    bodyLower.includes('cloudflare') ||
    bodyLower.includes('<html')
  ) {
    return {
      code: 'waf_block',
      message: `HTTP ${params.httpStatus ?? 403} firewall block from ${target}.`,
      hint: params.isRelay
        ? 'Your relay endpoint returned a firewall/HTML challenge instead of Angel One JSON.'
        : 'Angel One edge WAF blocked this cloud IP. Route through a custom Indian-IP HTTPS Relay URL.',
    };
  }

  if (params.apiMessage) {
    return {
      code: 'broker_rejected',
      message: params.apiMessage,
      hint: 'Double-check your Client Code, MPIN, API Key, and fresh 6-digit authenticator TOTP.',
    };
  }

  if (params.httpStatus && params.httpStatus >= 400) {
    return {
      code: 'http_error',
      message: `${target} returned HTTP ${params.httpStatus}.`,
      hint: 'Retry the connection test or verify upstream Angel One API availability.',
    };
  }

  return {
    code: 'http_error',
    message: `Could not complete request to ${target}.`,
    hint: 'Use Test Connection to inspect latency and reachability.',
  };
}

