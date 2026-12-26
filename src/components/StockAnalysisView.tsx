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
import type { NewsIntelligenceEvent, StockHistoryData, TimeZoneCode } from '../types/market';
import { ImpactMeter } from './ImpactMeter';
import { PriceChart } from './PriceChart';
import { DirectionLabel, VerificationLabel } from './ui/Helpers';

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
      const json = (await resp.json()) as { history?: StockHistoryData };
      if (json.history && json.history.candles.length >= 5) {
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
    { name: 'Promoter', value: event.shareholding.promoter, color: '#3B82F6' },
    { name: 'FII', value: event.shareholding.fii, color: '#8B5CF6' },
    { name: 'DII', value: event.shareholding.dii, color: '#22C55E' },
    { name: 'Public', value: event.shareholding.public, color: '#94A3B8' },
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
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back</span>
          </button>
          <select
            aria-label="Switch analyzed stock"
            value={event.id}
            onChange={(e) => onSwitchEvent(e.target.value)}
            className="min-h-[40px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-900 dark:text-[#F8FAFC] max-w-[200px] sm:max-w-xs"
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
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {inWatchlist ? (
              <BookmarkCheck className="w-4 h-4 text-[#22C55E]" aria-hidden="true" />
            ) : (
              <BookmarkPlus className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{inWatchlist ? 'In Watchlist' : 'Watchlist'}</span>
          </button>
          <button
            type="button"
            onClick={() => onAskAboutStock(event.symbol)}
            className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-white cursor-pointer"
          >
            Ask AI about {event.symbol}
          </button>
          <button
            type="button"
            aria-label="Print research report"
            onClick={() => window.print()}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-700 dark:text-slate-300 cursor-pointer"
          >
            <Printer className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Header Summary Card */}
      <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-[#94A3B8] mb-2">
              <span className="font-mono font-semibold text-slate-900 dark:text-[#F8FAFC]">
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
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-[#F8FAFC]">
              {event.companyName}
            </h1>
            <p className="mt-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed max-w-3xl">
              {event.headline}
            </p>
          </div>

          <div className="flex flex-wrap lg:flex-col items-baseline lg:items-end gap-2 shrink-0 font-mono tabular-nums">
            <div className="flex items-center gap-2">
              <div className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-[#F8FAFC]">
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
                  className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#253249] text-slate-500 dark:text-[#94A3B8] hover:border-[#3B82F6] hover:text-[#3B82F6] disabled:opacity-50 cursor-pointer no-print"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${quotesLoading || historyLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                </button>
              )}
            </div>
            {event.quoteSource && event.quoteSource !== 'none' && (
              <div
                className={`text-sm font-semibold ${
                  event.dayChangePct >= 0
                    ? 'text-emerald-600 dark:text-[#22C55E]'
                    : 'text-red-600 dark:text-[#EF4444]'
                }`}
              >
                {event.dayChangePct >= 0 ? '+' : ''}
                {event.dayChangePct.toFixed(2)}% today
              </div>
            )}
            <span
              className={`text-[11px] font-sans ${
                event.quoteSource === 'live'
                  ? 'text-emerald-600 dark:text-[#22C55E] font-medium'
                  : event.quoteSource === 'market'
                  ? 'text-sky-600 dark:text-[#38BDF8] font-medium'
                  : event.quoteSource === 'eod'
                  ? 'text-slate-500 dark:text-[#94A3B8]'
                  : 'text-amber-700 dark:text-[#F59E0B]'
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
              <span className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                O {formatINR(event.quoteOpen)} · H {formatINR(event.quoteHigh)} · L {formatINR(event.quoteLow)}
              </span>
            )}
          </div>
        </div>

        {/* Strict Prediction Gate Banner */}
        {!gate.allowed && (
          <div className="mt-5 p-4 rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-[#F59E0B]/10">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 shrink-0 text-amber-600 dark:text-[#F59E0B] mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                  {gate.reason}
                </p>
                <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                  Missing requirements before analysis can proceed:
                </p>
                <ul className="mt-1.5 space-y-1 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4">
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
        className="flex items-center gap-1 overflow-x-auto no-scrollbar border-b border-slate-200 dark:border-[#253249] pb-px no-print"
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
                  ? 'border-[#3B82F6] text-[#3B82F6]'
                  : 'border-transparent text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC]'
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
              <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-4">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                  Executive Summary &amp; Impact Assessment
                </h2>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{event.summary}</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-slate-200 dark:border-[#253249] text-xs">
                  <div>
                    <span className="block text-slate-500 dark:text-[#94A3B8] mb-1">Direction</span>
                    <DirectionLabel direction={event.impactDirection} />
                  </div>
                  <div>
                    <span className="block text-slate-500 dark:text-[#94A3B8] mb-1">Total Est. Move</span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                      {gate.allowed ? `${formatSignedPct(event.expectedPctLow, 1)} to ${formatSignedPct(event.expectedPctHigh, 1)}` : 'Withheld'}
                    </span>
                  </div>
                  <div>
                    <span className="block text-slate-500 dark:text-[#94A3B8] mb-1">Remaining Move</span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                      {gate.allowed
                        ? `${formatSignedPct(event.remainingEstimatedPctLow, 1)} to ${formatSignedPct(event.remainingEstimatedPctHigh, 1)}`
                        : 'Withheld'}
                    </span>
                  </div>
                  <div>
                    <span className="block text-slate-500 dark:text-[#94A3B8] mb-1">Abs. Severity</span>
                    <span className="font-medium text-slate-900 dark:text-[#F8FAFC]">{severity}</span>
                  </div>
                </div>
                <div className="pt-2">
                  <ImpactMeter score={event.impactScore} />
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                  Already-Priced-In Assessment: <span className="text-[#3B82F6]">{event.pricedInStatus}</span>
                </h3>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {event.pricedInExplanation}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs font-mono tabular-nums border-t border-slate-200 dark:border-[#253249]">
                  <div>
                    <span className="font-sans text-slate-500 dark:text-[#94A3B8] block">Forecast Base Price</span>
                    <span className="font-semibold text-slate-900 dark:text-[#F8FAFC]">{formatINR(event.forecastStartPrice)}</span>
                  </div>
                  <div>
                    <span className="font-sans text-slate-500 dark:text-[#94A3B8] block">Already Realized</span>
                    <span className="font-semibold text-slate-900 dark:text-[#F8FAFC]">{formatSignedPct(event.realizedPctSinceAnnouncement)}</span>
                  </div>
                  <div>
                    <span className="font-sans text-slate-500 dark:text-[#94A3B8] block">Impact Window</span>
                    <span className="font-semibold text-slate-900 dark:text-[#F8FAFC]">
                      {event.peakImpactWindow || 'Cannot be reliably estimated'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">Company Snapshot</h3>
                <p className="text-xs text-slate-600 dark:text-[#94A3B8] leading-relaxed">{event.businessModel}</p>
                <div className="pt-2 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-[#94A3B8]">Market Cap</span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                      ₹{event.marketCapCr.toLocaleString('en-IN')} Cr
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-[#94A3B8]">Confidence Level</span>
                    <span className="font-semibold text-slate-900 dark:text-[#F8FAFC]">{event.confidence}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-[#94A3B8]">Next Catalyst Date</span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                      {formatDateDDMMMYYYY(event.nextCatalystDate, timeZone)}
                    </span>
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-200 dark:border-[#253249]">
                  <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] mb-1">
                    <span>52W Low ₹{activeWeek52Low.toLocaleString('en-IN')}</span>
                    <span>
                      52W High ₹{activeWeek52High.toLocaleString('en-IN')}
                      {hasReal52W ? ' · Exchange' : ''}
                    </span>
                  </div>
                  <div className="relative h-2 rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[#3B82F6] border-2 border-white dark:border-[#0B1120]"
                      style={{ left: `${range52Pos}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-2.5">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                  Evidence Quality (0–100)
                </h3>
                {evidenceList.map((item) => (
                  <div key={item.label} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-[#94A3B8]">{item.label}</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC]">{item.val}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${item.val >= 70 ? 'bg-[#22C55E]' : item.val >= 40 ? 'bg-[#F59E0B]' : 'bg-[#EF4444]'}`}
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
            <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                  Verification Gate Status
                </h2>
                <VerificationLabel status={event.verificationStatus} />
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-[#253249]">
                  <span className="text-slate-600 dark:text-[#94A3B8]">Official Primary Confirmation</span>
                  <span className="font-semibold text-slate-900 dark:text-[#F8FAFC]">
                    {event.hasOfficialConfirmation ? 'Yes (Tier 1)' : 'No'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-[#253249]">
                  <span className="text-slate-600 dark:text-[#94A3B8]">Unresolved Contradictions</span>
                  <span className="font-semibold text-slate-900 dark:text-[#F8FAFC]">
                    {event.hasUnresolvedContradiction ? 'Yes — Blocked' : 'None detected'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-[#253249]">
                  <span className="text-slate-600 dark:text-[#94A3B8]">First Public Disclosure</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                    {formatDateTime(event.firstDisclosureAt, timeZone)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-slate-600 dark:text-[#94A3B8]">Forecast Eligibility</span>
                  <span className={`font-semibold ${gate.allowed ? 'text-emerald-600 dark:text-[#22C55E]' : 'text-amber-700 dark:text-[#F59E0B]'}`}>
                    {gate.allowed ? 'Eligible' : 'Withheld'}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                Verification Timeline
              </h2>
              <div className="space-y-3">
                {event.verificationTimeline.map((step, i) => (
                  <div key={i} className="flex items-start gap-3 pb-3 border-b last:border-b-0 border-slate-100 dark:border-[#253249]">
                    <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#3B82F6]" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-[#F8FAFC]">{step.event}</p>
                      <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-[#94A3B8]">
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
            <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                Analytical Cause-and-Effect Chain
              </h2>
              <ol className="space-y-2.5">
                {event.causeEffectChain.map((step, idx) => (
                  <li key={idx} className="flex items-start gap-3 text-sm text-slate-700 dark:text-slate-300">
                    <span className="font-mono text-xs font-bold text-[#3B82F6] shrink-0 mt-0.5">
                      0{idx + 1}.
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                  News-Specific Financial Impact (Labeled Assumptions)
                </h3>
                <div className="divide-y divide-slate-200 dark:divide-[#253249]">
                  {event.financialImpactNotes.map((note) => (
                    <div key={note.metric} className="py-3 text-xs">
                      <div className="flex justify-between gap-2 font-semibold text-slate-900 dark:text-[#F8FAFC]">
                        <span>{note.metric}</span>
                        <span className="font-mono tabular-nums">{note.estimate}</span>
                      </div>
                      <p className="mt-1 text-slate-500 dark:text-[#94A3B8]">Assumption: {note.assumption}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                  Direct &amp; Indirect Affected Entities
                </h3>
                <div className="divide-y divide-slate-200 dark:divide-[#253249]">
                  {event.relatedEntities.map((rel) => (
                    <div key={`${rel.symbol}-${rel.relationship}`} className="py-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-slate-900 dark:text-[#F8FAFC]">
                          {rel.symbol} <span className="font-sans font-normal text-slate-500 dark:text-[#94A3B8]">· {rel.relationship}</span>
                        </span>
                        <DirectionLabel direction={rel.expectedDirection} compact />
                      </div>
                      <p className="mt-1 text-slate-600 dark:text-slate-300">{rel.rationale}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-[#94A3B8]">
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
            <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                    Price Action &amp; Technical Overlay ({event.technicals.classification})
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-[#94A3B8] mt-0.5">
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
                    onClick={() => setShowEMA(!showEMA)}
                    className={`min-h-[34px] px-2.5 text-xs font-medium rounded-md border cursor-pointer ${
                      showEMA ? 'bg-[#8B5CF6] border-[#8B5CF6] text-white' : 'border-slate-300 dark:border-[#253249] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    EMA 9
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSMA(!showSMA)}
                    className={`min-h-[34px] px-2.5 text-xs font-medium rounded-md border cursor-pointer ${
                      showSMA ? 'bg-[#F59E0B] border-[#F59E0B] text-white' : 'border-slate-300 dark:border-[#253249] text-slate-600 dark:text-slate-300'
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
                <div key={m.label} className="rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-3.5">
                  <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8]">{m.label}</span>
                  <span className="block mt-1 font-mono text-xs sm:text-sm font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC] truncate">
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
              <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                    Revenue &amp; Net Profit Trend (₹ Cr)
                  </h2>
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B1120]">
                    <button
                      type="button"
                      onClick={() => setFinPeriod('annual')}
                      className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                        finPeriod === 'annual' ? 'bg-white dark:bg-[#172033] text-slate-900 dark:text-[#F8FAFC]' : 'text-slate-600 dark:text-[#94A3B8]'
                      }`}
                    >
                      5Y Annual
                    </button>
                    <button
                      type="button"
                      onClick={() => setFinPeriod('quarterly')}
                      className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                        finPeriod === 'quarterly' ? 'bg-white dark:bg-[#172033] text-slate-900 dark:text-[#F8FAFC]' : 'text-slate-600 dark:text-[#94A3B8]'
                      }`}
                    >
                      8Q Quarterly
                    </button>
                  </div>
                </div>
                <div className="h-[260px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={finData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                      <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#94A3B8' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#94A3B8' }} width={64} />
                      <Tooltip
                        contentStyle={{ backgroundColor: '#111827', borderColor: '#253249', borderRadius: '8px', fontSize: '12px', color: '#F8FAFC' }}
                      />
                      <Bar dataKey="revenueCr" name="Revenue (₹Cr)" fill="#3B82F6" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="netProfitCr" name="Net Profit (₹Cr)" fill="#22C55E" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-3">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">Shareholding Pattern</h3>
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
                        contentStyle={{ backgroundColor: '#111827', borderColor: '#253249', borderRadius: '8px', fontSize: '12px', color: '#F8FAFC' }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                  {shareholdingData.map((s) => (
                    <div key={s.name} className="flex items-center justify-between">
                      <span className="font-sans text-slate-600 dark:text-[#94A3B8]">{s.name}</span>
                      <span className="font-semibold text-slate-900 dark:text-[#F8FAFC]">{s.value}%</span>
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
                <div key={r.label} className="rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-3.5">
                  <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8]">{r.label}</span>
                  <span className="block mt-1 font-mono text-xs sm:text-sm font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                    {r.value}
                  </span>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] overflow-x-auto thin-scroll">
              <table className="w-full text-left text-xs min-w-[560px]">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#111827] text-slate-600 dark:text-[#94A3B8]">
                    <th className="py-2.5 px-4">Peer</th>
                    <th className="py-2.5 px-4 text-right">Market Cap (₹Cr)</th>
                    <th className="py-2.5 px-4 text-right">P/E</th>
                    <th className="py-2.5 px-4 text-right">ROE</th>
                    <th className="py-2.5 px-4 text-right">Day %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#253249] font-mono tabular-nums">
                  {event.peers.map((p) => {
                    const pq = resolvedQuotes[p.symbol.toUpperCase()];
                    const peerPct =
                      pq && pq.source !== 'none' && pq.price > 0 ? pq.changePct : p.dayChangePct;
                    return (
                      <tr key={p.symbol}>
                        <td className="py-2.5 px-4 font-sans font-medium text-slate-900 dark:text-[#F8FAFC]">
                          <span className="font-mono font-bold mr-2">{p.symbol}</span>
                          {p.name}
                          {pq && pq.source !== 'none' && pq.price > 0 && (
                            <span className="ml-2 font-mono text-[11px] text-slate-500 dark:text-[#94A3B8]">
                              ({formatINR(pq.price)})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right text-slate-700 dark:text-slate-300">{p.marketCapCr.toLocaleString('en-IN')}</td>
                        <td className="py-2.5 px-4 text-right text-slate-700 dark:text-slate-300">{p.pe > 0 ? `${p.pe}x` : 'N/A'}</td>
                        <td className="py-2.5 px-4 text-right text-slate-700 dark:text-slate-300">{p.roe}%</td>
                        <td className={`py-2.5 px-4 text-right ${peerPct >= 0 ? 'text-emerald-600 dark:text-[#22C55E]' : 'text-red-600 dark:text-[#EF4444]'}`}>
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
          <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
              Historical Event Study Analogs
            </h2>
            {!event.historicalStats || event.historicalAnalogs.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-[#94A3B8]">
                Insufficient comparable verified historical events for this claim. Unsupported forecasts are withheld.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#253249]">
                    <span className="font-sans text-[11px] text-slate-500 dark:text-[#94A3B8] block">Sample Size</span>
                    <span className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">{event.historicalStats.sampleSize} events</span>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#253249]">
                    <span className="font-sans text-[11px] text-slate-500 dark:text-[#94A3B8] block">Avg 5D Return</span>
                    <span className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">{formatSignedPct(event.historicalStats.avgReturn5D, 1)}</span>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#253249]">
                    <span className="font-sans text-[11px] text-slate-500 dark:text-[#94A3B8] block">Positive Frequency</span>
                    <span className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">{event.historicalStats.positiveFreqPct}%</span>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#253249]">
                    <span className="font-sans text-[11px] text-slate-500 dark:text-[#94A3B8] block">Avg Time to Peak</span>
                    <span className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">{event.historicalStats.avgDaysToPeak} days</span>
                  </div>
                </div>
                <div className="overflow-x-auto thin-scroll">
                  <table className="w-full text-left text-xs min-w-[640px]">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#253249] text-slate-500 dark:text-[#94A3B8]">
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Company</th>
                        <th className="py-2 pr-3">Comparable Event</th>
                        <th className="py-2 pr-3 text-right">1D</th>
                        <th className="py-2 pr-3 text-right">5D</th>
                        <th className="py-2 pr-3 text-right">20D</th>
                        <th className="py-2 text-right">Bench-Adj 5D</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#253249] font-mono tabular-nums">
                      {event.historicalAnalogs.map((h) => (
                        <tr key={h.id}>
                          <td className="py-2.5 pr-3 whitespace-nowrap text-slate-600 dark:text-[#94A3B8]">{h.eventDate}</td>
                          <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-[#F8FAFC]">{h.company}</td>
                          <td className="py-2.5 pr-3 font-sans text-slate-700 dark:text-slate-300">{h.summary}</td>
                          <td className="py-2.5 pr-3 text-right">{formatSignedPct(h.return1D, 1)}</td>
                          <td className="py-2.5 pr-3 text-right">{formatSignedPct(h.return5D, 1)}</td>
                          <td className="py-2.5 pr-3 text-right">{formatSignedPct(h.return20D, 1)}</td>
                          <td className="py-2.5 text-right">{formatSignedPct(h.benchmarkAdjusted5D, 1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
                  Statistical limitation: {event.historicalStats.limitationNote}
                </p>
              </>
            )}
          </div>
        )}

        {tab === 'forecast' && (
          <div className="space-y-6">
            {!gate.allowed || !event.scenarios ? (
              <div className="rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-[#F59E0B]/10 p-6 text-sm text-slate-800 dark:text-slate-200">
                <p className="font-display font-bold mb-1">Prediction withheld due to insufficient verified information.</p>
                <p className="text-xs">Impact timing cannot be reliably estimated with the currently available evidence.</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {event.scenarios.map((sc) => {
                    const tone =
                      sc.label === 'Bull'
                        ? 'text-emerald-600 dark:text-[#22C55E]'
                        : sc.label === 'Bear'
                        ? 'text-red-600 dark:text-[#EF4444]'
                        : 'text-[#3B82F6]';
                    return (
                      <div key={sc.label} className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className={`font-display text-base font-bold ${tone}`}>{sc.label} Case</h3>
                          <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                            {sc.probability}% prob.
                          </span>
                        </div>
                        <div className="font-mono tabular-nums">
                          <div className="text-lg font-bold text-slate-900 dark:text-[#F8FAFC]">
                            ₹{sc.priceLow} – ₹{sc.priceHigh}
                          </div>
                          <div className={`text-xs font-semibold ${tone}`}>
                            {formatSignedPct(sc.returnPctLow, 1)} to {formatSignedPct(sc.returnPctHigh, 1)} · {sc.timeframe}
                          </div>
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                          <p className="font-semibold text-slate-900 dark:text-[#F8FAFC]">Supporting factors</p>
                          <ul className="list-disc pl-4 space-y-0.5">
                            {sc.factors.map((f) => (
                              <li key={f}>{f}</li>
                            ))}
                          </ul>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-[#94A3B8]">
                          <strong className="text-slate-700 dark:text-slate-300">Required:</strong> {sc.requiredConditions.join('; ')}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                      Scenario Probability Distribution
                    </h3>
                    <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-[#94A3B8]">
                      Total: {scenarioCheck?.sum ?? 0}% (Mutually Exclusive)
                    </span>
                  </div>
                  <div className="h-[180px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={event.scenarios}>
                        <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#94A3B8' }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#94A3B8' }} unit="%" width={44} />
                        <Tooltip
                          formatter={(v) => [`${v}%`, 'Probability']}
                          contentStyle={{ backgroundColor: '#111827', borderColor: '#253249', borderRadius: '8px', fontSize: '12px', color: '#F8FAFC' }}
                        />
                        <Bar dataKey="probability" radius={[6, 6, 0, 0]}>
                          {event.scenarios.map((s) => (
                            <Cell key={s.label} fill={s.label === 'Bull' ? '#22C55E' : s.label === 'Bear' ? '#EF4444' : '#3B82F6'} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-2">
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                    Forecast Invalidation Conditions
                  </h3>
                  <ul className="list-disc pl-5 text-xs text-slate-700 dark:text-slate-300 space-y-1">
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
            <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                Key Risks &amp; Counterarguments
              </h2>
              <div className="divide-y divide-slate-200 dark:divide-[#253249]">
                {event.risks.map((r, i) => (
                  <div key={i} className="py-3 text-xs">
                    <span className="font-semibold text-red-600 dark:text-[#EF4444] block mb-0.5">{r.category} Risk</span>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{r.detail}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                Alternative Explanations
              </h2>
              <ul className="list-disc pl-5 text-sm text-slate-700 dark:text-slate-300 space-y-2">
                {event.alternativeExplanations.map((alt) => (
                  <li key={alt}>{alt}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {tab === 'sources' && (
          <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] overflow-x-auto thin-scroll">
            <table className="w-full text-left text-xs min-w-[700px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#111827] text-slate-600 dark:text-[#94A3B8]">
                  <th className="py-3 px-4">Source / Tier</th>
                  <th className="py-3 px-3">Title &amp; Reference</th>
                  <th className="py-3 px-3">Verified Claim</th>
                  <th className="py-3 px-3 whitespace-nowrap">Published ({timeZone})</th>
                  <th className="py-3 px-4 text-right">Link</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#253249]">
                {event.sources.map((src) => (
                  <tr key={src.id}>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-semibold text-slate-900 dark:text-[#F8FAFC]">{src.name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-[#94A3B8]">Level {src.tier}</div>
                    </td>
                    <td className="py-3 px-3 text-slate-700 dark:text-slate-300">
                      {src.title} {src.pageRef ? `(${src.pageRef})` : ''}
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-[#94A3B8]">{src.verifiedClaim}</td>
                    <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap text-slate-500 dark:text-[#94A3B8]">
                      {formatDateTime(src.publishedAt, timeZone)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#3B82F6] hover:underline font-medium"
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
          <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC] mb-3">
              Immutable Prediction History for {event.symbol}
            </h2>
            {event.predictionHistory.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-[#94A3B8]">
                No previously evaluated predictions recorded yet for {event.symbol}.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-[#253249]">
                {event.predictionHistory.map((ph) => (
                  <div key={ph.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-[#F8FAFC]">{ph.eventTitle}</p>
                      <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-[#94A3B8]">
                        Issued {formatDateDDMMMYYYY(ph.issuedAt, timeZone)} · Base {formatINR(ph.forecastPrice)} · {ph.modelVersion}
                      </p>
                    </div>
                    <div className="font-mono tabular-nums text-right">
                      <div className="text-slate-900 dark:text-[#F8FAFC]">
                        Pred: {ph.predictedPctLow === null ? 'Withheld' : `${formatSignedPct(ph.predictedPctLow, 1)} to ${formatSignedPct(ph.predictedPctHigh, 1)}`}
                      </div>
                      <div className="text-slate-500 dark:text-[#94A3B8]">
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
