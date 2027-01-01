import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  BookmarkCheck,
  BookmarkPlus,
  ExternalLink,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  canPublishForecast,
  classifyAbsoluteSeverity,
  formatDateDDMMMYYYY,
  formatDateTime,
  formatINR,
  formatSignedPct,
  validateScenarioProbabilities,
} from '../lib/quantEngine';
import type { SavedStockInput } from '../lib/cloudStore';
import { formatQuoteBadge, type ResolvedQuote } from '../lib/quoteResolver';
import { tryReadJsonSafe } from '../lib/httpJson';
import type { NewsIntelligenceEvent, StockHistoryData, TimeZoneCode } from '../types/market';
import { ImpactMeter } from './ImpactMeter';
import { PriceChart } from './PriceChart';
import { DirectionLabel, NewsTimestamp, PriceConfirmationBadge, VerificationLabel } from './ui/Helpers';
import { DeepVerificationPanel } from './ui/DeepVerificationPanel';

type AnalysisTab =
  | 'overview'
  | 'verification'
  | 'impact'
  | 'technical'
  | 'fundamental'
  | 'historical'
  | 'forecast'
  | 'risks'
  | 'sources'
  | 'history';

const TABS: Array<{ id: AnalysisTab; label: string }> = [
  { id: 'overview', label: '1. Overview' },
  { id: 'verification', label: '2. Verification' },
  { id: 'impact', label: '3. AI Impact' },
  { id: 'technical', label: '4. Technicals' },
  { id: 'fundamental', label: '5. Fundamentals' },
  { id: 'historical', label: '6. Historical' },
  { id: 'forecast', label: '7. Forecast' },
  { id: 'risks', label: '8. Risks' },
  { id: 'sources', label: '9. Sources' },
  { id: 'history', label: '10. History' },
];

interface StockAnalysisViewProps {
  event: NewsIntelligenceEvent;
  allEvents: NewsIntelligenceEvent[];
  inWatchlist: boolean;
  resolvedQuotes?: Record<string, ResolvedQuote>;
  timeZone: TimeZoneCode;
  quotesLoading?: boolean;
  onRefreshQuotes?: () => void;
  onToggleWatchlist: (symbol: string, metadata?: SavedStockInput) => void;
  onBack: () => void;
  onSwitchEvent: (id: string) => void;
  onAskAboutStock: (symbol: string) => void;
}

export function StockAnalysisView({
  event,
  allEvents,
  inWatchlist,
  resolvedQuotes = {},
  timeZone,
  quotesLoading = false,
  onRefreshQuotes,
  onToggleWatchlist,
  onBack,
  onSwitchEvent,
  onAskAboutStock,
}: StockAnalysisViewProps) {
  const [tab, setTab] = useState<AnalysisTab>('overview');
  const [finPeriod, setFinPeriod] = useState<'annual' | 'quarterly'>('annual');
  const [showSMA, setShowSMA] = useState(true);
  const [showEMA, setShowEMA] = useState(true);
  const [historyData, setHistoryData] = useState<StockHistoryData | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const evDate = event.firstDisclosureAt.slice(0, 10);
      const url = `/api/market/history/${encodeURIComponent(event.symbol)}?eventDate=${encodeURIComponent(
        evDate
      )}&eventLabel=${encodeURIComponent(event.category)}`;
      const resp = await fetch(url);
      if (!resp.ok) {
        setHistoryData(null);
        return;
      }
      const json = await tryReadJsonSafe<{ history?: StockHistoryData }>(resp);
      if (json?.history && json.history.candles.length >= 5) {
        setHistoryData(json.history);
      } else {
        setHistoryData(null);
      }
    } catch {
      setHistoryData(null);
    } finally {
      setHistoryLoading(false);
    }
  }, [event.symbol, event.firstDisclosureAt, event.category]);

  useEffect(() => {
    setHistoryData(null);
    void loadHistory();
  }, [loadHistory]);

  const gate = canPublishForecast(event);
  const scenarioCheck = event.scenarios ? validateScenarioProbabilities(event.scenarios) : null;
  const maxAbs = Math.max(Math.abs(event.expectedPctLow ?? 0), Math.abs(event.expectedPctHigh ?? 0));
  const severity = gate.allowed && event.expectedPctLow !== null ? classifyAbsoluteSeverity(maxAbs) : 'Withheld';

  const activeWeek52High = historyData?.week52High ?? event.week52High;
  const activeWeek52Low = historyData?.week52Low ?? event.week52Low;
  const hasReal52W = Boolean(historyData?.week52High && historyData?.week52Low);

  const range52Pos =
    activeWeek52High > activeWeek52Low
      ? Math.max(0, Math.min(100, ((event.currentPrice - activeWeek52Low) / (activeWeek52High - activeWeek52Low)) * 100))
      : 50;

  const activeCandles =
    historyData && historyData.candles.length >= 5 ? historyData.candles : event.priceHistory;
  const hasRealHistory = Boolean(historyData && historyData.candles.length >= 5);
  const activeEma9 = historyData?.ema9 ?? event.technicals.ema9;
  const activeEma20 = historyData?.ema20 ?? event.technicals.ema20;
  const activeSma20 = historyData?.sma20 ?? event.technicals.sma20;
  const activeRsi14 = historyData?.rsi14 ?? event.technicals.rsi14;
  const activeAtr14 = historyData?.atr14 ?? event.technicals.atr14;
  const activeSupport = historyData?.immediateSupport ?? event.technicals.immediateSupport;
  const activeResistance = historyData?.immediateResistance ?? event.technicals.immediateResistance;
  const activeRelVol = historyData?.relativeVolume ?? event.technicals.relativeVolume;

  const shareholdingData = [
    { name: 'Promoter', value: event.shareholding.promoter, color: 'var(--e6-accent)' },
    { name: 'FII', value: event.shareholding.fii, color: 'var(--e6-accent)' },
    { name: 'DII', value: event.shareholding.dii, color: 'var(--si-pos)' },
    { name: 'Public', value: event.shareholding.public, color: 'var(--e6-muted)' },
  ].filter((d) => d.value > 0);

  const finData = finPeriod === 'annual' ? event.annualFinancials : event.quarterlyFinancials;

  const evidenceList = [
    { label: 'Source Reliability', val: event.evidenceScores.sourceReliability },
    { label: 'Verification Quality', val: event.evidenceScores.verificationQuality },
    { label: 'Financial Completeness', val: event.evidenceScores.financialDataCompleteness },
    { label: 'Fundamental Strength', val: event.evidenceScores.fundamentalStrength },
    { label: 'Technical Evidence', val: event.evidenceScores.technicalStrength },
    { label: 'Historical Adequacy', val: event.evidenceScores.historicalAdequacy },
    { label: 'Model Reliability', val: event.evidenceScores.modelReliability },
  ];

  return (
    <div className="space-y-5">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium e6-card rounded-[12px] text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back</span>
          </button>
          <select
            aria-label="Switch analyzed stock"
            value={event.id}
            onChange={(e) => onSwitchEvent(e.target.value)}
            className="min-h-[40px] px-3 text-xs font-medium e6-card rounded-[12px] text-[var(--e6-ink)] max-w-[200px] sm:max-w-xs"
          >
            {allEvents.map((e) => (
              <option key={e.id} value={e.id}>
                {e.symbol} — {e.companyName}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onToggleWatchlist(event.symbol, {
                symbol: event.symbol,
                companyName: event.quoteCompanyName || event.companyName,
                exchanges: (event.quoteExchange as SavedStockInput['exchanges']) || 'NSE+BSE',
                bseCode: event.quoteBseCode || event.bseCode,
                isin: event.quoteIsin,
                segment: 'MAINBOARD',
                lastClose: event.quoteSource && event.quoteSource !== 'none' ? event.currentPrice : 0,
                lastChangePct: event.quoteSource && event.quoteSource !== 'none' ? event.dayChangePct : 0,
                tradeDate: event.quoteDate || '',
              })
            }
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium e6-card rounded-[12px] text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] cursor-pointer"
          >
            {inWatchlist ? (
              <BookmarkCheck className="w-4 h-4 text-[var(--si-pos)]" aria-hidden="true" />
            ) : (
              <BookmarkPlus className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{inWatchlist ? 'In Watchlist' : 'Watchlist'}</span>
          </button>
          <button
            type="button"
            onClick={() => onAskAboutStock(event.symbol)}
            className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-lg e6-key cursor-pointer"
          >
            Ask AI about {event.symbol}
          </button>
          <button
            type="button"
            aria-label="Print research report"
            onClick={() => window.print()}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center e6-card rounded-[12px] text-[var(--e6-ink-2)] cursor-pointer"
          >
            <Printer className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Header Summary Card */}
      <div className="e6-card p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--e6-muted)] mb-2">
              <span className="font-mono font-semibold text-[var(--e6-ink)]">
                NSE: {event.symbol}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">BSE: {event.bseCode}</span>
              <span aria-hidden="true">·</span>
              <span>{event.sector}</span>
              <span aria-hidden="true">·</span>
              <span>{event.marketCapCategory}</span>
              <span aria-hidden="true">·</span>
              <VerificationLabel status={event.verificationStatus} />
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-[var(--e6-ink)]">
              {event.companyName}
            </h1>
            <p className="mt-2 text-sm text-[var(--e6-ink-2)] leading-relaxed max-w-3xl">
              {event.headline}
            </p>
            <div className="mt-2 text-xs">
              <NewsTimestamp publishedAt={event.publishedAt} timeZone={timeZone} />
            </div>
          </div>

          <div className="flex flex-wrap lg:flex-col items-baseline lg:items-end gap-2 shrink-0 font-mono tabular-nums">
            <div className="flex items-center gap-2">
              <div className="text-2xl sm:text-3xl font-bold text-[var(--e6-ink)]">
                {event.quoteSource && event.quoteSource !== 'none' ? formatINR(event.currentPrice) : '—'}
              </div>
              {onRefreshQuotes && (
                <button
                  type="button"
                  onClick={() => {
                    onRefreshQuotes();
                    void loadHistory();
                  }}
                  disabled={quotesLoading || historyLoading}
                  aria-label={`Refresh CMP for ${event.symbol}`}
                  className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg border border-[var(--e6-edge)] text-[var(--e6-muted)] hover:border-[var(--e6-inlay)] hover:text-[var(--e6-accent)] disabled:opacity-50 cursor-pointer no-print"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${quotesLoading || historyLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                </button>
              )}
            </div>
            {event.quoteSource && event.quoteSource !== 'none' && (
              <div
                className={`text-sm font-semibold ${
                  event.dayChangePct >= 0
                    ? 'text-[var(--si-pos)]'
                    : 'text-[var(--si-neg)]'
                }`}
              >
                {event.dayChangePct >= 0 ? '+' : ''}
                {event.dayChangePct.toFixed(2)}% today
              </div>
            )}
            <span
              className={`text-[11px] font-sans ${
                event.quoteSource === 'live'
                  ? 'text-[var(--si-pos)] font-medium'
                  : event.quoteSource === 'market'
                  ? 'text-[var(--e6-accent)] font-medium'
                  : event.quoteSource === 'eod'
                  ? 'text-[var(--e6-muted)]'
                  : 'text-[var(--si-warn)]'
              }`}
            >
              {formatQuoteBadge({
                source: event.quoteSource ?? 'none',
                provider: event.quoteProvider,
                exchange: event.quoteExchange,
                tradeDate: event.quoteDate,
                resolvedSymbol: event.resolvedSymbol,
                displaySymbol: event.symbol,
              })}
            </span>
            {event.quoteSource && event.quoteSource !== 'none' && event.quoteOpen !== undefined && event.quoteHigh !== undefined && event.quoteLow !== undefined && (
              <span className="text-[11px] text-[var(--e6-muted)]">
                O {formatINR(event.quoteOpen)} · H {formatINR(event.quoteHigh)} · L {formatINR(event.quoteLow)}
              </span>
            )}
          </div>
        </div>

        {/* Live Price-Confirmation Banner */}
        {event.priceConfirmation && event.priceConfirmation !== 'UNAVAILABLE' && (
          <div
            className={`mt-4 p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
              event.priceConfirmation === 'CONFLICT'
                ? 'border-[color-mix(in_srgb,var(--si-warn)_38%,transparent)] bg-[var(--si-warn-soft)]'
                : event.priceConfirmation === 'CONFIRMED'
                  ? 'border-[color-mix(in_srgb,var(--si-pos)_34%,transparent)] bg-[var(--si-pos-soft)]'
                  : 'border-[var(--e6-edge)] bg-[var(--e6-pocket)]'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <PriceConfirmationBadge
                status={event.priceConfirmation}
                rawDirection={event.rawNewsDirection}
                alignmentStatus={event.alignmentStatus}
                trendState={event.trendState}
              />
              <span className="text-[var(--e6-ink)] font-medium">
                {event.confirmationNote}
              </span>
            </div>
            {event.rawNewsDirection && event.rawNewsDirection !== event.impactDirection && (
              <span className="font-mono text-[11px] text-[var(--e6-muted)]">
                Raw News: {event.rawNewsDirection} → Effective: {event.impactDirection}
              </span>
            )}
          </div>
        )}

        {/* Extensive 3-Layer Source & Filing Audit */}
        <DeepVerificationPanel event={event} />

        {/* Strict Prediction Gate Banner */}
        {!gate.allowed && (
          <div className="mt-5 p-4 rounded-xl border border-[color-mix(in_srgb,var(--si-warn)_34%,transparent)] bg-[var(--si-warn-soft)]">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 shrink-0 text-[var(--si-warn)] mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-display text-sm font-bold text-[var(--e6-ink)]">
                  {gate.reason}
                </p>
                <p className="mt-1 text-xs text-[var(--e6-ink-2)]">
                  Missing requirements before analysis can proceed:
                </p>
                <ul className="mt-1.5 space-y-1 text-xs text-[var(--e6-ink-2)] list-disc pl-4">
                  {gate.missing.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 10-Tab Navigation Strip */}
      <div
        role="tablist"
        aria-label="Stock analysis sections"
        className="flex items-center gap-1 overflow-x-auto no-scrollbar border-b border-[var(--e6-edge)] pb-px no-print"
      >
        {TABS.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={`min-h-[42px] px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-[var(--e6-inlay)] text-[var(--e6-accent)]'
                  : 'border-transparent text-[var(--e6-ink-2)] hover:text-[var(--e6-ink)]'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      <div role="tabpanel" className="space-y-6">
        {tab === 'overview' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-6">
              <div className="e6-card p-5 space-y-4">
                <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
                  Executive Summary &amp; Impact Assessment
                </h2>
                <p className="text-sm text-[var(--e6-ink-2)] leading-relaxed">{event.summary}</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-[var(--e6-edge)] text-xs">
                  <div>
                    <span className="block text-[var(--e6-muted)] mb-1">Direction</span>
                    <DirectionLabel direction={event.impactDirection} />
                  </div>
                  <div>
                    <span className="block text-[var(--e6-muted)] mb-1">Total Est. Move</span>
                    <span className="font-mono font-semibold tabular-nums text-[var(--e6-ink)]">
                      {gate.allowed ? `${formatSignedPct(event.expectedPctLow, 1)} to ${formatSignedPct(event.expectedPctHigh, 1)}` : 'Withheld'}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[var(--e6-muted)] mb-1">Remaining Move</span>
                    <span className="font-mono font-semibold tabular-nums text-[var(--e6-ink)]">
                      {gate.allowed
                        ? `${formatSignedPct(event.remainingEstimatedPctLow, 1)} to ${formatSignedPct(event.remainingEstimatedPctHigh, 1)}`
                        : 'Withheld'}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[var(--e6-muted)] mb-1">Abs. Severity</span>
                    <span className="font-medium text-[var(--e6-ink)]">{severity}</span>
                  </div>
                </div>
                <div className="pt-2">
                  <ImpactMeter score={event.impactScore} />
                </div>
              </div>

              <div className="e6-card p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-[var(--e6-ink)]">
                  Already-Priced-In Assessment: <span className="text-[var(--e6-accent)]">{event.pricedInStatus}</span>
                </h3>
                <p className="text-sm text-[var(--e6-ink-2)] leading-relaxed">
                  {event.pricedInExplanation}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs font-mono tabular-nums border-t border-[var(--e6-edge)]">
                  <div>
                    <span className="font-sans text-[var(--e6-muted)] block">Forecast Base Price</span>
                    <span className="font-semibold text-[var(--e6-ink)]">{formatINR(event.forecastStartPrice)}</span>
                  </div>
                  <div>
                    <span className="font-sans text-[var(--e6-muted)] block">Already Realized</span>
                    <span className="font-semibold text-[var(--e6-ink)]">{formatSignedPct(event.realizedPctSinceAnnouncement)}</span>
                  </div>
                  <div>
                    <span className="font-sans text-[var(--e6-muted)] block">Impact Window</span>
                    <span className="font-semibold text-[var(--e6-ink)]">
                      {event.peakImpactWindow || 'Cannot be reliably estimated'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-6">
              <div className="e6-card p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-[var(--e6-ink)]">Company Snapshot</h3>
                <p className="text-xs text-[var(--e6-ink-2)] leading-relaxed">{event.businessModel}</p>
                <div className="pt-2 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[var(--e6-muted)]">Market Cap</span>
                    <span className="font-mono font-semibold tabular-nums text-[var(--e6-ink)]">
                      {event.marketCapCr > 0
                        ? `₹${event.marketCapCr.toLocaleString('en-IN')} Cr`
                        : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--e6-muted)]">Confidence Level</span>
                    <span className="font-semibold text-[var(--e6-ink)]">{event.confidence}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--e6-muted)]">Next Catalyst Date</span>
                    <span className="font-mono tabular-nums text-[var(--e6-ink)]">
                      {formatDateDDMMMYYYY(event.nextCatalystDate, timeZone)}
                    </span>
                  </div>
                </div>
                <div className="pt-3 border-t border-[var(--e6-edge)]">
                  <div className="flex justify-between text-[11px] font-mono tabular-nums text-[var(--e6-muted)] mb-1">
                    <span>52W Low ₹{activeWeek52Low.toLocaleString('en-IN')}</span>
                    <span>
                      52W High ₹{activeWeek52High.toLocaleString('en-IN')}
                      {hasReal52W ? ' · Exchange' : ''}
                    </span>
                  </div>
                  <div className="relative h-2 rounded-full bg-[var(--e6-well)]">
                    <div
                      className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[var(--e6-key)] border-2 border-[var(--e6-tile-top)]"
                      style={{ left: `${range52Pos}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="e6-card p-5 space-y-2.5">
                <h3 className="font-display text-sm font-bold text-[var(--e6-ink)]">
                  Evidence Quality (0–100)
                </h3>
                {evidenceList.map((item) => (
                  <div key={item.label} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-[var(--e6-ink-2)]">{item.label}</span>
                      <span className="font-mono font-semibold tabular-nums text-[var(--e6-ink)]">{item.val}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[var(--e6-well)] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${item.val >= 70 ? 'bg-[var(--si-pos)]' : item.val >= 40 ? 'bg-[var(--si-warn)]' : 'bg-[var(--si-neg)]'}`}
                        style={{ width: `${item.val}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'verification' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="e6-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
                  Verification Gate Status
                </h2>
                <VerificationLabel status={event.verificationStatus} />
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between py-2 border-b border-[color-mix(in_srgb,var(--e6-ink)_8%,transparent)]">
                  <span className="text-[var(--e6-ink-2)]">Official Primary Confirmation</span>
                  <span className="font-semibold text-[var(--e6-ink)]">
                    {event.hasOfficialConfirmation ? 'Yes (Tier 1)' : 'No'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-[color-mix(in_srgb,var(--e6-ink)_8%,transparent)]">
                  <span className="text-[var(--e6-ink-2)]">Unresolved Contradictions</span>
                  <span className="font-semibold text-[var(--e6-ink)]">
                    {event.hasUnresolvedContradiction ? 'Yes — Blocked' : 'None detected'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-[color-mix(in_srgb,var(--e6-ink)_8%,transparent)]">
                  <span className="text-[var(--e6-ink-2)]">First Public Disclosure</span>
                  <span className="font-mono tabular-nums text-[var(--e6-ink)]">
                    {formatDateTime(event.firstDisclosureAt, timeZone)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[var(--e6-ink-2)]">Forecast Eligibility</span>
                  <span className={`font-semibold ${gate.allowed ? 'text-[var(--si-pos)]' : 'text-[var(--si-warn)]'}`}>
                    {gate.allowed ? 'Eligible' : 'Withheld'}
                  </span>
                </div>
              </div>
            </div>

            <div className="e6-card p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
                Verification Timeline
              </h2>
              <div className="space-y-3">
                {event.verificationTimeline.map((step, i) => (
                  <div key={i} className="flex items-start gap-3 pb-3 border-b last:border-b-0 border-[color-mix(in_srgb,var(--e6-ink)_8%,transparent)]">
                    <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[var(--e6-accent)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[var(--e6-ink)]">{step.event}</p>
                      <p className="font-mono text-[11px] tabular-nums text-[var(--e6-muted)]">
                        {formatDateTime(step.time, timeZone)} · {step.status}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'impact' && (
          <div className="space-y-6">
            <div className="e6-card p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
                Analytical Cause-and-Effect Chain
              </h2>
              <ol className="space-y-2.5">
                {event.causeEffectChain.map((step, idx) => (
                  <li key={idx} className="flex items-start gap-3 text-sm text-[var(--e6-ink-2)]">
                    <span className="font-mono text-xs font-bold text-[var(--e6-accent)] shrink-0 mt-0.5">
                      0{idx + 1}.
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="e6-card p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-[var(--e6-ink)]">
                  News-Specific Financial Impact (Labeled Assumptions)
                </h3>
                <div className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)]">
                  {event.financialImpactNotes.map((note) => (
                    <div key={note.metric} className="py-3 text-xs">
                      <div className="flex justify-between gap-2 font-semibold text-[var(--e6-ink)]">
                        <span>{note.metric}</span>
                        <span className="font-mono tabular-nums">{note.estimate}</span>
                      </div>
                      <p className="mt-1 text-[var(--e6-muted)]">Assumption: {note.assumption}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="e6-card p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-[var(--e6-ink)]">
                  Direct &amp; Indirect Affected Entities
                </h3>
                <div className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)]">
                  {event.relatedEntities.map((rel) => (
                    <div key={`${rel.symbol}-${rel.relationship}`} className="py-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[var(--e6-ink)]">
                          {rel.symbol} <span className="font-sans font-normal text-[var(--e6-muted)]">· {rel.relationship}</span>
                        </span>
                        <DirectionLabel direction={rel.expectedDirection} compact />
                      </div>
                      <p className="mt-1 text-[var(--e6-ink-2)]">{rel.rationale}</p>
                      <p className="mt-0.5 text-[11px] text-[var(--e6-muted)]">
                        {rel.confirmed ? 'Confirmed relationship' : 'Inferred industry exposure'}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'technical' && (
          <div className="space-y-6">
            <div className="e6-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
                    Price Action &amp; Technical Overlay ({event.technicals.classification})
                  </h2>
                  <p className="text-xs text-[var(--e6-muted)] mt-0.5">
                    {hasRealHistory
                      ? `Real 3M Daily OHLC (${activeCandles.length} sessions · EMA 9: ₹${activeEma9} · SMA 20: ₹${activeSma20})`
                      : historyLoading
                      ? 'Loading historical exchange OHLC...'
                      : event.technicals.summary}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={showEMA}
                    onClick={() => setShowEMA(!showEMA)}
                    className={`min-h-[34px] px-2.5 text-xs font-medium cursor-pointer ${
                      showEMA ? 'e6-key' : 'e6-key-quiet'
                    }`}
                  >
                    EMA 9
                  </button>
                  <button
                    type="button"
                    aria-pressed={showSMA}
                    onClick={() => setShowSMA(!showSMA)}
                    className={`min-h-[34px] px-2.5 text-xs font-medium cursor-pointer ${
                      showSMA ? 'e6-key' : 'e6-key-quiet'
                    }`}
                  >
                    SMA 20
                  </button>
                </div>
              </div>
              <PriceChart
                candles={activeCandles}
                showEMA={showEMA}
                showSMA={showSMA}
                supportLevel={activeSupport}
                resistanceLevel={activeResistance}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {[
                { label: 'RSI (14)', value: activeRsi14.toFixed(1) },
                { label: 'MACD / Signal', value: `${event.technicals.macd} / ${event.technicals.macdSignal}` },
                { label: 'ADX (14)', value: event.technicals.adx14.toFixed(1) },
                { label: 'Supertrend', value: event.technicals.supertrend },
                { label: 'EMA 9 / 20 / SMA 20', value: `${activeEma9} / ${activeEma20} / ${activeSma20}` },
                { label: 'ATR (14)', value: `₹${activeAtr14}` },
                { label: '20D Support / Res', value: `₹${activeSupport} / ₹${activeResistance}` },
                { label: 'VWAP', value: `₹${event.technicals.vwap}` },
                { label: 'Delivery %', value: `${event.technicals.deliveryPct}%` },
                { label: 'Relative Volume', value: `${activeRelVol}x` },
                { label: 'Put-Call Ratio', value: event.technicals.pcr.toFixed(2) },
                { label: 'OI Positioning', value: event.technicals.oiBuildup },
              ].map((m) => (
                <div key={m.label} className="e6-card rounded-[12px] p-3.5">
                  <span className="block text-[11px] text-[var(--e6-muted)]">{m.label}</span>
                  <span className="block mt-1 font-mono text-xs sm:text-sm font-semibold tabular-nums text-[var(--e6-ink)] truncate">
                    {m.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'fundamental' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 e6-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
                    Revenue &amp; Net Profit Trend (₹ Cr)
                  </h2>
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--e6-well)]">
                    <button
                      type="button"
                      onClick={() => setFinPeriod('annual')}
                      className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                        finPeriod === 'annual' ? 'bg-[var(--e6-tile-top)] text-[var(--e6-ink)]' : 'text-[var(--e6-ink-2)]'
                      }`}
                    >
                      5Y Annual
                    </button>
                    <button
                      type="button"
                      onClick={() => setFinPeriod('quarterly')}
                      className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                        finPeriod === 'quarterly' ? 'bg-[var(--e6-tile-top)] text-[var(--e6-ink)]' : 'text-[var(--e6-ink-2)]'
                      }`}
                    >
                      8Q Quarterly
                    </button>
                  </div>
                </div>
                <div className="h-[260px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={finData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--si-chart-grid)" />
                      <XAxis dataKey="period" tick={{ fontSize: 11, fill: 'var(--si-chart-axis)' }} />
                      <YAxis tick={{ fontSize: 11, fill: 'var(--si-chart-axis)' }} width={64} />
                      <Tooltip
                        contentStyle={{ backgroundColor: 'var(--si-tooltip-bg)', borderColor: 'var(--si-tooltip-border)', borderRadius: '8px', fontSize: '12px', color: 'var(--si-tooltip-text)' }}
                      />
                      <Bar dataKey="revenueCr" name="Revenue (₹Cr)" fill="var(--e6-key)" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="netProfitCr" name="Net Profit (₹Cr)" fill="var(--si-pos)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="e6-card p-5 space-y-3">
                <h3 className="font-display text-base font-bold text-[var(--e6-ink)]">Shareholding Pattern</h3>
                <div className="h-[180px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={shareholdingData} dataKey="value" nameKey="name" innerRadius={48} outerRadius={74} paddingAngle={2}>
                        {shareholdingData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(v) => [`${v}%`, 'Holding']}
                        contentStyle={{ backgroundColor: 'var(--si-tooltip-bg)', borderColor: 'var(--si-tooltip-border)', borderRadius: '8px', fontSize: '12px', color: 'var(--si-tooltip-text)' }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                  {shareholdingData.map((s) => (
                    <div key={s.name} className="flex items-center justify-between">
                      <span className="font-sans text-[var(--e6-ink-2)]">{s.name}</span>
                      <span className="font-semibold text-[var(--e6-ink)]">{s.value}%</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {[
                { label: 'Valuation', value: event.valuationLabel },
                { label: 'P/E Ratio', value: event.ratios.pe > 0 ? `${event.ratios.pe}x` : 'N/A' },
                { label: 'Forward P/E', value: event.ratios.forwardPe ? `${event.ratios.forwardPe}x` : 'Unavailable' },
                { label: 'P/B Ratio', value: `${event.ratios.pb}x` },
                { label: 'EV/EBITDA', value: `${event.ratios.evEbitda}x` },
                { label: 'ROE', value: `${event.ratios.roe}%` },
                { label: 'ROCE', value: `${event.ratios.roce}%` },
                { label: 'Debt/Equity', value: event.ratios.debtToEquity.toFixed(2) },
                { label: 'Current Ratio', value: event.ratios.currentRatio > 0 ? event.ratios.currentRatio.toFixed(2) : 'N/A (Bank)' },
                { label: 'Dividend Yield', value: `${event.ratios.dividendYield}%` },
              ].map((r) => (
                <div key={r.label} className="e6-card rounded-[12px] p-3.5">
                  <span className="block text-[11px] text-[var(--e6-muted)]">{r.label}</span>
                  <span className="block mt-1 font-mono text-xs sm:text-sm font-semibold tabular-nums text-[var(--e6-ink)]">
                    {r.value}
                  </span>
                </div>
              ))}
            </div>

            <div className="e6-card overflow-x-auto thin-scroll">
              <table className="w-full text-left text-xs min-w-[560px]">
                <thead>
                  <tr className="border-b border-[var(--e6-edge)] bg-[var(--e6-pocket)] text-[var(--e6-ink-2)]">
                    <th className="py-2.5 px-4">Peer</th>
                    <th className="py-2.5 px-4 text-right">Market Cap (₹Cr)</th>
                    <th className="py-2.5 px-4 text-right">P/E</th>
                    <th className="py-2.5 px-4 text-right">ROE</th>
                    <th className="py-2.5 px-4 text-right">Day %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)] font-mono tabular-nums">
                  {event.peers.map((p) => {
                    const pq = resolvedQuotes[p.symbol.toUpperCase()];
                    const peerPct =
                      pq && pq.source !== 'none' && pq.price > 0 ? pq.changePct : p.dayChangePct;
                    return (
                      <tr key={p.symbol}>
                        <td className="py-2.5 px-4 font-sans font-medium text-[var(--e6-ink)]">
                          <span className="font-mono font-bold mr-2">{p.symbol}</span>
                          {p.name}
                          {pq && pq.source !== 'none' && pq.price > 0 && (
                            <span className="ml-2 font-mono text-[11px] text-[var(--e6-muted)]">
                              ({formatINR(pq.price)})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right text-[var(--e6-ink-2)]">{p.marketCapCr.toLocaleString('en-IN')}</td>
                        <td className="py-2.5 px-4 text-right text-[var(--e6-ink-2)]">{p.pe > 0 ? `${p.pe}x` : 'N/A'}</td>
                        <td className="py-2.5 px-4 text-right text-[var(--e6-ink-2)]">{p.roe}%</td>
                        <td className={`py-2.5 px-4 text-right ${peerPct >= 0 ? 'text-[var(--si-pos)]' : 'text-[var(--si-neg)]'}`}>
                          {peerPct >= 0 ? '+' : ''}{peerPct.toFixed(2)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'historical' && (
          <div className="e6-card p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
              Historical Event Study Analogs
            </h2>
            {!event.historicalStats || event.historicalAnalogs.length === 0 ? (
              <p className="text-sm text-[var(--e6-muted)]">
                Insufficient comparable verified historical events for this claim. Unsupported forecasts are withheld.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
                  <div className="p-3 rounded-lg bg-[var(--e6-pocket)] border border-[var(--e6-edge)]">
                    <span className="font-sans text-[11px] text-[var(--e6-muted)] block">Sample Size</span>
                    <span className="text-base font-bold text-[var(--e6-ink)]">{event.historicalStats.sampleSize} events</span>
                  </div>
                  <div className="p-3 rounded-lg bg-[var(--e6-pocket)] border border-[var(--e6-edge)]">
                    <span className="font-sans text-[11px] text-[var(--e6-muted)] block">Avg 5D Return</span>
                    <span className="text-base font-bold text-[var(--e6-ink)]">{formatSignedPct(event.historicalStats.avgReturn5D, 1)}</span>
                  </div>
                  <div className="p-3 rounded-lg bg-[var(--e6-pocket)] border border-[var(--e6-edge)]">
                    <span className="font-sans text-[11px] text-[var(--e6-muted)] block">Positive Frequency</span>
                    <span className="text-base font-bold text-[var(--e6-ink)]">{event.historicalStats.positiveFreqPct}%</span>
                  </div>
                  <div className="p-3 rounded-lg bg-[var(--e6-pocket)] border border-[var(--e6-edge)]">
                    <span className="font-sans text-[11px] text-[var(--e6-muted)] block">Avg Time to Peak</span>
                    <span className="text-base font-bold text-[var(--e6-ink)]">{event.historicalStats.avgDaysToPeak} days</span>
                  </div>
                </div>
                <div className="overflow-x-auto thin-scroll">
                  <table className="w-full text-left text-xs min-w-[640px]">
                    <thead>
                      <tr className="border-b border-[var(--e6-edge)] text-[var(--e6-muted)]">
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Company</th>
                        <th className="py-2 pr-3">Comparable Event</th>
                        <th className="py-2 pr-3 text-right">1D</th>
                        <th className="py-2 pr-3 text-right">5D</th>
                        <th className="py-2 pr-3 text-right">20D</th>
                        <th className="py-2 text-right">Bench-Adj 5D</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)] font-mono tabular-nums">
                      {event.historicalAnalogs.map((h) => (
                        <tr key={h.id}>
                          <td className="py-2.5 pr-3 whitespace-nowrap text-[var(--e6-ink-2)]">{h.eventDate}</td>
                          <td className="py-2.5 pr-3 font-semibold text-[var(--e6-ink)]">{h.company}</td>
                          <td className="py-2.5 pr-3 font-sans text-[var(--e6-ink-2)]">{h.summary}</td>
                          <td className="py-2.5 pr-3 text-right">{formatSignedPct(h.return1D, 1)}</td>
                          <td className="py-2.5 pr-3 text-right">{formatSignedPct(h.return5D, 1)}</td>
                          <td className="py-2.5 pr-3 text-right">{formatSignedPct(h.return20D, 1)}</td>
                          <td className="py-2.5 text-right">{formatSignedPct(h.benchmarkAdjusted5D, 1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-[var(--e6-muted)]">
                  Statistical limitation: {event.historicalStats.limitationNote}
                </p>
              </>
            )}
          </div>
        )}

        {tab === 'forecast' && (
          <div className="space-y-6">
            {!gate.allowed || !event.scenarios ? (
              <div className="rounded-xl border border-[color-mix(in_srgb,var(--si-warn)_34%,transparent)] bg-[var(--si-warn-soft)] p-6 text-sm text-[var(--e6-ink)]">
                <p className="font-display font-bold mb-1">Prediction withheld due to insufficient verified information.</p>
                <p className="text-xs">Impact timing cannot be reliably estimated with the currently available evidence.</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {event.scenarios.map((sc) => {
                    const tone =
                      sc.label === 'Bull'
                        ? 'text-[var(--si-pos)]'
                        : sc.label === 'Bear'
                        ? 'text-[var(--si-neg)]'
                        : 'text-[var(--e6-accent)]';
                    return (
                      <div key={sc.label} className="e6-card p-5 space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className={`font-display text-base font-bold ${tone}`}>{sc.label} Case</h3>
                          <span className="font-mono text-sm font-bold tabular-nums text-[var(--e6-ink)]">
                            {sc.probability}% prob.
                          </span>
                        </div>
                        <div className="font-mono tabular-nums">
                          <div className="text-lg font-bold text-[var(--e6-ink)]">
                            ₹{sc.priceLow} – ₹{sc.priceHigh}
                          </div>
                          <div className={`text-xs font-semibold ${tone}`}>
                            {formatSignedPct(sc.returnPctLow, 1)} to {formatSignedPct(sc.returnPctHigh, 1)} · {sc.timeframe}
                          </div>
                        </div>
                        <div className="text-xs text-[var(--e6-ink-2)] space-y-1">
                          <p className="font-semibold text-[var(--e6-ink)]">Supporting factors</p>
                          <ul className="list-disc pl-4 space-y-0.5">
                            {sc.factors.map((f) => (
                              <li key={f}>{f}</li>
                            ))}
                          </ul>
                        </div>
                        <div className="text-xs text-[var(--e6-muted)]">
                          <strong className="text-[var(--e6-ink-2)]">Required:</strong> {sc.requiredConditions.join('; ')}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="e6-card p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-[var(--e6-ink)]">
                      Scenario Probability Distribution
                    </h3>
                    <span className="font-mono text-xs tabular-nums text-[var(--e6-muted)]">
                      Total: {scenarioCheck?.sum ?? 0}% (Mutually Exclusive)
                    </span>
                  </div>
                  <div className="h-[180px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={event.scenarios}>
                        <XAxis dataKey="label" tick={{ fontSize: 12, fill: 'var(--si-chart-axis)' }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--si-chart-axis)' }} unit="%" width={44} />
                        <Tooltip
                          formatter={(v) => [`${v}%`, 'Probability']}
                          contentStyle={{ backgroundColor: 'var(--si-tooltip-bg)', borderColor: 'var(--si-tooltip-border)', borderRadius: '8px', fontSize: '12px', color: 'var(--si-tooltip-text)' }}
                        />
                        <Bar dataKey="probability" radius={[6, 6, 0, 0]}>
                          {event.scenarios.map((s) => (
                            <Cell key={s.label} fill={s.label === 'Bull' ? 'var(--si-pos)' : s.label === 'Bear' ? 'var(--si-neg)' : 'var(--e6-accent)'} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="e6-card p-5 space-y-2">
                  <h3 className="font-display text-sm font-bold text-[var(--e6-ink)]">
                    Forecast Invalidation Conditions
                  </h3>
                  <ul className="list-disc pl-5 text-xs text-[var(--e6-ink-2)] space-y-1">
                    {event.invalidationConditions.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'risks' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="e6-card p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
                Key Risks &amp; Counterarguments
              </h2>
              <div className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)]">
                {event.risks.map((r, i) => (
                  <div key={i} className="py-3 text-xs">
                    <span className="font-semibold text-[var(--si-neg)] block mb-0.5">{r.category} Risk</span>
                    <p className="text-[var(--e6-ink-2)] leading-relaxed">{r.detail}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="e6-card p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
                Alternative Explanations
              </h2>
              <ul className="list-disc pl-5 text-sm text-[var(--e6-ink-2)] space-y-2">
                {event.alternativeExplanations.map((alt) => (
                  <li key={alt}>{alt}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {tab === 'sources' && (
          <div className="e6-card overflow-x-auto thin-scroll">
            <table className="w-full text-left text-xs min-w-[700px]">
              <thead>
                <tr className="border-b border-[var(--e6-edge)] bg-[var(--e6-pocket)] text-[var(--e6-ink-2)]">
                  <th className="py-3 px-4">Source / Tier</th>
                  <th className="py-3 px-3">Title &amp; Reference</th>
                  <th className="py-3 px-3">Verified Claim</th>
                  <th className="py-3 px-3 whitespace-nowrap">Published ({timeZone})</th>
                  <th className="py-3 px-4 text-right">Link</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)]">
                {event.sources.map((src) => (
                  <tr key={src.id}>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-semibold text-[var(--e6-ink)]">{src.name}</div>
                      <div className="text-[11px] text-[var(--e6-muted)]">Level {src.tier}</div>
                    </td>
                    <td className="py-3 px-3 text-[var(--e6-ink-2)]">
                      {src.title} {src.pageRef ? `(${src.pageRef})` : ''}
                    </td>
                    <td className="py-3 px-3 text-[var(--e6-ink-2)]">{src.verifiedClaim}</td>
                    <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap text-[var(--e6-muted)]">
                      {formatDateTime(src.publishedAt, timeZone)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--e6-accent)] hover:underline font-medium"
                      >
                        <span>Open</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'history' && (
          <div className="e6-card p-5">
            <h2 className="font-display text-base font-bold text-[var(--e6-ink)] mb-3">
              Immutable Prediction History for {event.symbol}
            </h2>
            {event.predictionHistory.length === 0 ? (
              <p className="text-sm text-[var(--e6-muted)]">
                No previously evaluated predictions recorded yet for {event.symbol}.
              </p>
            ) : (
              <div className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)]">
                {event.predictionHistory.map((ph) => (
                  <div key={ph.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-semibold text-[var(--e6-ink)]">{ph.eventTitle}</p>
                      <p className="font-mono text-[11px] tabular-nums text-[var(--e6-muted)]">
                        Issued {formatDateDDMMMYYYY(ph.issuedAt, timeZone)} · Base {formatINR(ph.forecastPrice)} · {ph.modelVersion}
                      </p>
                    </div>
                    <div className="font-mono tabular-nums text-right">
                      <div className="text-[var(--e6-ink)]">
                        Pred: {ph.predictedPctLow === null ? 'Withheld' : `${formatSignedPct(ph.predictedPctLow, 1)} to ${formatSignedPct(ph.predictedPctHigh, 1)}`}
                      </div>
                      <div className="text-[var(--e6-muted)]">
                        Actual: {typeof ph.actualPct === 'number' ? formatSignedPct(ph.actualPct, 1) : ph.status} · {ph.outcome}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
