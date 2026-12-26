import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Filter,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  ScreenerExchangeFilter,
  ScreenerResponse,
  ScreenerSegmentFilter,
  ScreenerSortKey,
  ScreenerStock,
  ScreenerTrendFilter,
} from '../lib/screenerEngine';
import type { SavedStockInput } from '../lib/cloudStore';
import { useAuth } from '../contexts/AuthContext';
import {
  overlayLiveScreenerStocks,
  type LiveSmartApiQuoteInput,
} from '../lib/quoteResolver';
import type { NewsIntelligenceEvent } from '../types/market';

interface ScreenerViewProps {
  watchlistSymbols: string[];
  featuredEvents: NewsIntelligenceEvent[];
  smartApiConnected?: boolean;
  onToggleWatchlist: (symbol: string, metadata?: SavedStockInput) => void;
  onAskAboutStock: (symbol: string) => void;
  onOpenOptionChain?: (symbol: string) => void;
  onSelectFeaturedEvent: (eventId: string) => void;
}

interface FilterState {
  search: string;
  exchange: ScreenerExchangeFilter;
  segment: ScreenerSegmentFilter;
  trend: ScreenerTrendFilter;
  series: string;
  bseGroup: string;
  minPrice: string;
  maxPrice: string;
  minChangePct: string;
  maxChangePct: string;
  minTurnoverCr: string;
  minVolume: string;
  minDeliveryPct: string;
  sortBy: ScreenerSortKey;
  sortDir: 'asc' | 'desc';
  page: number;
  limit: number;
}

const DEFAULT_FILTERS: FilterState = {
  search: '',
  exchange: 'ALL',
  segment: 'EQUITY',
  trend: 'ALL',
  series: '',
  bseGroup: '',
  minPrice: '',
  maxPrice: '',
  minChangePct: '',
  maxChangePct: '',
  minTurnoverCr: '',
  minVolume: '',
  minDeliveryPct: '',
  sortBy: 'turnoverCr',
  sortDir: 'desc',
  page: 1,
  limit: 50,
};

interface PresetDef {
  id: string;
  label: string;
  patch: Partial<FilterState>;
}

const PRESETS: PresetDef[] = [
  { id: 'all', label: 'All Equities', patch: { ...DEFAULT_FILTERS } },
  {
    id: 'gainers',
    label: 'Top Gainers',
    patch: { trend: 'GAINERS', minTurnoverCr: '1', sortBy: 'changePct', sortDir: 'desc', page: 1 },
  },
  {
    id: 'losers',
    label: 'Top Losers',
    patch: { trend: 'LOSERS', minTurnoverCr: '1', sortBy: 'changePct', sortDir: 'asc', page: 1 },
  },
  {
    id: 'delivery',
    label: 'High Delivery ≥60%',
    patch: { minDeliveryPct: '60', minTurnoverCr: '2', sortBy: 'deliveryPct', sortDir: 'desc', page: 1 },
  },
  {
    id: 'liquid',
    label: 'Turnover ≥₹100 Cr',
    patch: { minTurnoverCr: '100', sortBy: 'turnoverCr', sortDir: 'desc', page: 1 },
  },
  {
    id: 'near-high',
    label: 'Near Day High',
    patch: { trend: 'NEAR_HIGH', minTurnoverCr: '2', sortBy: 'changePct', sortDir: 'desc', page: 1 },
  },
  {
    id: 'gap-up',
    label: 'Gap Up ≥1.5%',
    patch: { trend: 'GAP_UP', minTurnoverCr: '1', sortBy: 'gapPct', sortDir: 'desc', page: 1 },
  },
  {
    id: 'dual',
    label: 'NSE + BSE Dual',
    patch: { exchange: 'DUAL', sortBy: 'turnoverCr', sortDir: 'desc', page: 1 },
  },
  {
    id: 'bse-only',
    label: 'BSE Exclusive',
    patch: { exchange: 'BSE_ONLY', sortBy: 'turnoverCr', sortDir: 'desc', page: 1 },
  },
  {
    id: 'sme',
    label: 'SME Board',
    patch: { segment: 'SME', exchange: 'ALL', sortBy: 'turnoverCr', sortDir: 'desc', page: 1 },
  },
];

function fmtNum(val: number, decimals = 2): string {
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtInt(val: number): string {
  return Math.round(val).toLocaleString('en-IN');
}

function fmtCompactVol(val: number): string {
  if (val >= 1e7) return `${(val / 1e7).toFixed(2)} Cr`;
  if (val >= 1e5) return `${(val / 1e5).toFixed(2)} L`;
  if (val >= 1e3) return `${(val / 1e3).toFixed(1)} K`;
  return String(val);
}

function fmtPct(val: number): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

function buildSearchParams(f: FilterState, searchOverride?: string): URLSearchParams {
  const p = new URLSearchParams();
  const s = (searchOverride ?? f.search).trim();
  if (s) p.set('search', s);
  p.set('exchange', f.exchange);
  p.set('segment', f.segment);
  p.set('trend', f.trend);
  if (f.series) p.set('series', f.series);
  if (f.bseGroup) p.set('bseGroup', f.bseGroup);
  if (f.minPrice) p.set('minPrice', f.minPrice);
  if (f.maxPrice) p.set('maxPrice', f.maxPrice);
  if (f.minChangePct) p.set('minChangePct', f.minChangePct);
  if (f.maxChangePct) p.set('maxChangePct', f.maxChangePct);
  if (f.minTurnoverCr) p.set('minTurnoverCr', f.minTurnoverCr);
  if (f.minVolume) p.set('minVolume', f.minVolume);
  if (f.minDeliveryPct) p.set('minDeliveryPct', f.minDeliveryPct);
  p.set('sortBy', f.sortBy);
  p.set('sortDir', f.sortDir);
  p.set('page', String(f.page));
  p.set('limit', String(f.limit));
  return p;
}

export function ScreenerView({
  watchlistSymbols,
  featuredEvents,
  smartApiConnected = false,
  onToggleWatchlist,
  onAskAboutStock,
  onOpenOptionChain,
  onSelectFeaturedEvent,
}: ScreenerViewProps) {
  const { user } = useAuth();
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [activePreset, setActivePreset] = useState('all');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [data, setData] = useState<ScreenerResponse | null>(null);
  const [liveOverlay, setLiveOverlay] = useState<Record<string, LiveSmartApiQuoteInput>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedStock, setSelectedStock] = useState<ScreenerStock | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const featuredBySymbol = useMemo(() => {
    const map = new Map<string, NewsIntelligenceEvent>();
    for (const ev of featuredEvents) {
      map.set(ev.symbol.toUpperCase(), ev);
    }
    return map;
  }, [featuredEvents]);

  // Debounce search text cleanly
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(filters.search);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [filters.search]);

  const fetchStocks = useCallback(
    async (forceRefresh = false) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      if (forceRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);

      try {
        const params = buildSearchParams(filters, debouncedSearch);
        if (forceRefresh) params.set('refresh', '1');
        const resp = await fetch(`/api/screener/stocks?${params.toString()}`, {
          signal: ctrl.signal,
        });
        const json = await resp.json();
        if (!resp.ok) {
          throw new Error(json.error || 'Failed to load NSE & BSE stock universe.');
        }
        setData(json as ScreenerResponse);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to reach screener API.');
      } finally {
        if (abortRef.current === ctrl) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      filters.exchange,
      filters.segment,
      filters.trend,
      filters.series,
      filters.bseGroup,
      filters.minPrice,
      filters.maxPrice,
      filters.minChangePct,
      filters.maxChangePct,
      filters.minTurnoverCr,
      filters.minVolume,
      filters.minDeliveryPct,
      filters.sortBy,
      filters.sortDir,
      filters.page,
      filters.limit,
      debouncedSearch,
    ]
  );

  useEffect(() => {
    void fetchStocks(false);
    return () => abortRef.current?.abort();
  }, [fetchStocks]);

  const visibleSymbolsKey = useMemo(() => {
    if (!data?.items?.length) return '';
    return data.items
      .slice(0, 50)
      .map((s) => s.symbol.toUpperCase())
      .join(',');
  }, [data?.items]);

  const fetchVisibleLiveQuotes = useCallback(async () => {
    if (!smartApiConnected || !user || !visibleSymbolsKey) return;
    const syms = visibleSymbolsKey.split(',').filter(Boolean).slice(0, 50);
    if (syms.length === 0) return;
    try {
      const token = await user.getIdToken();
      const resp = await fetch('/api/smartapi/quotes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ symbols: syms }),
      });
      if (!resp.ok) return;
      const json = (await resp.json()) as { quotes?: Record<string, LiveSmartApiQuoteInput> };
      if (json.quotes) {
        setLiveOverlay((prev) => ({ ...prev, ...json.quotes }));
      }
    } catch {
      // Retain EOD prices cleanly on transient error
    }
  }, [smartApiConnected, user, visibleSymbolsKey]);

  useEffect(() => {
    if (!smartApiConnected || !user || !visibleSymbolsKey) {
      setLiveOverlay({});
      return;
    }
    void fetchVisibleLiveQuotes();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchVisibleLiveQuotes();
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [smartApiConnected, user, visibleSymbolsKey, fetchVisibleLiveQuotes]);

  const displayItems = useMemo(
    () => (data?.items ? overlayLiveScreenerStocks(data.items, liveOverlay) : []),
    [data?.items, liveOverlay]
  );

  const updateFilter = <K extends keyof FilterState>(key: K, value: FilterState[K]) => {
    setActivePreset('');
    setFilters((prev) => ({
      ...prev,
      [key]: value,
      page: key === 'page' ? (value as number) : 1,
    }));
  };

  const applyPreset = (preset: PresetDef) => {
    setActivePreset(preset.id);
    setFilters({
      ...DEFAULT_FILTERS,
      search: filters.search,
      limit: filters.limit,
      ...preset.patch,
    });
  };

  const resetAll = () => {
    setActivePreset('all');
    setFilters(DEFAULT_FILTERS);
    setDebouncedSearch('');
  };

  const toggleSort = (col: ScreenerSortKey) => {
    setActivePreset('');
    setFilters((prev) => {
      if (prev.sortBy === col) {
        return { ...prev, sortDir: prev.sortDir === 'desc' ? 'asc' : 'desc', page: 1 };
      }
      return {
        ...prev,
        sortBy: col,
        sortDir: col === 'symbol' || col === 'name' ? 'asc' : 'desc',
        page: 1,
      };
    });
  };

  const activeAdvancedCount = [
    filters.trend !== 'ALL',
    Boolean(filters.series),
    Boolean(filters.bseGroup),
    Boolean(filters.minPrice),
    Boolean(filters.maxPrice),
    Boolean(filters.minChangePct),
    Boolean(filters.maxChangePct),
    Boolean(filters.minTurnoverCr),
    Boolean(filters.minVolume),
    Boolean(filters.minDeliveryPct),
  ].filter(Boolean).length;

  const exportUrl = `/api/screener/export?${buildSearchParams(filters, debouncedSearch).toString()}`;

  const renderSortIcon = (col: ScreenerSortKey) => {
    if (filters.sortBy !== col) {
      return <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />;
    }
    return filters.sortDir === 'desc' ? (
      <ArrowDown className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
    ) : (
      <ArrowUp className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
    );
  };

  const status = data?.status;
  const summary = data?.summary;
  const breadthTotal = summary ? summary.advancers + summary.decliners + summary.unchanged : 0;
  const advPct = breadthTotal > 0 ? (summary!.advancers / breadthTotal) * 100 : 0;
  const decPct = breadthTotal > 0 ? (summary!.decliners / breadthTotal) * 100 : 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC]">
            All-Stocks Screener (NSE &amp; BSE)
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-[#94A3B8]">
            {status?.ready ? (
              <>
                Official EOD exchange archives ·{' '}
                <span className="whitespace-nowrap">
                  NSE{' '}
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-200">
                    {status.nseDate ?? 'N/A'}
                  </span>
                </span>{' '}
                ·{' '}
                <span className="whitespace-nowrap">
                  BSE{' '}
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-200">
                    {status.bseDate ?? 'N/A'}
                  </span>
                </span>
                {smartApiConnected && (
                  <span className="ml-2 font-mono text-emerald-600 dark:text-[#22C55E] font-medium whitespace-nowrap">
                    · Live SmartAPI 15s overlay
                  </span>
                )}
              </>
            ) : (
              'Loading official NSE equity master, bhavdata, and BSE UDiFF bhavcopy...'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void fetchStocks(true)}
            disabled={loading || refreshing}
            className="min-h-[40px] px-3 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] hover:border-[#3B82F6] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{refreshing ? 'Syncing...' : 'Refresh'}</span>
          </button>
          <a
            href={exportUrl}
            className="min-h-[40px] px-3 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-white whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </a>
        </div>
      </div>

      {/* Exchange Partial Warning if one failed */}
      {(status?.nseError || status?.bseError) && (
        <div className="px-4 py-2.5 text-xs rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300">
          {status.nseError && <p>NSE note: {status.nseError}</p>}
          {status.bseError && <p>BSE note: {status.bseError}</p>}
        </div>
      )}

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033]">
          <p className="text-[11px] font-medium text-slate-500 dark:text-[#94A3B8]">
            Unique Listed Universe
          </p>
          <p className="mt-1 font-display text-xl sm:text-2xl font-bold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
            {status ? fmtInt(status.counts.total) : '—'}
          </p>
          <p className="mt-0.5 text-[11px] tabular-nums text-slate-500 dark:text-[#94A3B8]">
            {status
              ? `${fmtInt(status.counts.mainboardTotal)} Main · ${fmtInt(status.counts.smeTotal)} SME`
              : 'NSE + BSE merged'}
          </p>
        </div>

        <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033]">
          <p className="text-[11px] font-medium text-slate-500 dark:text-[#94A3B8]">
            Exchange Coverage
          </p>
          <p className="mt-1 font-display text-xl sm:text-2xl font-bold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
            {status ? fmtInt(status.counts.dualListed) : '—'}{' '}
            <span className="text-xs font-medium text-slate-500 dark:text-[#94A3B8]">Dual</span>
          </p>
          <p className="mt-0.5 text-[11px] tabular-nums text-slate-500 dark:text-[#94A3B8]">
            {status
              ? `${fmtInt(status.counts.nseOnly)} NSE-only · ${fmtInt(status.counts.bseOnly)} BSE-only`
              : 'ISIN deduplicated'}
          </p>
        </div>

        <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033]">
          <p className="text-[11px] font-medium text-slate-500 dark:text-[#94A3B8]">
            Matched Breadth
          </p>
          <div className="mt-1 flex items-baseline gap-2 font-mono text-sm font-semibold tabular-nums">
            <span className="text-emerald-600 dark:text-[#22C55E]">
              {summary ? fmtInt(summary.advancers) : '—'} ▲
            </span>
            <span className="text-red-600 dark:text-[#EF4444]">
              {summary ? fmtInt(summary.decliners) : '—'} ▼
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full rounded-full overflow-hidden bg-slate-200 dark:bg-[#0B1120] flex">
            <div className="bg-emerald-500 h-full" style={{ width: `${advPct}%` }} />
            <div className="bg-red-500 h-full" style={{ width: `${decPct}%` }} />
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033]">
          <p className="text-[11px] font-medium text-slate-500 dark:text-[#94A3B8]">
            Matched Turnover
          </p>
          <p className="mt-1 font-display text-xl sm:text-2xl font-bold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
            {summary ? `₹${fmtInt(summary.totalTurnoverCr)}` : '—'}{' '}
            <span className="text-xs font-medium text-slate-500 dark:text-[#94A3B8]">Cr</span>
          </p>
          <p className="mt-0.5 text-[11px] tabular-nums text-slate-500 dark:text-[#94A3B8]">
            {summary?.avgDeliveryPct !== null && summary?.avgDeliveryPct !== undefined
              ? `Avg NSE Delivery ${summary.avgDeliveryPct.toFixed(1)}%`
              : 'Delivery data on NSE'}
          </p>
        </div>
      </div>

      {/* Quick Presets */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
        {PRESETS.map((preset) => {
          const active = activePreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyPreset(preset)}
              className={`min-h-[34px] px-3 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#3B82F6] border-[#3B82F6] text-white'
                  : 'border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-700 dark:text-slate-300 hover:border-[#3B82F6]'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {/* Search + Primary Filter Bar */}
      <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="md:col-span-5 relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={filters.search}
              onChange={(e) => updateFilter('search', e.target.value)}
              placeholder="Symbol, company, BSE code, ISIN"
              aria-label="Search all NSE and BSE stocks"
              className="w-full min-h-[42px] pl-9 pr-3 text-sm rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
            />
          </div>

          <select
            aria-label="Exchange filter"
            value={filters.exchange}
            onChange={(e) => updateFilter('exchange', e.target.value as ScreenerExchangeFilter)}
            className="md:col-span-2 min-h-[42px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
          >
            <option value="ALL">All Exchanges</option>
            <option value="DUAL">NSE + BSE Dual</option>
            <option value="NSE">All NSE Listed</option>
            <option value="BSE">All BSE Listed</option>
            <option value="NSE_ONLY">NSE Exclusive</option>
            <option value="BSE_ONLY">BSE Exclusive</option>
          </select>

          <select
            aria-label="Segment filter"
            value={filters.segment}
            onChange={(e) => updateFilter('segment', e.target.value as ScreenerSegmentFilter)}
            className="md:col-span-3 min-h-[42px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
          >
            <option value="EQUITY">Equities (Mainboard + SME)</option>
            <option value="MAINBOARD">Mainboard Equities Only</option>
            <option value="SME">SME Board Only</option>
            <option value="ALL">All Securities (incl. Debt / ETFs)</option>
          </select>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className={`md:col-span-2 min-h-[42px] px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              showAdvanced || activeAdvancedCount > 0
                ? 'border-[#3B82F6] bg-[#3B82F6]/10 text-[#3B82F6]'
                : 'border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-700 dark:text-slate-300'
            }`}
          >
            <Filter className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Filters{activeAdvancedCount > 0 ? ` (${activeAdvancedCount})` : ''}</span>
          </button>
        </div>

        {/* Expandable Numeric & Classification Filters */}
        {showAdvanced && (
          <div className="pt-3 border-t border-slate-200 dark:border-[#253249] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] mb-1">
                Trend / Setup
              </label>
              <select
                value={filters.trend}
                onChange={(e) => updateFilter('trend', e.target.value as ScreenerTrendFilter)}
                className="w-full min-h-[38px] px-2.5 text-xs rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
              >
                <option value="ALL">Any</option>
                <option value="GAINERS">Gainers (&gt; 0%)</option>
                <option value="LOSERS">Losers (&lt; 0%)</option>
                <option value="FLAT">Unchanged (0%)</option>
                <option value="GAP_UP">Gap Up (≥ 1.5%)</option>
                <option value="GAP_DOWN">Gap Down (≤ -1.5%)</option>
                <option value="NEAR_HIGH">Near Day High (≥ 90%)</option>
                <option value="NEAR_LOW">Near Day Low (≤ 10%)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] mb-1">
                NSE Series
              </label>
              <select
                value={filters.series}
                onChange={(e) => updateFilter('series', e.target.value)}
                className="w-full min-h-[38px] px-2.5 text-xs rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
              >
                <option value="">All Series</option>
                {(status?.availableSeries ?? ['EQ', 'BE', 'BZ', 'SM', 'ST']).map((ser) => (
                  <option key={ser} value={ser}>
                    {ser}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] mb-1">
                BSE Group
              </label>
              <select
                value={filters.bseGroup}
                onChange={(e) => updateFilter('bseGroup', e.target.value)}
                className="w-full min-h-[38px] px-2.5 text-xs rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
              >
                <option value="">All Groups</option>
                {(status?.availableGroups ?? ['A', 'B', 'X', 'XT', 'T', 'Z', 'M', 'MT']).map((g) => (
                  <option key={g} value={g}>
                    Group {g}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] mb-1">
                Min Price (₹)
              </label>
              <input
                type="number"
                inputMode="decimal"
                placeholder="e.g. 50"
                value={filters.minPrice}
                onChange={(e) => updateFilter('minPrice', e.target.value)}
                className="w-full min-h-[38px] px-2.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] mb-1">
                Max Price (₹)
              </label>
              <input
                type="number"
                inputMode="decimal"
                placeholder="e.g. 5000"
                value={filters.maxPrice}
                onChange={(e) => updateFilter('maxPrice', e.target.value)}
                className="w-full min-h-[38px] px-2.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] mb-1">
                Min Change %
              </label>
              <input
                type="number"
                inputMode="decimal"
                placeholder="e.g. 2"
                value={filters.minChangePct}
                onChange={(e) => updateFilter('minChangePct', e.target.value)}
                className="w-full min-h-[38px] px-2.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] mb-1">
                Max Change %
              </label>
              <input
                type="number"
                inputMode="decimal"
                placeholder="e.g. -2"
                value={filters.maxChangePct}
                onChange={(e) => updateFilter('maxChangePct', e.target.value)}
                className="w-full min-h-[38px] px-2.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] mb-1">
                Min Turnover (₹ Cr)
              </label>
              <input
                type="number"
                inputMode="decimal"
                placeholder="e.g. 10"
                value={filters.minTurnoverCr}
                onChange={(e) => updateFilter('minTurnoverCr', e.target.value)}
                className="w-full min-h-[38px] px-2.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] mb-1">
                Min Volume (Shares)
              </label>
              <input
                type="number"
                inputMode="numeric"
                placeholder="e.g. 100000"
                value={filters.minVolume}
                onChange={(e) => updateFilter('minVolume', e.target.value)}
                className="w-full min-h-[38px] px-2.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] mb-1">
                Min Delivery % (NSE)
              </label>
              <input
                type="number"
                inputMode="decimal"
                placeholder="e.g. 55"
                value={filters.minDeliveryPct}
                onChange={(e) => updateFilter('minDeliveryPct', e.target.value)}
                className="w-full min-h-[38px] px-2.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
              />
            </div>

            <div className="col-span-2 sm:col-span-3 lg:col-span-5 flex items-center justify-end pt-1">
              <button
                type="button"
                onClick={resetAll}
                className="min-h-[34px] px-3 text-xs font-medium text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC] cursor-pointer"
              >
                Reset all filters
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Results Count + Mobile Sort Bar */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-xs text-slate-600 dark:text-[#94A3B8] tabular-nums">
          {data ? (
            <>
              Showing{' '}
              <strong className="text-slate-900 dark:text-[#F8FAFC]">
                {data.total === 0 ? 0 : (data.page - 1) * data.limit + 1}–
                {Math.min(data.page * data.limit, data.total)}
              </strong>{' '}
              of{' '}
              <strong className="text-slate-900 dark:text-[#F8FAFC]">
                {fmtInt(data.total)}
              </strong>{' '}
              matching stocks
            </>
          ) : loading ? (
            'Fetching official NSE & BSE exchange lists...'
          ) : (
            'No data loaded'
          )}
        </p>

        <div className="flex items-center gap-2 md:hidden">
          <select
            aria-label="Sort stocks"
            value={`${filters.sortBy}:${filters.sortDir}`}
            onChange={(e) => {
              const [col, dir] = e.target.value.split(':') as [ScreenerSortKey, 'asc' | 'desc'];
              setActivePreset('');
              setFilters((prev) => ({ ...prev, sortBy: col, sortDir: dir, page: 1 }));
            }}
            className="min-h-[34px] px-2 text-xs rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-900 dark:text-[#F8FAFC]"
          >
            <option value="turnoverCr:desc">Turnover: High to Low</option>
            <option value="changePct:desc">Top Gainers</option>
            <option value="changePct:asc">Top Losers</option>
            <option value="deliveryPct:desc">Delivery %: High to Low</option>
            <option value="volume:desc">Volume: High to Low</option>
            <option value="close:desc">Price: High to Low</option>
            <option value="close:asc">Price: Low to High</option>
            <option value="symbol:asc">Symbol: A–Z</option>
          </select>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="p-4 rounded-xl border border-red-500/40 bg-red-50 dark:bg-[#EF4444]/10 text-sm text-red-700 dark:text-[#EF4444] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void fetchStocks(true)}
            className="min-h-[36px] px-3 text-xs font-semibold rounded-lg border border-red-500/40 hover:bg-red-500/10 cursor-pointer self-start"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && !data && (
        <div className="p-12 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-[#94A3B8]">
          <Loader2 className="w-6 h-6 animate-spin text-[#3B82F6]" aria-hidden="true" />
          <p className="text-sm">Downloading official NSE &amp; BSE bhavcopy archives...</p>
        </div>
      )}

      {/* Desktop Sortable Table */}
      {data && data.items.length > 0 && (
        <div className="hidden md:block rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#111827] text-[11px] uppercase tracking-wider text-slate-500 dark:text-[#94A3B8]">
                  <th className="py-3 px-4 font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort('symbol')}
                      className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-[#F8FAFC]"
                    >
                      Stock / Company {renderSortIcon('symbol')}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-semibold text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('close')}
                      className="inline-flex items-center gap-1 ml-auto cursor-pointer hover:text-slate-900 dark:hover:text-[#F8FAFC]"
                    >
                      Close (₹) {renderSortIcon('close')}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-semibold text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('changePct')}
                      className="inline-flex items-center gap-1 ml-auto cursor-pointer hover:text-slate-900 dark:hover:text-[#F8FAFC]"
                    >
                      Chg % {renderSortIcon('changePct')}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-semibold w-40">
                    <button
                      type="button"
                      onClick={() => toggleSort('dayRangePct')}
                      className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-[#F8FAFC]"
                    >
                      Day Range {renderSortIcon('dayRangePct')}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-semibold text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('volume')}
                      className="inline-flex items-center gap-1 ml-auto cursor-pointer hover:text-slate-900 dark:hover:text-[#F8FAFC]"
                    >
                      Volume {renderSortIcon('volume')}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-semibold text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('turnoverCr')}
                      className="inline-flex items-center gap-1 ml-auto cursor-pointer hover:text-slate-900 dark:hover:text-[#F8FAFC]"
                    >
                      Turnover (Cr) {renderSortIcon('turnoverCr')}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-semibold text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('deliveryPct')}
                      className="inline-flex items-center gap-1 ml-auto cursor-pointer hover:text-slate-900 dark:hover:text-[#F8FAFC]"
                    >
                      Delivery % {renderSortIcon('deliveryPct')}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-semibold text-right w-14">List</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#253249] text-sm">
                {displayItems.map((s) => {
                  const saved = watchlistSymbols.includes(s.symbol);
                  const pos = s.changePct > 0;
                  const neg = s.changePct < 0;
                  const hasDossier = featuredBySymbol.has(s.symbol.toUpperCase());
                  return (
                    <tr
                      key={s.id}
                      onClick={() => setSelectedStock(s)}
                      className="hover:bg-slate-50 dark:hover:bg-[#1E293B]/60 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-4 max-w-[300px]">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
                            {s.symbol}
                          </span>
                          <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#0B1120] text-slate-600 dark:text-[#94A3B8] shrink-0">
                            {s.exchanges}
                          </span>
                          {s.segment === 'SME' && (
                            <span className="text-[10px] font-semibold text-amber-700 dark:text-[#F59E0B] shrink-0">
                              SME
                            </span>
                          )}
                          {hasDossier && (
                            <FileText
                              className="w-3.5 h-3.5 text-[#3B82F6] shrink-0"
                              aria-label="Full dossier available"
                            />
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-[#94A3B8] truncate">
                          {s.name}
                          {s.bseCode ? ` · ${s.bseCode}` : ''}
                          {s.nseSeries ? ` · ${s.nseSeries}` : s.bseGroup ? ` · Grp ${s.bseGroup}` : ''}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-[#F8FAFC]">
                        ₹{fmtNum(s.close)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          pos
                            ? 'text-emerald-600 dark:text-[#22C55E]'
                            : neg
                            ? 'text-red-600 dark:text-[#EF4444]'
                            : 'text-slate-500 dark:text-[#94A3B8]'
                        }`}
                      >
                        {fmtPct(s.changePct)}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] mb-1">
                          <span>{fmtNum(s.low, 1)}</span>
                          <span>{fmtNum(s.high, 1)}</span>
                        </div>
                        <div className="relative h-1.5 rounded-full bg-slate-200 dark:bg-[#0B1120]">
                          <div
                            className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full border-2 border-white dark:border-[#172033] ${
                              pos ? 'bg-emerald-500' : neg ? 'bg-red-500' : 'bg-slate-400'
                            }`}
                            style={{ left: `${s.dayRangePct}%` }}
                          />
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {fmtCompactVol(s.volume)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        ₹{fmtNum(s.turnoverCr, 2)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {s.deliveryPct !== null ? `${s.deliveryPct.toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {onOpenOptionChain && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenOptionChain(s.symbol);
                              }}
                              aria-label={`Open option chain for ${s.symbol}`}
                              title={`Open Option Chain for ${s.symbol}`}
                              className="min-h-[30px] px-2 inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-[#253249] text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:border-[#3B82F6] hover:text-[#3B82F6] cursor-pointer whitespace-nowrap"
                            >
                              <Layers className="w-3 h-3" aria-hidden="true" />
                              <span>Chain</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleWatchlist(s.symbol, {
                                symbol: s.symbol,
                                companyName: s.name,
                                exchanges: s.exchanges,
                                bseCode: s.bseCode,
                                isin: s.isin,
                                segment: s.segment,
                                lastClose: s.close,
                                lastChangePct: s.changePct,
                                tradeDate: s.tradeDate,
                              });
                            }}
                            aria-label={saved ? `Remove ${s.symbol} from watchlist` : `Add ${s.symbol} to watchlist`}
                            className={`min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg cursor-pointer ${
                              saved
                                ? 'text-[#3B82F6] bg-[#3B82F6]/10'
                                : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                            }`}
                          >
                            {saved ? (
                              <BookmarkCheck className="w-4 h-4" aria-hidden="true" />
                            ) : (
                              <Bookmark className="w-4 h-4" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Mobile Touch-Friendly Card Feed */}
      {displayItems.length > 0 && (
        <div className="md:hidden space-y-2.5">
          {displayItems.map((s) => {
            const saved = watchlistSymbols.includes(s.symbol);
            const pos = s.changePct > 0;
            const neg = s.changePct < 0;
            return (
              <div
                key={s.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedStock(s)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedStock(s);
                  }
                }}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] space-y-2.5 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                        {s.symbol}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#0B1120] text-slate-600 dark:text-[#94A3B8]">
                        {s.exchanges}
                      </span>
                      {s.segment === 'SME' && (
                        <span className="text-[10px] font-semibold text-amber-700 dark:text-[#F59E0B]">
                          SME
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-[#94A3B8] truncate mt-0.5">
                      {s.name}
                    </p>
                  </div>

                  <div className="flex items-start gap-2 shrink-0">
                    <div className="text-right">
                      <p className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                        ₹{fmtNum(s.close)}
                      </p>
                      <p
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          pos
                            ? 'text-emerald-600 dark:text-[#22C55E]'
                            : neg
                            ? 'text-red-600 dark:text-[#EF4444]'
                            : 'text-slate-500 dark:text-[#94A3B8]'
                        }`}
                      >
                        {fmtPct(s.changePct)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleWatchlist(s.symbol, {
                          symbol: s.symbol,
                          companyName: s.name,
                          exchanges: s.exchanges,
                          bseCode: s.bseCode,
                          isin: s.isin,
                          segment: s.segment,
                          lastClose: s.close,
                          lastChangePct: s.changePct,
                          tradeDate: s.tradeDate,
                        });
                      }}
                      aria-label={saved ? `Remove ${s.symbol} from watchlist` : `Add ${s.symbol} to watchlist`}
                      className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg ${
                        saved
                          ? 'text-[#3B82F6] bg-[#3B82F6]/10'
                          : 'text-slate-400 border border-slate-200 dark:border-[#253249]'
                      }`}
                    >
                      {saved ? (
                        <BookmarkCheck className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Bookmark className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-[#253249]/70 text-xs">
                  <div>
                    <span className="block text-[10px] text-slate-500 dark:text-[#94A3B8]">
                      Turnover
                    </span>
                    <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                      ₹{fmtNum(s.turnoverCr, 2)} Cr
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500 dark:text-[#94A3B8]">
                      Volume
                    </span>
                    <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                      {fmtCompactVol(s.volume)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="block text-[10px] text-slate-500 dark:text-[#94A3B8]">
                      Delivery
                    </span>
                    <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                      {s.deliveryPct !== null ? `${s.deliveryPct.toFixed(1)}%` : '—'}
                    </span>
                  </div>
                </div>
                {onOpenOptionChain && (
                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenOptionChain(s.symbol);
                      }}
                      className="min-h-[34px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#253249] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#3B82F6] hover:text-[#3B82F6] cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Option Chain</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Empty Search Result */}
      {data && data.items.length === 0 && !loading && (
        <div className="p-10 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-center space-y-2">
          <p className="text-sm font-medium text-slate-900 dark:text-[#F8FAFC]">
            No NSE or BSE stocks match your current filters.
          </p>
          <button
            type="button"
            onClick={resetAll}
            className="min-h-[38px] px-4 text-xs font-semibold rounded-lg bg-[#3B82F6] text-white cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      )}

      {/* Pagination */}
      {data && data.total > 0 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-[#94A3B8]">
            <span>Rows per page:</span>
            <select
              aria-label="Rows per page"
              value={filters.limit}
              onChange={(e) => updateFilter('limit', Number(e.target.value))}
              className="min-h-[34px] px-2 rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-900 dark:text-[#F8FAFC]"
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={data.page <= 1 || loading}
              onClick={() => updateFilter('page', data.page - 1)}
              className="min-h-[38px] px-3 inline-flex items-center gap-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              <span>Prev</span>
            </button>
            <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-[#94A3B8] px-2">
              {data.page} / {data.totalPages}
            </span>
            <button
              type="button"
              disabled={data.page >= data.totalPages || loading}
              onClick={() => updateFilter('page', data.page + 1)}
              className="min-h-[38px] px-3 inline-flex items-center gap-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] disabled:opacity-40 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Honest Data Provenance Footer */}
      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-[#94A3B8] border-t border-slate-200 dark:border-[#253249] pt-3">
        Source: Official NSE India Equity Master (<span className="font-mono">EQUITY_L.csv</span>) &amp;
        Full Bhavdata (<span className="font-mono">sec_bhavdata_full</span>) merged with BSE Official
        UDiFF Bhavcopy (<span className="font-mono">BhavCopy_BSE_CM</span>). Figures represent the latest
        available end-of-day trading session, not live tick quotes. Delivery percentages are reported by NSE;
        click any stock to compare dual-listed NSE vs BSE closing prices or run live grounded AI research.
      </p>

      {/* Stock Detail Modal / Mobile Bottom Sheet */}
      {selectedStock && (
        <StockSnapshotModal
          stock={selectedStock}
          saved={watchlistSymbols.includes(selectedStock.symbol)}
          featuredEvent={featuredBySymbol.get(selectedStock.symbol.toUpperCase())}
          onClose={() => setSelectedStock(null)}
          onToggleWatchlist={() =>
            onToggleWatchlist(selectedStock.symbol, {
              symbol: selectedStock.symbol,
              companyName: selectedStock.name,
              exchanges: selectedStock.exchanges,
              bseCode: selectedStock.bseCode,
              isin: selectedStock.isin,
              segment: selectedStock.segment,
              lastClose: selectedStock.close,
              lastChangePct: selectedStock.changePct,
              tradeDate: selectedStock.tradeDate,
            })
          }
          onAskAi={() => {
            const sym = selectedStock.symbol;
            setSelectedStock(null);
            onAskAboutStock(sym);
          }}
          onOpenOptionChain={
            onOpenOptionChain
              ? () => {
                  const sym = selectedStock.symbol;
                  setSelectedStock(null);
                  onOpenOptionChain(sym);
                }
              : undefined
          }
          onOpenDossier={(evId) => {
            setSelectedStock(null);
            onSelectFeaturedEvent(evId);
          }}
        />
      )}
    </div>
  );
}

function StockSnapshotModal({
  stock: s,
  saved,
  featuredEvent,
  onClose,
  onToggleWatchlist,
  onAskAi,
  onOpenOptionChain,
  onOpenDossier,
}: {
  stock: ScreenerStock;
  saved: boolean;
  featuredEvent?: NewsIntelligenceEvent;
  onClose: () => void;
  onToggleWatchlist: () => void;
  onAskAi: () => void;
  onOpenOptionChain?: () => void;
  onOpenDossier: (id: string) => void;
}) {
  const pos = s.changePct > 0;
  const neg = s.changePct < 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const spread =
    s.nseClose !== undefined && s.bseClose !== undefined ? s.nseClose - s.bseClose : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${s.symbol} market snapshot`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl max-h-[88vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#111827] p-5 space-y-4 thin-scroll"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-xl font-bold text-slate-900 dark:text-[#F8FAFC]">
                {s.symbol}
              </h2>
              <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-[#172033] text-slate-700 dark:text-slate-300">
                {s.exchanges}
              </span>
              <span className="text-[11px] font-medium text-slate-500 dark:text-[#94A3B8]">
                {s.segment === 'MAINBOARD' ? 'Mainboard' : s.segment === 'SME' ? 'SME Board' : 'Other'}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-slate-600 dark:text-[#94A3B8]">{s.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close stock snapshot"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#253249] text-slate-500 hover:text-slate-900 dark:hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Price + Day Range */}
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#172033] border border-slate-200 dark:border-[#253249] space-y-3">
          <div className="flex items-baseline justify-between gap-3 flex-wrap">
            <div className="flex items-baseline gap-2.5">
              <span className="font-display text-2xl sm:text-3xl font-bold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                ₹{fmtNum(s.close)}
              </span>
              <span
                className={`font-mono text-sm font-semibold tabular-nums ${
                  pos
                    ? 'text-emerald-600 dark:text-[#22C55E]'
                    : neg
                    ? 'text-red-600 dark:text-[#EF4444]'
                    : 'text-slate-500 dark:text-[#94A3B8]'
                }`}
              >
                {s.change > 0 ? '+' : ''}
                {fmtNum(s.change)} ({fmtPct(s.changePct)})
              </span>
            </div>
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#94A3B8]">
              EOD {s.tradeDate}
            </span>
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] mb-1">
              <span>Low ₹{fmtNum(s.low)}</span>
              <span>Day Range ({s.dayRangePct.toFixed(0)}%)</span>
              <span>High ₹{fmtNum(s.high)}</span>
            </div>
            <div className="relative h-2 rounded-full bg-slate-200 dark:bg-[#0B1120]">
              <div
                className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full border-2 border-white dark:border-[#172033] ${
                  pos ? 'bg-emerald-500' : neg ? 'bg-red-500' : 'bg-slate-400'
                }`}
                style={{ left: `${s.dayRangePct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Key EOD Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          {[
            { label: 'Open', value: `₹${fmtNum(s.open)}` },
            { label: 'Prev Close', value: `₹${fmtNum(s.prevClose)}` },
            { label: 'Gap vs Prev', value: fmtPct(s.gapPct) },
            { label: 'VWAP (NSE)', value: s.vwap !== null ? `₹${fmtNum(s.vwap)}` : '—' },
            { label: 'Volume', value: fmtInt(s.volume) },
            { label: 'Turnover', value: `₹${fmtNum(s.turnoverCr)} Cr` },
            { label: 'Trades', value: fmtInt(s.trades) },
            {
              label: 'Delivery %',
              value: s.deliveryPct !== null ? `${s.deliveryPct.toFixed(2)}%` : '—',
            },
          ].map((m) => (
            <div
              key={m.label}
              className="p-2.5 rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033]"
            >
              <span className="block text-[10px] text-slate-500 dark:text-[#94A3B8]">
                {m.label}
              </span>
              <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                {m.value}
              </span>
            </div>
          ))}
        </div>

        {/* Dual-Listed NSE vs BSE Quote Comparison */}
        {s.exchanges === 'NSE+BSE' && s.nseClose !== undefined && s.bseClose !== undefined && (
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#172033] space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-900 dark:text-[#F8FAFC]">
                NSE vs BSE Close Comparison
              </span>
              {spread !== null && (
                <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-[#94A3B8]">
                  Spread: {spread >= 0 ? '+' : ''}₹{fmtNum(spread)}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <p className="text-[10px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                  NSE ({s.nseSeries ?? 'EQ'})
                </p>
                <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                  ₹{fmtNum(s.nseClose)}{' '}
                  <span className="font-normal text-slate-500">
                    ({fmtPct(s.nseChangePct ?? 0)})
                  </span>
                </p>
                <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-[#94A3B8]">
                  Turnover ₹{fmtNum(s.nseTurnoverCr ?? 0)} Cr
                </p>
              </div>
              <div>
                <p className="text-[10px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                  BSE (Group {s.bseGroup ?? '-'} · {s.bseCode})
                </p>
                <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                  ₹{fmtNum(s.bseClose)}{' '}
                  <span className="font-normal text-slate-500">
                    ({fmtPct(s.bseChangePct ?? 0)})
                  </span>
                </p>
                <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-[#94A3B8]">
                  Turnover ₹{fmtNum(s.bseTurnoverCr ?? 0)} Cr
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Listing Metadata */}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-[#94A3B8]">
          {s.isin && <span>ISIN: {s.isin}</span>}
          {s.bseCode && <span>BSE: {s.bseCode}</span>}
          {s.nseSeries && <span>Series: {s.nseSeries}</span>}
          {s.bseGroup && <span>Group: {s.bseGroup}</span>}
          {s.listingDate && <span>Listed: {s.listingDate}</span>}
          {s.faceValue !== undefined && <span>FV: ₹{s.faceValue}</span>}
          {s.marketLot !== undefined && <span>Lot: {s.marketLot}</span>}
        </div>

        {/* Actions */}
        <div className="flex flex-col sm:flex-row gap-2 pt-2">
          <button
            type="button"
            onClick={onAskAi}
            className="flex-1 min-h-[44px] px-4 inline-flex items-center justify-center gap-2 text-sm font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-white cursor-pointer"
          >
            <Sparkles className="w-4 h-4" aria-hidden="true" />
            <span>Research {s.symbol} with AI</span>
          </button>
          <button
            type="button"
            onClick={onToggleWatchlist}
            className={`min-h-[44px] px-4 inline-flex items-center justify-center gap-2 text-sm font-semibold rounded-lg border cursor-pointer ${
              saved
                ? 'border-[#3B82F6] bg-[#3B82F6]/10 text-[#3B82F6]'
                : 'border-slate-200 dark:border-[#253249] text-slate-800 dark:text-[#F8FAFC] hover:border-[#3B82F6]'
            }`}
          >
            {saved ? (
              <>
                <BookmarkCheck className="w-4 h-4" aria-hidden="true" />
                <span>Saved</span>
              </>
            ) : (
              <>
                <Bookmark className="w-4 h-4" aria-hidden="true" />
                <span>Watchlist</span>
              </>
            )}
          </button>
        </div>

        {onOpenOptionChain && (
          <button
            type="button"
            onClick={onOpenOptionChain}
            className="w-full min-h-[40px] px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-[#253249] text-slate-800 dark:text-[#F8FAFC] hover:border-[#3B82F6] cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
            <span>Analyze {s.symbol} Option Chain &amp; Call Strikes</span>
          </button>
        )}

        {featuredEvent && (
          <button
            type="button"
            onClick={() => onOpenDossier(featuredEvent.id)}
            className="w-full min-h-[40px] px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-[#253249] text-slate-700 dark:text-slate-300 hover:border-[#3B82F6] cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
            <span>Open Full 10-Tab Research Dossier (Demo Case Study)</span>
          </button>
        )}
      </div>
    </div>
  );
}
