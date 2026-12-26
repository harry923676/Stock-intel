import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Cloud,
  CloudOff,
  Loader2,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { SavedListedStockRecord, SavedStockInput } from '../lib/cloudStore';
import {
  formatQuoteBadge,
  resolveQuerySymbol,
  type ResolvedQuote,
} from '../lib/quoteResolver';
import { formatINR } from '../lib/quantEngine';
import type { ScreenerStock } from '../lib/screenerEngine';
import type { AlertRule, NewsIntelligenceEvent, Watchlist } from '../types/market';
import { GoogleLogo } from './AuthButton';

interface WatchlistViewProps {
  watchlists: Watchlist[];
  alertRules: AlertRule[];
  events: NewsIntelligenceEvent[];
  savedStocksMeta?: Record<string, SavedListedStockRecord>;
  resolvedQuotes?: Record<string, ResolvedQuote>;
  quotesLoading?: boolean;
  quoteTradeDate?: string | null;
  onRefreshQuotes?: () => void;
  cloudLoading?: boolean;
  smartApiConnected?: boolean;
  hasLocalListsToSync?: boolean;
  syncingLocal?: boolean;
  onSyncLocalToCloud?: () => Promise<void>;
  onAddWatchlist: (name: string) => void;
  onDeleteWatchlist: (id: string) => void;
  onToggleSymbol: (watchlistId: string, symbol: string, metadata?: SavedStockInput) => void;
  onToggleAlert: (ruleId: string) => void;
  onSelectEvent: (eventId: string) => void;
  onOpenScreener?: () => void;
  onAskAboutStock?: (symbol: string) => void;
}

export function WatchlistView({
  watchlists,
  alertRules,
  events,
  savedStocksMeta = {},
  resolvedQuotes,
  quotesLoading = false,
  quoteTradeDate = null,
  onRefreshQuotes,
  cloudLoading = false,
  smartApiConnected = false,
  hasLocalListsToSync = false,
  syncingLocal = false,
  onSyncLocalToCloud,
  onAddWatchlist,
  onDeleteWatchlist,
  onToggleSymbol,
  onToggleAlert,
  onSelectEvent,
  onOpenScreener,
  onAskAboutStock,
}: WatchlistViewProps) {
  const { user, signingIn, signInWithGoogle } = useAuth();
  const [activeId, setActiveId] = useState(watchlists[0]?.id ?? '');
  const [newListName, setNewListName] = useState('');
  const [addSymbol, setAddSymbol] = useState('');
  const [addingSymbol, setAddingSymbol] = useState(false);
  const [quotes, setQuotes] = useState<Record<string, ScreenerStock>>({});
  const [liveQuotes, setLiveQuotes] = useState<
    Record<string, { ltp: number; changePct: number; feedTime: string; exchange: string }>
  >({});
  const [quoteDate, setQuoteDate] = useState<string | null>(null);

  useEffect(() => {
    if (!watchlists.some((w) => w.id === activeId)) {
      setActiveId(watchlists[0]?.id ?? '');
    }
  }, [watchlists, activeId]);

  const currentList = watchlists.find((w) => w.id === activeId) ?? watchlists[0];
  const allSymbolsKey = useMemo(
    () => Array.from(new Set(watchlists.flatMap((w) => w.symbols))).sort().join(','),
    [watchlists]
  );

  const totalSavedStocks = useMemo(
    () => watchlists.reduce((acc, w) => acc + w.symbols.length, 0),
    [watchlists]
  );

  useEffect(() => {
    if (resolvedQuotes) return;
    const syms = allSymbolsKey ? allSymbolsKey.split(',').filter(Boolean) : [];
    if (syms.length === 0) return;
    let active = true;
    fetch('/api/screener/quotes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbols: syms }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.quotes) return;
        setQuotes(data.quotes);
        setQuoteDate(data.nseDate || data.bseDate || null);
      })
      .catch(() => {
        // Silent fallback to saved metadata if offline
      });
    return () => {
      active = false;
    };
  }, [allSymbolsKey, resolvedQuotes]);

  // Fetch live Angel One quotes every 30s only when parent does not supply resolvedQuotes.
  useEffect(() => {
    if (resolvedQuotes) return;
    if (!smartApiConnected || !user) {
      setLiveQuotes({});
      return;
    }
    const syms = allSymbolsKey ? allSymbolsKey.split(',').filter(Boolean).slice(0, 50) : [];
    if (syms.length === 0) return;

    let active = true;
    const pullLive = async () => {
      try {
        const token = await user.getIdToken();
        const resp = await fetch('/api/smartapi/quotes', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ symbols: syms }),
        });
        if (!resp.ok || !active) return;
        const json = (await resp.json()) as {
          quotes?: Record<string, { ltp: number; changePct: number; feedTime: string; exchange: string }>;
        };
        if (active && json.quotes) {
          setLiveQuotes(json.quotes);
        }
      } catch {
        // Keep last quotes on transient failure
      }
    };

    void pullLive();
    const tick = () => {
      if (document.visibilityState === 'visible') {
        void pullLive();
      }
    };
    const timer = window.setInterval(tick, 15_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [smartApiConnected, user, allSymbolsKey, resolvedQuotes]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newListName.trim();
    if (!trimmed) return;
    onAddWatchlist(trimmed);
    setNewListName('');
  };

  const handleAddSymbol = async () => {
    const clean = addSymbol.trim().toUpperCase();
    if (!clean || !currentList) return;
    if (currentList.symbols.includes(clean)) {
      setAddSymbol('');
      return;
    }

    setAddingSymbol(true);
    const lookupSym = resolveQuerySymbol(clean);
    let metadata: SavedStockInput = { symbol: clean };
    try {
      const resp = await fetch('/api/screener/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbols: lookupSym !== clean ? [clean, lookupSym] : [clean] }),
      });
      if (resp.ok) {
        const payload = await resp.json();
        const found: ScreenerStock | undefined = payload?.quotes?.[clean] ?? payload?.quotes?.[lookupSym];
        if (found) {
          metadata = {
            symbol: found.symbol,
            companyName: found.name,
            exchanges: found.exchanges,
            bseCode: found.bseCode,
            isin: found.isin,
            segment: found.segment,
            lastClose: found.close,
            lastChangePct: found.changePct,
            tradeDate: found.tradeDate,
          };
          setQuotes((prev) => ({ ...prev, [found.symbol.toUpperCase()]: found }));
        }
      }
    } catch {
      // Save symbol even if EOD quote lookup is temporarily unavailable
    } finally {
      setAddingSymbol(false);
    }

    onToggleSymbol(currentList.id, metadata.symbol, metadata);
    setAddSymbol('');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-[#F8FAFC]">
          Watchlists &amp; Alerts
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-[#94A3B8]">
          {user
            ? 'Synced across devices with your Google account. Configure impact thresholds and alert channels.'
            : 'Saved locally in your browser. Sign in with Google to back up your watchlists and listed stocks.'}
        </p>
      </div>

      {/* Cloud Sync / Google Sign-In Banner */}
      {user ? (
        <div className="p-4 rounded-xl border border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <Cloud className="w-4 h-4 text-emerald-600 dark:text-[#22C55E] shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
            <div className="min-w-0 text-xs">
              <p className="font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
                Synced to {user.email}
              </p>
              <p className="text-slate-600 dark:text-[#94A3B8]">
                {cloudLoading
                  ? 'Loading cloud watchlists...'
                  : `${watchlists.length} watchlist${watchlists.length === 1 ? '' : 's'} · ${totalSavedStocks} listed stock${totalSavedStocks === 1 ? '' : 's'} saved`}
              </p>
            </div>
          </div>

          {hasLocalListsToSync && onSyncLocalToCloud && (
            <button
              type="button"
              onClick={() => void onSyncLocalToCloud()}
              disabled={syncingLocal}
              className="min-h-[38px] px-3.5 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-white disabled:opacity-60 shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingLocal ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{syncingLocal ? 'Syncing...' : 'Sync Local Lists to Cloud'}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <CloudOff className="w-4 h-4 text-[#3B82F6] shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
            <div className="min-w-0 text-xs">
              <p className="font-semibold text-slate-900 dark:text-[#F8FAFC]">
                Local browser storage only
              </p>
              <p className="text-slate-600 dark:text-[#94A3B8]">
                Sign in with Google to persist your watchlists, NSE/BSE listed stocks, and alert rules in the cloud.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            disabled={signingIn}
            className="min-h-[40px] px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-white disabled:opacity-60 shrink-0 cursor-pointer"
          >
            {signingIn ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <span className="p-0.5 rounded bg-white">
                <GoogleLogo className="w-3.5 h-3.5" />
              </span>
            )}
            <span>Sign in with Google</span>
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Watchlist Manager */}
        <div className="lg:col-span-7 space-y-4">
          {watchlists.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {watchlists.map((wl) => (
                <button
                  key={wl.id}
                  type="button"
                  onClick={() => setActiveId(wl.id)}
                  className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    currentList?.id === wl.id
                      ? 'bg-[#3B82F6] border-[#3B82F6] text-white'
                      : 'border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {wl.name} ({wl.symbols.length})
                </button>
              ))}
            </div>
          )}

          <form onSubmit={handleCreate} className="flex items-center gap-2">
            <label htmlFor="new-wl-input" className="sr-only">New watchlist name</label>
            <input
              id="new-wl-input"
              type="text"
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
              placeholder="New watchlist name (e.g. Defence)"
              className="flex-1 min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-900 dark:text-[#F8FAFC]"
            />
            <button
              type="submit"
              className="min-h-[42px] px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-white shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add List</span>
            </button>
          </form>

          {!currentList && !cloudLoading && (
            <div className="p-8 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-center space-y-3">
              <p className="text-sm font-medium text-slate-900 dark:text-[#F8FAFC]">
                No watchlists saved to your account yet.
              </p>
              <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
                Create a watchlist above, or sync your existing local lists from this browser.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {hasLocalListsToSync && onSyncLocalToCloud && (
                  <button
                    type="button"
                    onClick={() => void onSyncLocalToCloud()}
                    disabled={syncingLocal}
                    className="min-h-[38px] px-4 text-xs font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-white cursor-pointer"
                  >
                    Sync Local Lists to Cloud
                  </button>
                )}
                {onOpenScreener && (
                  <button
                    type="button"
                    onClick={onOpenScreener}
                    className="min-h-[38px] px-4 text-xs font-semibold rounded-lg border border-slate-200 dark:border-[#253249] text-slate-700 dark:text-slate-300 hover:border-[#3B82F6] cursor-pointer"
                  >
                    Browse All NSE/BSE Stocks
                  </button>
                )}
              </div>
            </div>
          )}

          {currentList && (
            <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-slate-200 dark:border-[#253249]">
                <div className="min-w-0">
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                    {currentList.name}
                  </h2>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-[#94A3B8]">
                    {smartApiConnected
                      ? 'Live · Angel One LTP (15s refresh)'
                      : quoteTradeDate || quoteDate
                      ? `Official NSE/BSE EOD · ${quoteTradeDate || quoteDate}`
                      : 'Official NSE/BSE quotes'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onRefreshQuotes && (
                    <button
                      type="button"
                      onClick={onRefreshQuotes}
                      disabled={quotesLoading}
                      aria-label="Refresh watchlist CMP"
                      className="min-h-[36px] px-2.5 inline-flex items-center gap-1 text-xs font-medium rounded-md border border-slate-200 dark:border-[#253249] text-slate-700 dark:text-slate-300 hover:border-[#3B82F6] disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${quotesLoading ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span className="hidden sm:inline">Refresh</span>
                    </button>
                  )}
                  <input
                    type="text"
                    list="watchlist-symbol-suggestions"
                    aria-label="Add any NSE or BSE symbol"
                    value={addSymbol}
                    onChange={(e) => setAddSymbol(e.target.value.toUpperCase())}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddSymbol();
                      }
                    }}
                    placeholder="Symbol or BSE"
                    className="w-40 min-h-[36px] px-2.5 text-xs font-mono uppercase rounded-md border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
                  />
                  <datalist id="watchlist-symbol-suggestions">
                    {events.map((ev) => (
                      <option key={ev.symbol} value={ev.symbol}>
                        {ev.companyName}
                      </option>
                    ))}
                  </datalist>
                  <button
                    type="button"
                    onClick={() => void handleAddSymbol()}
                    disabled={addingSymbol}
                    className="min-h-[36px] px-3 text-xs font-medium rounded-md bg-slate-900 dark:bg-[#F8FAFC] text-white dark:text-[#0B1120] disabled:opacity-60 cursor-pointer"
                  >
                    {addingSymbol ? '...' : 'Add'}
                  </button>
                  {onOpenScreener && (
                    <button
                      type="button"
                      onClick={onOpenScreener}
                      className="min-h-[36px] px-2.5 inline-flex items-center gap-1 text-xs font-medium rounded-md border border-slate-200 dark:border-[#253249] text-slate-700 dark:text-slate-300 hover:border-[#3B82F6] cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Screen All</span>
                    </button>
                  )}
                  {(watchlists.length > 1 || user) && (
                    <button
                      type="button"
                      aria-label={`Delete watchlist ${currentList.name}`}
                      onClick={() => {
                        onDeleteWatchlist(currentList.id);
                        const next = watchlists.find((w) => w.id !== currentList.id);
                        setActiveId(next?.id ?? '');
                      }}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-md text-red-600 dark:text-[#EF4444] hover:bg-red-50 dark:hover:bg-[#EF4444]/10 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {currentList.symbols.length === 0 ? (
                <p className="p-6 text-sm text-center text-slate-500 dark:text-[#94A3B8]">
                  No stocks in this watchlist yet. Enter any NSE/BSE symbol above or pick stocks from the Screener.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-[#253249]">
                  {currentList.symbols.map((sym) => {
                    const upper = sym.toUpperCase();
                    const ev = events.find((e) => e.symbol.toUpperCase() === upper);
                    const shared = resolvedQuotes?.[upper];
                    const liveTick = liveQuotes[upper];
                    const eod = quotes[upper];
                    const meta = savedStocksMeta[`${currentList.id}::${upper}`] ?? savedStocksMeta[upper];

                    const price =
                      shared && shared.source !== 'none' && shared.price > 0
                        ? shared.price
                        : liveTick
                        ? liveTick.ltp
                        : eod
                        ? eod.close
                        : meta && meta.lastClose > 0
                        ? meta.lastClose
                        : undefined;
                    const changePct =
                      shared && shared.source !== 'none' && shared.price > 0
                        ? shared.changePct
                        : liveTick
                        ? liveTick.changePct
                        : eod
                        ? eod.changePct
                        : meta && meta.lastClose > 0
                        ? meta.lastChangePct
                        : undefined;
                    const exchangeTag =
                      shared?.exchange ?? liveTick?.exchange ?? eod?.exchanges ?? meta?.exchanges;
                    const displayName =
                      shared?.companyName ?? eod?.name ?? meta?.companyName ?? ev?.companyName ?? upper;
                    const sourceTag = shared
                      ? formatQuoteBadge({
                          source: shared.source,
                          provider: shared.provider,
                          exchange: shared.exchange,
                          tradeDate: shared.tradeDate,
                          resolvedSymbol: shared.resolvedSymbol,
                          displaySymbol: upper,
                        })
                      : liveTick
                      ? 'Live · Angel One'
                      : eod
                      ? `EOD ${eod.tradeDate}`
                      : meta?.tradeDate
                      ? `Saved ${meta.tradeDate}`
                      : quotesLoading
                      ? 'Loading CMP...'
                      : 'Quote pending';
                    const subtitle = `${displayName} · ${sourceTag}`;

                    return (
                      <div key={sym} className="p-4 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            if (ev) onSelectEvent(ev.id);
                            else if (onAskAboutStock) onAskAboutStock(sym);
                          }}
                          className="min-w-0 text-left flex-1 cursor-pointer"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                              {sym}
                            </span>
                            {exchangeTag && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#0B1120] text-slate-600 dark:text-[#94A3B8]">
                                {exchangeTag}
                              </span>
                            )}
                            {meta?.segment === 'SME' && (
                              <span className="text-[10px] font-semibold text-amber-700 dark:text-[#F59E0B]">
                                SME
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-[#94A3B8] truncate">
                            {subtitle}
                          </div>
                        </button>
                        {price !== undefined && changePct !== undefined && (
                          <div className="text-right font-mono text-xs tabular-nums shrink-0">
                            <div className="font-semibold text-slate-900 dark:text-[#F8FAFC]">
                              {formatINR(price)}
                            </div>
                            <div
                              className={
                                changePct >= 0
                                  ? 'text-emerald-600 dark:text-[#22C55E]'
                                  : 'text-red-600 dark:text-[#EF4444]'
                              }
                            >
                              {changePct >= 0 ? '+' : ''}
                              {changePct.toFixed(2)}%
                            </div>
                          </div>
                        )}
                        {onAskAboutStock && !ev && (
                          <button
                            type="button"
                            aria-label={`Research ${sym} with AI`}
                            onClick={() => onAskAboutStock(sym)}
                            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#3B82F6] hover:bg-[#3B82F6]/10 cursor-pointer"
                          >
                            <Sparkles className="w-4 h-4" aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Remove ${sym} from ${currentList.name}`}
                          onClick={() => onToggleSymbol(currentList.id, sym)}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-[#EF4444]/10 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                  {quoteDate && (
                    <p className="px-4 py-2 text-[10px] font-mono text-slate-500 dark:text-[#94A3B8]">
                      Quotes synced from official NSE/BSE EOD archive ({quoteDate}).
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Alert Rules */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-4 h-fit">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#3B82F6]" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
              Alert Threshold Rules
            </h2>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-[#253249]">
            {alertRules.map((rule) => (
              <div key={rule.id} className="py-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-[#F8FAFC]">{rule.label}</p>
                  <p className="text-xs text-slate-500 dark:text-[#94A3B8] mt-0.5">
                    {rule.channel} · {rule.frequency} · Min confidence: {rule.minConfidence}
                    {rule.minImpactPct > 0 ? ` · ≥${rule.minImpactPct}%` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={rule.enabled}
                  aria-label={`Toggle alert rule ${rule.label}`}
                  onClick={() => onToggleAlert(rule.id)}
                  className={`relative shrink-0 w-11 h-6 rounded-full transition-colors cursor-pointer ${
                    rule.enabled ? 'bg-[#3B82F6]' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${
                      rule.enabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
            External push, email, and Telegram delivery require backend notification API credentials in production mode.
          </p>
        </div>
      </div>
    </div>
  );
}

