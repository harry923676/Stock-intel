import type { ScreenerStock } from './screenerEngine';
import type { NewsIntelligenceEvent } from '../types/market';

export type QuoteSource = 'live' | 'market' | 'eod' | 'none';

export interface LiveSmartApiQuoteInput {
  ltp: number;
  changePct: number;
  prevClose?: number;
  open?: number;
  high?: number;
  low?: number;
  feedTime?: string;
  exchange?: string;
  provider?: 'angelone' | 'nse-live' | 'yahoo';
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
  provider?: 'angelone' | 'nse-live' | 'yahoo';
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
 * 2) Real delayed market feed (Yahoo Finance NSE/BSE) when active
 * 3) Official NSE/BSE EOD Bhavcopy close
 * 4) Unavailable (`source: 'none'`) — never fabricates a demo price
 */
export function buildResolvedQuoteMap(params: {
  requestedSymbols: string[];
  liveQuotes?: Record<string, LiveSmartApiQuoteInput>;
  marketQuotes?: Record<string, LiveSmartApiQuoteInput>;
  eodQuotes?: Record<string, ScreenerStock>;
}): Record<string, ResolvedQuote> {
  const liveQuotes = params.liveQuotes ?? {};
  const marketQuotes = params.marketQuotes ?? {};
  const eodQuotes = params.eodQuotes ?? {};
  const out: Record<string, ResolvedQuote> = {};

  for (const raw of params.requestedSymbols) {
    const upper = raw.trim().toUpperCase();
    if (!upper || out[upper]) continue;
    const alias = resolveQuerySymbol(upper);

    const live = liveQuotes[upper] ?? (alias !== upper ? liveQuotes[alias] : undefined);
    const market = marketQuotes[upper] ?? (alias !== upper ? marketQuotes[alias] : undefined);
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
        provider: live.provider ?? 'angelone',
        companyName: eod?.name,
        bseCode: eod?.bseCode,
        isin: eod?.isin,
        source: 'live',
      };
      continue;
    }

    if (
      market &&
      Number.isFinite(market.ltp) &&
      market.ltp > 0 &&
      (!eod ||
        !eod.tradeDate ||
        market.provider === 'nse-live' ||
        (market.feedTime ?? '') > eod.tradeDate ||
        Math.abs(market.ltp - eod.close) > 0.05)
    ) {
      out[upper] = {
        symbol: upper,
        resolvedSymbol,
        price: market.ltp,
        changePct: Number.isFinite(market.changePct) ? market.changePct : 0,
        prevClose: market.prevClose ?? eod?.prevClose,
        open: market.open ?? eod?.open,
        high: market.high ?? eod?.high,
        low: market.low ?? eod?.low,
        tradeDate: market.feedTime || eod?.tradeDate,
        exchange: market.exchange || eod?.exchanges || 'NSE',
        provider: market.provider ?? 'yahoo',
        companyName: eod?.name,
        bseCode: eod?.bseCode,
        isin: eod?.isin,
        source: 'market',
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

    if (market && Number.isFinite(market.ltp) && market.ltp > 0) {
      out[upper] = {
        symbol: upper,
        resolvedSymbol,
        price: market.ltp,
        changePct: Number.isFinite(market.changePct) ? market.changePct : 0,
        prevClose: market.prevClose,
        open: market.open,
        high: market.high,
        low: market.low,
        tradeDate: market.feedTime,
        exchange: market.exchange || 'NSE',
        provider: market.provider ?? 'yahoo',
        source: 'market',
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
 * Overlays live SmartAPI quotes onto ScreenerStock rows without mutating the source list.
 */
export function overlayLiveScreenerStocks(
  items: ScreenerStock[],
  liveQuotes: Record<string, LiveSmartApiQuoteInput>
): Array<ScreenerStock & { isLiveQuote?: boolean }> {
  return items.map((s) => {
    const q = liveQuotes[s.symbol.toUpperCase()];
    if (!q || !Number.isFinite(q.ltp) || q.ltp <= 0) return s;
    const prevClose = q.prevClose && q.prevClose > 0 ? q.prevClose : s.prevClose;
    const open = q.open && q.open > 0 ? q.open : s.open;
    const high = q.high && q.high > 0 ? Math.max(q.high, q.ltp) : Math.max(s.high, q.ltp);
    const low = q.low && q.low > 0 ? Math.min(q.low, q.ltp) : Math.min(s.low, q.ltp);
    const change = round2(q.ltp - prevClose);
    const changePct = prevClose > 0 ? round2((change / prevClose) * 100) : q.changePct;
    return {
      ...s,
      close: round2(q.ltp),
      open: round2(open),
      high: round2(high),
      low: round2(low),
      prevClose: round2(prevClose),
      change,
      changePct,
      isLiveQuote: true,
    };
  });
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
      quoteProvider: quote.provider,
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
  provider?: 'angelone' | 'nse-live' | 'yahoo';
  exchange?: string;
  tradeDate?: string;
  resolvedSymbol?: string;
  displaySymbol?: string;
}): string {
  const { source, provider, exchange, tradeDate, resolvedSymbol, displaySymbol } = params;
  const aliasSuffix =
    resolvedSymbol && displaySymbol && resolvedSymbol.toUpperCase() !== displaySymbol.toUpperCase()
      ? ` (${resolvedSymbol})`
      : '';

  if (source === 'live') {
    const ex = exchange ? exchange.split('+')[0] : 'NSE';
    return `Live · ${ex}${aliasSuffix}`;
  }
  if (source === 'market') {
    const d = formatShortTradeDate(tradeDate);
    if (provider === 'nse-live') {
      return `NSE Live${d ? ` · ${d}` : ''}${aliasSuffix}`;
    }
    const ex = exchange ? exchange.split('+')[0] : 'NSE';
    return `Market · ${ex}${d ? ` · ${d}` : ''}${aliasSuffix}`;
  }
  if (source === 'eod') {
    const ex = exchange === 'BSE' ? 'BSE EOD' : 'NSE EOD';
    const d = formatShortTradeDate(tradeDate);
    return `${ex}${d ? ` · ${d}` : ''}${aliasSuffix}`;
  }
  return 'Quote pending';
}
