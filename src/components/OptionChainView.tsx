import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  applyLiveOverlayToSnapshot,
  formatExpiryShort,
  type LiveOptionOverlayItem,
  type OiBuildup,
  type OptionChainRow,
  type OptionChainSnapshot,
  type OptionLeg,
  type OptionSymbolInfo,
  type RankedCallSetup,
  type RiskProfile,
} from '../lib/optionChainEngine';
import { useAuth } from '../contexts/AuthContext';

interface OptionChainViewProps {
  initialSymbol?: string;
  smartApiConnected: boolean;
  onOpenSettings: () => void;
  onAskAboutStock: (symbol: string) => void;
}

const POPULAR_SYMBOLS = ['NIFTY', 'BANKNIFTY', 'HAL', 'RELIANCE', 'TCS', 'HDFCBANK'];

const PROFILE_OPTIONS: Array<{ id: RiskProfile; label: string; shortLabel: string; hint: string }> = [
  { id: 'conservative', label: 'Conservative ITM/ATM', shortLabel: 'Conservative', hint: 'Δ 0.55–0.78' },
  { id: 'balanced', label: 'Balanced Near-OTM', shortLabel: 'Balanced', hint: 'Δ 0.36–0.56' },
  { id: 'aggressive', label: 'Aggressive OTM', shortLabel: 'Aggressive', hint: 'Δ 0.16–0.38' },
];

function fmtInr(val: number, decimals = 2): string {
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtStrike(val: number): string {
  return Number.isInteger(val) ? val.toLocaleString('en-IN') : fmtInr(val, 2);
}

function fmtCompact(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}${(abs / 1e5).toFixed(2)}L`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${Math.round(abs)}`;
}

function buildupClass(b: OiBuildup): string {
  if (b === 'Long buildup') return 'text-emerald-700 dark:text-[#22C55E]';
  if (b === 'Short covering') return 'text-sky-700 dark:text-[#38BDF8]';
  if (b === 'Short buildup') return 'text-red-700 dark:text-[#EF4444]';
  if (b === 'Long unwinding') return 'text-amber-700 dark:text-[#F59E0B]';
  return 'text-slate-500 dark:text-[#94A3B8]';
}

function scoreColorClass(score: number): string {
  if (score >= 70) return 'text-emerald-600 dark:text-[#22C55E]';
  if (score >= 50) return 'text-amber-600 dark:text-[#F59E0B]';
  return 'text-red-600 dark:text-[#EF4444]';
}

function barFillClass(tone: 'positive' | 'neutral' | 'warning'): string {
  if (tone === 'positive') return 'bg-emerald-500';
  if (tone === 'neutral') return 'bg-amber-500';
  return 'bg-red-500';
}

function shortBuildup(b: OiBuildup): string {
  if (b === 'Long buildup') return 'Long Build';
  if (b === 'Short buildup') return 'Short Build';
  if (b === 'Short covering') return 'Short Cover';
  if (b === 'Long unwinding') return 'Unwinding';
  return 'Neutral';
}

export function OptionChainView({
  initialSymbol,
  smartApiConnected,
  onOpenSettings,
  onAskAboutStock,
}: OptionChainViewProps) {
  const { user } = useAuth();
  const [symbol, setSymbol] = useState<string>(
    initialSymbol && initialSymbol.trim() ? initialSymbol.trim().toUpperCase() : 'NIFTY'
  );
  const [expiry, setExpiry] = useState<string>('');
  const [catalog, setCatalog] = useState<OptionSymbolInfo[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  const [snapshot, setSnapshot] = useState<OptionChainSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [liveStatusNote, setLiveStatusNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonFoInfo, setNonFoInfo] = useState<{ symbol: string; suggestions: string[] } | null>(null);

  const [profile, setProfile] = useState<RiskProfile>('balanced');
  const [strikeRange, setStrikeRange] = useState<'10' | '20' | 'all'>('10');
  const [density, setDensity] = useState<'compact' | 'greeks'>('compact');
  const [mobileSide, setMobileSide] = useState<'both' | 'calls' | 'puts'>('both');
  const [selectedStrike, setSelectedStrike] = useState<number | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  // Sync incoming symbol changes from Screener quick-link
  useEffect(() => {
    if (initialSymbol && initialSymbol.trim()) {
      const next = initialSymbol.trim().toUpperCase();
      setSymbol(next);
      setExpiry('');
      setSelectedStrike(null);
    }
  }, [initialSymbol]);

  // Close symbol picker dropdown when clicking outside
  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  // Load F&O symbol catalog once
  useEffect(() => {
    let active = true;
    fetch('/api/options/symbols')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { symbols?: OptionSymbolInfo[] } | null) => {
        if (active && data?.symbols) setCatalog(data.symbols);
      })
      .catch(() => {
        // Non-fatal; user can still pick quick symbols or type
      });
    return () => {
      active = false;
    };
  }, []);

  const loadChain = useCallback(
    async (targetSymbol: string, targetExpiry: string, forceRefresh = false, silent = false) => {
      if (!silent) {
        if (forceRefresh) setRefreshing(true);
        else setLoading(true);
      }
      if (!silent) {
        setError(null);
        setNonFoInfo(null);
        setLiveStatusNote(null);
      }

      try {
        const params = new URLSearchParams({ symbol: targetSymbol });
        if (targetExpiry) params.set('expiry', targetExpiry);
        if (forceRefresh) params.set('refresh', '1');

        const resp = await fetch(`/api/options/chain?${params.toString()}`);
        const json = await resp.json();

        if (resp.status === 404 && json.isFoEligible === false) {
          setSnapshot(null);
          setNonFoInfo({
            symbol: json.requestedSymbol || targetSymbol,
            suggestions: Array.isArray(json.suggestedSymbols)
              ? json.suggestedSymbols
              : POPULAR_SYMBOLS,
          });
          return;
        }

        if (!resp.ok) {
          throw new Error(json.error || 'Unable to load option chain data.');
        }

        let nextSnap = json as OptionChainSnapshot;
        setSnapshot(nextSnap);
        if (!targetExpiry) setExpiry(nextSnap.expiryDate);

        // Optional Angel One SmartAPI live upgrade when user has active 24h session
        if (smartApiConnected && user) {
          try {
            const token = await user.getIdToken();
            const liveResp = await fetch('/api/smartapi/option-chain', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                symbol: nextSnap.symbol,
                expiryDate: nextSnap.expiryDate,
                spotPrice: nextSnap.spotPrice,
              }),
            });
            if (liveResp.ok) {
              const liveJson = (await liveResp.json()) as {
                overlay?: LiveOptionOverlayItem[];
                liveSpotPrice?: number;
                note?: string;
                greeksCount?: number;
                quotesCount?: number;
              };
              if (Array.isArray(liveJson.overlay) && liveJson.overlay.length > 0) {
                nextSnap = applyLiveOverlayToSnapshot({
                  snapshot: nextSnap,
                  liveOverlay: liveJson.overlay,
                  liveSpotPrice: liveJson.liveSpotPrice,
                  liveNote: liveJson.note,
                });
                setSnapshot(nextSnap);
                setLiveStatusNote(
                  `Upgraded with Angel One live feed (${liveJson.quotesCount ?? 0} quotes, ${liveJson.greeksCount ?? 0} Greeks).`
                );
              } else if (liveJson.note) {
                setLiveStatusNote(liveJson.note);
              }
            }
          } catch {
            setLiveStatusNote('Angel One live overlay unavailable; displaying official NSE F&O EOD chain.');
          }
        }
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Unable to reach option chain API.');
        }
      } finally {
        if (!silent) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [smartApiConnected, user]
  );

  useEffect(() => {
    void loadChain(symbol, expiry, false, false);
  }, [symbol, expiry, loadChain]);

  // Auto-refresh option chain & spot every 15 seconds while open and tab visible
  useEffect(() => {
    if (!autoRefresh) return;
    const tick = () => {
      if (document.visibilityState === 'visible') {
        void loadChain(symbol, expiry, false, true);
      }
    };
    const timer = window.setInterval(tick, 15_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void loadChain(symbol, expiry, false, true);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [autoRefresh, symbol, expiry, loadChain]);

  const handleSelectSymbol = (nextSym: string) => {
    const clean = nextSym.trim().toUpperCase();
    if (!clean) return;
    setSearchOpen(false);
    setSearchText('');
    if (clean === symbol) return;
    setSymbol(clean);
    setExpiry('');
    setSelectedStrike(null);
  };

  const filteredCatalog = useMemo(() => {
    const q = searchText.trim().toUpperCase();
    if (!q) return catalog.slice(0, 40);
    return catalog.filter((c) => c.symbol.includes(q)).slice(0, 40);
  }, [catalog, searchText]);

  const visibleRows = useMemo<OptionChainRow[]>(() => {
    if (!snapshot) return [];
    if (strikeRange === 'all') return snapshot.rows;
    const half = strikeRange === '10' ? 10 : 20;
    const atmIdx = snapshot.rows.findIndex((r) => r.isAtm);
    if (atmIdx < 0) return snapshot.rows.slice(0, half * 2 + 1);
    const start = Math.max(0, atmIdx - half);
    const end = Math.min(snapshot.rows.length, atmIdx + half + 1);
    return snapshot.rows.slice(start, end);
  }, [snapshot, strikeRange]);

  const oiChartData = useMemo(() => {
    if (!snapshot) return [];
    const atmIdx = snapshot.rows.findIndex((r) => r.isAtm);
    const slice =
      atmIdx >= 0
        ? snapshot.rows.slice(Math.max(0, atmIdx - 10), Math.min(snapshot.rows.length, atmIdx + 11))
        : snapshot.rows.slice(0, 21);
    return slice.map((r) => ({
      strike: r.strike,
      label: fmtStrike(r.strike),
      callOiLakhs: Number(((r.call?.oi ?? 0) / 1e5).toFixed(2)),
      putOiLakhs: Number(((r.put?.oi ?? 0) / 1e5).toFixed(2)),
    }));
  }, [snapshot]);

  const ivChartData = useMemo(() => {
    if (!snapshot) return [];
    const atmIdx = snapshot.rows.findIndex((r) => r.isAtm);
    const slice =
      atmIdx >= 0
        ? snapshot.rows.slice(Math.max(0, atmIdx - 8), Math.min(snapshot.rows.length, atmIdx + 9))
        : snapshot.rows.slice(0, 17);
    return slice
      .filter((r) => r.call?.ivPct !== null || r.put?.ivPct !== null)
      .map((r) => ({
        label: fmtStrike(r.strike),
        callIv: r.call?.ivPct ?? null,
        putIv: r.put?.ivPct ?? null,
      }));
  }, [snapshot]);

  const rankedList: RankedCallSetup[] = snapshot ? snapshot.rankedCalls[profile] : [];
  const topPick: RankedCallSetup | null = rankedList[0] ?? null;

  const selectedRow: OptionChainRow | null = useMemo(() => {
    if (!snapshot || selectedStrike === null) return null;
    return snapshot.rows.find((r) => r.strike === selectedStrike) ?? null;
  }, [snapshot, selectedStrike]);

  return (
    <div className="space-y-5">
      {/* Header & Contract Controls */}
      <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC]">
              Option Chain Analyzer
            </h1>
            {snapshot ? (
              <p className="text-xs text-slate-500 dark:text-[#94A3B8] font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span
                  className={
                    snapshot.source === 'live'
                      ? 'text-emerald-600 dark:text-[#22C55E] font-semibold'
                      : 'text-slate-600 dark:text-slate-300 font-semibold'
                  }
                >
                  {snapshot.sourceLabel}
                </span>
                <span aria-hidden="true">·</span>
                <span>Spot ₹{fmtInr(snapshot.spotPrice)}</span>
                <span aria-hidden="true">·</span>
                <span>Lot {snapshot.lotSize.toLocaleString('en-IN')}</span>
                <span aria-hidden="true">·</span>
                <span>{snapshot.dte} DTE</span>
                {snapshot.summary.futuresPrice !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      Fut ₹{fmtInr(snapshot.summary.futuresPrice)} (
                      {(snapshot.summary.futuresBasisPct ?? 0) >= 0 ? '+' : ''}
                      {(snapshot.summary.futuresBasisPct ?? 0).toFixed(2)}%)
                    </span>
                  </>
                )}
              </p>
            ) : (
              <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
                Live Angel One SmartAPI when connected · Official NSE F&amp;O EOD baseline
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {!smartApiConnected && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="min-h-[40px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] text-slate-700 dark:text-slate-300 hover:border-[#3B82F6] whitespace-nowrap cursor-pointer"
              >
                Connect Live
              </button>
            )}
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              aria-pressed={autoRefresh}
              className={`min-h-[40px] px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-lg border whitespace-nowrap cursor-pointer ${
                autoRefresh
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-[#22C55E]'
                  : 'border-slate-200 dark:border-[#253249] text-slate-500 dark:text-[#94A3B8]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${autoRefresh ? 'bg-emerald-500' : 'bg-slate-400'}`}
                aria-hidden="true"
              />
              <span>Auto · 15s</span>
            </button>
            <button
              type="button"
              disabled={refreshing || loading}
              onClick={() => void loadChain(symbol, expiry, true, false)}
              className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-[#253249] text-slate-800 dark:text-[#F8FAFC] hover:border-[#3B82F6] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{refreshing ? 'Refreshing' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* Symbol Picker + Expiry + Quick Picks */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-3 pt-1 border-t border-slate-100 dark:border-[#253249]/80">
          <div className="flex flex-col sm:flex-row gap-2.5 lg:shrink-0">
            {/* Searchable F&O Symbol Picker */}
            <div ref={searchBoxRef} className="relative w-full sm:w-56">
              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                aria-expanded={searchOpen}
                aria-label="Select F&O stock or index"
                className="w-full min-h-[42px] px-3 flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-sm font-mono font-bold text-slate-900 dark:text-[#F8FAFC] cursor-pointer"
              >
                <span className="truncate">{symbol}</span>
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              </button>

              {searchOpen && (
                <div className="absolute left-0 right-0 mt-1.5 z-40 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#111827] shadow-lg overflow-hidden">
                  <div className="p-2 border-b border-slate-200 dark:border-[#253249] flex items-center gap-2">
                    <Search className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                    <input
                      type="text"
                      autoFocus
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                      placeholder="Search F&O symbol..."
                      className="w-full bg-transparent text-xs font-mono text-slate-900 dark:text-[#F8FAFC] outline-none placeholder:text-slate-400"
                    />
                  </div>
                  <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-[#253249]/60 thin-scroll">
                    {filteredCatalog.map((item) => (
                      <button
                        key={item.symbol}
                        type="button"
                        onClick={() => handleSelectSymbol(item.symbol)}
                        className={`w-full min-h-[40px] px-3 py-1.5 flex items-center justify-between text-left text-xs hover:bg-slate-50 dark:hover:bg-[#172033] cursor-pointer ${
                          item.symbol === symbol ? 'bg-[#3B82F6]/10 text-[#3B82F6]' : ''
                        }`}
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-slate-900 dark:text-[#F8FAFC]">
                            {item.symbol}
                          </span>
                          <span className="ml-2 text-[10px] text-slate-500 dark:text-[#94A3B8]">
                            {item.instrumentType === 'INDEX' ? 'Index' : 'Stock'}
                          </span>
                        </div>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-[#94A3B8]">
                          ₹{fmtInr(item.spotPrice, 1)}
                        </span>
                      </button>
                    ))}
                    {filteredCatalog.length === 0 && (
                      <div className="px-3 py-4 text-center text-xs text-slate-500">
                        No matching F&amp;O symbol found.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Expiry Selector */}
            <select
              aria-label="Select option expiry"
              value={expiry || snapshot?.expiryDate || ''}
              onChange={(e) => {
                setExpiry(e.target.value);
                setSelectedStrike(null);
              }}
              disabled={!snapshot || snapshot.availableExpiries.length === 0}
              className="w-full sm:w-48 min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-xs font-mono font-semibold text-slate-900 dark:text-[#F8FAFC] disabled:opacity-50"
            >
              {(snapshot?.availableExpiries ?? []).map((exp) => (
                <option key={exp} value={exp}>
                  {formatExpiryShort(exp)}
                </option>
              ))}
            </select>
          </div>

          {/* Quick Popular Symbols */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 lg:ml-auto">
            {POPULAR_SYMBOLS.map((sym) => {
              const active = sym === snapshot?.symbol || sym === symbol;
              return (
                <button
                  key={sym}
                  type="button"
                  onClick={() => handleSelectSymbol(sym)}
                  className={`min-h-[34px] px-2.5 text-xs font-mono font-semibold rounded-lg border whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#3B82F6] border-[#3B82F6] text-white'
                      : 'border-slate-200 dark:border-[#253249] text-slate-600 dark:text-[#94A3B8] hover:border-[#3B82F6]'
                  }`}
                >
                  {sym}
                </button>
              );
            })}
          </div>
        </div>

        {liveStatusNote && (
          <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">{liveStatusNote}</p>
        )}
      </section>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-red-500/40 bg-red-50 dark:bg-[#EF4444]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-700 dark:text-[#EF4444]"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadChain(symbol, expiry, true)}
            className="min-h-[38px] px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Non-F&O Empty State */}
      {nonFoInfo && !loading && (
        <section className="p-8 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-center space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-[#F8FAFC]">
              No NSE F&amp;O Contracts for {nonFoInfo.symbol}
            </h2>
            <p className="text-sm text-slate-500 dark:text-[#94A3B8] max-w-md mx-auto">
              NSE does not currently list equity options for {nonFoInfo.symbol}. Switch to an active
              F&amp;O index or stock below to inspect its option chain.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 flex-wrap">
            {nonFoInfo.suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => handleSelectSymbol(s)}
                className="min-h-[40px] px-4 rounded-lg border border-slate-200 dark:border-[#253249] hover:border-[#3B82F6] text-xs font-mono font-semibold text-slate-800 dark:text-[#F8FAFC] cursor-pointer"
              >
                {s}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Loading Skeleton */}
      {loading && !snapshot && (
        <div className="space-y-4" aria-busy="true" aria-label="Loading option chain">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="h-[74px] rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] animate-pulse"
              />
            ))}
          </div>
          <div className="h-[220px] rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] animate-pulse" />
          <div className="h-[360px] rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] animate-pulse" />
        </div>
      )}

      {/* Main Content */}
      {snapshot && (
        <>
          {/* Compact KPI Summary Strip */}
          <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
            <KpiCell
              label="PCR (OI / Vol)"
              value={
                snapshot.summary.pcrOi !== null ? snapshot.summary.pcrOi.toFixed(2) : '—'
              }
              sub={`Vol ${snapshot.summary.pcrVolume !== null ? snapshot.summary.pcrVolume.toFixed(2) : '—'} · ${snapshot.summary.netOiBias}`}
              tone={
                snapshot.summary.netOiBias === 'Bullish'
                  ? 'positive'
                  : snapshot.summary.netOiBias === 'Bearish'
                  ? 'negative'
                  : 'neutral'
              }
            />
            <KpiCell
              label="Max Pain"
              value={
                snapshot.summary.maxPainStrike !== null
                  ? `₹${fmtStrike(snapshot.summary.maxPainStrike)}`
                  : '—'
              }
              sub={
                snapshot.summary.maxPainStrike !== null
                  ? `${(((snapshot.summary.maxPainStrike - snapshot.spotPrice) / snapshot.spotPrice) * 100 >= 0 ? '+' : '')}${(((snapshot.summary.maxPainStrike - snapshot.spotPrice) / snapshot.spotPrice) * 100).toFixed(1)}% vs spot`
                  : 'Expiry magnet'
              }
              tone="neutral"
            />
            <KpiCell
              label="Call Wall (Res)"
              value={
                snapshot.summary.callWallStrike !== null
                  ? `₹${fmtStrike(snapshot.summary.callWallStrike)}`
                  : '—'
              }
              sub={`OI ${fmtCompact(snapshot.summary.callWallOi)}`}
              tone="negative"
            />
            <KpiCell
              label="Put Wall (Sup)"
              value={
                snapshot.summary.putWallStrike !== null
                  ? `₹${fmtStrike(snapshot.summary.putWallStrike)}`
                  : '—'
              }
              sub={`OI ${fmtCompact(snapshot.summary.putWallOi)}`}
              tone="positive"
            />
            <KpiCell
              label="ATM IV / Skew"
              value={
                snapshot.summary.atmIvPct !== null
                  ? `${snapshot.summary.atmIvPct.toFixed(1)}%`
                  : '—'
              }
              sub={
                snapshot.summary.ivSkewPct !== null
                  ? `Skew ${snapshot.summary.ivSkewPct >= 0 ? '+' : ''}${snapshot.summary.ivSkewPct.toFixed(1)}%`
                  : 'Put − Call IV'
              }
              tone="neutral"
            />
            <KpiCell
              label="Expected Move"
              value={
                snapshot.summary.expectedMovePct !== null
                  ? `±${snapshot.summary.expectedMovePct.toFixed(1)}%`
                  : '—'
              }
              sub={
                snapshot.summary.expectedRangeLow !== null &&
                snapshot.summary.expectedRangeHigh !== null
                  ? `₹${fmtStrike(Math.round(snapshot.summary.expectedRangeLow))} – ${fmtStrike(Math.round(snapshot.summary.expectedRangeHigh))}`
                  : 'ATM straddle'
              }
              tone="neutral"
            />
          </section>

          {/* Top Ranked Call Setups */}
          <section className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-[#253249] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-[#F8FAFC]">
                  Top Call Upside Candidates
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
                  Ranked by OI buildup, wall headroom, Greeks efficiency, IV skew, theta drag &amp; liquidity
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Call risk profile"
                className="inline-flex rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] p-0.5 self-start sm:self-auto"
              >
                {PROFILE_OPTIONS.map((opt) => {
                  const active = profile === opt.id;
                  return (
                    <button
                      key={opt.id}
                      role="tab"
                      aria-selected={active}
                      type="button"
                      onClick={() => setProfile(opt.id)}
                      className={`min-h-[36px] px-2.5 sm:px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#3B82F6] text-white'
                          : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC]'
                      }`}
                    >
                      <span className="sm:hidden">{opt.shortLabel}</span>
                      <span className="hidden sm:inline">{opt.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {topPick ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-[#253249]">
                {/* #1 Highlighted Setup Breakdown */}
                <div className="lg:col-span-7 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-[11px] font-mono font-semibold text-slate-500 dark:text-[#94A3B8]">
                        Rank #1 · {PROFILE_OPTIONS.find((p) => p.id === profile)?.label} · {topPick.moneyness}
                      </p>
                      <div className="flex items-baseline gap-2.5 flex-wrap">
                        <span className="font-display text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                          ₹{fmtStrike(topPick.strike)} CE
                        </span>
                        <span className="font-mono text-base font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                          ₹{fmtInr(topPick.ltp)}
                        </span>
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums ${
                            topPick.changePct > 0
                              ? 'text-emerald-600 dark:text-[#22C55E]'
                              : topPick.changePct < 0
                              ? 'text-red-600 dark:text-[#EF4444]'
                              : 'text-slate-500'
                          }`}
                        >
                          {topPick.changePct >= 0 ? '+' : ''}
                          {topPick.changePct.toFixed(1)}%
                        </span>
                      </div>
                      <p className={`text-xs font-medium ${buildupClass(topPick.buildup)}`}>
                        {topPick.buildup} · Lot Cost ₹{fmtInr(topPick.lotCost, 0)} ({topPick.lotSize} qty)
                      </p>
                    </div>

                    <div className="text-left sm:text-right">
                      <span className="block text-[10px] uppercase tracking-wider font-semibold text-slate-500 dark:text-[#94A3B8]">
                        Upside Score
                      </span>
                      <span className={`font-display text-3xl font-bold font-mono tabular-nums ${scoreColorClass(topPick.score)}`}>
                        {topPick.score.toFixed(1)}
                        <span className="text-sm font-medium text-slate-400">/100</span>
                      </span>
                    </div>
                  </div>

                  {/* Key levels inline strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 py-3 border-y border-slate-100 dark:border-[#253249]/80 text-xs">
                    <div>
                      <span className="block text-[10px] text-slate-500 dark:text-[#94A3B8]">Breakeven</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-[#F8FAFC]">
                        ₹{fmtInr(topPick.breakeven, 1)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-slate-500 dark:text-[#94A3B8]">Move Needed</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-[#F8FAFC]">
                        {topPick.requiredMovePct >= 0 ? '+' : ''}
                        {topPick.requiredMovePct.toFixed(2)}%
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-slate-500 dark:text-[#94A3B8]">Wall Headroom</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-[#F8FAFC]">
                        {topPick.headroomToWallPct !== null
                          ? `${topPick.headroomToWallPct >= 0 ? '+' : ''}${topPick.headroomToWallPct.toFixed(2)}%`
                          : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-slate-500 dark:text-[#94A3B8]">Delta / Theta</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-[#F8FAFC]">
                        {topPick.delta !== null ? topPick.delta.toFixed(2) : '—'} /{' '}
                        {topPick.theta !== null ? topPick.theta.toFixed(1) : '—'}
                      </span>
                    </div>
                  </div>

                  {/* 6 Factor Bars */}
                  <div className="space-y-2.5">
                    {topPick.factors.map((f) => (
                      <div key={f.key} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-200">
                            {f.label}{' '}
                            <span className="text-[11px] font-mono text-slate-400">
                              ({Math.round(f.weight * 100)}%)
                            </span>
                          </span>
                          <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-[#94A3B8] truncate">
                            {f.detail} ·{' '}
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {Math.round(f.score)}
                            </span>
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-[#0B1120] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${barFillClass(f.tone)}`}
                            style={{ width: `${Math.max(4, Math.min(100, f.score))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Plain-English Rationale & Risks */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs">
                    <div className="space-y-1">
                      <p className="font-semibold text-emerald-700 dark:text-[#22C55E]">Strengths</p>
                      <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                        {topPick.reasons.map((r, i) => (
                          <li key={i} className="leading-snug">
                            · {r}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="space-y-1">
                      <p className="font-semibold text-amber-700 dark:text-[#F59E0B]">Key Risks</p>
                      <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                        {topPick.risks.map((r, i) => (
                          <li key={i} className="leading-snug">
                            · {r}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>

                {/* Ranked Shortlist (#1–#5) */}
                <div className="lg:col-span-5 divide-y divide-slate-100 dark:divide-[#253249]/80">
                  <div className="px-4 py-2.5 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                    <span>Ranked Shortlist</span>
                    <button
                      type="button"
                      onClick={() => onAskAboutStock(`${snapshot.symbol} ${topPick.strike} CE`)}
                      className="inline-flex items-center gap-1 text-[#3B82F6] hover:underline cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" aria-hidden="true" />
                      <span>Research {snapshot.symbol}</span>
                    </button>
                  </div>
                  {rankedList.map((item) => (
                    <button
                      key={`${item.profile}-${item.strike}`}
                      type="button"
                      onClick={() => setSelectedStrike(item.strike)}
                      className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-[#1E293B]/60 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-slate-400 tabular-nums">
                            #{item.rank}
                          </span>
                          <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                            ₹{fmtStrike(item.strike)} CE
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                            {item.moneyness}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] truncate">
                          ₹{fmtInr(item.ltp)} · BE {item.requiredMovePct >= 0 ? '+' : ''}
                          {item.requiredMovePct.toFixed(1)}% · Δ{' '}
                          {item.delta !== null ? item.delta.toFixed(2) : '—'} ·{' '}
                          <span className={buildupClass(item.buildup)}>{shortBuildup(item.buildup)}</span>
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`font-mono text-sm font-bold tabular-nums ${scoreColorClass(item.score)}`}>
                          {item.score.toFixed(0)}
                        </span>
                        <ArrowUpRight className="w-4 h-4 text-slate-400" aria-hidden="true" />
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-[#94A3B8]">
                Not enough liquid Call option contracts for this expiry to generate a reliable ranking.
              </div>
            )}
          </section>

          {/* Visual Structure Charts: OI Profile & IV Skew */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                    Open Interest by Strike (Lakhs)
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                    Call OI (red) vs Put OI (green) around ATM spot
                  </p>
                </div>
                {snapshot.summary.atmStrike !== null && (
                  <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-[#94A3B8]">
                    ATM {fmtStrike(snapshot.summary.atmStrike)}
                  </span>
                )}
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={oiChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: '#94A3B8' }}
                      interval="preserveStartEnd"
                    />
                    <YAxis tick={{ fontSize: 10, fill: '#94A3B8' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        border: '1px solid #253249',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#F8FAFC',
                      }}
                    />
                    {snapshot.summary.atmStrike !== null && (
                      <ReferenceLine
                        x={fmtStrike(snapshot.summary.atmStrike)}
                        stroke="#3B82F6"
                        strokeDasharray="4 4"
                      />
                    )}
                    <Bar dataKey="callOiLakhs" name="Call OI (L)" fill="#EF4444" radius={[2, 2, 0, 0]} />
                    <Bar dataKey="putOiLakhs" name="Put OI (L)" fill="#22C55E" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                    Implied Volatility Skew (%)
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                    Call IV (blue) vs Put IV (amber) across nearby strikes
                  </p>
                </div>
                {snapshot.summary.ivSkewPct !== null && (
                  <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-[#94A3B8]">
                    Skew {snapshot.summary.ivSkewPct >= 0 ? '+' : ''}
                    {snapshot.summary.ivSkewPct.toFixed(1)}%
                  </span>
                )}
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={ivChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: '#94A3B8' }}
                      interval="preserveStartEnd"
                    />
                    <YAxis tick={{ fontSize: 10, fill: '#94A3B8' }} domain={['auto', 'auto']} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        border: '1px solid #253249',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#F8FAFC',
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="callIv"
                      name="Call IV %"
                      stroke="#3B82F6"
                      strokeWidth={2}
                      dot={{ r: 2 }}
                      connectNulls
                    />
                    <Line
                      type="monotone"
                      dataKey="putIv"
                      name="Put IV %"
                      stroke="#F59E0B"
                      strokeWidth={2}
                      dot={{ r: 2 }}
                      connectNulls
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>

          {/* Full Option Chain Ladder */}
          <section className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-[#253249] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                  Full Option Chain
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                  Tap any strike row to inspect Greeks, Intrinsic vs Time value &amp; payoff levels
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Strike Range */}
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] p-0.5 text-xs">
                  {(
                    [
                      { id: '10', label: '±10' },
                      { id: '20', label: '±20' },
                      { id: 'all', label: 'All' },
                    ] as const
                  ).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setStrikeRange(r.id)}
                      className={`min-h-[32px] px-2.5 rounded-md font-mono font-semibold cursor-pointer ${
                        strikeRange === r.id
                          ? 'bg-white dark:bg-[#172033] text-slate-900 dark:text-[#F8FAFC] border border-slate-200 dark:border-[#253249]'
                          : 'text-slate-500 dark:text-[#94A3B8]'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>

                {/* Desktop Column Density */}
                <div className="hidden md:inline-flex rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setDensity('compact')}
                    className={`min-h-[32px] px-2.5 rounded-md font-semibold cursor-pointer ${
                      density === 'compact'
                        ? 'bg-white dark:bg-[#172033] text-slate-900 dark:text-[#F8FAFC] border border-slate-200 dark:border-[#253249]'
                        : 'text-slate-500 dark:text-[#94A3B8]'
                    }`}
                  >
                    Compact
                  </button>
                  <button
                    type="button"
                    onClick={() => setDensity('greeks')}
                    className={`min-h-[32px] px-2.5 rounded-md font-semibold cursor-pointer ${
                      density === 'greeks'
                        ? 'bg-white dark:bg-[#172033] text-slate-900 dark:text-[#F8FAFC] border border-slate-200 dark:border-[#253249]'
                        : 'text-slate-500 dark:text-[#94A3B8]'
                    }`}
                  >
                    Greeks
                  </button>
                </div>

                {/* Mobile Side Toggle */}
                <div className="inline-flex md:hidden rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] p-0.5 text-xs">
                  {(
                    [
                      { id: 'both', label: 'Both' },
                      { id: 'calls', label: 'Calls' },
                      { id: 'puts', label: 'Puts' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMobileSide(m.id)}
                      className={`min-h-[32px] px-2.5 rounded-md font-semibold cursor-pointer ${
                        mobileSide === m.id
                          ? 'bg-[#3B82F6] text-white'
                          : 'text-slate-500 dark:text-[#94A3B8]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto max-h-[560px] overflow-y-auto thin-scroll">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-[#0F172A] border-b border-slate-200 dark:border-[#253249] text-[11px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                  <tr>
                    <th className="py-2.5 px-2 text-right">OI</th>
                    <th className="py-2.5 px-2 text-right">Chg OI</th>
                    <th className="py-2.5 px-2 text-right">Vol</th>
                    {density === 'greeks' && (
                      <>
                        <th className="py-2.5 px-2 text-right">Δ</th>
                        <th className="py-2.5 px-2 text-right">Θ</th>
                      </>
                    )}
                    <th className="py-2.5 px-2 text-right">IV%</th>
                    <th className="py-2.5 px-2 text-right">CE LTP</th>
                    <th className="py-2.5 px-3 text-center bg-slate-100/80 dark:bg-[#1E293B]/80 text-slate-900 dark:text-[#F8FAFC]">
                      Strike
                    </th>
                    <th className="py-2.5 px-2 text-left">PE LTP</th>
                    <th className="py-2.5 px-2 text-left">IV%</th>
                    {density === 'greeks' && (
                      <>
                        <th className="py-2.5 px-2 text-left">Θ</th>
                        <th className="py-2.5 px-2 text-left">Δ</th>
                      </>
                    )}
                    <th className="py-2.5 px-2 text-left">Vol</th>
                    <th className="py-2.5 px-2 text-left">Chg OI</th>
                    <th className="py-2.5 px-2 text-left">OI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#253249]/60 font-mono tabular-nums">
                  {visibleRows.map((row) => {
                    const ce = row.call;
                    const pe = row.put;
                    const callItm = ce?.moneyness === 'ITM';
                    const putItm = pe?.moneyness === 'ITM';
                    return (
                      <tr
                        key={row.strike}
                        onClick={() => setSelectedStrike(row.strike)}
                        className={`h-[40px] cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-[#1E293B]/60 ${
                          row.isAtm ? 'bg-[#3B82F6]/8 dark:bg-[#3B82F6]/12' : ''
                        }`}
                      >
                        <td className={`px-2 text-right ${callItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} ${row.isCallWall ? 'font-bold text-red-600 dark:text-[#EF4444]' : 'text-slate-700 dark:text-slate-300'}`}>
                          {ce ? fmtCompact(ce.oi) : '—'}
                        </td>
                        <td className={`px-2 text-right ${callItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} ${ce && ce.oiChange > 0 ? 'text-emerald-600 dark:text-[#22C55E]' : ce && ce.oiChange < 0 ? 'text-red-600 dark:text-[#EF4444]' : 'text-slate-500'}`}>
                          {ce ? `${ce.oiChange > 0 ? '+' : ''}${fmtCompact(ce.oiChange)}` : '—'}
                        </td>
                        <td className={`px-2 text-right ${callItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} text-slate-600 dark:text-slate-400`}>
                          {ce ? fmtCompact(ce.volume) : '—'}
                        </td>
                        {density === 'greeks' && (
                          <>
                            <td className={`px-2 text-right ${callItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} text-slate-600 dark:text-slate-300`}>
                              {ce?.delta !== null && ce?.delta !== undefined ? ce.delta.toFixed(2) : '—'}
                            </td>
                            <td className={`px-2 text-right ${callItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} text-slate-500`}>
                              {ce?.theta !== null && ce?.theta !== undefined ? ce.theta.toFixed(1) : '—'}
                            </td>
                          </>
                        )}
                        <td className={`px-2 text-right ${callItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} text-slate-600 dark:text-slate-400`}>
                          {ce?.ivPct !== null && ce?.ivPct !== undefined ? `${ce.ivPct.toFixed(1)}` : '—'}
                        </td>
                        <td className={`px-2 text-right font-semibold ${callItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} text-slate-900 dark:text-[#F8FAFC]`}>
                          {ce ? (
                            <span title={ce.priceSource === 'settlement' ? 'Zero volume: NSE official settlement mark' : undefined}>
                              {fmtInr(ce.ltp, 2)}
                              {ce.priceSource === 'settlement' && (
                                <span className="ml-0.5 text-[9px] font-sans font-normal text-amber-600 dark:text-[#F59E0B]">*</span>
                              )}
                            </span>
                          ) : '—'}
                        </td>

                        <td className="px-3 text-center bg-slate-100/80 dark:bg-[#1E293B]/80 font-bold text-slate-900 dark:text-[#F8FAFC] whitespace-nowrap">
                          <span>{fmtStrike(row.strike)}</span>
                          {(row.isAtm || row.isCallWall || row.isPutWall || row.isMaxPain) && (
                            <span className="block text-[9px] font-sans font-semibold tracking-wide text-slate-500 dark:text-[#94A3B8]">
                              {[
                                row.isAtm ? 'ATM' : '',
                                row.isCallWall ? 'CW' : '',
                                row.isPutWall ? 'PW' : '',
                                row.isMaxPain ? 'MP' : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          )}
                        </td>

                        <td className={`px-2 text-left font-semibold ${putItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} text-slate-900 dark:text-[#F8FAFC]`}>
                          {pe ? (
                            <span title={pe.priceSource === 'settlement' ? 'Zero volume: NSE official settlement mark' : undefined}>
                              {fmtInr(pe.ltp, 2)}
                              {pe.priceSource === 'settlement' && (
                                <span className="ml-0.5 text-[9px] font-sans font-normal text-amber-600 dark:text-[#F59E0B]">*</span>
                              )}
                            </span>
                          ) : '—'}
                        </td>
                        <td className={`px-2 text-left ${putItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} text-slate-600 dark:text-slate-400`}>
                          {pe?.ivPct !== null && pe?.ivPct !== undefined ? `${pe.ivPct.toFixed(1)}` : '—'}
                        </td>
                        {density === 'greeks' && (
                          <>
                            <td className={`px-2 text-left ${putItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} text-slate-500`}>
                              {pe?.theta !== null && pe?.theta !== undefined ? pe.theta.toFixed(1) : '—'}
                            </td>
                            <td className={`px-2 text-left ${putItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} text-slate-600 dark:text-slate-300`}>
                              {pe?.delta !== null && pe?.delta !== undefined ? pe.delta.toFixed(2) : '—'}
                            </td>
                          </>
                        )}
                        <td className={`px-2 text-left ${putItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} text-slate-600 dark:text-slate-400`}>
                          {pe ? fmtCompact(pe.volume) : '—'}
                        </td>
                        <td className={`px-2 text-left ${putItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} ${pe && pe.oiChange > 0 ? 'text-emerald-600 dark:text-[#22C55E]' : pe && pe.oiChange < 0 ? 'text-red-600 dark:text-[#EF4444]' : 'text-slate-500'}`}>
                          {pe ? `${pe.oiChange > 0 ? '+' : ''}${fmtCompact(pe.oiChange)}` : '—'}
                        </td>
                        <td className={`px-2 text-left ${putItm ? 'bg-amber-50/40 dark:bg-amber-500/5' : ''} ${row.isPutWall ? 'font-bold text-emerald-600 dark:text-[#22C55E]' : 'text-slate-700 dark:text-slate-300'}`}>
                          {pe ? fmtCompact(pe.oi) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Zero-Overflow Chain List */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-[#253249]/60 font-mono tabular-nums text-xs">
              {mobileSide === 'both' ? (
                <>
                  <div className="grid grid-cols-[1fr_auto_1fr] px-3 py-2 bg-slate-50 dark:bg-[#0F172A] text-[10px] font-sans font-semibold text-slate-500 dark:text-[#94A3B8]">
                    <span>CE LTP / OI</span>
                    <span className="text-center">Strike</span>
                    <span className="text-right">PE LTP / OI</span>
                  </div>
                  {visibleRows.map((row) => (
                    <button
                      key={row.strike}
                      type="button"
                      onClick={() => setSelectedStrike(row.strike)}
                      className={`w-full min-h-[46px] grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-2 text-left cursor-pointer ${
                        row.isAtm ? 'bg-[#3B82F6]/10' : ''
                      }`}
                    >
                      <div>
                        <span className="block font-semibold text-slate-900 dark:text-[#F8FAFC]">
                          {row.call ? `₹${fmtInr(row.call.ltp, 1)}` : '—'}
                        </span>
                        <span className={`block text-[10px] ${row.isCallWall ? 'text-red-600 dark:text-[#EF4444] font-semibold' : 'text-slate-500'}`}>
                          {row.call ? fmtCompact(row.call.oi) : '—'}
                        </span>
                      </div>
                      <div className="text-center px-2">
                        <span className="font-bold text-slate-900 dark:text-[#F8FAFC]">
                          {fmtStrike(row.strike)}
                        </span>
                        {(row.isAtm || row.isCallWall || row.isPutWall) && (
                          <span className="block text-[9px] font-sans font-semibold text-slate-500">
                            {[row.isAtm ? 'ATM' : '', row.isCallWall ? 'CW' : '', row.isPutWall ? 'PW' : '']
                              .filter(Boolean)
                              .join('·')}
                          </span>
                        )}
                      </div>
                      <div className="text-right">
                        <span className="block font-semibold text-slate-900 dark:text-[#F8FAFC]">
                          {row.put ? `₹${fmtInr(row.put.ltp, 1)}` : '—'}
                        </span>
                        <span className={`block text-[10px] ${row.isPutWall ? 'text-emerald-600 dark:text-[#22C55E] font-semibold' : 'text-slate-500'}`}>
                          {row.put ? fmtCompact(row.put.oi) : '—'}
                        </span>
                      </div>
                    </button>
                  ))}
                </>
              ) : (
                <>
                  <div className="grid grid-cols-4 px-3 py-2 bg-slate-50 dark:bg-[#0F172A] text-[10px] font-sans font-semibold text-slate-500 dark:text-[#94A3B8]">
                    <span>Strike</span>
                    <span className="text-right">LTP</span>
                    <span className="text-right">OI / Δ</span>
                    <span className="text-right">IV%</span>
                  </div>
                  {visibleRows.map((row) => {
                    const leg = mobileSide === 'calls' ? row.call : row.put;
                    return (
                      <button
                        key={row.strike}
                        type="button"
                        onClick={() => setSelectedStrike(row.strike)}
                        className={`w-full min-h-[44px] grid grid-cols-4 items-center px-3 py-2 text-left cursor-pointer ${
                          row.isAtm ? 'bg-[#3B82F6]/10' : ''
                        }`}
                      >
                        <span className="font-bold text-slate-900 dark:text-[#F8FAFC]">
                          {fmtStrike(row.strike)}
                        </span>
                        <span className="text-right font-semibold text-slate-900 dark:text-[#F8FAFC]">
                          {leg ? `₹${fmtInr(leg.ltp, 1)}` : '—'}
                        </span>
                        <span className="text-right text-[11px] text-slate-600 dark:text-slate-300">
                          {leg
                            ? `${fmtCompact(leg.oi)} / ${leg.delta !== null ? leg.delta.toFixed(2) : '—'}`
                            : '—'}
                        </span>
                        <span className="text-right text-slate-500">
                          {leg?.ivPct !== null && leg?.ivPct !== undefined ? leg.ivPct.toFixed(1) : '—'}
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </section>

          {/* Analytical Disclaimer */}
          <p className="flex items-start gap-2 text-[11px] leading-relaxed text-slate-500 dark:text-[#94A3B8]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-500" aria-hidden="true" />
            <span>
              Analytical disclaimer: Option upside scores are deterministic quantitative indicators derived from
              reported OI, buildup, Black-Scholes ({snapshot.riskFreeRatePct.toFixed(1)}% r) or live SmartAPI Greeks,
              IV skew, liquidity, and Call/Put wall structure. Options carry substantial risk of premium loss—this
              tool does not guarantee returns or constitute investment advice.
            </span>
          </p>
        </>
      )}

      {/* Strike Detail Drawer / Modal */}
      {selectedRow && snapshot && (
        <StrikeDetailModal
          row={selectedRow}
          snapshot={snapshot}
          onClose={() => setSelectedStrike(null)}
        />
      )}
    </div>
  );
}

function KpiCell({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub: string;
  tone: 'positive' | 'negative' | 'neutral';
}) {
  const valColor =
    tone === 'positive'
      ? 'text-emerald-600 dark:text-[#22C55E]'
      : tone === 'negative'
      ? 'text-red-600 dark:text-[#EF4444]'
      : 'text-slate-900 dark:text-[#F8FAFC]';
  return (
    <div className="p-3 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] space-y-0.5 min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#94A3B8] truncate">
        {label}
      </p>
      <p className={`font-mono text-base sm:text-lg font-bold tabular-nums truncate ${valColor}`}>
        {value}
      </p>
      <p className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] truncate">
        {sub}
      </p>
    </div>
  );
}

function StrikeDetailModal({
  row,
  snapshot,
  onClose,
}: {
  row: OptionChainRow;
  snapshot: OptionChainSnapshot;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const callPayoffScenarios = row.call
    ? [-5, 0, 2, 5, 10].map((pct) => {
        const spotAtExp = snapshot.spotPrice * (1 + pct / 100);
        const intrinsicAtExp = Math.max(0, spotAtExp - row.strike);
        const pnlPerShare = intrinsicAtExp - row.call!.ltp;
        return {
          movePct: pct,
          spotAtExp,
          pnlPerLot: pnlPerShare * row.call!.lotSize,
        };
      })
    : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Strike ${fmtStrike(row.strike)} details`}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-2xl max-h-[88vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#111827] p-5 space-y-4 thin-scroll"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-[#F8FAFC]">
              {snapshot.symbol} · ₹{fmtStrike(row.strike)}
            </h2>
            <p className="text-xs font-mono text-slate-500 dark:text-[#94A3B8]">
              {formatExpiryShort(snapshot.expiryDate)} · {snapshot.dte} DTE · Spot ₹
              {fmtInr(snapshot.spotPrice)} ({row.distancePct >= 0 ? '+' : ''}
              {row.distancePct.toFixed(2)}%)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close strike details"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#253249] text-slate-500 hover:text-slate-900 dark:hover:text-[#F8FAFC] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 border-t border-slate-200 dark:border-[#253249]">
          <LegBreakdown title="Call (CE)" leg={row.call} />
          <LegBreakdown title="Put (PE)" leg={row.put} />
        </div>

        {callPayoffScenarios.length > 0 && row.call && (
          <div className="pt-3 border-t border-slate-200 dark:border-[#253249] space-y-2">
            <p className="text-xs font-semibold text-slate-900 dark:text-[#F8FAFC]">
              Call Expiry P&amp;L Estimate (1 Lot = {row.call.lotSize} qty)
            </p>
            <div className="grid grid-cols-5 gap-1.5 text-center font-mono tabular-nums text-[11px]">
              {callPayoffScenarios.map((s) => (
                <div
                  key={s.movePct}
                  className="py-2 px-1 rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#172033]"
                >
                  <span className="block text-[10px] text-slate-500">
                    {s.movePct > 0 ? `+${s.movePct}%` : `${s.movePct}%`}
                  </span>
                  <span
                    className={`block font-bold ${
                      s.pnlPerLot >= 0
                        ? 'text-emerald-600 dark:text-[#22C55E]'
                        : 'text-red-600 dark:text-[#EF4444]'
                    }`}
                  >
                    {s.pnlPerLot >= 0 ? '+' : ''}
                    {fmtCompact(s.pnlPerLot)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function LegBreakdown({ title, leg }: { title: string; leg: OptionLeg | null }) {
  if (!leg) {
    return (
      <div className="space-y-1 text-xs text-slate-500">
        <p className="font-semibold text-slate-700 dark:text-slate-300">{title}</p>
        <p>No active contract data.</p>
      </div>
    );
  }
  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-baseline justify-between">
        <p className="font-semibold text-slate-900 dark:text-[#F8FAFC]">
          {title} · {leg.moneyness}
        </p>
        <span className={`font-medium ${buildupClass(leg.buildup)}`}>{leg.buildup}</span>
      </div>
      <div className="space-y-1 font-mono tabular-nums text-[11px] divide-y divide-slate-100 dark:divide-[#253249]/60">
        {[
          [
            leg.priceSource === 'settlement'
              ? 'Price (NSE Sttl Mark)'
              : leg.priceSource === 'live'
              ? 'LTP (Live)'
              : 'LTP / Chg',
            `₹${fmtInr(leg.ltp)} (${leg.changePct >= 0 ? '+' : ''}${leg.changePct.toFixed(1)}%)`,
          ],
          ['Breakeven', `₹${fmtInr(leg.breakeven)} (${leg.requiredMovePct >= 0 ? '+' : ''}${leg.requiredMovePct.toFixed(2)}%)`],
          ['Intrinsic / Time', `₹${fmtInr(leg.intrinsicValue)} / ₹${fmtInr(leg.timeValue)}`],
          ['OI / Chg OI', `${fmtCompact(leg.oi)} / ${leg.oiChange >= 0 ? '+' : ''}${fmtCompact(leg.oiChange)}`],
          ['Volume / Txs', `${fmtCompact(leg.volume)} / ${leg.trades.toLocaleString('en-IN')}`],
          [
            `IV (${leg.greeksSource === 'live' ? 'Live' : 'BS'})`,
            leg.ivPct !== null ? `${leg.ivPct.toFixed(2)}%` : '—',
          ],
          ['Delta / Gamma', `${leg.delta !== null ? leg.delta.toFixed(4) : '—'} / ${leg.gamma !== null ? leg.gamma.toFixed(5) : '—'}`],
          ['Theta / Vega', `${leg.theta !== null ? leg.theta.toFixed(2) : '—'} / ${leg.vega !== null ? leg.vega.toFixed(2) : '—'}`],
        ].map(([k, v]) => (
          <div key={k} className="py-1 flex items-center justify-between gap-2">
            <span className="font-sans text-slate-500 dark:text-[#94A3B8]">{k}</span>
            <span className="text-slate-900 dark:text-[#F8FAFC] font-medium">{v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
