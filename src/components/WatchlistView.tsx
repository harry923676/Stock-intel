import { useState } from 'react';
import { Bell, Plus, Trash2 } from 'lucide-react';
import { formatINR } from '../lib/quantEngine';
import type { AlertRule, NewsIntelligenceEvent, Watchlist } from '../types/market';

interface WatchlistViewProps {
  watchlists: Watchlist[];
  alertRules: AlertRule[];
  events: NewsIntelligenceEvent[];
  onAddWatchlist: (name: string) => void;
  onDeleteWatchlist: (id: string) => void;
  onToggleSymbol: (watchlistId: string, symbol: string) => void;
  onToggleAlert: (ruleId: string) => void;
  onSelectEvent: (eventId: string) => void;
}

export function WatchlistView({
  watchlists,
  alertRules,
  events,
  onAddWatchlist,
  onDeleteWatchlist,
  onToggleSymbol,
  onToggleAlert,
  onSelectEvent,
}: WatchlistViewProps) {
  const [activeId, setActiveId] = useState(watchlists[0]?.id ?? '');
  const [newListName, setNewListName] = useState('');
  const [addSymbol, setAddSymbol] = useState(events[0]?.symbol ?? '');

  const currentList = watchlists.find((w) => w.id === activeId) ?? watchlists[0];

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newListName.trim();
    if (!trimmed) return;
    onAddWatchlist(trimmed);
    setNewListName('');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-[#F8FAFC]">
          Watchlists &amp; Alerts
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-[#94A3B8]">
          Saved locally in your browser. Configure impact thresholds and alert channels.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Watchlist Manager */}
        <div className="lg:col-span-7 space-y-4">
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

          <form onSubmit={handleCreate} className="flex items-center gap-2">
            <label htmlFor="new-wl-input" className="sr-only">New watchlist name</label>
            <input
              id="new-wl-input"
              type="text"
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
              placeholder="Create new watchlist (e.g. Defence, Swing)..."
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

          {currentList && (
            <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-slate-200 dark:border-[#253249]">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                  {currentList.name}
                </h2>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Select stock to add"
                    value={addSymbol}
                    onChange={(e) => setAddSymbol(e.target.value)}
                    className="min-h-[36px] px-2.5 text-xs rounded-md border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
                  >
                    {events.map((ev) => (
                      <option key={ev.symbol} value={ev.symbol}>{ev.symbol}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      if (!currentList.symbols.includes(addSymbol)) {
                        onToggleSymbol(currentList.id, addSymbol);
                      }
                    }}
                    className="min-h-[36px] px-3 text-xs font-medium rounded-md bg-slate-900 dark:bg-[#F8FAFC] text-white dark:text-[#0B1120] cursor-pointer"
                  >
                    Add Stock
                  </button>
                  {watchlists.length > 1 && (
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
                  No stocks in this watchlist yet. Use the dropdown above to track symbols.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-[#253249]">
                  {currentList.symbols.map((sym) => {
                    const ev = events.find((e) => e.symbol === sym);
                    return (
                      <div key={sym} className="p-4 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => ev && onSelectEvent(ev.id)}
                          className="min-w-0 text-left flex-1 cursor-pointer"
                        >
                          <div className="font-mono text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">{sym}</div>
                          <div className="text-xs text-slate-500 dark:text-[#94A3B8] truncate">
                            {ev ? `${ev.companyName} · ${ev.verificationStatus}` : 'Tracking symbol'}
                          </div>
                        </button>
                        {ev && (
                          <div className="text-right font-mono text-xs tabular-nums shrink-0">
                            <div className="font-semibold text-slate-900 dark:text-[#F8FAFC]">{formatINR(ev.currentPrice)}</div>
                            <div className={ev.dayChangePct >= 0 ? 'text-emerald-600 dark:text-[#22C55E]' : 'text-red-600 dark:text-[#EF4444]'}>
                              {ev.dayChangePct >= 0 ? '+' : ''}{ev.dayChangePct.toFixed(2)}%
                            </div>
                          </div>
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
