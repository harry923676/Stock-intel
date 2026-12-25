import type { ScreenerStock } from './screenerEngine';
import type { NewsIntelligenceEvent } from '../types/market';

export type QuoteSource = 'live' | 'eod' | 'none';

export interface LiveSmartApiQuoteInput {
  ltp: number;
  changePct: number;
  prevClose?: number;
  open?: number;
  high?: number;
  low?: number;
  feedTime?: string;
  exchange?: string;
}

export interface ResolvedQuote {
  symbol: string;
  resolvedSymbol: string;
  price: number;
  changePct: number;
  prevClose?: number;
  open?: number;
  high?: number;
  low?: number;
  tradeDate?: string;
  exchange?: string;
  companyName?: string;
  bseCode?: string;
  isin?: string;
  source: QuoteSource;
}

/**
 * Maps legacy / pre-demerger NSE tickers to their active listed symbols so
 * quote lookups resolve cleanly against official exchange Bhavcopies.
 */
export const SYMBOL_ALIASES: Record<string, string> = {
  TATAMOTORS: 'TMPV',
};

export function resolveQuerySymbol(rawSymbol: string): string {
  const upper = rawSymbol.trim().toUpperCase();
  return SYMBOL_ALIASES[upper] ?? upper;
}

/**
 * Returns deduplicated uppercase symbols including alias targets, split into
 * batches <= maxBatchSize so API requests stay within endpoint limits.
 */
export function buildQuoteSymbolBatches(symbols: string[], maxBatchSize = 50): string[][] {
  const unique = new Set<string>();
  for (const raw of symbols) {
    const upper = raw.trim().toUpperCase();
    if (!upper) continue;
    unique.add(upper);
    const alias = SYMBOL_ALIASES[upper];
    if (alias) unique.add(alias);
  }
  const list = Array.from(unique);
  const batches: string[][] = [];
  for (let i = 0; i < list.length; i += maxBatchSize) {
    batches.push(list.slice(i, i + maxBatchSize));
  }
  return batches;
}

/**
 * Builds a unified quote map enforcing strict source priority:
 * 1) Angel One SmartAPI live LTP (when connected)
 * 2) Official NSE/BSE EOD Bhavcopy close
 * 3) Unavailable (`source: 'none'`) — never fabricates a demo price
 */
export function buildResolvedQuoteMap(params: {
  requestedSymbols: string[];
  liveQuotes?: Record<string, LiveSmartApiQuoteInput>;
  eodQuotes?: Record<string, ScreenerStock>;
}): Record<string, ResolvedQuote> {
  const liveQuotes = params.liveQuotes ?? {};
  const eodQuotes = params.eodQuotes ?? {};
  const out: Record<string, ResolvedQuote> = {};

  for (const raw of params.requestedSymbols) {
    const upper = raw.trim().toUpperCase();
    if (!upper || out[upper]) continue;
    const alias = resolveQuerySymbol(upper);

    const live = liveQuotes[upper] ?? (alias !== upper ? liveQuotes[alias] : undefined);
    const eod = eodQuotes[upper] ?? (alias !== upper ? eodQuotes[alias] : undefined);
    const resolvedSymbol = eod?.symbol || alias;

    if (live && Number.isFinite(live.ltp) && live.ltp > 0) {
      out[upper] = {
        symbol: upper,
        resolvedSymbol,
        price: live.ltp,
        changePct: Number.isFinite(live.changePct) ? live.changePct : 0,
        prevClose: live.prevClose ?? eod?.prevClose,
        open: live.open ?? eod?.open,
        high: live.high ?? eod?.high,
        low: live.low ?? eod?.low,
        tradeDate: live.feedTime || eod?.tradeDate,
        exchange: live.exchange || eod?.exchanges || 'NSE',
        companyName: eod?.name,
        bseCode: eod?.bseCode,
        isin: eod?.isin,
        source: 'live',
      };
      continue;
    }

    if (eod && Number.isFinite(eod.close) && eod.close > 0) {
      out[upper] = {
        symbol: upper,
        resolvedSymbol: eod.symbol,
        price: eod.close,
        changePct: Number.isFinite(eod.changePct) ? eod.changePct : 0,
        prevClose: eod.prevClose,
        open: eod.open,
        high: eod.high,
        low: eod.low,
        tradeDate: eod.tradeDate,
        exchange: eod.exchanges,
        companyName: eod.name,
        bseCode: eod.bseCode,
        isin: eod.isin,
        source: 'eod',
      };
      continue;
    }

    out[upper] = {
      symbol: upper,
      resolvedSymbol: alias,
      price: 0,
      changePct: 0,
      source: 'none',
    };
  }

  return out;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

/**
 * Overlays real resolved quotes onto catalyst event records without mutating
 * the source dataset. Re-anchors estimated price targets & scenarios to the
 * verified exchange price when available so INR ranges match CMP.
 */
export function applyQuotesToEvents(
  events: NewsIntelligenceEvent[],
  resolvedQuotes: Record<string, ResolvedQuote>
): NewsIntelligenceEvent[] {
  return events.map((ev) => {
    const upper = ev.symbol.toUpperCase();
    const quote = resolvedQuotes[upper];
    if (!quote || quote.source === 'none' || quote.price <= 0) {
      return {
        ...ev,
        quoteSource: 'none',
        resolvedSymbol: resolveQuerySymbol(upper),
      };
    }

    const expectedPriceLow =
      ev.expectedPctLow !== null ? round2(quote.price * (1 + ev.expectedPctLow / 100)) : null;
    const expectedPriceHigh =
      ev.expectedPctHigh !== null ? round2(quote.price * (1 + ev.expectedPctHigh / 100)) : null;

    const scenarios = ev.scenarios
      ? ev.scenarios.map((sc) => ({
          ...sc,
          priceLow: round2(quote.price * (1 + sc.returnPctLow / 100)),
          priceHigh: round2(quote.price * (1 + sc.returnPctHigh / 100)),
        }))
      : null;

    return {
      ...ev,
      currentPrice: quote.price,
      dayChangePct: quote.changePct,
      quoteSource: quote.source,
      quoteDate: quote.tradeDate,
      quoteExchange: quote.exchange,
      resolvedSymbol: quote.resolvedSymbol,
      quotePrevClose: quote.prevClose,
      quoteOpen: quote.open,
      quoteHigh: quote.high,
      quoteLow: quote.low,
      quoteCompanyName: quote.companyName,
      quoteBseCode: quote.bseCode,
      quoteIsin: quote.isin,
      expectedPriceLow,
      expectedPriceHigh,
      scenarios,
    };
  });
}

export function formatShortTradeDate(iso?: string): string {
  if (!iso) return '';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthIdx = Number(m[2]) - 1;
  return `${m[3]} ${months[monthIdx] ?? m[2]}`;
}

export function formatQuoteBadge(params: {
  source?: QuoteSource;
  exchange?: string;
  tradeDate?: string;
  resolvedSymbol?: string;
  displaySymbol?: string;
}): string {
  const { source, exchange, tradeDate, resolvedSymbol, displaySymbol } = params;
  const aliasSuffix =
    resolvedSymbol && displaySymbol && resolvedSymbol.toUpperCase() !== displaySymbol.toUpperCase()
      ? ` (${resolvedSymbol})`
      : '';

  if (source === 'live') {
    const ex = exchange ? exchange.split('+')[0] : 'NSE';
    return `Live · ${ex}${aliasSuffix}`;
  }
  if (source === 'eod') {
    const ex = exchange === 'BSE' ? 'BSE EOD' : 'NSE EOD';
    const d = formatShortTradeDate(tradeDate);
    return `${ex}${d ? ` · ${d}` : ''}${aliasSuffix}`;
  }
  return 'Quote pending';
}
