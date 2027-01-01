import express, { type Request, type Response } from 'express';
import {
  buildMarketSessionResponseMeta,
  getMarketSessionSnapshot,
} from '../../src/lib/marketHours.ts';
import { unzipSync } from 'fflate';
import { getRecentIstTradingDates } from '../../src/lib/screenerEngine.ts';
import { resolveQuerySymbol } from '../../src/lib/quoteResolver.ts';
import {
  buildFoSymbolCatalog,
  buildOptionChainSnapshot,
  formatExpiryShort,
  parseNseFoUdiffCsv,
  type OptionSymbolInfo,
  type RawFoRow,
} from '../../src/lib/optionChainEngine.ts';
import { fetchBestMarketQuoteForSymbol } from './marketRoutes.ts';
import { fetchNseLiveOptionChain } from './nseLiveClient.ts';

// Strictly bounded archive sizes to guard against malformed or oversized zip payloads.
const MAX_ZIP_BYTES = 15 * 1024 * 1024;
const MAX_CSV_BYTES = 45 * 1024 * 1024;
const FO_CACHE_TTL_MS = 30 * 60 * 1000;

const NSE_FO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://www.nseindia.com/',
  Accept: 'application/zip,application/octet-stream,*/*',
};

const POPULAR_FO_SUGGESTIONS = ['NIFTY', 'BANKNIFTY', 'HAL', 'RELIANCE', 'TCS', 'HDFCBANK'];

interface FoCache {
  rows: RawFoRow[];
  catalog: OptionSymbolInfo[];
  catalogMap: Map<string, OptionSymbolInfo>;
  tradeDate: string;
  fetchedAt: string;
  expiresAt: number;
}

let foCache: FoCache | null = null;
let foInFlight: Promise<FoCache> | null = null;

async function fetchNseFoZip(bseYyMmDd: string, timeoutMs = 15000): Promise<Uint8Array | null> {
  // Hardcoded official NSE archive host (prevents SSRF).
  const safeDate = bseYyMmDd.replace(/[^0-9]/g, '').slice(0, 8);
  if (safeDate.length !== 8) return null;
  const url = `https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${safeDate}_F_0000.csv.zip`;

  try {
    const resp = await fetch(url, {
      headers: NSE_FO_HEADERS,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!resp.ok) return null;

    const contentLen = Number(resp.headers.get('content-length') ?? 0);
    if (contentLen > MAX_ZIP_BYTES) return null;

    const buf = new Uint8Array(await resp.arrayBuffer());
    if (buf.byteLength < 1000 || buf.byteLength > MAX_ZIP_BYTES) return null;
    return buf;
  } catch {
    return null;
  }
}

function extractCsvFromZip(zipBytes: Uint8Array): string | null {
  try {
    const files = unzipSync(zipBytes, {
      filter: (file) => file.name.toLowerCase().endsWith('.csv') && file.originalSize <= MAX_CSV_BYTES,
    });
    const entryName = Object.keys(files).find((k) => k.toLowerCase().endsWith('.csv'));
    if (!entryName) return null;
    const csvBytes = files[entryName];
    if (!csvBytes || csvBytes.byteLength === 0 || csvBytes.byteLength > MAX_CSV_BYTES) return null;
    return new TextDecoder('utf-8').decode(csvBytes);
  } catch {
    return null;
  }
}

export async function getFoCache(forceRefresh = false): Promise<FoCache | null> {
  if (!forceRefresh && foCache && Date.now() < foCache.expiresAt) {
    return foCache;
  }
  if (!forceRefresh && foInFlight) {
    return foInFlight;
  }

  const loadPromise = (async () => {
    const candidates = getRecentIstTradingDates(new Date(), 8);
    for (let i = 0; i < candidates.length; i += 4) {
      const batch = candidates.slice(i, i + 4);
      const fetched = await Promise.all(
        batch.map(async (c) => {
          const zip = await fetchNseFoZip(c.bseYyMmDd, 8000);
          if (!zip) return null;
          const csv = extractCsvFromZip(zip);
          if (!csv) return null;
          const rows = parseNseFoUdiffCsv(csv);
          if (rows.length > 500) {
            return { rows, fallbackDate: c.iso };
          }
          return null;
        })
      );
      const hit = fetched.find((x): x is { rows: RawFoRow[]; fallbackDate: string } => x !== null);
      if (hit) {
        const catalog = buildFoSymbolCatalog(hit.rows);
        const catalogMap = new Map<string, OptionSymbolInfo>();
        for (const item of catalog) {
          catalogMap.set(item.symbol, item);
        }
        const cache: FoCache = {
          rows: hit.rows,
          catalog,
          catalogMap,
          tradeDate: hit.rows[0]?.tradeDate || hit.fallbackDate,
          fetchedAt: new Date().toISOString(),
          expiresAt: Date.now() + FO_CACHE_TTL_MS,
        };
        foCache = cache;
        return cache;
      }
    }

    if (foCache && foCache.rows.length > 0) {
      return {
        ...foCache,
        expiresAt: Date.now() + 2 * 60 * 1000,
      };
    }
    throw new Error('Unable to fetch recent official NSE F&O Bhavcopy archive.');
  })();

  foInFlight = loadPromise;
  try {
    return await loadPromise;
  } finally {
    if (foInFlight === loadPromise) foInFlight = null;
  }
}

export const optionsRouter = express.Router();

optionsRouter.get('/symbols', async (req: Request, res: Response) => {
  try {
    const force = req.query.refresh === '1';
    const cache = await getFoCache(force);
    if (!cache) {
      res.status(503).json({ error: 'NSE F&O archive is temporarily unavailable.' });
      return;
    }
    const q = typeof req.query.search === 'string' ? req.query.search.trim().toUpperCase() : '';
    const symbols = q
      ? cache.catalog.filter((item) => item.symbol.includes(q))
      : cache.catalog;

    res.json({
      tradeDate: cache.tradeDate,
      fetchedAt: cache.fetchedAt,
      source: 'nse-fo-eod',
      total: cache.catalog.length,
      symbols,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to load NSE F&O symbol list.';
    res.status(502).json({ error: message });
  }
});

const closingOptionChainCache = new Map<
  string,
  { sessionDate: string; payload: Record<string, unknown> }
>();

optionsRouter.get('/chain', async (req: Request, res: Response) => {
  try {
    const rawSym = typeof req.query.symbol === 'string' ? req.query.symbol.trim().toUpperCase() : 'NIFTY';
    const expiry =
      typeof req.query.expiry === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.expiry.trim())
        ? req.query.expiry.trim()
        : undefined;
    const force = req.query.refresh === '1';

    if (!rawSym || rawSym.length > 24 || !/^[A-Z0-9&-]+$/.test(rawSym)) {
      res.status(400).json({ error: 'Provide a valid NSE F&O stock or index symbol.' });
      return;
    }

    const session = getMarketSessionSnapshot();
    const closedCacheKey = `${rawSym}:${expiry ?? 'default'}`;
    if (!session.isMarketHours) {
      const hit = closingOptionChainCache.get(closedCacheKey);
      if (hit && hit.sessionDate === session.lastTradingDateIso) {
        res.json({
          ...hit.payload,
          marketSession: buildMarketSessionResponseMeta(session, true),
        });
        return;
      }
    }

    const cache = await getFoCache(force && session.isMarketHours);
    if (!cache) {
      res.status(503).json({ error: 'NSE F&O archive is temporarily unavailable.' });
      return;
    }

    const resolved = cache.catalogMap.has(rawSym) ? rawSym : resolveQuerySymbol(rawSym);
    const catalogMeta = cache.catalogMap.get(resolved);
    const targetExpiry =
      expiry && catalogMeta?.expiries.includes(expiry)
        ? expiry
        : catalogMeta?.expiries[0] ?? expiry;

    const [bestSpot, nseLiveChain] = await Promise.all([
      fetchBestMarketQuoteForSymbol(resolved).catch(() => null),
      targetExpiry && catalogMeta
        ? fetchNseLiveOptionChain({
            symbol: resolved,
            instrumentType: catalogMeta.instrumentType,
            expiryIso: targetExpiry,
            lotSize: catalogMeta.lotSize,
          }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const liveSpotPrice =
      nseLiveChain && nseLiveChain.spotPrice > 0
        ? nseLiveChain.spotPrice
        : bestSpot && bestSpot.ltp > 0 && (!bestSpot.feedTime || bestSpot.feedTime >= cache.tradeDate)
        ? bestSpot.ltp
        : undefined;

    const hasNseOverlay = Boolean(nseLiveChain && nseLiveChain.overlay.length > 0);
    const effectiveTradeDate = nseLiveChain?.tradeDate || bestSpot?.feedTime || cache.tradeDate;

    const sourceLabel = hasNseOverlay
      ? `NSE Live · ${formatExpiryShort(effectiveTradeDate)}`
      : bestSpot && bestSpot.provider === 'nse-live'
      ? `NSE Live Spot (${formatExpiryShort(effectiveTradeDate)}) · F&O`
      : bestSpot && bestSpot.feedTime && bestSpot.feedTime > cache.tradeDate
      ? `Market Spot (${formatExpiryShort(bestSpot.feedTime)}) · NSE F&O`
      : undefined;

    const snapshot = buildOptionChainSnapshot({
      allRows: cache.rows,
      symbol: resolved,
      expiryDate: targetExpiry,
      liveSpotPrice,
      liveOverlay: hasNseOverlay ? nseLiveChain!.overlay : undefined,
      sourceLabel,
    });

    if (!snapshot) {
      res.status(404).json({
        error: `${rawSym} does not currently have active NSE F&O option contracts.`,
        isFoEligible: false,
        requestedSymbol: rawSym,
        suggestedSymbols: POPULAR_FO_SUGGESTIONS.filter((s) => cache.catalogMap.has(s)),
      });
      return;
    }

    const payload = {
      ...snapshot,
      requestedSymbol: rawSym,
      isFoEligible: true,
    };
    if (!session.isMarketHours) {
      closingOptionChainCache.set(closedCacheKey, {
        sessionDate: session.lastTradingDateIso,
        payload,
      });
    }
    res.json({
      ...payload,
      marketSession: buildMarketSessionResponseMeta(session, !session.isMarketHours),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to load option chain data.';
    res.status(502).json({ error: message });
  }
});
