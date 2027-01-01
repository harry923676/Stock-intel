import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  DEMO_CALENDAR_EVENTS,
  DEMO_MARKET_BREADTH,
  DEMO_SECTOR_HEATMAP,
} from '../data/demoData';
import {
  calculatePerformanceMetrics,
  classifyAbsoluteSeverity,
  formatDateDDMMMYYYY,
  formatINR,
  formatSignedPct,
} from '../lib/quantEngine';
import type { SavedListedStockRecord } from '../lib/cloudStore';
import {
  formatQuoteBadge,
  formatShortTradeDate,
  type ResolvedQuote,
} from '../lib/quoteResolver';
import type {
  MarketBreadthData,
  NewsIntelligenceEvent,
  StockPredictionRecord,
  TimeZoneCode,
} from '../types/market';
import { ImpactMeter } from './ImpactMeter';
import type { FiiDiiFlowData } from '../lib/fiiDiiParser';
import { readJsonSafe } from '../lib/httpJson';
import { DeepVerifyCompactLine } from './ui/DeepVerificationPanel';
import {
  ComplianceBanner,
  DirectionLabel,
  NewsTimestamp,
  PriceConfirmationBadge,
  VerificationLabel,
} from './ui/Helpers';

interface DashboardViewProps {
  events: NewsIntelligenceEvent[];
  ledger: StockPredictionRecord[];
  watchlistSymbols: string[];
  resolvedQuotes?: Record<string, ResolvedQuote>;
  savedStocksMeta?: Record<string, SavedListedStockRecord>;
  marketBreadth?: MarketBreadthData | null;
  quotesLoading?: boolean;
  quoteTradeDate?: string | null;
  smartApiConnected?: boolean;
  onRefreshQuotes?: () => void;
  catalystsLoading?: boolean;
  catalystsError?: string | null;
  catalystsUpdatedAt?: string | null;
  onRefreshCatalysts?: () => void;
  alertsControl?: import('react').ReactNode;
  timeZone: TimeZoneCode;
  onSelectEvent: (eventId: string) => void;
  onOpenNewsFilter: (filter: { sector?: string; direction?: string; withheldOnly?: boolean }) => void;
  onAskAboutStock?: (symbol: string) => void;
  onNavigate: (view: 'screener' | 'news' | 'calendar' | 'performance' | 'assistant' | 'watchlist') => void;
}

export function DashboardView({
  events,
  ledger,
  watchlistSymbols,
  resolvedQuotes = {},
  savedStocksMeta = {},
  marketBreadth = null,
  quotesLoading = false,
  quoteTradeDate = null,
  smartApiConnected = false,
  onRefreshQuotes,
  catalystsLoading = false,
  catalystsError = null,
  catalystsUpdatedAt = null,
  onRefreshCatalysts,
  alertsControl,
  timeZone,
  onSelectEvent,
  onOpenNewsFilter,
  onAskAboutStock,
  onNavigate,
}: DashboardViewProps) {
  const [fiiDii, setFiiDii] = useState<FiiDiiFlowData | null>(null);
  const [fiiDiiLoading, setFiiDiiLoading] = useState(false);
  const [fiiDiiError, setFiiDiiError] = useState<string | null>(null);

  const loadFiiDii = useCallback(async (force = false) => {
    setFiiDiiLoading(true);
    setFiiDiiError(null);
    try {
      const resp = await fetch(`/api/market/fii-dii${force ? '?refresh=1' : ''}`);
      const json = await readJsonSafe<FiiDiiFlowData & { error?: string }>(
        resp,
        'Live NSE FII/DII unavailable'
      );
      if (!resp.ok || !json.fii || !json.dii) {
        throw new Error(json.error || 'Live NSE FII/DII unavailable');
      }
      setFiiDii(json);
    } catch (err) {
      setFiiDiiError(err instanceof Error ? err.message : 'Live NSE FII/DII unavailable');
    } finally {
      setFiiDiiLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFiiDii(false);
  }, [loadFiiDii]);

  const perf = calculatePerformanceMetrics(ledger);
  // STRICT: Only show live price + trend-aligned confirmed picks in Top Benefited / Top Affected
  const benefited = events
    .filter(
      (e) =>
        e.impactDirection === 'Positive' &&
        e.priceConfirmation === 'CONFIRMED' &&
        e.expectedPctHigh !== null
    )
    .sort((a, b) => b.impactScore - a.impactScore || b.dayChangePct - a.dayChangePct)
    .slice(0, 3);
  const affected = events
    .filter(
      (e) =>
        e.impactDirection === 'Negative' &&
        e.priceConfirmation === 'CONFIRMED' &&
        e.expectedPctLow !== null
    )
    .sort((a, b) => a.impactScore - b.impactScore || a.dayChangePct - b.dayChangePct)
    .slice(0, 3);
  const withheld = events.filter((e) => e.expectedPctLow === null);
  const eventBySymbol = new Map(events.map((e) => [e.symbol.toUpperCase(), e]));
  const hasMarketQuotes =
    events.some((e) => e.quoteSource === 'market') ||
    Object.values(resolvedQuotes).some((q) => q.source === 'market');
  const quoteSummaryLabel = smartApiConnected
    ? 'Live · Angel One LTP (5s)'
    : hasMarketQuotes
    ? quoteTradeDate
      ? `Market · NSE/BSE · ${formatShortTradeDate(quoteTradeDate)} (5s)`
      : 'Market · NSE/BSE (5s)'
    : quoteTradeDate
    ? `NSE/BSE EOD · ${formatShortTradeDate(quoteTradeDate)}`
    : 'Loading exchange CMP...';

  const breadth: MarketBreadthData =
    marketBreadth && marketBreadth.total > 0
      ? marketBreadth
      : {
          advancing: DEMO_MARKET_BREADTH.advancing,
          declining: DEMO_MARKET_BREADTH.declining,
          unchanged: DEMO_MARKET_BREADTH.unchanged,
          total:
            DEMO_MARKET_BREADTH.advancing +
            DEMO_MARKET_BREADTH.declining +
            DEMO_MARKET_BREADTH.unchanged,
          sentimentScore: DEMO_MARKET_BREADTH.sentimentScore,
          sentimentLabel: DEMO_MARKET_BREADTH.sentimentLabel,
          sourceLabel: 'Demo',
          tradeDate: null,
        };
  const totalBreadth = Math.max(1, breadth.total);
  const advPct = (breadth.advancing / totalBreadth) * 100;
  const decPct = (breadth.declining / totalBreadth) * 100;

  const sectorHeatmap = DEMO_SECTOR_HEATMAP.map((sec) => {
    const q = resolvedQuotes[sec.leadingStock.toUpperCase()];
    if (q && q.source !== 'none' && q.price > 0) {
      return {
        ...sec,
        dayChangePct: q.changePct,
      };
    }
    return sec;
  });

  return (
    <div className="space-y-6">
      {/* Page Intro Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[var(--e6-ink)] text-balance">
            Indian Market Intelligence
          </h1>
          <p className="mt-1 text-sm text-[var(--e6-ink-2)]">
            Verified catalyst tracking &amp; exchange CMP ·{' '}
            <span
              className={`font-mono text-xs tabular-nums ${
                smartApiConnected
                  ? 'text-[var(--si-pos)] font-medium'
                  : 'text-[var(--e6-ink-2)]'
              }`}
            >
              {quoteSummaryLabel}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('screener')}
            className="min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold rounded-lg e6-key transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Screen Top 1000 NSE
          </button>
          {onRefreshQuotes && (
            <button
              type="button"
              onClick={onRefreshQuotes}
              disabled={quotesLoading}
              aria-label="Refresh stock prices"
              className="min-h-[44px] sm:min-h-[38px] px-3 py-2 inline-flex items-center gap-1.5 text-xs font-semibold e6-card rounded-[12px] text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${quotesLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh CMP</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('assistant')}
            className="min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold e6-card rounded-[12px] text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ask Assistant
          </button>
          <button
            type="button"
            onClick={() => onNavigate('news')}
            className="min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold e6-card rounded-[12px] text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            News ({events.length})
          </button>
        </div>
      </div>

      {/* Top KPI Strip (4 responsive cards, 1-level elevation) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="e6-card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--e6-muted)] mb-2">
            <span className="whitespace-nowrap">Market Sentiment</span>
            <span className="font-mono text-[10px] truncate">{breadth.sourceLabel}</span>
          </div>
          <div className="flex items-baseline justify-between gap-2 mb-3">
            <span className="font-display text-lg font-bold text-[var(--e6-ink)]">
              {breadth.sentimentLabel}
            </span>
            <span
              className={`font-mono text-sm font-semibold tabular-nums ${
                breadth.sentimentScore >= 55
                  ? 'text-[var(--si-pos)]'
                  : breadth.sentimentScore >= 45
                  ? 'text-[var(--si-warn)]'
                  : 'text-[var(--si-neg)]'
              }`}
            >
              {breadth.sentimentScore}/100
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[var(--e6-well)] overflow-hidden">
            <div
              className={`h-full rounded-full ${
                breadth.sentimentScore >= 55
                  ? 'bg-[var(--si-pos)]'
                  : breadth.sentimentScore >= 45
                  ? 'bg-[var(--si-warn)]'
                  : 'bg-[var(--si-neg)]'
              }`}
              style={{ width: `${breadth.sentimentScore}%` }}
            />
          </div>
        </div>

        <div className="e6-card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--e6-muted)] mb-2">
            <span className="whitespace-nowrap">Market Breadth</span>
            <span className="font-mono text-[11px] tabular-nums whitespace-nowrap">{breadth.total.toLocaleString('en-IN')} stocks</span>
          </div>
          <div className="flex items-baseline flex-wrap gap-x-2.5 gap-y-0.5 mb-3 font-mono text-sm tabular-nums">
            <span className="font-semibold text-[var(--si-pos)] whitespace-nowrap">
              {breadth.advancing.toLocaleString('en-IN')} Adv
            </span>
            <span className="font-semibold text-[var(--si-neg)] whitespace-nowrap">
              {breadth.declining.toLocaleString('en-IN')} Dec
            </span>
            <span className="text-xs text-[var(--e6-muted)] whitespace-nowrap">
              {breadth.unchanged.toLocaleString('en-IN')} Flat
            </span>
          </div>
          <div className="flex h-1.5 w-full rounded-full overflow-hidden bg-[var(--e6-well)]">
            <div className="bg-[var(--si-pos)]" style={{ width: `${advPct}%` }} />
            <div className="bg-[var(--si-neg)]" style={{ width: `${decPct}%` }} />
          </div>
        </div>

        <div className="e6-card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--e6-muted)] mb-2">
            <span>Institutional Flows (Cr)</span>
            <button
              type="button"
              onClick={() => void loadFiiDii(true)}
              disabled={fiiDiiLoading}
              aria-label="Refresh live NSE FII/DII data"
              className="inline-flex items-center gap-1 font-mono text-[10px] hover:text-[var(--e6-accent)] cursor-pointer disabled:opacity-50"
            >
              <span>{fiiDii ? `NSE · ${fiiDii.date}` : fiiDiiLoading ? 'Loading…' : 'Retry'}</span>
              <RefreshCw className={`w-3 h-3 ${fiiDiiLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          </div>
          {fiiDii ? (
            <div className="space-y-1.5 font-mono tabular-nums text-[11px]">
              <div className="grid grid-cols-[1.1fr_1fr_1fr_1.1fr] text-[10px] text-[var(--e6-muted)] pb-0.5 border-b border-[color-mix(in_srgb,var(--e6-ink)_8%,transparent)]">
                <span className="font-sans">Desk</span>
                <span className="text-right">Buy</span>
                <span className="text-right">Sell</span>
                <span className="text-right">Net</span>
              </div>
              {[fiiDii.fii, fiiDii.dii].map((row) => (
                <div key={row.category} className="grid grid-cols-[1.1fr_1fr_1fr_1.1fr] items-center">
                  <span className="font-sans text-xs text-[var(--e6-ink-2)] font-medium">
                    {row.category === 'FII/FPI' ? 'FII/FPI' : 'DII'}
                  </span>
                  <span className="text-right text-[var(--e6-muted)]">
                    ₹{Math.round(row.buyCr).toLocaleString('en-IN')}
                  </span>
                  <span className="text-right text-[var(--e6-muted)]">
                    ₹{Math.round(row.sellCr).toLocaleString('en-IN')}
                  </span>
                  <span
                    className={`text-right font-semibold ${
                      row.netCr >= 0 ? 'text-[var(--si-pos)]' : 'text-[var(--si-neg)]'
                    }`}
                  >
                    {row.netCr >= 0 ? '+' : '−'}₹{Math.abs(row.netCr).toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                  </span>
                </div>
              ))}
              <div className="flex items-center justify-between pt-1 border-t border-[color-mix(in_srgb,var(--e6-ink)_8%,transparent)] text-[11px]">
                <span className="font-sans text-[var(--e6-muted)]">
                  Combined{fiiDii.stale ? ' (Last official)' : ''}
                </span>
                <span
                  className={`font-semibold ${
                    fiiDii.combinedNetCr >= 0 ? 'text-[var(--si-pos)]' : 'text-[var(--si-neg)]'
                  }`}
                >
                  {fiiDii.combinedNetCr >= 0 ? '+' : '−'}₹{Math.abs(fiiDii.combinedNetCr).toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                </span>
              </div>
            </div>
          ) : (
            <div className="py-2 text-xs text-[var(--e6-muted)]">
              {fiiDiiLoading ? 'Fetching official NSE FII/DII…' : fiiDiiError || 'Live NSE FII/DII unavailable.'}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onNavigate('performance')}
          className="text-left e6-card p-4 sm:p-5 hover:border-[var(--e6-inlay)]/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-[var(--e6-muted)] mb-2">
            <span>Forecast Track Record</span>
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </div>
          <div className="flex items-baseline gap-2 mb-1">
            <span className="font-mono text-2xl font-bold tabular-nums text-[var(--e6-ink)]">
              {perf.directionalAccuracyPct !== null ? `${perf.directionalAccuracyPct}%` : 'N/A'}
            </span>
            <span className="text-xs text-[var(--e6-muted)]">direction accuracy</span>
          </div>
          <p className="font-mono text-[11px] tabular-nums text-[var(--e6-ink-2)]">
            {perf.evaluatedCount} evaluated · {perf.withheldCount} withheld ({perf.withheldRatePct}%)
          </p>
        </button>
      </div>

      {/* Main 2-Column Intelligence Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Primary Verified News Highlights */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-[var(--e6-ink)]">
                High-Conviction Verified Catalysts
              </h2>
              <p className="text-[11px] font-mono text-[var(--e6-muted)]">
                Live Top 1000 NSE financial news · Price-confirmed against live CMP
                {catalystsUpdatedAt ? ` · Updated ${new Date(catalystsUpdatedAt).toLocaleTimeString('en-IN')}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {alertsControl}
              {onRefreshCatalysts && (
                <button
                  type="button"
                  disabled={catalystsLoading}
                  onClick={onRefreshCatalysts}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium e6-card rounded-lg text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${catalystsLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>{catalystsLoading ? 'Scanning…' : 'Refresh Live'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenNewsFilter({})}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--e6-accent)] hover:underline whitespace-nowrap cursor-pointer"
              >
                <span>Open Intelligence Desk</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="e6-card divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)] overflow-hidden">
            {catalystsLoading && events.length === 0 ? (
              <div className="p-8 text-center text-sm text-[var(--e6-muted)] flex flex-col items-center gap-2">
                <RefreshCw className="w-5 h-5 animate-spin text-[var(--e6-accent)]" aria-hidden="true" />
                <span>Scanning live Top 1000 NSE disclosures and verifying exchange prices…</span>
              </div>
            ) : events.length === 0 ? (
              <div className="p-8 text-center space-y-2.5">
                <p className="font-display text-sm font-semibold text-[var(--e6-ink)]">
                  Live catalysts unavailable right now
                </p>
                <p className="text-xs text-[var(--e6-muted)]">
                  {catalystsError || 'No verified live Top 1000 NSE disclosures were returned.'}
                </p>
                {onRefreshCatalysts && (
                  <button
                    type="button"
                    onClick={onRefreshCatalysts}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg e6-key cursor-pointer"
                  >
                    Retry Live Scan
                  </button>
                )}
              </div>
            ) : (
              events.slice(0, 6).map((ev) => {
                const isWithheld = ev.expectedPctLow === null;
                const maxAbs = Math.max(Math.abs(ev.expectedPctLow ?? 0), Math.abs(ev.expectedPctHigh ?? 0));
                const severity = isWithheld ? 'Withheld' : classifyAbsoluteSeverity(maxAbs);
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onSelectEvent(ev.id)}
                    className="w-full text-left p-4 sm:p-5 hover:bg-[color-mix(in_srgb,var(--e6-ink)_3.5%,transparent)] transition-colors cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--e6-muted)]">
                        <span className="font-mono font-semibold text-[var(--e6-ink)]">
                          {ev.symbol}
                        </span>
                        {ev.quoteSource && ev.quoteSource !== 'none' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums font-medium text-[var(--e6-ink)]">
                              {formatINR(ev.currentPrice)}
                            </span>
                            <span
                              className={`font-mono tabular-nums ${
                                ev.dayChangePct >= 0
                                  ? 'text-[var(--si-pos)]'
                                  : 'text-[var(--si-neg)]'
                              }`}
                            >
                              {ev.dayChangePct >= 0 ? '+' : ''}
                              {ev.dayChangePct.toFixed(2)}%
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{ev.sector}</span>
                        <span aria-hidden="true">·</span>
                        <NewsTimestamp publishedAt={ev.publishedAt} timeZone={timeZone} />
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <PriceConfirmationBadge
                          status={ev.priceConfirmation}
                          rawDirection={ev.rawNewsDirection}
                          alignmentStatus={ev.alignmentStatus}
                          trendState={ev.trendState}
                          compact
                        />
                        <VerificationLabel status={ev.verificationStatus} />
                      </div>
                    </div>

                    <h3 className="font-display text-sm sm:text-base font-semibold text-[var(--e6-ink)] leading-snug">
                      {ev.headline}
                    </h3>

                    {(ev.priceConfirmation === 'CONFLICT' || ev.alignmentStatus === 'OVERRIDDEN') && ev.confirmationNote && (
                      <p className={`mt-1.5 text-[11px] font-mono ${ev.priceConfirmation === 'CONFLICT' ? 'text-[var(--si-warn)]' : 'text-[var(--e6-muted)]'}`}>
                        {ev.confirmationNote}
                      </p>
                    )}

                    <div className="mt-3 grid grid-cols-2 sm:grid-cols-[0.8fr_1.1fr_0.8fr_1.3fr] gap-3 text-xs items-start">
                      <div>
                        <span className="block text-[11px] text-[var(--e6-muted)]">Direction</span>
                        <DirectionLabel direction={ev.impactDirection} />
                      </div>
                      <div>
                        <span className="block text-[11px] text-[var(--e6-muted)]">Est. Move</span>
                        <span className="font-mono font-semibold tabular-nums text-[var(--e6-ink)] whitespace-nowrap">
                          {isWithheld
                            ? 'Withheld'
                            : `${formatSignedPct(ev.expectedPctLow, 1)} to ${formatSignedPct(ev.expectedPctHigh, 1)}`}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] text-[var(--e6-muted)]">Severity</span>
                        <span className="font-medium text-[var(--e6-ink-2)]">{severity}</span>
                      </div>
                      <div className="min-w-0">
                        <span className="block text-[11px] text-[var(--e6-muted)]">Priced-In</span>
                        <span className="text-[var(--e6-ink-2)] leading-tight block">{ev.pricedInStatus}</span>
                      </div>
                    </div>
                    {ev.priceConfirmation === 'CONFIRMED' && (
                      <div className="mt-2 pt-2 border-t border-[color-mix(in_srgb,var(--e6-ink)_6%,transparent)]">
                        <DeepVerifyCompactLine result={ev.deepVerification} priceConfirmed />
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Sector Heatmap + Withheld Alert + Watchlist Snapshot */}
        <div className="lg:col-span-5 xl:col-span-4 space-y-6">
          {/* Sector Impact Heatmap */}
          <div className="e6-card p-4 sm:p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
                Sector Impact Heatmap
              </h2>
              <span className="text-[11px] text-[var(--e6-muted)]">Click to filter</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {sectorHeatmap.map((sec) => {
                const bgTone =
                  sec.impactScore >= 40
                    ? 'bg-[var(--si-pos-soft)] border-[color-mix(in_srgb,var(--si-pos)_30%,transparent)] hover:brightness-95'
                    : sec.impactScore <= -40
                    ? 'bg-[var(--si-neg-soft)] border-[color-mix(in_srgb,var(--si-neg)_30%,transparent)] hover:brightness-95'
                    : 'bg-[var(--e6-pocket)] border-[var(--e6-edge)] hover:border-[var(--e6-inlay)]';
                const numTone =
                  sec.impactScore >= 20
                    ? 'text-[var(--si-pos)]'
                    : sec.impactScore <= -20
                    ? 'text-[var(--si-neg)]'
                    : 'text-[var(--e6-ink-2)]';
                const pctTone =
                  sec.dayChangePct >= 0
                    ? 'text-[var(--si-pos)]'
                    : 'text-[var(--si-neg)]';
                return (
                  <button
                    key={sec.sector}
                    type="button"
                    onClick={() => onOpenNewsFilter({ sector: sec.sector })}
                    className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${bgTone}`}
                  >
                    <p className="text-xs font-semibold text-[var(--e6-ink)] truncate">
                      {sec.sector}
                    </p>
                    <div className="mt-1.5 flex items-baseline justify-between gap-1 font-mono tabular-nums">
                      <span className={`text-xs font-bold ${numTone}`}>
                        {sec.impactScore > 0 ? `+${sec.impactScore}` : sec.impactScore}
                      </span>
                      <span className={`text-[11px] font-medium ${pctTone}`}>
                        {sec.dayChangePct >= 0 ? '+' : ''}
                        {sec.dayChangePct.toFixed(2)}%
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sector Bar Visualization */}
          <div className="e6-card p-4 sm:p-5">
            <h3 className="font-display text-sm font-semibold text-[var(--e6-ink)] mb-3">
              Sector Score Comparison (-100 to +100)
            </h3>
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sectorHeatmap} layout="vertical" margin={{ left: 0, right: 12, top: 0, bottom: 0 }}>
                  <XAxis type="number" domain={[-100, 100]} hide />
                  <YAxis
                    type="category"
                    dataKey="leadingStock"
                    width={86}
                    tick={{ fontSize: 11, fill: 'var(--si-chart-axis)' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <ReferenceLine x={0} stroke="var(--si-chart-grid)" />
                  <Tooltip
                    formatter={(val) => [`${val} / 100`, 'Impact Score']}
                    contentStyle={{
                      backgroundColor: 'var(--si-tooltip-bg)',
                      borderColor: 'var(--si-tooltip-border)',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: 'var(--si-tooltip-text)',
                    }}
                  />
                  <Bar dataKey="impactScore" radius={[4, 4, 4, 4]}>
                    {sectorHeatmap.map((entry) => (
                      <Cell
                        key={entry.sector}
                        fill={entry.impactScore >= 20 ? 'var(--si-pos)' : entry.impactScore <= -20 ? 'var(--si-neg)' : 'var(--e6-muted)'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Withheld / High Uncertainty Gate */}
          <div className="e6-card e6-card-amber p-4 sm:p-5">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[var(--si-warn)]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-sm font-bold text-[var(--e6-ink)]">
                  Forecasts Withheld ({withheld.length})
                </h3>
                <p className="mt-1 text-xs text-[var(--e6-ink-2)] leading-relaxed">
                  Unverified rumours and unconfirmed disclosures are blocked from numerical predictions.
                </p>
                {withheld.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => onSelectEvent(w.id)}
                    className="mt-3 w-full text-left p-2.5 rounded-lg bg-white/80 dark:bg-[var(--e6-slab)] border border-amber-500/20 hover:border-amber-500/50 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-[var(--e6-ink)]">{w.symbol}</span>
                      <span className="text-[var(--si-warn)] font-medium">Gate Blocked</span>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--e6-ink-2)] truncate">{w.headline}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Benefited vs Affected 2-Column Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="e6-card p-4 sm:p-5">
          <div className="flex items-center gap-2 mb-4">
            <TrendingUp className="w-4 h-4 text-[var(--si-pos)]" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
              Top Potentially Benefited
            </h2>
          </div>
          <div className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)]">
            {benefited.length === 0 ? (
              <p className="text-xs text-[var(--e6-muted)] py-3">
                No positive catalyst is currently confirmed by live upward price action. Conflicting news-vs-price items are excluded.
              </p>
            ) : benefited.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onSelectEvent(ev.id)}
                className="w-full py-3 first:pt-0 last:pb-0 flex flex-col gap-2 text-left hover:opacity-85 transition-opacity cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2 min-w-0">
                    <span className="font-mono text-sm font-bold text-[var(--e6-ink)]">{ev.symbol}</span>
                    <span className="font-mono text-xs tabular-nums text-[var(--e6-ink-2)]">
                      {ev.quoteSource && ev.quoteSource !== 'none' ? formatINR(ev.currentPrice) : '—'}
                    </span>
                    {ev.quoteSource && ev.quoteSource !== 'none' && (
                      <span
                        className={`text-[10px] font-mono hidden sm:inline ${
                          ev.quoteSource === 'live'
                            ? 'text-[var(--si-pos)]'
                            : ev.quoteSource === 'market'
                            ? 'text-[var(--e6-accent)]'
                            : 'text-[var(--e6-faint)]'
                        }`}
                      >
                        {formatQuoteBadge({
                          source: ev.quoteSource,
                          provider: ev.quoteProvider,
                          exchange: ev.quoteExchange,
                          tradeDate: ev.quoteDate,
                          resolvedSymbol: ev.resolvedSymbol,
                          displaySymbol: ev.symbol,
                        })}
                      </span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--si-pos)] shrink-0">
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    {formatSignedPct(ev.expectedPctLow, 1)} to {formatSignedPct(ev.expectedPctHigh, 1)}
                  </span>
                </div>
                <ImpactMeter score={ev.impactScore} compact />
              </button>
            ))}
          </div>
        </div>

        <div className="e6-card p-4 sm:p-5">
          <div className="flex items-center gap-2 mb-4">
            <TrendingDown className="w-4 h-4 text-[var(--si-neg)]" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
              Top Potentially Affected
            </h2>
          </div>
          <div className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)]">
            {affected.length === 0 ? (
              <p className="text-xs text-[var(--e6-muted)] py-3">
                No negative catalyst is currently confirmed by live downward price action. Conflicting news-vs-price items are excluded.
              </p>
            ) : affected.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onSelectEvent(ev.id)}
                className="w-full py-3 first:pt-0 last:pb-0 flex flex-col gap-2 text-left hover:opacity-85 transition-opacity cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2 min-w-0">
                    <span className="font-mono text-sm font-bold text-[var(--e6-ink)]">{ev.symbol}</span>
                    <span className="font-mono text-xs tabular-nums text-[var(--e6-ink-2)]">
                      {ev.quoteSource && ev.quoteSource !== 'none' ? formatINR(ev.currentPrice) : '—'}
                    </span>
                    {ev.quoteSource && ev.quoteSource !== 'none' && (
                      <span
                        className={`text-[10px] font-mono hidden sm:inline truncate ${
                          ev.quoteSource === 'live'
                            ? 'text-[var(--si-pos)]'
                            : ev.quoteSource === 'market'
                            ? 'text-[var(--e6-accent)]'
                            : 'text-[var(--e6-faint)]'
                        }`}
                      >
                        {formatQuoteBadge({
                          source: ev.quoteSource,
                          provider: ev.quoteProvider,
                          exchange: ev.quoteExchange,
                          tradeDate: ev.quoteDate,
                          resolvedSymbol: ev.resolvedSymbol,
                          displaySymbol: ev.symbol,
                        })}
                      </span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--si-neg)] shrink-0">
                    <ArrowDownRight className="w-3.5 h-3.5" aria-hidden="true" />
                    {formatSignedPct(ev.expectedPctLow, 1)} to {formatSignedPct(ev.expectedPctHigh, 1)}
                  </span>
                </div>
                <ImpactMeter score={ev.impactScore} compact />
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Split: Upcoming Catalysts & Personal Watchlist */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="e6-card p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-[var(--e6-accent)]" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
                Upcoming Catalysts
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-medium text-[var(--e6-accent)] hover:underline cursor-pointer"
            >
              Full Calendar
            </button>
          </div>
          <div className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)]">
            {DEMO_CALENDAR_EVENTS.slice(0, 4).map((cal) => (
              <div key={cal.id} className="py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--e6-ink)] truncate">{cal.title}</p>
                  <p className="text-xs text-[var(--e6-muted)]">
                    {cal.category} · {cal.dateStatus}
                  </p>
                </div>
                <span className="font-mono text-xs tabular-nums text-[var(--e6-ink-2)] shrink-0">
                  {formatDateDDMMMYYYY(cal.date, timeZone)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="e6-card p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
              Watchlist Snapshot
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('watchlist')}
              className="text-xs font-medium text-[var(--e6-accent)] hover:underline cursor-pointer"
            >
              Manage
            </button>
          </div>
          {watchlistSymbols.length === 0 ? (
            <div className="py-6 text-center text-sm text-[var(--e6-muted)]">
              <AlertTriangle className="w-5 h-5 mx-auto mb-2 opacity-60" aria-hidden="true" />
              <p>No stocks in your watchlist yet.</p>
            </div>
          ) : (
            <div className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)]">
              {watchlistSymbols.slice(0, 6).map((rawSym) => {
                const upper = rawSym.toUpperCase();
                const ev = eventBySymbol.get(upper);
                const q = resolvedQuotes[upper];
                const meta = savedStocksMeta[upper];
                const price =
                  q && q.source !== 'none' && q.price > 0
                    ? q.price
                    : meta && meta.lastClose > 0
                    ? meta.lastClose
                    : undefined;
                const changePct =
                  q && q.source !== 'none' && q.price > 0
                    ? q.changePct
                    : meta && meta.lastClose > 0
                    ? meta.lastChangePct
                    : undefined;
                const companyName = q?.companyName || meta?.companyName || ev?.companyName || upper;
                return (
                  <button
                    key={upper}
                    type="button"
                    onClick={() => {
                      if (ev) onSelectEvent(ev.id);
                      else if (onAskAboutStock) onAskAboutStock(upper);
                      else onNavigate('watchlist');
                    }}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:opacity-80 cursor-pointer"
                  >
                    <div className="min-w-0 flex items-baseline gap-2">
                      <span className="font-mono text-sm font-semibold text-[var(--e6-ink)] shrink-0">
                        {upper}
                      </span>
                      <span className="text-xs text-[var(--e6-muted)] truncate">
                        {companyName}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 font-mono text-xs tabular-nums">
                      <span className="text-[var(--e6-ink)]">
                        {price !== undefined ? formatINR(price) : '—'}
                      </span>
                      {changePct !== undefined && (
                        <span
                          className={
                            changePct >= 0
                              ? 'text-[var(--si-pos)]'
                              : 'text-[var(--si-neg)]'
                          }
                        >
                          {changePct >= 0 ? '+' : ''}
                          {changePct.toFixed(2)}%
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <ComplianceBanner />
    </div>
  );
}
