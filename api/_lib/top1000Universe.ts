import fs from 'node:fs';
import path from 'node:path';
import { getScreenerCache } from './screenerService.ts';
import {
  buildTop1000Universe,
  normalizeEquitySymbol,
  parseIndexConstituentCsv,
  type Top1000Constituent,
} from '../../src/lib/top1000Builder.ts';
import { getWritableCacheDir, resolveReadableCacheFile } from './cachePaths.ts';

const UNIVERSE_CACHE_DIR = getWritableCacheDir('universe');
const UNIVERSE_CACHE_FILE = path.join(UNIVERSE_CACHE_DIR, 'top1000-nse.json');
const PATTERN_NIFTY500_CACHE = resolveReadableCacheFile('pattern-scanner', 'nifty500-constituents.json');
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const TARGET_SIZE = 1000;

const EXCHANGE_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'text/csv,application/json,text/plain,*/*',
  'Accept-Language': 'en-US,en;q=0.9',
};

export interface Top1000UniverseData {
  updatedAt: string;
  officialSource: string;
  officialCount: number;
  topUpCount: number;
  totalCount: number;
  symbols: string[];
  symbolSet: Set<string>;
  items: Top1000Constituent[];
}

interface StoredTop1000 {
  updatedAt: string;
  officialSource: string;
  officialCount: number;
  topUpCount: number;
  totalCount: number;
  items: Top1000Constituent[];
}

let memoryUniverse: Top1000UniverseData | null = null;
let inflightBuild: Promise<Top1000UniverseData> | null = null;

function hydrateUniverse(stored: StoredTop1000): Top1000UniverseData {
  const symbols = stored.items.map((i) => i.symbol);
  return {
    updatedAt: stored.updatedAt,
    officialSource: stored.officialSource,
    officialCount: stored.officialCount,
    topUpCount: stored.topUpCount,
    totalCount: stored.items.length,
    symbols,
    symbolSet: new Set(symbols),
    items: stored.items,
  };
}

function readDiskUniverse(): Top1000UniverseData | null {
  try {
    const readable = resolveReadableCacheFile('universe', 'top1000-nse.json');
    if (!fs.existsSync(readable)) return null;
    const raw = JSON.parse(fs.readFileSync(readable, 'utf8')) as StoredTop1000;
    if (!raw || !Array.isArray(raw.items) || raw.items.length < 500) return null;
    return hydrateUniverse(raw);
  } catch {
    return null;
  }
}

function writeDiskUniverse(data: Top1000UniverseData): void {
  try {
    fs.mkdirSync(UNIVERSE_CACHE_DIR, { recursive: true });
    const stored: StoredTop1000 = {
      updatedAt: data.updatedAt,
      officialSource: data.officialSource,
      officialCount: data.officialCount,
      topUpCount: data.topUpCount,
      totalCount: data.totalCount,
      items: data.items,
    };
    fs.writeFileSync(UNIVERSE_CACHE_FILE, JSON.stringify(stored), 'utf8');
  } catch {
    // Non-fatal in read-only runtimes
  }
}

function isFresh(data: Top1000UniverseData | null): boolean {
  if (!data || data.totalCount < 500) return false;
  const age = Date.now() - Date.parse(data.updatedAt);
  return Number.isFinite(age) && age >= 0 && age < CACHE_TTL_MS;
}

async function fetchOfficialIndexConstituents(): Promise<{
  list: Array<{ symbol: string; companyName: string; industry: string; isin: string }>;
  source: string;
}> {
  const urls = [
    {
      url: 'https://www.niftyindices.com/IndexConstituent/ind_niftytotalmarket_list.csv',
      label: 'Official Nifty Total Market (niftyindices.com)',
      minRows: 650,
    },
    {
      url: 'https://archives.nseindia.com/content/indices/ind_niftytotalmarket_list.csv',
      label: 'Official Nifty Total Market (NSE Archives)',
      minRows: 650,
    },
    {
      url: 'https://nsearchives.nseindia.com/content/indices/ind_niftytotalmarket_list.csv',
      label: 'Official Nifty Total Market (NSE Mirror)',
      minRows: 650,
    },
    {
      url: 'https://www.niftyindices.com/IndexConstituent/ind_nifty500list.csv',
      label: 'Official NIFTY 500 (niftyindices.com)',
      minRows: 450,
    },
    {
      url: 'https://archives.nseindia.com/content/indices/ind_nifty500list.csv',
      label: 'Official NIFTY 500 (NSE Archives)',
      minRows: 450,
    },
  ];

  for (const cand of urls) {
    try {
      const resp = await fetch(cand.url, {
        headers: EXCHANGE_HEADERS,
        signal: AbortSignal.timeout(8_000),
      });
      if (!resp.ok) continue;
      const text = await resp.text();
      if (!text || text.trimStart().startsWith('<')) continue;
      const parsed = parseIndexConstituentCsv(text);
      if (parsed.length >= cand.minRows) {
        return { list: parsed, source: cand.label };
      }
    } catch {
      // Try next official endpoint
    }
  }

  // Fallback to locally cached official NIFTY 500 constituents
  try {
    if (fs.existsSync(PATTERN_NIFTY500_CACHE)) {
      const raw = JSON.parse(fs.readFileSync(PATTERN_NIFTY500_CACHE, 'utf8')) as {
        constituents?: Array<{
          symbol?: string;
          companyName?: string;
          industry?: string;
          isin?: string;
        }>;
        source?: string;
      };
      if (Array.isArray(raw.constituents) && raw.constituents.length >= 450) {
        return {
          list: raw.constituents
            .filter((c) => typeof c.symbol === 'string' && c.symbol.trim().length > 0)
            .map((c) => ({
              symbol: normalizeEquitySymbol(c.symbol!),
              companyName: String(c.companyName || c.symbol),
              industry: String(c.industry || 'Indian Equities'),
              isin: String(c.isin || '').toUpperCase(),
            })),
          source: 'Cached Official NIFTY 500',
        };
      }
    }
  } catch {
    // Fall through to pure turnover-ranked NSE Mainboard
  }

  return { list: [], source: 'NSE Mainboard Liquidity Rank' };
}

async function buildAndCacheTop1000(): Promise<Top1000UniverseData> {
  const [official, screenerCache] = await Promise.all([
    fetchOfficialIndexConstituents(),
    getScreenerCache(false),
  ]);

  const built = buildTop1000Universe(official.list, screenerCache.stocks, TARGET_SIZE);
  const data: Top1000UniverseData = {
    updatedAt: new Date().toISOString(),
    officialSource: official.source,
    officialCount: built.officialCount,
    topUpCount: built.topUpCount,
    totalCount: built.totalCount,
    symbols: built.symbols,
    symbolSet: new Set(built.symbols),
    items: built.items,
  };

  if (data.totalCount >= 500) {
    memoryUniverse = data;
    writeDiskUniverse(data);
  }
  return data;
}

/**
 * Authoritative cached Top 1000 Nifty / NSE Mainboard universe registry.
 * Shared across Screener, Live News Catalysts, Alerts, History, BMP AI, and Pattern Scanner.
 */
export async function getTop1000Universe(forceRefresh = false): Promise<Top1000UniverseData> {
  if (!forceRefresh) {
    if (isFresh(memoryUniverse)) return memoryUniverse!;
    const disk = readDiskUniverse();
    if (isFresh(disk)) {
      memoryUniverse = disk;
      return disk!;
    }
  }

  if (!inflightBuild) {
    inflightBuild = buildAndCacheTop1000().finally(() => {
      inflightBuild = null;
    });
  }
  return inflightBuild;
}

export function isSymbolInTop1000(
  symbol: string,
  universe: Top1000UniverseData
): boolean {
  return universe.symbolSet.has(normalizeEquitySymbol(symbol));
}
