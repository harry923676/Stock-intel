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
import { readJsonSafe } from '../lib/httpJson';
import type { NewsIntelligenceEvent, TimeZoneCode } from '../types/market';
import { DirectionLabel, NewsTimestamp, PriceConfirmationBadge, SafeMarkdown, VerificationLabel } from './ui/Helpers';
import { DeepVerifyCompactLine } from './ui/DeepVerificationPanel';

interface NewsDeskViewProps {
  events: NewsIntelligenceEvent[];
  watchlistSymbols: string[];
  timeZone: TimeZoneCode;
  initialSector?: string;
  initialDirection?: string;
  initialWithheldOnly?: boolean;
  quotesLoading?: boolean;
  catalystsLoading?: boolean;
  catalystsError?: string | null;
  catalystsUpdatedAt?: string | null;
  onRefreshCatalysts?: () => void;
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
  catalystsLoading = false,
  catalystsError = null,
  catalystsUpdatedAt = null,
  onRefreshCatalysts,
  onRefreshQuotes,
  onSelectEvent,
}: NewsDeskViewProps) {
  const [query, setQuery] = useState('');
  const [sector, setSector] = useState(initialSector);
  const [direction, setDirection] = useState(initialDirection);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const [withheldOnly, setWithheldOnly] = useState(initialWithheldOnly);
  const [confirmFilter, setConfirmFilter] = useState<'ALL' | 'CONFIRMED' | 'CONFLICT'>('ALL');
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
        if (confirmFilter === 'CONFIRMED' && ev.priceConfirmation !== 'CONFIRMED') return false;
        if (confirmFilter === 'CONFLICT' && ev.priceConfirmation !== 'CONFLICT') return false;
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
      const data = await readJsonSafe<{
        report: string;
        sources: Array<{ url: string; title?: string }>;
        checkedAt: string;
        error?: string;
      }>(resp, 'Verification failed.');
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
    setConfirmFilter('ALL');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--e6-ink)]">
            News Intelligence Desk
          </h1>
          <p className="mt-1 text-sm text-[var(--e6-ink-2)]">
            Live Top 1000 NSE financial news reconciled with real exchange prices.
            {catalystsUpdatedAt ? ` Updated ${new Date(catalystsUpdatedAt).toLocaleTimeString('en-IN')}.` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
          {onRefreshCatalysts && (
            <button
              type="button"
              onClick={onRefreshCatalysts}
              disabled={catalystsLoading}
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium e6-card rounded-[12px] text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${catalystsLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{catalystsLoading ? 'Scanning News…' : 'Refresh Live News'}</span>
            </button>
          )}
          {onRefreshQuotes && (
            <button
              type="button"
              onClick={onRefreshQuotes}
              disabled={quotesLoading}
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium e6-card rounded-[12px] text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] disabled:opacity-60 whitespace-nowrap cursor-pointer"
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
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg e6-key whitespace-nowrap cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>Verify Live Headline</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium e6-card rounded-[12px] text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium e6-card rounded-[12px] text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Print PDF</span>
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="e6-card p-4 space-y-3 no-print">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="relative block sm:col-span-2">
            <span className="sr-only">Search news events</span>
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search symbol, company, headline, category..."
              className="w-full min-h-[42px] pl-9 pr-3 text-sm e6-input placeholder:text-[var(--e6-faint)]"
            />
          </label>
          <select
            aria-label="Filter by sector"
            value={sector}
            onChange={(e) => setSector(e.target.value)}
            className="min-h-[42px] px-3 text-sm e6-pocket rounded-[12px] text-[var(--e6-ink)]"
          >
            {sectors.map((s) => (
              <option key={s} value={s}>{s === 'All' ? 'All sectors' : s}</option>
            ))}
          </select>
          <select
            aria-label="Filter by impact direction"
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
            className="min-h-[42px] px-3 text-sm e6-pocket rounded-[12px] text-[var(--e6-ink)]"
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
                ? 'e6-key border-0'
                : 'border-[var(--e6-edge)] text-[var(--e6-ink-2)] hover:bg-[var(--e6-pocket)]'
            }`}
          >
            Verified Only
          </button>
          <button
            type="button"
            onClick={() => setWithheldOnly(!withheldOnly)}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              withheldOnly
                ? 'bg-[var(--si-warn-soft)] border-[var(--si-warn)] text-[var(--si-warn)]'
                : 'border-[var(--e6-edge)] text-[var(--e6-ink-2)] hover:bg-[var(--e6-pocket)]'
            }`}
          >
            Withheld Only
          </button>
          <button
            type="button"
            onClick={() => setWatchlistOnly(!watchlistOnly)}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              watchlistOnly
                ? 'e6-key border-0'
                : 'border-[var(--e6-edge)] text-[var(--e6-ink-2)] hover:bg-[var(--e6-pocket)]'
            }`}
          >
            Watchlist Stocks
          </button>
          <button
            type="button"
            onClick={() => setConfirmFilter(confirmFilter === 'CONFIRMED' ? 'ALL' : 'CONFIRMED')}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              confirmFilter === 'CONFIRMED'
                ? 'bg-[var(--si-pos-soft)] border-[var(--si-pos)] text-[var(--si-pos)]'
                : 'border-[var(--e6-edge)] text-[var(--e6-ink-2)] hover:bg-[var(--e6-pocket)]'
            }`}
          >
            Price Confirmed
          </button>
          <button
            type="button"
            onClick={() => setConfirmFilter(confirmFilter === 'CONFLICT' ? 'ALL' : 'CONFLICT')}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              confirmFilter === 'CONFLICT'
                ? 'bg-[var(--si-warn-soft)] border-[var(--si-warn)] text-[var(--si-warn)]'
                : 'border-[var(--e6-edge)] text-[var(--e6-ink-2)] hover:bg-[var(--e6-pocket)]'
            }`}
          >
            Priced-In / Conflict
          </button>
          <button
            type="button"
            onClick={resetFilters}
            className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-[var(--e6-muted)] dark:hover:text-[var(--e6-ink)] cursor-pointer"
          >
            Reset
          </button>
          <span className="ml-auto font-mono text-xs tabular-nums text-[var(--e6-muted)]">
            {filtered.length} of {events.length} shown
          </span>
        </div>
        {catalystsError && (
          <div className="p-2.5 rounded-lg bg-[var(--si-warn-soft)] text-xs text-[var(--si-warn)]">
            {catalystsError}
          </div>
        )}
      </div>

      {/* Empty State */}
      {filtered.length === 0 ? (
        <div className="e6-card p-10 text-center">
          <p className="font-display text-base font-semibold text-[var(--e6-ink)]">
            No matching news events found
          </p>
          <p className="mt-1 text-sm text-[var(--e6-muted)]">
            Try clearing one or more filters or verifying a new headline online.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-4 min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg e6-key cursor-pointer"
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
                  className="w-full text-left e6-card p-4 space-y-2.5 active:scale-[0.99] transition-transform cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-baseline gap-2 min-w-0">
                      <span className="font-mono text-sm font-bold text-[var(--e6-ink)]">{ev.symbol}</span>
                      <span className="font-mono text-xs tabular-nums font-medium text-[var(--e6-ink)]">
                        {ev.quoteSource && ev.quoteSource !== 'none' ? formatINR(ev.currentPrice) : '—'}
                      </span>
                      {ev.quoteSource && ev.quoteSource !== 'none' && (
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            ev.dayChangePct >= 0
                              ? 'text-[var(--si-pos)]'
                              : 'text-[var(--si-neg)]'
                          }`}
                        >
                          {ev.dayChangePct >= 0 ? '+' : ''}
                          {ev.dayChangePct.toFixed(2)}%
                        </span>
                      )}
                    </div>
                    <VerificationLabel status={ev.verificationStatus} />
                  </div>
                  <p className="font-display text-sm font-semibold text-[var(--e6-ink)] leading-snug">
                    {ev.headline}
                  </p>
                  <div className="grid grid-cols-2 gap-2 pt-1 text-xs border-t border-[color-mix(in_srgb,var(--e6-ink)_8%,transparent)]">
                    <div>
                      <span className="block text-[11px] text-[var(--e6-muted)]">Impact</span>
                      <DirectionLabel direction={ev.impactDirection} />
                      <div className="mt-0.5">
                        <PriceConfirmationBadge
                          status={ev.priceConfirmation}
                          rawDirection={ev.rawNewsDirection}
                          alignmentStatus={ev.alignmentStatus}
                          trendState={ev.trendState}
                          compact
                        />
                        <div className="mt-0.5">
                          <DeepVerifyCompactLine
                            result={ev.deepVerification}
                            priceConfirmed={ev.priceConfirmation === 'CONFIRMED'}
                          />
                        </div>
                      </div>
                    </div>
                    <div>
                      <span className="block text-[11px] text-[var(--e6-muted)]">Est. Move</span>
                      <span className="font-mono font-semibold tabular-nums text-[var(--e6-ink)]">
                        {isWithheld ? 'Withheld' : `${formatSignedPct(ev.expectedPctLow, 1)} to ${formatSignedPct(ev.expectedPctHigh, 1)}`}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-[var(--e6-muted)]">Horizon</span>
                      <span className="text-[var(--e6-ink-2)]">{ev.horizon}</span>
                    </div>
                    <div className="col-span-2">
                      <span className="block text-[11px] text-[var(--e6-muted)]">Published</span>
                      <NewsTimestamp publishedAt={ev.publishedAt} timeZone={timeZone} />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Desktop Sortable Analytical Table */}
          <div className="hidden md:block e6-card overflow-hidden">
            <div className="overflow-x-auto thin-scroll">
              <table className="w-full text-left border-collapse min-w-[1000px]">
                <thead>
                  <tr className="border-b border-[var(--e6-edge)] bg-[var(--e6-pocket)] text-[11px] font-semibold text-[var(--e6-ink-2)]">
                    <th className="py-3 px-3 whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort('publishedAt')} className="inline-flex items-center gap-1 cursor-pointer">
                        Published ({timeZone}) <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </th>
                    <th className="py-3 px-2.5 whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort('symbol')} className="inline-flex items-center gap-1 cursor-pointer">
                        Stock <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">CMP</th>
                    <th className="py-3 px-2.5 min-w-[200px]">Headline &amp; Category</th>
                    <th className="py-3 px-2.5 whitespace-nowrap">Verification</th>
                    <th className="py-3 px-2.5 whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort('impactScore')} className="inline-flex items-center gap-1 cursor-pointer">
                        Impact <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort('expectedPctHigh')} className="inline-flex items-center gap-1 cursor-pointer">
                        Est. Range <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </th>
                    <th className="py-3 px-2.5 whitespace-nowrap">Horizon / Window</th>
                    <th className="py-3 px-2.5 whitespace-nowrap">Tech / Fund.</th>
                    <th className="py-3 px-2.5 whitespace-nowrap">Priced-In</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)] text-xs">
                  {filtered.map((ev) => {
                    const isWithheld = ev.expectedPctLow === null;
                    const maxAbs = Math.max(Math.abs(ev.expectedPctLow ?? 0), Math.abs(ev.expectedPctHigh ?? 0));
                    const severity = isWithheld ? 'Withheld' : classifyAbsoluteSeverity(maxAbs);
                    return (
                      <tr
                        key={ev.id}
                        className="hover:bg-[color-mix(in_srgb,var(--e6-ink)_3.5%,transparent)] transition-colors"
                      >
                        <td className="py-3 px-4 whitespace-nowrap">
                          <NewsTimestamp
                            publishedAt={ev.publishedAt}
                            timeZone={timeZone}
                            layout="stacked"
                          />
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-mono font-bold text-[var(--e6-ink)]">{ev.symbol}</div>
                          <div className="text-[11px] text-[var(--e6-muted)] truncate max-w-[140px]">{ev.companyName}</div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-[var(--e6-ink)]">
                            {ev.quoteSource && ev.quoteSource !== 'none' ? formatINR(ev.currentPrice) : '—'}
                          </div>
                          {ev.quoteSource && ev.quoteSource !== 'none' ? (
                            <>
                              <div className={ev.dayChangePct >= 0 ? 'text-[var(--si-pos)]' : 'text-[var(--si-neg)]'}>
                                {ev.dayChangePct >= 0 ? '+' : ''}{ev.dayChangePct.toFixed(2)}%
                              </div>
                              <div className="text-[10px] font-sans text-[var(--e6-faint)]">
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
                            <div className="text-[10px] font-sans text-[var(--e6-faint)]">
                              Pending
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 max-w-[300px]">
                          <div className="font-medium text-[var(--e6-ink)] line-clamp-2">{ev.headline}</div>
                          <div className="text-[11px] text-[var(--e6-muted)] mt-0.5">
                            {ev.category} · {ev.sources.length} source{ev.sources.length === 1 ? '' : 's'}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <VerificationLabel status={ev.verificationStatus} />
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <DirectionLabel direction={ev.impactDirection} compact />
                          <div className="mt-0.5">
                            <PriceConfirmationBadge
                              status={ev.priceConfirmation}
                              rawDirection={ev.rawNewsDirection}
                              alignmentStatus={ev.alignmentStatus}
                              trendState={ev.trendState}
                              compact
                            />
                          </div>
                          {ev.priceConfirmation === 'CONFIRMED' && (
                            <div className="mt-0.5">
                              <DeepVerifyCompactLine result={ev.deepVerification} priceConfirmed />
                            </div>
                          )}
                          <div className="font-mono text-[10px] tabular-nums text-[var(--e6-muted)] mt-0.5">
                            {severity} ({ev.impactScore > 0 ? `+${ev.impactScore}` : ev.impactScore})
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {isWithheld ? (
                            <span className="text-[var(--si-warn)] font-medium">Withheld</span>
                          ) : (
                            <>
                              <div className="font-semibold text-[var(--e6-ink)]">
                                {formatSignedPct(ev.expectedPctLow, 1)} to {formatSignedPct(ev.expectedPctHigh, 1)}
                              </div>
                              <div className="text-[11px] text-[var(--e6-muted)]">
                                ₹{ev.expectedPriceLow}–{ev.expectedPriceHigh}
                              </div>
                            </>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-[var(--e6-ink-2)]">
                          <div>{ev.horizon}</div>
                          <div className="font-mono text-[11px] tabular-nums text-[var(--e6-muted)]">
                            {ev.expectedImpactDateStart ? formatDateDDMMMYYYY(ev.expectedImpactDateStart, timeZone) : 'Unestimated'}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-[var(--e6-ink-2)]">
                          <div>{ev.technicalOutlook}</div>
                          <div className="text-[11px] text-[var(--e6-muted)]">{ev.fundamentalOutlook}</div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-[var(--e6-ink-2)]">
                          {ev.pricedInStatus}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onSelectEvent(ev.id)}
                            className="px-3 py-1.5 text-xs e6-key-quiet hover:text-[var(--e6-key-ink)]"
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
          <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border border-[var(--e6-edge)] bg-[var(--e6-tile-top)] p-5 sm:p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <h2 id="verify-dialog-title" className="font-display text-lg font-bold text-[var(--e6-ink)]">
                  Live News Verification Engine
                </h2>
                <p className="text-xs text-[var(--e6-ink-2)] mt-0.5">
                  Checks NSE/BSE, PIB, RBI, and established financial news via Google Search grounding.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close verifier dialog"
                onClick={() => setVerifierOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[var(--e6-muted)] hover:text-[var(--e6-ink)] hover:bg-[var(--e6-well)] transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleVerifyLive} className="space-y-3">
              <div>
                <label htmlFor="v-headline" className="block text-xs font-medium text-[var(--e6-ink-2)] mb-1">
                  News headline or claim to verify
                </label>
                <textarea
                  id="v-headline"
                  rows={2}
                  value={vHeadline}
                  onChange={(e) => setVHeadline(e.target.value)}
                  placeholder="e.g. RBI cuts repo rate by 25 bps in MPC policy meeting"
                  className="w-full p-3 text-sm e6-input placeholder:text-[var(--e6-faint)]"
                />
              </div>
              <div>
                <label htmlFor="v-company" className="block text-xs font-medium text-[var(--e6-ink-2)] mb-1">
                  Company or symbol (optional)
                </label>
                <input
                  id="v-company"
                  type="text"
                  value={vCompany}
                  onChange={(e) => setVCompany(e.target.value)}
                  placeholder="e.g. HDFCBANK, HAL, NIFTY 50"
                  className="w-full min-h-[42px] px-3 text-sm e6-pocket rounded-[12px] text-[var(--e6-ink)]"
                />
              </div>
              <button
                type="submit"
                disabled={vLoading}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm e6-key disabled:opacity-60"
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
              <div className="mt-4 p-3 rounded-lg border border-[color-mix(in_srgb,var(--si-neg)_34%,transparent)] bg-[var(--si-neg-soft)] text-xs text-[var(--si-neg)]">
                {vError}
              </div>
            )}

            {vResult && (
              <div className="mt-5 pt-4 border-t border-[var(--e6-edge)] space-y-4">
                <div className="text-xs text-[var(--e6-muted)] font-mono">
                  Verified at {formatDateTime(vResult.checkedAt, timeZone)}
                </div>
                <SafeMarkdown text={vResult.report} />
                {vResult.sources.length > 0 && (
                  <div className="pt-3 border-t border-[var(--e6-edge)]">
                    <p className="text-xs font-semibold text-[var(--e6-ink)] mb-2">
                      Retrieved Grounding Sources ({vResult.sources.length})
                    </p>
                    <ul className="space-y-1.5">
                      {vResult.sources.map((src) => (
                        <li key={src.url}>
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs text-[var(--e6-accent)] hover:underline break-all"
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
