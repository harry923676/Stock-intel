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
import { ComplianceBanner, DirectionLabel, VerificationLabel } from './ui/Helpers';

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
  timeZone,
  onSelectEvent,
  onOpenNewsFilter,
  onAskAboutStock,
  onNavigate,
}: DashboardViewProps) {
  const perf = calculatePerformanceMetrics(ledger);
  const benefited = events
    .filter((e) => e.impactDirection === 'Positive' && e.expectedPctHigh !== null)
    .sort((a, b) => b.impactScore - a.impactScore)
    .slice(0, 3);
  const affected = events
    .filter((e) => e.impactDirection === 'Negative' && e.expectedPctLow !== null)
    .sort((a, b) => a.impactScore - b.impactScore)
    .slice(0, 3);
  const withheld = events.filter((e) => e.expectedPctLow === null);
  const eventBySymbol = new Map(events.map((e) => [e.symbol.toUpperCase(), e]));
  const hasMarketQuotes =
    events.some((e) => e.quoteSource === 'market') ||
    Object.values(resolvedQuotes).some((q) => q.source === 'market');
  const quoteSummaryLabel = smartApiConnected
    ? 'Live · Angel One LTP (15s)'
    : hasMarketQuotes
    ? quoteTradeDate
      ? `Market · NSE/BSE · ${formatShortTradeDate(quoteTradeDate)} (15s)`
      : 'Market · NSE/BSE (15s)'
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
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC] text-balance">
            Indian Market Intelligence
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-[#94A3B8]">
            Verified catalyst tracking &amp; exchange CMP ·{' '}
            <span
              className={`font-mono text-xs tabular-nums ${
                smartApiConnected
                  ? 'text-emerald-600 dark:text-[#22C55E] font-medium'
                  : 'text-slate-700 dark:text-slate-300'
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
            className="min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Screen All NSE/BSE
          </button>
          {onRefreshQuotes && (
            <button
              type="button"
              onClick={onRefreshQuotes}
              disabled={quotesLoading}
              aria-label="Refresh stock prices"
              className="min-h-[44px] sm:min-h-[38px] px-3 py-2 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] hover:border-[#3B82F6] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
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
            className="min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ask Assistant
          </button>
          <button
            type="button"
            onClick={() => onNavigate('news')}
            className="min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            News ({events.length})
          </button>
        </div>
      </div>

      {/* Top KPI Strip (4 responsive cards, 1-level elevation) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#94A3B8] mb-2">
            <span>Market Sentiment</span>
            <span className="font-mono text-[11px]">{breadth.sourceLabel}</span>
          </div>
          <div className="flex items-baseline justify-between gap-2 mb-3">
            <span className="font-display text-lg font-bold text-slate-900 dark:text-[#F8FAFC]">
              {breadth.sentimentLabel}
            </span>
            <span
              className={`font-mono text-sm font-semibold tabular-nums ${
                breadth.sentimentScore >= 55
                  ? 'text-emerald-600 dark:text-[#22C55E]'
                  : breadth.sentimentScore >= 45
                  ? 'text-amber-600 dark:text-[#F59E0B]'
                  : 'text-red-600 dark:text-[#EF4444]'
              }`}
            >
              {breadth.sentimentScore}/100
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full ${
                breadth.sentimentScore >= 55
                  ? 'bg-[#22C55E]'
                  : breadth.sentimentScore >= 45
                  ? 'bg-[#F59E0B]'
                  : 'bg-[#EF4444]'
              }`}
              style={{ width: `${breadth.sentimentScore}%` }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#94A3B8] mb-2">
            <span>NSE/BSE Market Breadth</span>
            <span className="font-mono tabular-nums">{breadth.total.toLocaleString('en-IN')} stocks</span>
          </div>
          <div className="flex items-baseline gap-3 mb-3 font-mono text-sm tabular-nums">
            <span className="font-semibold text-emerald-600 dark:text-[#22C55E]">
              {breadth.advancing.toLocaleString('en-IN')} Adv
            </span>
            <span className="font-semibold text-red-600 dark:text-[#EF4444]">
              {breadth.declining.toLocaleString('en-IN')} Dec
            </span>
            <span className="text-xs text-slate-500 dark:text-[#94A3B8]">
              {breadth.unchanged.toLocaleString('en-IN')} Flat
            </span>
          </div>
          <div className="flex h-1.5 w-full rounded-full overflow-hidden bg-slate-200 dark:bg-slate-700">
            <div className="bg-[#22C55E]" style={{ width: `${advPct}%` }} />
            <div className="bg-[#EF4444]" style={{ width: `${decPct}%` }} />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#94A3B8] mb-2">
            <span>Institutional Flows</span>
            <span>Illustrative (Cr)</span>
          </div>
          <div className="space-y-1.5 font-mono tabular-nums">
            <div className="flex items-center justify-between text-sm">
              <span className="font-sans text-xs text-slate-600 dark:text-slate-300">FII Net</span>
              <span className="font-semibold text-emerald-600 dark:text-[#22C55E]">
                +₹{DEMO_MARKET_BREADTH.fiiNetCr.toLocaleString('en-IN')}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="font-sans text-xs text-slate-600 dark:text-slate-300">DII Net</span>
              <span className="font-semibold text-emerald-600 dark:text-[#22C55E]">
                +₹{DEMO_MARKET_BREADTH.diiNetCr.toLocaleString('en-IN')}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('performance')}
          className="text-left rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4 sm:p-5 hover:border-[#3B82F6]/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#94A3B8] mb-2">
            <span>Forecast Track Record</span>
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </div>
          <div className="flex items-baseline gap-2 mb-1">
            <span className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
              {perf.directionalAccuracyPct !== null ? `${perf.directionalAccuracyPct}%` : 'N/A'}
            </span>
            <span className="text-xs text-slate-500 dark:text-[#94A3B8]">direction accuracy</span>
          </div>
          <p className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-[#94A3B8]">
            {perf.evaluatedCount} evaluated · {perf.withheldCount} withheld ({perf.withheldRatePct}%)
          </p>
        </button>
      </div>

      {/* Main 2-Column Intelligence Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Primary Verified News Highlights */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-[#F8FAFC]">
              High-Conviction Verified Catalysts
            </h2>
            <button
              type="button"
              onClick={() => onOpenNewsFilter({})}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#3B82F6] hover:underline whitespace-nowrap cursor-pointer"
            >
              <span>Open Intelligence Desk</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] divide-y divide-slate-200 dark:divide-[#253249] overflow-hidden">
            {events.slice(0, 6).map((ev) => {
              const isWithheld = ev.expectedPctLow === null;
              const maxAbs = Math.max(Math.abs(ev.expectedPctLow ?? 0), Math.abs(ev.expectedPctHigh ?? 0));
              const severity = isWithheld ? 'Withheld' : classifyAbsoluteSeverity(maxAbs);
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onSelectEvent(ev.id)}
                  className="w-full text-left p-4 sm:p-5 hover:bg-slate-50 dark:hover:bg-[#1E293B]/60 transition-colors cursor-pointer"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-500 dark:text-[#94A3B8]">
                      <span className="font-mono font-semibold text-slate-900 dark:text-[#F8FAFC]">
                        {ev.symbol}
                      </span>
                      {ev.quoteSource && ev.quoteSource !== 'none' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                            {formatINR(ev.currentPrice)}
                          </span>
                          <span
                            className={`font-mono tabular-nums ${
                              ev.dayChangePct >= 0
                                ? 'text-emerald-600 dark:text-[#22C55E]'
                                : 'text-red-600 dark:text-[#EF4444]'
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
                      <span className="font-mono tabular-nums">
                        {formatDateDDMMMYYYY(ev.publishedAt, timeZone)}
                      </span>
                    </div>
                    <VerificationLabel status={ev.verificationStatus} />
                  </div>

                  <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-[#F8FAFC] leading-snug">
                    {ev.headline}
                  </h3>

                  <div className="mt-3 grid grid-cols-2 sm:grid-cols-[0.8fr_1.1fr_0.8fr_1.3fr] gap-3 text-xs items-start">
                    <div>
                      <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8]">Direction</span>
                      <DirectionLabel direction={ev.impactDirection} />
                    </div>
                    <div>
                      <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8]">Est. Move</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC] whitespace-nowrap">
                        {isWithheld
                          ? 'Withheld'
                          : `${formatSignedPct(ev.expectedPctLow, 1)} to ${formatSignedPct(ev.expectedPctHigh, 1)}`}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8]">Severity</span>
                      <span className="font-medium text-slate-700 dark:text-slate-300">{severity}</span>
                    </div>
                    <div className="min-w-0">
                      <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8]">Priced-In</span>
                      <span className="text-slate-700 dark:text-slate-300 leading-tight block">{ev.pricedInStatus}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Sector Heatmap + Withheld Alert + Watchlist Snapshot */}
        <div className="lg:col-span-5 xl:col-span-4 space-y-6">
          {/* Sector Impact Heatmap */}
          <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4 sm:p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                Sector Impact Heatmap
              </h2>
              <span className="text-[11px] text-slate-500 dark:text-[#94A3B8]">Click to filter</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {sectorHeatmap.map((sec) => {
                const bgTone =
                  sec.impactScore >= 40
                    ? 'bg-emerald-500/12 dark:bg-[#22C55E]/15 border-emerald-500/30 hover:bg-emerald-500/20'
                    : sec.impactScore <= -40
                    ? 'bg-red-500/12 dark:bg-[#EF4444]/15 border-red-500/30 hover:bg-red-500/20'
                    : 'bg-slate-100 dark:bg-[#111827] border-slate-200 dark:border-[#253249] hover:border-slate-400';
                const numTone =
                  sec.impactScore >= 20
                    ? 'text-emerald-700 dark:text-[#22C55E]'
                    : sec.impactScore <= -20
                    ? 'text-red-700 dark:text-[#EF4444]'
                    : 'text-slate-600 dark:text-[#94A3B8]';
                const pctTone =
                  sec.dayChangePct >= 0
                    ? 'text-emerald-700 dark:text-[#22C55E]'
                    : 'text-red-600 dark:text-[#EF4444]';
                return (
                  <button
                    key={sec.sector}
                    type="button"
                    onClick={() => onOpenNewsFilter({ sector: sec.sector })}
                    className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${bgTone}`}
                  >
                    <p className="text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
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
          <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4 sm:p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-[#F8FAFC] mb-3">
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
                    tick={{ fontSize: 11, fill: '#94A3B8' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <ReferenceLine x={0} stroke="rgba(148,163,184,0.35)" />
                  <Tooltip
                    formatter={(val) => [`${val} / 100`, 'Impact Score']}
                    contentStyle={{
                      backgroundColor: '#111827',
                      borderColor: '#253249',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#F8FAFC',
                    }}
                  />
                  <Bar dataKey="impactScore" radius={[4, 4, 4, 4]}>
                    {sectorHeatmap.map((entry) => (
                      <Cell
                        key={entry.sector}
                        fill={entry.impactScore >= 20 ? '#22C55E' : entry.impactScore <= -20 ? '#EF4444' : '#94A3B8'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Withheld / High Uncertainty Gate */}
          <div className="rounded-xl border border-amber-500/30 bg-amber-50/60 dark:bg-[#F59E0B]/8 p-4 sm:p-5">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-[#F59E0B]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                  Forecasts Withheld ({withheld.length})
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Unverified rumours and unconfirmed disclosures are blocked from numerical predictions.
                </p>
                {withheld.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => onSelectEvent(w.id)}
                    className="mt-3 w-full text-left p-2.5 rounded-lg bg-white/80 dark:bg-[#111827] border border-amber-500/20 hover:border-amber-500/50 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-slate-900 dark:text-[#F8FAFC]">{w.symbol}</span>
                      <span className="text-amber-700 dark:text-[#F59E0B] font-medium">Gate Blocked</span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-[#94A3B8] truncate">{w.headline}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Benefited vs Affected 2-Column Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4 sm:p-5">
          <div className="flex items-center gap-2 mb-4">
            <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-[#22C55E]" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
              Top Potentially Benefited
            </h2>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-[#253249]">
            {benefited.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onSelectEvent(ev.id)}
                className="w-full py-3 first:pt-0 last:pb-0 flex flex-col gap-2 text-left hover:opacity-85 transition-opacity cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2 min-w-0">
                    <span className="font-mono text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">{ev.symbol}</span>
                    <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                      {ev.quoteSource && ev.quoteSource !== 'none' ? formatINR(ev.currentPrice) : '—'}
                    </span>
                    {ev.quoteSource && ev.quoteSource !== 'none' && (
                      <span
                        className={`text-[10px] font-mono hidden sm:inline ${
                          ev.quoteSource === 'live'
                            ? 'text-emerald-600 dark:text-[#22C55E]'
                            : ev.quoteSource === 'market'
                            ? 'text-sky-600 dark:text-[#38BDF8]'
                            : 'text-slate-400 dark:text-[#64748B]'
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
                  <span className="inline-flex items-center gap-0.5 font-mono text-xs font-semibold tabular-nums text-emerald-600 dark:text-[#22C55E] shrink-0">
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    {formatSignedPct(ev.expectedPctLow, 1)} to {formatSignedPct(ev.expectedPctHigh, 1)}
                  </span>
                </div>
                <ImpactMeter score={ev.impactScore} compact />
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4 sm:p-5">
          <div className="flex items-center gap-2 mb-4">
            <TrendingDown className="w-4 h-4 text-red-600 dark:text-[#EF4444]" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
              Top Potentially Affected
            </h2>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-[#253249]">
            {affected.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onSelectEvent(ev.id)}
                className="w-full py-3 first:pt-0 last:pb-0 flex flex-col gap-2 text-left hover:opacity-85 transition-opacity cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2 min-w-0">
                    <span className="font-mono text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">{ev.symbol}</span>
                    <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                      {ev.quoteSource && ev.quoteSource !== 'none' ? formatINR(ev.currentPrice) : '—'}
                    </span>
                    {ev.quoteSource && ev.quoteSource !== 'none' && (
                      <span
                        className={`text-[10px] font-mono hidden sm:inline truncate ${
                          ev.quoteSource === 'live'
                            ? 'text-emerald-600 dark:text-[#22C55E]'
                            : ev.quoteSource === 'market'
                            ? 'text-sky-600 dark:text-[#38BDF8]'
                            : 'text-slate-400 dark:text-[#64748B]'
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
                  <span className="inline-flex items-center gap-0.5 font-mono text-xs font-semibold tabular-nums text-red-600 dark:text-[#EF4444] shrink-0">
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
        <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-[#3B82F6]" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                Upcoming Catalysts
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-medium text-[#3B82F6] hover:underline cursor-pointer"
            >
              Full Calendar
            </button>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-[#253249]">
            {DEMO_CALENDAR_EVENTS.slice(0, 4).map((cal) => (
              <div key={cal.id} className="py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-[#F8FAFC] truncate">{cal.title}</p>
                  <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
                    {cal.category} · {cal.dateStatus}
                  </p>
                </div>
                <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                  {formatDateDDMMMYYYY(cal.date, timeZone)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
              Watchlist Snapshot
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('watchlist')}
              className="text-xs font-medium text-[#3B82F6] hover:underline cursor-pointer"
            >
              Manage
            </button>
          </div>
          {watchlistSymbols.length === 0 ? (
            <div className="py-6 text-center text-sm text-slate-500 dark:text-[#94A3B8]">
              <AlertTriangle className="w-5 h-5 mx-auto mb-2 opacity-60" aria-hidden="true" />
              <p>No stocks in your watchlist yet.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-[#253249]">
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
                      <span className="font-mono text-sm font-semibold text-slate-900 dark:text-[#F8FAFC] shrink-0">
                        {upper}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-[#94A3B8] truncate">
                        {companyName}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 font-mono text-xs tabular-nums">
                      <span className="text-slate-900 dark:text-[#F8FAFC]">
                        {price !== undefined ? formatINR(price) : '—'}
                      </span>
                      {changePct !== undefined && (
                        <span
                          className={
                            changePct >= 0
                              ? 'text-emerald-600 dark:text-[#22C55E]'
                              : 'text-red-600 dark:text-[#EF4444]'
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
