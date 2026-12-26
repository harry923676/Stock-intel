import http2 from 'node:http2';
import zlib from 'node:zlib';
import {
  convertNseOptionChainV3ToOverlay,
  formatIsoToNseExpiry,
  nseEquityQuoteToMarketInput,
  parseNseAllIndices,
  parseNseNextEquityQuote,
  type NseLiveEquityQuote,
  type NseLiveIndexQuote,
  type NseLiveOptionChainResult,
} from '../src/lib/nseLiveEngine.ts';
import type { LiveSmartApiQuoteInput } from '../src/lib/quoteResolver.ts';

// Strictly hardcoded official NSE India domain (prevents SSRF).
const NSE_ORIGIN = 'https://www.nseindia.in';
const NSE_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const COOKIE_TTL_MS = 4 * 60 * 1000;
const LIVE_CACHE_TTL_MS = 14_000;
const SAFE_SYMBOL_RE = /^[A-Z0-9&-]{1,24}$/;

interface CookieSession {
  cookieHeader: string;
  expiresAt: number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

let cookieSession: CookieSession | null = null;
let cookieRefreshInFlight: Promise<string> | null = null;

let indicesCache: CacheEntry<Record<string, NseLiveIndexQuote>> | null = null;
let indicesInFlight: Promise<Record<string, NseLiveIndexQuote> | null> | null = null;

const equityCache = new Map<string, CacheEntry<NseLiveEquityQuote>>();
const optionChainCache = new Map<string, CacheEntry<NseLiveOptionChainResult>>();

function http2GetRaw(
  reqPath: string,
  cookieHeader: string,
  accept: string,
  timeoutMs = 7000
): Promise<{ status: number; setCookies: string[]; body: string }> {
  return new Promise((resolve, reject) => {
    const client = http2.connect(NSE_ORIGIN);
    let settled = false;

    const cleanup = () => {
      try {
        client.close();
      } catch {
        // Ignore close errors
      }
    };

    client.on('error', (err) => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err);
      }
    });

    const headers: http2.OutgoingHttpHeaders = {
      ':path': reqPath,
      ':method': 'GET',
      'user-agent': NSE_USER_AGENT,
      accept,
      'accept-language': 'en-US,en;q=0.9',
      'accept-encoding': 'gzip, deflate, br',
      referer: `${NSE_ORIGIN}/option-chain`,
    };
    if (cookieHeader) {
      headers.cookie = cookieHeader;
    }

    const req = client.request(headers);
    req.setTimeout(timeoutMs, () => {
      if (!settled) {
        settled = true;
        try {
          req.close();
        } catch {
          // Ignore
        }
        cleanup();
        reject(new Error('NSE request timed out'));
      }
    });

    let status = 0;
    let setCookies: string[] = [];
    let encoding = '';
    const chunks: Buffer[] = [];

    req.on('response', (respHeaders) => {
      status = Number(respHeaders[':status'] ?? 0);
      const sc = respHeaders['set-cookie'];
      setCookies = Array.isArray(sc) ? sc : sc ? [String(sc)] : [];
      encoding = String(respHeaders['content-encoding'] ?? '').toLowerCase();
    });

    req.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });

    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err);
      }
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      let buf = Buffer.concat(chunks);
      try {
        if (encoding === 'gzip') buf = zlib.gunzipSync(buf);
        else if (encoding === 'br') buf = zlib.brotliDecompressSync(buf);
        else if (encoding === 'deflate') buf = zlib.inflateSync(buf);
      } catch {
        // Return raw text if decompression fails
      }
      const body = buf.toString('utf8');
      cleanup();
      resolve({ status, setCookies, body });
    });

    req.end();
  });
}

async function ensureNseSessionCookie(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cookieSession && Date.now() < cookieSession.expiresAt) {
    return cookieSession.cookieHeader;
  }
  if (!forceRefresh && cookieRefreshInFlight) {
    return cookieRefreshInFlight;
  }

  const p = (async () => {
    const jar = new Map<string, string>();
    const absorb = (setCookies: string[]) => {
      for (const line of setCookies) {
        const pair = line.split(';')[0]?.trim();
        if (!pair) continue;
        const eqIdx = pair.indexOf('=');
        if (eqIdx <= 0) continue;
        jar.set(pair.slice(0, eqIdx).trim(), pair.slice(eqIdx + 1).trim());
      }
    };

    try {
      const home = await http2GetRaw('/', '', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 6000);
      absorb(home.setCookies);
    } catch {
      // Fallback below
    }

    const currentHeader = Array.from(jar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    try {
      const oc = await http2GetRaw(
        '/option-chain',
        currentHeader,
        'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        6000
      );
      absorb(oc.setCookies);
    } catch {
      // Use partial cookies if available
    }

    const header = Array.from(jar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    cookieSession = {
      cookieHeader: header,
      expiresAt: Date.now() + (header ? COOKIE_TTL_MS : 30_000),
    };
    return header;
  })();

  cookieRefreshInFlight = p;
  try {
    return await p;
  } finally {
    if (cookieRefreshInFlight === p) cookieRefreshInFlight = null;
  }
}

async function fetchNseJson(reqPath: string, timeoutMs = 7500): Promise<unknown | null> {
  try {
    const cookie = await ensureNseSessionCookie(false);
    let resp = await http2GetRaw(reqPath, cookie, 'application/json, text/plain, */*', timeoutMs);
    if (resp.status === 401 || resp.status === 403 || resp.status === 302) {
      const freshCookie = await ensureNseSessionCookie(true);
      if (freshCookie) {
        resp = await http2GetRaw(reqPath, freshCookie, 'application/json, text/plain, */*', timeoutMs);
      }
    }
    if (resp.status !== 200 || !resp.body || resp.body.trimStart().startsWith('<')) {
      return null;
    }
    return JSON.parse(resp.body) as unknown;
  } catch {
    return null;
  }
}

/**
 * Fetches live/latest-session official NSE India indices (`/api/allIndices`).
 */
export async function fetchNseLiveIndices(): Promise<Record<string, NseLiveIndexQuote> | null> {
  if (indicesCache && Date.now() < indicesCache.expiresAt) {
    return indicesCache.value;
  }
  if (indicesInFlight) return indicesInFlight;

  const p = (async () => {
    const json = await fetchNseJson('/api/allIndices', 7000);
    if (!json) return null;
    const parsed = parseNseAllIndices(json);
    if (Object.keys(parsed).length === 0) return null;
    indicesCache = { value: parsed, expiresAt: Date.now() + LIVE_CACHE_TTL_MS };
    return parsed;
  })();

  indicesInFlight = p;
  try {
    return await p;
  } finally {
    if (indicesInFlight === p) indicesInFlight = null;
  }
}

/**
 * Fetches live/latest-session official NSE equity quote (`/api/NextApi/apiClient/GetQuoteApi`).
 */
export async function fetchNseLiveEquityQuote(rawSymbol: string): Promise<NseLiveEquityQuote | null> {
  const symbol = rawSymbol.trim().toUpperCase();
  if (!SAFE_SYMBOL_RE.test(symbol)) return null;

  const cached = equityCache.get(symbol);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const reqPath = `/api/NextApi/apiClient/GetQuoteApi?functionName=getSymbolData&marketType=N&series=EQ&symbol=${encodeURIComponent(
    symbol
  )}`;
  const json = await fetchNseJson(reqPath, 7000);
  if (!json) return null;
  const parsed = parseNseNextEquityQuote(json);
  if (!parsed) return null;

  equityCache.set(symbol, { value: parsed, expiresAt: Date.now() + LIVE_CACHE_TTL_MS });
  return parsed;
}

export async function fetchNseLiveMarketQuoteInput(
  rawSymbol: string
): Promise<LiveSmartApiQuoteInput | null> {
  const eq = await fetchNseLiveEquityQuote(rawSymbol);
  return eq ? nseEquityQuoteToMarketInput(eq) : null;
}

/**
 * Fetches live/latest-session NSE option chain overlay (`/api/option-chain-v3`) for a symbol & expiry.
 */
export async function fetchNseLiveOptionChain(params: {
  symbol: string;
  instrumentType: 'INDEX' | 'EQUITY';
  expiryIso: string;
  lotSize: number;
}): Promise<NseLiveOptionChainResult | null> {
  const symbol = params.symbol.trim().toUpperCase();
  if (!SAFE_SYMBOL_RE.test(symbol) || !/^\d{4}-\d{2}-\d{2}$/.test(params.expiryIso)) {
    return null;
  }

  const cacheKey = `${symbol}::${params.expiryIso}`;
  const cached = optionChainCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const nseType = params.instrumentType === 'INDEX' ? 'Indices' : 'Equity';
  const nseExpiry = formatIsoToNseExpiry(params.expiryIso);
  const reqPath = `/api/option-chain-v3?type=${nseType}&symbol=${encodeURIComponent(
    symbol
  )}&expiry=${encodeURIComponent(nseExpiry)}`;

  const json = await fetchNseJson(reqPath, 8000);
  if (!json) return null;
  const converted = convertNseOptionChainV3ToOverlay({
    payload: json,
    lotSize: params.lotSize,
  });
  if (!converted) return null;

  optionChainCache.set(cacheKey, { value: converted, expiresAt: Date.now() + LIVE_CACHE_TTL_MS });
  return converted;
}
