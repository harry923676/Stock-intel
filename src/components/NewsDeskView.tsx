import { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Download,
  ExternalLink,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  buildNewsCsv,
  classifyAbsoluteSeverity,
  formatDateDDMMMYYYY,
  formatDateTime,
  formatINR,
  formatSignedPct,
} from '../lib/quantEngine';
import { formatQuoteBadge } from '../lib/quoteResolver';
import type { NewsIntelligenceEvent, TimeZoneCode } from '../types/market';
import { DirectionLabel, SafeMarkdown, VerificationLabel } from './ui/Helpers';

interface NewsDeskViewProps {
  events: NewsIntelligenceEvent[];
  watchlistSymbols: string[];
  timeZone: TimeZoneCode;
  initialSector?: string;
  initialDirection?: string;
  initialWithheldOnly?: boolean;
  quotesLoading?: boolean;
  onRefreshQuotes?: () => void;
  onSelectEvent: (eventId: string) => void;
}

type SortKey = 'publishedAt' | 'symbol' | 'impactScore' | 'expectedPctHigh' | 'dayChangePct';

export function NewsDeskView({
  events,
  watchlistSymbols,
  timeZone,
  initialSector = 'All',
  initialDirection = 'All',
  initialWithheldOnly = false,
  quotesLoading = false,
  onRefreshQuotes,
  onSelectEvent,
}: NewsDeskViewProps) {
  const [query, setQuery] = useState('');
  const [sector, setSector] = useState(initialSector);
  const [direction, setDirection] = useState(initialDirection);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const [withheldOnly, setWithheldOnly] = useState(initialWithheldOnly);
  const [sortKey, setSortKey] = useState<SortKey>('publishedAt');
  const [sortAsc, setSortAsc] = useState(false);

  // Live Web Verifier modal state
  const [verifierOpen, setVerifierOpen] = useState(false);
  const [vHeadline, setVHeadline] = useState('');
  const [vCompany, setVCompany] = useState('');
  const [vLoading, setVLoading] = useState(false);
  const [vError, setVError] = useState<string | null>(null);
  const [vResult, setVResult] = useState<{
    report: string;
    sources: Array<{ url: string; title?: string }>;
    checkedAt: string;
  } | null>(null);

  const sectors = useMemo(() => ['All', ...Array.from(new Set(events.map((e) => e.sector)))], [events]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events
      .filter((ev) => {
        if (q && !`${ev.symbol} ${ev.companyName} ${ev.headline} ${ev.category} ${ev.sector}`.toLowerCase().includes(q)) {
          return false;
        }
        if (sector !== 'All' && ev.sector !== sector) return false;
        if (direction !== 'All' && ev.impactDirection !== direction) return false;
        if (verifiedOnly && ev.verificationStatus !== 'Officially confirmed' && ev.verificationStatus !== 'Independently verified') {
          return false;
        }
        if (watchlistOnly && !watchlistSymbols.includes(ev.symbol)) return false;
        if (withheldOnly && ev.expectedPctLow !== null) return false;
        return true;
      })
      .sort((a, b) => {
        let cmp = 0;
        if (sortKey === 'publishedAt') {
          cmp = new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime();
        } else if (sortKey === 'symbol') {
          cmp = a.symbol.localeCompare(b.symbol);
        } else if (sortKey === 'impactScore') {
          cmp = a.impactScore - b.impactScore;
        } else if (sortKey === 'expectedPctHigh') {
          cmp = (a.expectedPctHigh ?? -999) - (b.expectedPctHigh ?? -999);
        } else {
          cmp = a.dayChangePct - b.dayChangePct;
        }
        return sortAsc ? cmp : -cmp;
      });
  }, [events, query, sector, direction, verifiedOnly, watchlistOnly, withheldOnly, sortKey, sortAsc, watchlistSymbols]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc(!sortAsc);
    else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  const handleExportCsv = () => {
    const csv = buildNewsCsv(filtered, timeZone);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stockintel-news-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleVerifyLive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (vHeadline.trim().length < 5) {
      setVError('Enter a news headline of at least 5 characters.');
      return;
    }
    setVLoading(true);
    setVError(null);
    setVResult(null);
    try {
      const resp = await fetch('/api/verify-news', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ headline: vHeadline.trim(), company: vCompany.trim() || undefined }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Verification failed.');
      setVResult(data);
    } catch (err) {
      setVError(err instanceof Error ? err.message : 'Unable to verify news right now.');
    } finally {
      setVLoading(false);
    }
  };

  const resetFilters = () => {
    setQuery('');
    setSector('All');
    setDirection('All');
    setVerifiedOnly(false);
    setWatchlistOnly(false);
    setWithheldOnly(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-[#F8FAFC]">
            News Intelligence Desk
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-[#94A3B8]">
            Multi-source verification table with severity scaling, priced-in assessment, and CSV export.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
          {onRefreshQuotes && (
            <button
              type="button"
              onClick={onRefreshQuotes}
              disabled={quotesLoading}
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] hover:border-[#3B82F6] disabled:opacity-60 whitespace-nowrap cursor-pointer"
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
            onClick={() => setVerifierOpen(true)}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-white whitespace-nowrap cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>Verify Live Headline</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Print PDF</span>
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4 space-y-3 no-print">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="relative block sm:col-span-2">
            <span className="sr-only">Search news events</span>
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search symbol, company, headline, category..."
              className="w-full min-h-[42px] pl-9 pr-3 text-sm rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
            />
          </label>
          <select
            aria-label="Filter by sector"
            value={sector}
            onChange={(e) => setSector(e.target.value)}
            className="min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
          >
            {sectors.map((s) => (
              <option key={s} value={s}>{s === 'All' ? 'All sectors' : s}</option>
            ))}
          </select>
          <select
            aria-label="Filter by impact direction"
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
            className="min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
          >
            <option value="All">All directions</option>
            <option value="Positive">Positive</option>
            <option value="Negative">Negative</option>
            <option value="Mixed">Mixed</option>
            <option value="Neutral">Neutral</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => setVerifiedOnly(!verifiedOnly)}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              verifiedOnly
                ? 'bg-[#3B82F6] border-[#3B82F6] text-white'
                : 'border-slate-200 dark:border-[#253249] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            Verified Only
          </button>
          <button
            type="button"
            onClick={() => setWithheldOnly(!withheldOnly)}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              withheldOnly
                ? 'bg-amber-600 border-amber-600 text-white'
                : 'border-slate-200 dark:border-[#253249] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            Withheld Only
          </button>
          <button
            type="button"
            onClick={() => setWatchlistOnly(!watchlistOnly)}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              watchlistOnly
                ? 'bg-[#8B5CF6] border-[#8B5CF6] text-white'
                : 'border-slate-200 dark:border-[#253249] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            Watchlist Stocks
          </button>
          <button
            type="button"
            onClick={resetFilters}
            className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] cursor-pointer"
          >
            Reset
          </button>
          <span className="ml-auto font-mono text-xs tabular-nums text-slate-500 dark:text-[#94A3B8]">
            {filtered.length} of {events.length} shown
          </span>
        </div>
      </div>

      {/* Empty State */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-10 text-center">
          <p className="font-display text-base font-semibold text-slate-900 dark:text-[#F8FAFC]">
            No matching news events found
          </p>
          <p className="mt-1 text-sm text-slate-500 dark:text-[#94A3B8]">
            Try clearing one or more filters or verifying a new headline online.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-4 min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg bg-[#3B82F6] text-white cursor-pointer"
          >
            Clear Filters
          </button>
        </div>
      ) : (
        <>
          {/* Smartphone Card Feed */}
          <div className="md:hidden space-y-3">
            {filtered.map((ev) => {
              const isWithheld = ev.expectedPctLow === null;
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onSelectEvent(ev.id)}
                  className="w-full text-left rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4 space-y-2.5 active:scale-[0.99] transition-transform cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-baseline gap-2 min-w-0">
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">{ev.symbol}</span>
                      <span className="font-mono text-xs tabular-nums font-medium text-slate-800 dark:text-slate-200">
                        {ev.quoteSource && ev.quoteSource !== 'none' ? formatINR(ev.currentPrice) : '—'}
                      </span>
                      {ev.quoteSource && ev.quoteSource !== 'none' && (
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            ev.dayChangePct >= 0
                              ? 'text-emerald-600 dark:text-[#22C55E]'
                              : 'text-red-600 dark:text-[#EF4444]'
                          }`}
                        >
                          {ev.dayChangePct >= 0 ? '+' : ''}
                          {ev.dayChangePct.toFixed(2)}%
                        </span>
                      )}
                    </div>
                    <VerificationLabel status={ev.verificationStatus} />
                  </div>
                  <p className="font-display text-sm font-semibold text-slate-900 dark:text-[#F8FAFC] leading-snug">
                    {ev.headline}
                  </p>
                  <div className="grid grid-cols-2 gap-2 pt-1 text-xs border-t border-slate-100 dark:border-[#253249]">
                    <div>
                      <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8]">Impact</span>
                      <DirectionLabel direction={ev.impactDirection} />
                    </div>
                    <div>
                      <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8]">Est. Move</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                        {isWithheld ? 'Withheld' : `${formatSignedPct(ev.expectedPctLow, 1)} to ${formatSignedPct(ev.expectedPctHigh, 1)}`}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8]">Horizon</span>
                      <span className="text-slate-700 dark:text-slate-300">{ev.horizon}</span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8]">Published</span>
                      <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatDateDDMMMYYYY(ev.publishedAt, timeZone)}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Desktop Sortable Analytical Table */}
          <div className="hidden md:block rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] overflow-hidden">
            <div className="overflow-x-auto thin-scroll">
              <table className="w-full text-left border-collapse min-w-[1100px]">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#111827] text-[11px] font-semibold text-slate-600 dark:text-[#94A3B8]">
                    <th className="py-3 px-4 whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort('publishedAt')} className="inline-flex items-center gap-1 cursor-pointer">
                        Published ({timeZone}) <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </th>
                    <th className="py-3 px-3 whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort('symbol')} className="inline-flex items-center gap-1 cursor-pointer">
                        Stock <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">CMP</th>
                    <th className="py-3 px-3 min-w-[260px]">Headline &amp; Category</th>
                    <th className="py-3 px-3 whitespace-nowrap">Verification</th>
                    <th className="py-3 px-3 whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort('impactScore')} className="inline-flex items-center gap-1 cursor-pointer">
                        Impact <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort('expectedPctHigh')} className="inline-flex items-center gap-1 cursor-pointer">
                        Est. Range <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </th>
                    <th className="py-3 px-3 whitespace-nowrap">Horizon / Window</th>
                    <th className="py-3 px-3 whitespace-nowrap">Tech / Fund.</th>
                    <th className="py-3 px-3 whitespace-nowrap">Priced-In</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#253249] text-xs">
                  {filtered.map((ev) => {
                    const isWithheld = ev.expectedPctLow === null;
                    const maxAbs = Math.max(Math.abs(ev.expectedPctLow ?? 0), Math.abs(ev.expectedPctHigh ?? 0));
                    const severity = isWithheld ? 'Withheld' : classifyAbsoluteSeverity(maxAbs);
                    return (
                      <tr
                        key={ev.id}
                        className="hover:bg-slate-50 dark:hover:bg-[#1E293B]/60 transition-colors"
                      >
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-[#94A3B8] whitespace-nowrap">
                          {formatDateTime(ev.publishedAt, timeZone)}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-mono font-bold text-slate-900 dark:text-[#F8FAFC]">{ev.symbol}</div>
                          <div className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate max-w-[140px]">{ev.companyName}</div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-900 dark:text-[#F8FAFC]">
                            {ev.quoteSource && ev.quoteSource !== 'none' ? formatINR(ev.currentPrice) : '—'}
                          </div>
                          {ev.quoteSource && ev.quoteSource !== 'none' ? (
                            <>
                              <div className={ev.dayChangePct >= 0 ? 'text-emerald-600 dark:text-[#22C55E]' : 'text-red-600 dark:text-[#EF4444]'}>
                                {ev.dayChangePct >= 0 ? '+' : ''}{ev.dayChangePct.toFixed(2)}%
                              </div>
                              <div className="text-[10px] font-sans text-slate-400 dark:text-[#64748B]">
                                {formatQuoteBadge({
                                  source: ev.quoteSource,
                                  provider: ev.quoteProvider,
                                  exchange: ev.quoteExchange,
                                  tradeDate: ev.quoteDate,
                                  resolvedSymbol: ev.resolvedSymbol,
                                  displaySymbol: ev.symbol,
                                })}
                              </div>
                            </>
                          ) : (
                            <div className="text-[10px] font-sans text-slate-400 dark:text-[#64748B]">
                              Pending
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 max-w-[300px]">
                          <div className="font-medium text-slate-900 dark:text-[#F8FAFC] line-clamp-2">{ev.headline}</div>
                          <div className="text-[11px] text-slate-500 dark:text-[#94A3B8] mt-0.5">
                            {ev.category} · {ev.sources.length} source{ev.sources.length === 1 ? '' : 's'}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <VerificationLabel status={ev.verificationStatus} />
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <DirectionLabel direction={ev.impactDirection} compact />
                          <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-[#94A3B8] mt-0.5">
                            {severity} ({ev.impactScore > 0 ? `+${ev.impactScore}` : ev.impactScore})
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {isWithheld ? (
                            <span className="text-amber-700 dark:text-[#F59E0B] font-medium">Withheld</span>
                          ) : (
                            <>
                              <div className="font-semibold text-slate-900 dark:text-[#F8FAFC]">
                                {formatSignedPct(ev.expectedPctLow, 1)} to {formatSignedPct(ev.expectedPctHigh, 1)}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                                ₹{ev.expectedPriceLow}–{ev.expectedPriceHigh}
                              </div>
                            </>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                          <div>{ev.horizon}</div>
                          <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-[#94A3B8]">
                            {ev.expectedImpactDateStart ? formatDateDDMMMYYYY(ev.expectedImpactDateStart, timeZone) : 'Unestimated'}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                          <div>{ev.technicalOutlook}</div>
                          <div className="text-[11px] text-slate-500 dark:text-[#94A3B8]">{ev.fundamentalOutlook}</div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {ev.pricedInStatus}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onSelectEvent(ev.id)}
                            className="px-3 py-1.5 rounded-md bg-slate-100 dark:bg-[#0B1120] hover:bg-[#3B82F6] hover:text-white text-slate-800 dark:text-[#F8FAFC] font-medium transition-colors cursor-pointer"
                          >
                            Analyze
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Live Headline Verifier Dialog */}
      {verifierOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="verify-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
        >
          <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#111827] p-5 sm:p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <h2 id="verify-dialog-title" className="font-display text-lg font-bold text-slate-900 dark:text-[#F8FAFC]">
                  Live News Verification Engine
                </h2>
                <p className="text-xs text-slate-600 dark:text-[#94A3B8] mt-0.5">
                  Checks NSE/BSE, PIB, RBI, and established financial news via Google Search grounding.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close verifier dialog"
                onClick={() => setVerifierOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleVerifyLive} className="space-y-3">
              <div>
                <label htmlFor="v-headline" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  News headline or claim to verify
                </label>
                <textarea
                  id="v-headline"
                  rows={2}
                  value={vHeadline}
                  onChange={(e) => setVHeadline(e.target.value)}
                  placeholder="e.g. RBI cuts repo rate by 25 bps in MPC policy meeting"
                  className="w-full p-3 text-sm rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                />
              </div>
              <div>
                <label htmlFor="v-company" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Company or symbol (optional)
                </label>
                <input
                  id="v-company"
                  type="text"
                  value={vCompany}
                  onChange={(e) => setVCompany(e.target.value)}
                  placeholder="e.g. HDFCBANK, HAL, NIFTY 50"
                  className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
                />
              </div>
              <button
                type="submit"
                disabled={vLoading}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 disabled:opacity-60 text-white cursor-pointer"
              >
                {vLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Checking official &amp; independent sources...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                    <span>Run Verification Check</span>
                  </>
                )}
              </button>
            </form>

            {vError && (
              <div className="mt-4 p-3 rounded-lg border border-red-500/30 bg-red-50 dark:bg-[#EF4444]/10 text-xs text-red-700 dark:text-[#EF4444]">
                {vError}
              </div>
            )}

            {vResult && (
              <div className="mt-5 pt-4 border-t border-slate-200 dark:border-[#253249] space-y-4">
                <div className="text-xs text-slate-500 dark:text-[#94A3B8] font-mono">
                  Verified at {formatDateTime(vResult.checkedAt, timeZone)}
                </div>
                <SafeMarkdown text={vResult.report} />
                {vResult.sources.length > 0 && (
                  <div className="pt-3 border-t border-slate-200 dark:border-[#253249]">
                    <p className="text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] mb-2">
                      Retrieved Grounding Sources ({vResult.sources.length})
                    </p>
                    <ul className="space-y-1.5">
                      {vResult.sources.map((src) => (
                        <li key={src.url}>
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs text-[#3B82F6] hover:underline break-all"
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{src.title || src.url}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
