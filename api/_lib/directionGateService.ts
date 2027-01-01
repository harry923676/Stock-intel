import fs from 'node:fs';
import path from 'node:path';
import { getScreenerCache } from './screenerService.ts';
import { fetchBestMarketQuoteForSymbol, fetchYahooChartRaw } from './marketRoutes.ts';
import {
  computeTrendStateFromCloses,
  type ComputedTrendMetrics,
} from '../../src/lib/directionAlignment.ts';
import { isServerlessRuntime, resolveReadableCacheFile } from './cachePaths.ts';

const TREND_TTL_MS = 30 * 60 * 1000;

export interface LiveQuoteAndTrend {
  symbol: string;
  hasQuote: boolean;
  price: number;
  prevClose: number;
  dayChangePct: number;
  open?: number;
  high?: number;
  low?: number;
  tradeDate?: string;
  quoteSource: 'live' | 'market' | 'eod' | 'none';
  quoteProvider?: 'angelone' | 'nse-live' | 'yahoo';
  quoteExchange?: string;
  trend: ComputedTrendMetrics;
}

const trendMemoryCache = new Map<string, { expiresAt: number; closes: number[] }>();

function readPatternCandleCloses(symbol: string): number[] | null {
  try {
    const safe = symbol.toUpperCase().replace(/[^A-Z0-9&._-]/g, '');
    if (!safe) return null;
    const fp = resolveReadableCacheFile('pattern-scanner', 'candles', `${safe}.json`);
    if (!fs.existsSync(fp)) return null;
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8')) as {
      candles?: Array<{ close?: number }>;
    };
    if (!Array.isArray(raw.candles) || raw.candles.length < 6) return null;
    const closes = raw.candles
      .map((c) => Number(c.close))
      .filter((c) => Number.isFinite(c) && c > 0);
    return closes.length >= 6 ? closes : null;
  } catch {
    return null;
  }
}

async function fetchRecentCloses(symbol: string): Promise<number[]> {
  const upper = symbol.toUpperCase();
  const cached = trendMemoryCache.get(upper);
  if (cached && Date.now() < cached.expiresAt) return cached.closes;

  const fromDisk = readPatternCandleCloses(upper);
  if (fromDisk && fromDisk.length >= 20) {
    trendMemoryCache.set(upper, {
      expiresAt: Date.now() + TREND_TTL_MS,
      closes: fromDisk.slice(-80),
    });
    return fromDisk.slice(-80);
  }

  try {
    const raw = (await fetchYahooChartRaw(`${upper}.NS`, '3mo', '1d')) as {
      chart?: {
        result?: Array<{
          indicators?: {
            quote?: Array<{ close?: Array<number | null> }>;
          };
        }>;
      };
    };
    const rawCloses = raw?.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? [];
    const closes = rawCloses
      .filter((c): c is number => typeof c === 'number' && Number.isFinite(c) && c > 0);
    if (closes.length >= 6) {
      trendMemoryCache.set(upper, {
        expiresAt: Date.now() + TREND_TTL_MS,
        closes: closes.slice(-80),
      });
      return closes.slice(-80);
    }
  } catch {
    // Fall back to empty closes (Unavailable trend)
  }

  if (fromDisk) return fromDisk.slice(-80);
  return [];
}

/**
 * Resolves live/best available exchange quote AND multi-session trend metrics
 * for a batch of NSE symbols server-side, with gentle bounded concurrency.
 */
export async function resolveQuotesAndTrends(
  symbols: string[],
  options?: { preferLiveQuote?: boolean }
): Promise<Map<string, LiveQuoteAndTrend>> {
  const unique = Array.from(
    new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))
  );
  const out = new Map<string, LiveQuoteAndTrend>();
  if (unique.length === 0) return out;

  const screenerCapMs = isServerlessRuntime() ? 2200 : 8000;
  const scrCache = await Promise.race([
    getScreenerCache(false).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), screenerCapMs)),
  ]);
  const preferLive = options?.preferLiveQuote !== false;

  const CONCURRENCY = 8;
  let idx = 0;

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, unique.length) }, async () => {
      while (idx < unique.length) {
        const sym = unique[idx++];
        const scr = scrCache?.byKey.get(sym);

        let hasQuote = false;
        let price = 0;
        let prevClose = 0;
        let dayChangePct = 0;
        let open: number | undefined;
        let high: number | undefined;
        let low: number | undefined;
        let tradeDate: string | undefined;
        let quoteSource: 'live' | 'market' | 'eod' | 'none' = 'none';
        let quoteProvider: 'angelone' | 'nse-live' | 'yahoo' | undefined;
        let quoteExchange: string | undefined;

        if (preferLive) {
          try {
            const best = await fetchBestMarketQuoteForSymbol(sym);
            if (best && best.ltp > 0) {
              hasQuote = true;
              price = best.ltp;
              prevClose = best.prevClose ?? 0;
              dayChangePct = best.changePct;
              open = best.open;
              high = best.high;
              low = best.low;
              tradeDate = best.feedTime;
              quoteSource = 'market';
              quoteProvider = best.provider;
              quoteExchange = best.exchange;
            }
          } catch {
            // Fall through to EOD screener snapshot
          }
        }

        if (!hasQuote && scr && scr.close > 0) {
          hasQuote = true;
          price = scr.close;
          prevClose = scr.prevClose;
          dayChangePct = scr.changePct;
          open = scr.open;
          high = scr.high;
          low = scr.low;
          tradeDate = scr.tradeDate;
          quoteSource = 'eod';
          quoteExchange = scr.exchanges === 'BSE' ? 'BSE' : 'NSE';
        }

        const closes = await fetchRecentCloses(sym);
        const trend = computeTrendStateFromCloses(closes, hasQuote ? price : undefined);

        out.set(sym, {
          symbol: sym,
          hasQuote,
          price,
          prevClose,
          dayChangePct,
          open,
          high,
          low,
          tradeDate,
          quoteSource,
          quoteProvider,
          quoteExchange,
          trend,
        });
      }
    })
  );

  return out;
}
