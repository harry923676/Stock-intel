import type { ScreenerStock } from './screenerEngine.ts';

export interface Top1000Constituent {
  symbol: string;
  companyName: string;
  industry: string;
  isin: string;
  bseCode?: string;
  turnoverCr?: number;
  source: 'OFFICIAL_INDEX' | 'TURNOVER_TOPUP';
  rank: number;
}

export interface Top1000UniverseBuildResult {
  symbols: string[];
  items: Top1000Constituent[];
  officialCount: number;
  topUpCount: number;
  totalCount: number;
}

const NON_EQUITY_NAME_RE =
  /\b(etf|bees|nifty\s+\d+|sensex\s+etf|gold\s+etf|silver\s+etf|liquid\s+fund|invit|reit|bond|debenture|g-sec|sdls?|treasury|mutual\s+fund)\b/i;

const INVALID_SYMBOL_RE = /^(?:DUMMY|TEST|[0-9]+$)/i;

export function normalizeEquitySymbol(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\.NS$|\.BO$/i, '')
    .replace(/\s+/g, '');
}

export function isValidEquitySymbol(symbol: string): boolean {
  if (!symbol || symbol.length < 2 || symbol.length > 20) return false;
  if (INVALID_SYMBOL_RE.test(symbol)) return false;
  return /^[A-Z0-9&-]+$/.test(symbol);
}

/**
 * Parses official NSE index CSVs (ind_niftytotalmarket_list.csv or ind_nifty500list.csv).
 */
export function parseIndexConstituentCsv(
  csvText: string
): Array<{ symbol: string; companyName: string; industry: string; isin: string }> {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const symIdx = headers.findIndex((h) => h === 'symbol');
  const nameIdx = headers.findIndex((h) => h.includes('company name') || h === 'name');
  const indIdx = headers.findIndex((h) => h.includes('industry'));
  const isinIdx = headers.findIndex((h) => h.includes('isin'));
  if (symIdx < 0) return [];

  const results: Array<{ symbol: string; companyName: string; industry: string; isin: string }> = [];
  const seen = new Set<string>();
  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i]);
    const symbol = normalizeEquitySymbol(cols[symIdx] ?? '');
    if (!isValidEquitySymbol(symbol) || seen.has(symbol)) continue;
    const companyName = (cols[nameIdx] ?? symbol).trim();
    if (NON_EQUITY_NAME_RE.test(companyName)) continue;
    seen.add(symbol);
    results.push({
      symbol,
      companyName,
      industry: (cols[indIdx] ?? 'Indian Equities').trim() || 'Indian Equities',
      isin: (cols[isinIdx] ?? '').trim().toUpperCase(),
    });
  }
  return results;
}

export function isEligibleMainboardTopUp(stock: ScreenerStock): boolean {
  const sym = normalizeEquitySymbol(stock.symbol);
  if (!isValidEquitySymbol(sym)) return false;
  if (stock.segment !== 'MAINBOARD') return false;
  if (!stock.exchanges || !stock.exchanges.includes('NSE')) return false;
  if (stock.name && NON_EQUITY_NAME_RE.test(stock.name)) return false;
  if (stock.close !== null && stock.close !== undefined && stock.close <= 0) return false;
  return true;
}

/**
 * Combines official Nifty Total Market / NIFTY 500 constituents with the highest-turnover
 * remaining NSE Mainboard equities to produce an exact Top N (default 1000) universe.
 */
export function buildTop1000Universe(
  officialConstituents: Array<{ symbol: string; companyName: string; industry: string; isin: string }>,
  screenerStocks: ScreenerStock[],
  targetSize = 1000
): Top1000UniverseBuildResult {
  const screenerBySym = new Map<string, ScreenerStock>();
  for (const s of screenerStocks) {
    const sym = normalizeEquitySymbol(s.symbol);
    if (!sym) continue;
    const prev = screenerBySym.get(sym);
    if (!prev || (s.turnoverCr ?? 0) > (prev.turnoverCr ?? 0)) {
      screenerBySym.set(sym, s);
    }
  }

  const seen = new Set<string>();
  const items: Top1000Constituent[] = [];

  // 1) Official index constituents take highest priority
  for (const c of officialConstituents) {
    if (items.length >= targetSize) break;
    const sym = normalizeEquitySymbol(c.symbol);
    if (!isValidEquitySymbol(sym) || seen.has(sym)) continue;
    seen.add(sym);
    const meta = screenerBySym.get(sym);
    items.push({
      symbol: sym,
      companyName: c.companyName || meta?.name || sym,
      industry: c.industry || 'Indian Equities',
      isin: c.isin || meta?.isin || '',
      bseCode: meta?.bseCode || undefined,
      turnoverCr: meta?.turnoverCr ?? 0,
      source: 'OFFICIAL_INDEX',
      rank: items.length + 1,
    });
  }
  const officialCount = items.length;

  // 2) Top up remaining slots strictly with highest-turnover NSE Mainboard equities
  if (items.length < targetSize) {
    const candidates = screenerStocks
      .filter((s) => isEligibleMainboardTopUp(s))
      .sort((a, b) => (b.turnoverCr ?? 0) - (a.turnoverCr ?? 0));

    for (const s of candidates) {
      if (items.length >= targetSize) break;
      const sym = normalizeEquitySymbol(s.symbol);
      if (seen.has(sym)) continue;
      seen.add(sym);
      items.push({
        symbol: sym,
        companyName: s.name || sym,
        industry: 'Indian Equities',
        isin: s.isin || '',
        bseCode: s.bseCode || undefined,
        turnoverCr: s.turnoverCr ?? 0,
        source: 'TURNOVER_TOPUP',
        rank: items.length + 1,
      });
    }
  }

  return {
    symbols: items.map((i) => i.symbol),
    items,
    officialCount,
    topUpCount: items.length - officialCount,
    totalCount: items.length,
  };
}
