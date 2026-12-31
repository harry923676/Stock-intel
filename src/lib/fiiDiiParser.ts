export interface InstitutionalCategoryFlow {
  category: 'FII/FPI' | 'DII';
  buyCr: number;
  sellCr: number;
  netCr: number;
}

export interface FiiDiiFlowData {
  date: string;
  updatedAt: string;
  source: string;
  cached?: boolean;
  stale?: boolean;
  fii: InstitutionalCategoryFlow;
  dii: InstitutionalCategoryFlow;
  combinedNetCr: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseCroreValue(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? round2(raw) : null;
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[,₹\s]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? round2(num) : null;
}

/**
 * Pure parser for official NSE `fiidiiTradeReact` JSON array.
 * Returns null if either FII/FPI or DII row is missing or malformed —
 * never substitutes synthetic/placeholder numbers.
 */
export function parseNseFiiDiiResponse(
  payload: unknown,
  nowIso: string = new Date().toISOString()
): FiiDiiFlowData | null {
  if (!Array.isArray(payload) || payload.length < 2) return null;

  let fii: InstitutionalCategoryFlow | null = null;
  let dii: InstitutionalCategoryFlow | null = null;
  let tradeDate = '';

  for (const row of payload) {
    if (!row || typeof row !== 'object') continue;
    const obj = row as Record<string, unknown>;
    const cat = String(obj.category ?? '').trim().toUpperCase();
    const buyCr = parseCroreValue(obj.buyValue);
    const sellCr = parseCroreValue(obj.sellValue);
    const rawNet = parseCroreValue(obj.netValue);
    if (buyCr === null || sellCr === null) continue;
    // Prefer reported netValue when present and finite; verify/fallback to buy - sell
    const netCr = rawNet !== null ? rawNet : round2(buyCr - sellCr);
    const dateStr = String(obj.date ?? '').trim();
    if (dateStr && !tradeDate) tradeDate = dateStr;

    if (cat.includes('FII') || cat.includes('FPI')) {
      fii = { category: 'FII/FPI', buyCr, sellCr, netCr };
    } else if (cat === 'DII' || cat.includes('DII')) {
      dii = { category: 'DII', buyCr, sellCr, netCr };
    }
  }

  if (!fii || !dii) return null;

  return {
    date: tradeDate || nowIso.slice(0, 10),
    updatedAt: nowIso,
    source: 'NSE India Official Provisional FII/DII',
    fii,
    dii,
    combinedNetCr: round2(fii.netCr + dii.netCr),
  };
}

export function buildDeepVerifyKey(
  symbol: string,
  publishedAt: string,
  headline: string
): string {
  const sym = (symbol || 'UNKNOWN').trim().toUpperCase();
  const datePart = (publishedAt || '').slice(0, 10) || 'undated';
  const norm = (headline || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 64);
  return `${sym}|${datePart}|${norm}`;
}

export function normalizeOutletName(name: string, url: string): string {
  const cleaned = (name || '')
    .replace(/^(the|www)\s+/i, '')
    .replace(/\s+(india|news|online|live|com|in)$/i, '')
    .trim()
    .toLowerCase();
  if (cleaned && cleaned !== 'google news') return cleaned;
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return 'unknown';
  }
}

export function deduplicateIndependentOutlets<
  T extends { sourceName: string; url: string }
>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = normalizeOutletName(item.sourceName, item.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
