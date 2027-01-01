import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  BarChart3,
  Bell,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Columns3,
  Download,
  FileSpreadsheet,
  Filter,
  History,
  Loader2,
  MessageSquare,
  Play,
  Printer,
  Radar,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Square,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { readJsonSafe, tryReadJsonSafe } from '../lib/httpJson';
import {
  exportPatternsToCsv,
  exportPatternsToExcel,
  exportPatternsToPdfPrint,
} from '../lib/patternExport';
import {
  applyPatternFilters,
  BUILT_IN_PATTERN_PRESETS,
  filterPatternsByTab,
  sortAndRankPatterns,
  type PatternDashboardTab,
  type PatternSortField,
} from '../lib/patternFilters';
import {
  deletePatternPreset,
  loadLocalPatternAlerts,
  loadLocalPatternBacktest,
  loadLocalScannerConfig,
  loadPatternPresets,
  saveLocalScannerConfig,
  savePatternBacktest,
  savePatternPreset,
  syncPatternAlertsToCloud,
  updatePatternAlertCloud,
} from '../lib/patternCloudStore';
import {
  DEFAULT_PATTERN_FILTER_STATE,
  DEFAULT_PATTERN_SCANNER_CONFIG,
  type BacktestGroupSummary,
  type BacktestSummary,
  type DetectedPatternRecord,
  type PatternAlertItem,
  type PatternFilterState,
  type PatternScannerConfig,
  type PatternScannerPreset,
  type ScanJobStatus,
  type UniverseScanSummary,
} from '../types/patterns';
import { PatternChartModal } from './PatternChartModal';

interface PatternScannerViewProps {
  watchlistSymbols: string[];
  onToggleWatchlist: (symbol: string) => void;
  onAskAboutStock?: (symbol: string) => void;
}

interface LatestApiResponse {
  ready: boolean;
  summary: UniverseScanSummary | null;
  patterns: DetectedPatternRecord[];
  constituentMeta?: { total: number; updatedAt: string | null; source: string };
  job: ScanJobStatus;
  alerts: PatternAlertItem[];
  channels: { telegramConfigured: boolean; emailConfigured: boolean };
}

type BacktestDimension =
  | 'byPatternType'
  | 'byStage'
  | 'byQualityBand'
  | 'bySector'
  | 'byMarketCap'
  | 'byVolumeConfirmation'
  | 'byMarketRegime';

const TABS: Array<{ id: PatternDashboardTab; label: string }> = [
  { id: 'ALL_PATTERNS', label: 'All Patterns' },
  { id: 'DOUBLE_TOP', label: 'Double Top' },
  { id: 'CUP_FORMATION', label: 'Cup Formation' },
  { id: 'CUP_AND_HANDLE', label: 'Cup and Handle' },
  { id: 'EARLY_RADAR', label: 'Early Pattern Radar' },
  { id: 'NEAR_BREAKOUT', label: 'Near Breakout' },
  { id: 'NEAR_BREAKDOWN', label: 'Near Breakdown' },
  { id: 'CONFIRMED_BREAKOUTS', label: 'Confirmed Breakouts' },
  { id: 'CONFIRMED_BREAKDOWNS', label: 'Confirmed Breakdowns' },
  { id: 'FAILED_PATTERNS', label: 'Failed Patterns' },
  { id: 'WATCHLIST', label: 'My Watchlist' },
  { id: 'HISTORICAL_PERFORMANCE', label: 'Historical Performance' },
  { id: 'SCANNER_SETTINGS', label: 'Scanner Settings' },
];

const DT_COLUMN_OPTIONS = [
  { key: 'company', label: 'Company & Sector' },
  { key: 'price', label: 'Latest & Chg%' },
  { key: 'peaks', label: 'P1 & P2 Dates' },
  { key: 'peakDiff', label: 'Peak Diff%' },
  { key: 'neckline', label: 'Neckline & Dist%' },
  { key: 'trigger', label: 'Trigger & Target' },
  { key: 'duration', label: 'Duration' },
  { key: 'indicators', label: 'RSI / RelVol / Div' },
  { key: 'verification', label: 'Dual Verification' },
  { key: 'scores', label: 'Quality & Opp Score' },
  { key: 'stage', label: 'Stage & Date' },
] as const;

const CUP_COLUMN_OPTIONS = [
  { key: 'company', label: 'Company & Sector' },
  { key: 'price', label: 'Latest & Chg%' },
  { key: 'rims', label: 'Rims & Bottom' },
  { key: 'geometry', label: 'Depth / Rec / R²' },
  { key: 'handle', label: 'Handle Status' },
  { key: 'trigger', label: 'Trigger & Dist%' },
  { key: 'target', label: 'Target & Upside%' },
  { key: 'duration', label: 'Duration' },
  { key: 'indicators', label: 'RSI / RelVol / RS' },
  { key: 'verification', label: 'Dual Verification' },
  { key: 'scores', label: 'Quality & Opp Score' },
  { key: 'stage', label: 'Stage & Date' },
] as const;

function formatInr(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `₹${val.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatPct(val: number | null | undefined, signed = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  const sign = signed && val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

function formatIst(iso: string | null | undefined): string {
  if (!iso) return 'Not yet run';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }) + ' IST';
}

export const PatternScannerView: React.FC<PatternScannerViewProps> = ({
  watchlistSymbols,
  onToggleWatchlist,
  onAskAboutStock,
}) => {
  const { user } = useAuth();
  const uid = user?.uid ?? null;

  const [activeTab, setActiveTab] = useState<PatternDashboardTab>('ALL_PATTERNS');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [summary, setSummary] = useState<UniverseScanSummary | null>(null);
  const [patterns, setPatterns] = useState<DetectedPatternRecord[]>([]);
  const [constituentMeta, setConstituentMeta] = useState<{
    total: number;
    updatedAt: string | null;
    source: string;
  } | null>(null);
  const [job, setJob] = useState<ScanJobStatus | null>(null);
  const [alerts, setAlerts] = useState<PatternAlertItem[]>(() => loadLocalPatternAlerts());
  const [channels, setChannels] = useState({ telegramConfigured: false, emailConfigured: false });

  const [config, setConfig] = useState<PatternScannerConfig>(() => loadLocalScannerConfig());
  const [filters, setFilters] = useState<PatternFilterState>(DEFAULT_PATTERN_FILTER_STATE);
  const [customPresets, setCustomPresets] = useState<PatternScannerPreset[]>([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [showUnavailableList, setShowUnavailableList] = useState(false);
  const [showColumnsPopover, setShowColumnsPopover] = useState(false);
  const [forceRefreshCandles, setForceRefreshCandles] = useState(false);

  const [sortField, setSortField] = useState<PatternSortField>('opportunityScore');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [pageSize, setPageSize] = useState<number>(25);
  const [page, setPage] = useState<number>(1);
  const [earlyProximityBand, setEarlyProximityBand] = useState<'ALL' | '1%' | '2%' | '3%' | '5%'>('5%');

  const [selectedPattern, setSelectedPattern] = useState<DetectedPatternRecord | null>(null);
  const [expandedScoreId, setExpandedScoreId] = useState<string | null>(null);

  // Backtest state
  const [backtest, setBacktest] = useState<BacktestSummary | null>(() => loadLocalPatternBacktest());
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [backtestDimension, setBacktestDimension] = useState<BacktestDimension>('byPatternType');
  const [slippageBps, setSlippageBps] = useState<number>(15);
  const [backtestMaxSymbols, setBacktestMaxSymbols] = useState<number>(60);

  // Notification permission
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const seenAlertIdsRef = useRef<Set<string>>(new Set(alerts.map((a) => a.id)));

  // Visible columns state
  const [dtCols, setDtCols] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(DT_COLUMN_OPTIONS.map((c) => [c.key, true]))
  );
  const [cupCols, setCupCols] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(CUP_COLUMN_OPTIONS.map((c) => [c.key, true]))
  );

  const wlSet = useMemo(() => new Set(watchlistSymbols.map((s) => s.toUpperCase())), [watchlistSymbols]);

  const fetchLatest = useCallback(async () => {
    try {
      setLoadError(null);
      const resp = await fetch('/api/patterns/latest');
      const data = await readJsonSafe<LatestApiResponse & { error?: string }>(resp);
      if (!resp.ok) {
        throw new Error(data.error || `Server returned ${resp.status}`);
      }
      setSummary(data.summary);
      setPatterns(data.patterns || []);
      if (data.constituentMeta) setConstituentMeta(data.constituentMeta);
      setJob(data.job);
      setChannels(data.channels || { telegramConfigured: false, emailConfigured: false });

      if (Array.isArray(data.alerts)) {
        const incoming = data.alerts.map((a) => ({
          ...a,
          isWatchlistMatch: wlSet.has(a.symbol.toUpperCase()),
        }));
        setAlerts(incoming);
        void syncPatternAlertsToCloud(uid, incoming);

        // Browser alert for brand-new confirmed or watchlist matches
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          for (const a of incoming.slice(0, 5)) {
            if (!seenAlertIdsRef.current.has(a.id) && !a.read) {
              seenAlertIdsRef.current.add(a.id);
              if (
                a.isWatchlistMatch ||
                a.triggerType === 'CONFIRMED_BREAKOUT' ||
                a.triggerType === 'CONFIRMED_BREAKDOWN'
              ) {
                try {
                  new Notification(`StockIntel AI: ${a.symbol} — ${a.triggerCondition}`, {
                    body: `${a.patternLabel} @ ₹${a.currentPrice.toFixed(2)} (Score ${a.qualityScore.toFixed(0)}/100)`,
                  });
                } catch {
                  // Ignore browser notification exceptions
                }
              }
            }
          }
        }
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load Top 1000 NSE pattern scanner.');
    } finally {
      setLoading(false);
    }
  }, [uid, wlSet]);

  useEffect(() => {
    void fetchLatest();
    void loadPatternPresets(uid).then(setCustomPresets);
  }, [fetchLatest, uid]);

  // Poll job status while a scan is running
  useEffect(() => {
    if (job?.status !== 'running') return;
    const timer = window.setInterval(async () => {
      try {
        const r = await fetch('/api/patterns/scan/status');
        if (!r.ok) return;
        const j = await tryReadJsonSafe<{ job?: ScanJobStatus }>(r);
        if (!j?.job) return;
        setJob(j.job);
        if (j.job.status !== 'running') {
          await fetchLatest();
        }
      } catch {
        // Retry next tick
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [job?.status, fetchLatest]);

  const handleStartScan = async () => {
    try {
      setLoadError(null);
      saveLocalScannerConfig(config);
      const resp = await fetch('/api/patterns/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config, forceRefresh: forceRefreshCandles }),
      });
      const json = await readJsonSafe<{ job?: ScanJobStatus; error?: string }>(
        resp,
        'Failed to launch Top 1000 NSE scan.'
      );
      if (!resp.ok) {
        throw new Error(json.error || 'Failed to launch Top 1000 NSE scan.');
      }
      if (json.job) setJob(json.job);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to launch scan.');
    }
  };

  const handleCancelScan = async () => {
    try {
      const resp = await fetch('/api/patterns/scan/cancel', { method: 'POST' });
      const json = await tryReadJsonSafe<{ job?: ScanJobStatus }>(resp);
      if (json?.job) setJob(json.job);
    } catch {
      // Ignore
    }
  };

  const handleRunBacktest = async () => {
    setBacktestLoading(true);
    setBacktestError(null);
    try {
      const resp = await fetch('/api/patterns/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config,
          slippageBps,
          maxSymbols: backtestMaxSymbols,
          force: true,
        }),
      });
      const json = await readJsonSafe<BacktestSummary & { error?: string }>(resp, 'Backtest failed.');
      if (!resp.ok) {
        throw new Error(json.error || 'Backtest failed.');
      }
      setBacktest(json);
      void savePatternBacktest(uid, json);
    } catch (err) {
      setBacktestError(err instanceof Error ? err.message : 'Backtest failed.');
    } finally {
      setBacktestLoading(false);
    }
  };

  const handleAckAlert = async (id: string, patch: { read?: boolean; dismissed?: boolean }) => {
    setAlerts((prev) =>
      prev.map((a) => (id === 'ALL' || a.id === id ? { ...a, ...patch } : a))
    );
    if (id !== 'ALL') {
      void updatePatternAlertCloud(uid, id, patch);
    }
    try {
      await fetch('/api/patterns/alerts/ack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...patch }),
      });
    } catch {
      // Ignore
    }
  };

  const handleApplyPreset = (preset: PatternScannerPreset) => {
    setConfig(preset.config);
    setFilters({ ...preset.filters, activePresetId: preset.id });
    setPage(1);
    if (preset.filters.patternFamily === 'DOUBLE_TOP') setActiveTab('DOUBLE_TOP');
    else if (preset.filters.patternFamily === 'CUP') setActiveTab('CUP_FORMATION');
    else if (preset.id === 'preset-ready-breakout') setActiveTab('NEAR_BREAKOUT');
    else if (preset.id === 'preset-ready-breakdown') setActiveTab('NEAR_BREAKDOWN');
    else setActiveTab('ALL_PATTERNS');
  };

  const handleSaveCustomPreset = async () => {
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    const preset: PatternScannerPreset = {
      id: `custom_${Date.now()}`,
      name: trimmed,
      description: `Custom Top 1000 NSE preset (${filters.dualVerifiedOnly ? 'Dual Verified' : 'All Engines'})`,
      isBuiltIn: false,
      savedAt: new Date().toISOString(),
      config,
      filters,
    };
    await savePatternPreset(uid, preset);
    setCustomPresets((prev) => [preset, ...prev.filter((p) => p.id !== preset.id)]);
    setNewPresetName('');
  };

  const handleDeleteCustomPreset = async (id: string) => {
    await deletePatternPreset(uid, id);
    setCustomPresets((prev) => prev.filter((p) => p.id !== id));
  };

  const handleRequestNotification = async () => {
    if (typeof Notification === 'undefined') return;
    const res = await Notification.requestPermission();
    setNotifPerm(res);
  };

  // Distinct dropdown lists from loaded patterns
  const availableSectors = useMemo(
    () => Array.from(new Set(patterns.map((p) => p.sector).filter(Boolean))).sort(),
    [patterns]
  );
  const availableIndustries = useMemo(
    () => Array.from(new Set(patterns.map((p) => p.industry).filter(Boolean))).sort(),
    [patterns]
  );
  const availableStages = useMemo(
    () => Array.from(new Set(patterns.map((p) => p.stage).filter(Boolean))).sort(),
    [patterns]
  );

  // Filtered + Sorted results
  const latestMarketDate = useMemo(() => {
    if (patterns.length === 0) return undefined;
    return patterns.reduce((acc, p) => (p.dataFreshness > acc ? p.dataFreshness : acc), patterns[0].dataFreshness);
  }, [patterns]);

  const filteredSortedPatterns = useMemo(() => {
    const tabFiltered = filterPatternsByTab(patterns, activeTab, watchlistSymbols);
    const advFiltered = applyPatternFilters(tabFiltered, filters, latestMarketDate);
    const excludeFailed =
      activeTab !== 'FAILED_PATTERNS' &&
      activeTab !== 'WATCHLIST' &&
      filters.patternType !== 'Failed Double Top' &&
      filters.patternType !== 'Failed Cup breakout';
    return sortAndRankPatterns(advFiltered, sortField, sortDir, {
      excludeFailedFromActiveDefault: excludeFailed,
    });
  }, [patterns, activeTab, watchlistSymbols, filters, latestMarketDate, sortField, sortDir]);

  // Reset pagination on tab/filter change
  useEffect(() => {
    setPage(1);
  }, [activeTab, filters, sortField, sortDir]);

  const doubleTopRows = useMemo(
    () =>
      filteredSortedPatterns
        .filter((p) => p.patternFamily === 'DOUBLE_TOP')
        .map((p, idx) => ({ ...p, visibleRank: idx + 1 })),
    [filteredSortedPatterns]
  );

  const cupRows = useMemo(
    () =>
      filteredSortedPatterns
        .filter((p) => p.patternFamily === 'CUP' || p.patternFamily === 'CUP_AND_HANDLE')
        .map((p, idx) => ({ ...p, visibleRank: idx + 1 })),
    [filteredSortedPatterns]
  );

  const earlyBullish = useMemo(() => {
    const list = patterns.filter((p) => p.isEarlyRadar && p.bias === 'BULLISH');
    const bandFiltered =
      earlyProximityBand === 'ALL'
        ? list
        : list.filter(
            (p) =>
              p.distanceToTriggerPct >= -0.5 &&
              p.distanceToTriggerPct <= Number(earlyProximityBand.replace('%', ''))
          );
    return sortAndRankPatterns(bandFiltered, 'opportunityScore', 'desc', {
      excludeFailedFromActiveDefault: true,
    });
  }, [patterns, earlyProximityBand]);

  const earlyBearish = useMemo(() => {
    const list = patterns.filter((p) => p.isEarlyRadar && p.bias === 'BEARISH');
    const bandFiltered =
      earlyProximityBand === 'ALL'
        ? list
        : list.filter(
            (p) =>
              p.distanceToTriggerPct >= -0.5 &&
              p.distanceToTriggerPct <= Number(earlyProximityBand.replace('%', ''))
          );
    return sortAndRankPatterns(bandFiltered, 'opportunityScore', 'desc', {
      excludeFailedFromActiveDefault: true,
    });
  }, [patterns, earlyProximityBand]);

  const unreadAlerts = useMemo(
    () => alerts.filter((a) => !a.dismissed && !a.read),
    [alerts]
  );

  const handleSortClick = (field: PatternSortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir(field === 'symbol' || field === 'companyName' || field === 'distanceToTriggerPct' || field === 'peakDiffPct' ? 'asc' : 'desc');
    }
  };

  const SortHeaderBtn: React.FC<{ field: PatternSortField; label: string; alignRight?: boolean }> = ({
    field,
    label,
    alignRight,
  }) => (
    <button
      type="button"
      onClick={() => handleSortClick(field)}
      className={`inline-flex items-center gap-1 font-semibold hover:text-[var(--e6-accent)] cursor-pointer ${
        alignRight ? 'justify-end w-full' : ''
      } ${sortField === field ? 'text-[var(--e6-accent)]' : 'text-[var(--e6-muted)]'}`}
    >
      <span>{label}</span>
      <ArrowUpDown className="w-3 h-3 opacity-75 shrink-0" />
    </button>
  );

  const toggleWatchlistButton = (sym: string) => {
    const saved = wlSet.has(sym.toUpperCase());
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleWatchlist(sym);
        }}
        title={saved ? 'Remove from Watchlist' : 'Add to Watchlist'}
        className={`p-1.5 rounded-[6px] border transition-colors cursor-pointer ${
          saved
            ? 'bg-[var(--e6-key)] text-[var(--e6-key-ink)] border-transparent'
            : 'e6-divider text-[var(--e6-muted)] hover:text-[var(--e6-ink)]'
        }`}
      >
        <Bookmark className="w-3.5 h-3.5" />
      </button>
    );
  };

  const renderVerificationBadge = (p: DetectedPatternRecord) => {
    const okBoth = p.verificationStatus === 'Candle and Closing Price Verified';
    return (
      <div className="space-y-0.5">
        <span
          className={`inline-block px-1.5 py-0.5 rounded-[5px] text-[10px] font-semibold leading-tight ${
            okBoth
              ? 'bg-emerald-500/15 text-[var(--si-pos)] border border-emerald-500/30'
              : p.verificationStatus === 'Invalidated Structure'
              ? 'bg-red-500/15 text-[var(--si-neg)] border border-red-500/30'
              : 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30'
          }`}
        >
          {okBoth ? 'Dual Verified' : p.verificationStatus}
        </span>
        <div className="text-[10px] font-mono text-[var(--e6-muted)]">
          C:{p.candleVerified ? '✓' : '—'} | P:{p.closingVerified ? '✓' : '—'}
        </div>
      </div>
    );
  };

  // Paginated Double Top & Cup Table Renders
  const renderDoubleTopTable = (rows: DetectedPatternRecord[]) => {
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    const safePage = Math.min(page, totalPages);
    const sliced = rows.slice((safePage - 1) * pageSize, safePage * pageSize);

    if (rows.length === 0) {
      return (
        <div className="e6-pocket p-6 text-center text-xs text-[var(--e6-muted)]">
          No bearish Double Top formations match the active filters in this view.
        </div>
      );
    }

    return (
      <div className="e6-card overflow-hidden">
        <div className="px-4 py-2.5 border-b e6-divider flex flex-wrap items-center justify-between gap-2 bg-red-500/[0.04]">
          <div className="flex items-center gap-2">
            <TrendingDown className="w-4 h-4 text-[var(--si-neg)]" />
            <h3 className="font-display font-bold text-sm text-[var(--e6-ink)]">
              Bearish Double Top Formations ({rows.length})
            </h3>
          </div>
          <span className="text-[11px] text-[var(--e6-muted)]">
            Daily timeframe · Non-repainting confirmed pivots · Sticky headers & columns
          </span>
        </div>

        {/* Desktop & Tablet Horizontal Scrollable Sticky Table */}
        <div className="hidden md:block overflow-x-auto thin-scroll max-h-[640px] overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs whitespace-nowrap">
            <thead className="sticky top-0 z-20 bg-[var(--e6-surface-2)] border-b e6-divider text-[11px]">
              <tr>
                <th className="sticky left-0 z-30 bg-[var(--e6-surface-2)] px-3 py-2.5 border-r e6-divider w-12">
                  #
                </th>
                <th className="sticky left-12 z-30 bg-[var(--e6-surface-2)] px-3 py-2.5 border-r e6-divider">
                  <SortHeaderBtn field="symbol" label="Symbol" />
                </th>
                {dtCols.company && <th className="px-3 py-2.5"><SortHeaderBtn field="companyName" label="Company / Sector" /></th>}
                {dtCols.price && <th className="px-3 py-2.5 text-right"><SortHeaderBtn field="latestPrice" label="Latest ₹ / Chg%" alignRight /></th>}
                {dtCols.peaks && <th className="px-3 py-2.5">P1 & P2 Price / Date</th>}
                {dtCols.peakDiff && <th className="px-3 py-2.5 text-right"><SortHeaderBtn field="peakDiffPct" label="Peak Diff %" alignRight /></th>}
                {dtCols.neckline && <th className="px-3 py-2.5 text-right"><SortHeaderBtn field="distanceToTriggerPct" label="Neckline & Dist %" alignRight /></th>}
                {dtCols.trigger && <th className="px-3 py-2.5 text-right"><SortHeaderBtn field="theoreticalTarget" label="Trigger / Target" alignRight /></th>}
                {dtCols.duration && <th className="px-3 py-2.5 text-right"><SortHeaderBtn field="patternDurationBars" label="Duration" alignRight /></th>}
                {dtCols.indicators && <th className="px-3 py-2.5"><SortHeaderBtn field="rsi14" label="RSI / RelVol / Div" /></th>}
                {dtCols.verification && <th className="px-3 py-2.5">Dual Engine</th>}
                {dtCols.scores && <th className="px-3 py-2.5 text-right"><SortHeaderBtn field="qualityScore" label="Quality / Opp" alignRight /></th>}
                {dtCols.stage && <th className="px-3 py-2.5"><SortHeaderBtn field="detectionDate" label="Stage & Detected" /></th>}
                <th className="sticky right-0 z-30 bg-[var(--e6-surface-2)] px-3 py-2.5 border-l e6-divider text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y e6-divider">
              {sliced.map((p) => {
                const dt = p.doubleTop!;
                const nearBreakdown = !dt.breakdownConfirmed && dt.distanceToNecklinePct <= 3 && dt.distanceToNecklinePct >= -0.5;
                const diffNeckline = Math.abs(dt.candleNecklinePrice - dt.closeNecklinePrice) > 0.3;
                return (
                  <React.Fragment key={p.id}>
                    <tr
                      onClick={() => setSelectedPattern(p)}
                      className={`cursor-pointer transition-colors hover:bg-red-500/[0.06] ${
                        nearBreakdown ? 'bg-amber-500/[0.06]' : ''
                      }`}
                    >
                      <td className="sticky left-0 z-10 bg-[var(--e6-surface)] px-3 py-2.5 font-mono text-[var(--e6-muted)] border-r e6-divider">
                        {p.visibleRank}
                      </td>
                      <td className="sticky left-12 z-10 bg-[var(--e6-surface)] px-3 py-2.5 border-r e6-divider">
                        <div className="font-mono font-bold text-[var(--e6-ink)]">{p.symbol}</div>
                        <div className="text-[10px] text-[var(--si-neg)] font-semibold">{p.patternLabel}</div>
                      </td>
                      {dtCols.company && (
                        <td className="px-3 py-2.5 max-w-[190px] truncate">
                          <div className="font-medium text-[var(--e6-ink)] truncate">{p.companyName}</div>
                          <div className="text-[10px] text-[var(--e6-muted)] truncate">
                            {p.sector} · {p.marketCapCategory}
                          </div>
                        </td>
                      )}
                      {dtCols.price && (
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          <div className="font-semibold">{formatInr(p.latestPrice)}</div>
                          <div className={p.dayChangePct >= 0 ? 'text-[var(--si-pos)] text-[10px]' : 'text-[var(--si-neg)] text-[10px]'}>
                            {formatPct(p.dayChangePct, true)}
                          </div>
                          {p.liveAlignmentStatus === 'COUNTER_PRICE' && (
                            <div className="text-[9px] text-[var(--si-warn)] whitespace-nowrap">
                              Counter-price
                            </div>
                          )}
                        </td>
                      )}
                      {dtCols.peaks && (
                        <td className="px-3 py-2.5 font-mono text-[11px]">
                          <div>P1: {formatInr(dt.p1Price)} <span className="text-[var(--e6-muted)]">({dt.p1Date.slice(2)})</span></div>
                          <div>P2: {formatInr(dt.p2Price)} <span className="text-[var(--e6-muted)]">({dt.p2Date.slice(2)})</span></div>
                        </td>
                      )}
                      {dtCols.peakDiff && (
                        <td className="px-3 py-2.5 text-right font-mono">
                          <div className="font-semibold">{dt.peakDiffPct.toFixed(2)}%</div>
                          <div className="text-[10px] text-[var(--e6-muted)]">{dt.symmetryClass.split(' ')[0]}</div>
                        </td>
                      )}
                      {dtCols.neckline && (
                        <td className="px-3 py-2.5 text-right font-mono">
                          <div className="font-semibold">{formatInr(dt.effectiveNecklinePrice)}</div>
                          {diffNeckline && (
                            <div className="text-[10px] text-[var(--e6-muted)]">
                              C:₹{dt.candleNecklinePrice.toFixed(1)} | P:₹{dt.closeNecklinePrice.toFixed(1)}
                            </div>
                          )}
                          <div className={`text-[10px] ${nearBreakdown ? 'text-amber-500 font-bold' : 'text-[var(--e6-muted)]'}`}>
                            Dist: {dt.distanceToNecklinePct.toFixed(2)}%
                          </div>
                        </td>
                      )}
                      {dtCols.trigger && (
                        <td className="px-3 py-2.5 text-right font-mono">
                          <div>Trg: {formatInr(dt.breakdownTriggerPrice)}</div>
                          <div className="text-[10px] text-[var(--si-neg)]">
                            Tgt: {formatInr(dt.theoreticalDownsideTarget)} ({dt.potentialDownsidePct !== null ? `-${dt.potentialDownsidePct.toFixed(1)}%` : 'N/A'})
                          </div>
                        </td>
                      )}
                      {dtCols.duration && (
                        <td className="px-3 py-2.5 text-right font-mono">
                          {dt.separationBars}d
                          <div className="text-[10px] text-[var(--e6-muted)]">Corr {dt.correctionPct.toFixed(1)}%</div>
                        </td>
                      )}
                      {dtCols.indicators && (
                        <td className="px-3 py-2.5 font-mono text-[11px]">
                          <div>RSI {p.indicators.rsi14?.toFixed(1) ?? 'NA'} · RV {p.indicators.relativeVolume?.toFixed(2) ?? 'NA'}x</div>
                          <div className="text-[10px] text-[var(--e6-muted)]">
                            {p.indicators.bearishDivergence ? 'Bearish Div ✓' : 'No Div'}
                          </div>
                        </td>
                      )}
                      {dtCols.verification && <td className="px-3 py-2.5">{renderVerificationBadge(p)}</td>}
                      {dtCols.scores && (
                        <td className="px-3 py-2.5 text-right font-mono">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedScoreId((cur) => (cur === p.id ? null : p.id));
                            }}
                            title={p.ranking.explanationSummary}
                            className="font-bold text-[var(--e6-ink)] underline decoration-dotted cursor-pointer"
                          >
                            {p.qualityScore.toFixed(1)}
                          </button>
                          <div className="text-[10px] text-[var(--e6-muted)]">Opp {p.opportunityScore.toFixed(1)}</div>
                        </td>
                      )}
                      {dtCols.stage && (
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-[var(--e6-ink)]">{dt.stage.split('—')[0].trim()}</div>
                          <div className="text-[10px] text-[var(--e6-muted)] font-mono">{p.detectionDate}</div>
                        </td>
                      )}
                      <td className="sticky right-0 z-10 bg-[var(--e6-surface)] px-3 py-2.5 border-l e6-divider">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedPattern(p);
                            }}
                            className="px-2 py-1 rounded-[6px] text-[11px] font-semibold e6-key"
                          >
                            View Chart
                          </button>
                          {onAskAboutStock && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onAskAboutStock(p.symbol);
                              }}
                              title="Ask StockIntel Assistant"
                              className="p-1.5 rounded-[6px] border e6-divider text-[var(--e6-muted)] hover:text-[var(--e6-ink)] cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {toggleWatchlistButton(p.symbol)}
                        </div>
                      </td>
                    </tr>
                    {expandedScoreId === p.id && (
                      <tr className="bg-[var(--e6-pocket)]">
                        <td colSpan={14} className="px-4 py-3 whitespace-normal">
                          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2 text-[11px]">
                            {p.scoreBreakdown.components.map((c) => (
                              <div key={c.key} className="e6-card p-2">
                                <div className="font-semibold flex justify-between">
                                  <span>{c.label}</span>
                                  <span className="font-mono">{c.score}/{c.maxScore}</span>
                                </div>
                                <div className="text-[10px] text-[var(--e6-muted)] mt-0.5">{c.reason}</div>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y e6-divider">
          {sliced.map((p) => (
            <div key={p.id} onClick={() => setSelectedPattern(p)} className="p-3.5 space-y-2 cursor-pointer">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono font-bold text-sm">{p.symbol}</span>
                  <span className="ml-2 text-xs text-[var(--si-neg)] font-semibold">{p.patternLabel}</span>
                  <div className="text-[11px] text-[var(--e6-muted)]">{p.companyName}</div>
                </div>
                <div className="text-right font-mono">
                  <div className="font-bold text-sm">{formatInr(p.latestPrice)}</div>
                  <div className="text-[11px]">Score {p.qualityScore.toFixed(1)}/100</div>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-[11px] font-mono e6-pocket p-2">
                <div>Trg: {formatInr(p.triggerPrice)}</div>
                <div>Dist: {p.distanceToTriggerPct.toFixed(1)}%</div>
                <div>Tgt: {formatInr(p.theoreticalTarget)}</div>
              </div>
              <div className="flex items-center justify-between">
                {renderVerificationBadge(p)}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedPattern(p);
                    }}
                    className="px-2.5 py-1 text-xs e6-key"
                  >
                    View Chart
                  </button>
                  {toggleWatchlistButton(p.symbol)}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Pagination */}
        <div className="px-4 py-2.5 border-t e6-divider flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-[var(--e6-muted)]">
            <span>Rows per page:</span>
            {[25, 50, 100].map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => {
                  setPageSize(sz);
                  setPage(1);
                }}
                className={`px-2 py-0.5 rounded-[5px] font-mono cursor-pointer ${
                  pageSize === sz ? 'e6-key' : 'e6-key-quiet'
                }`}
              >
                {sz}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[var(--e6-muted)]">
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((x) => Math.max(1, x - 1))}
              className="p-1 e6-key-quiet disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((x) => Math.min(totalPages, x + 1))}
              className="p-1 e6-key-quiet disabled:opacity-40"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderCupTable = (rows: DetectedPatternRecord[]) => {
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    const safePage = Math.min(page, totalPages);
    const sliced = rows.slice((safePage - 1) * pageSize, safePage * pageSize);

    if (rows.length === 0) {
      return (
        <div className="e6-pocket p-6 text-center text-xs text-[var(--e6-muted)]">
          No bullish Cup or Cup-and-Handle formations match the active filters in this view.
        </div>
      );
    }

    return (
      <div className="e6-card overflow-hidden">
        <div className="px-4 py-2.5 border-b e6-divider flex flex-wrap items-center justify-between gap-2 bg-emerald-500/[0.05]">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[var(--si-pos)]" />
            <h3 className="font-display font-bold text-sm text-[var(--e6-ink)]">
              Bullish Cup & Cup-with-Handle Formations ({rows.length})
            </h3>
          </div>
          <span className="text-[11px] text-[var(--e6-muted)]">
            Quadratic roundedness validated · Non-wick close breakout confirmation
          </span>
        </div>

        <div className="hidden md:block overflow-x-auto thin-scroll max-h-[640px] overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs whitespace-nowrap">
            <thead className="sticky top-0 z-20 bg-[var(--e6-surface-2)] border-b e6-divider text-[11px]">
              <tr>
                <th className="sticky left-0 z-30 bg-[var(--e6-surface-2)] px-3 py-2.5 border-r e6-divider w-12">
                  #
                </th>
                <th className="sticky left-12 z-30 bg-[var(--e6-surface-2)] px-3 py-2.5 border-r e6-divider">
                  <SortHeaderBtn field="symbol" label="Symbol" />
                </th>
                {cupCols.company && <th className="px-3 py-2.5"><SortHeaderBtn field="companyName" label="Company / Sector" /></th>}
                {cupCols.price && <th className="px-3 py-2.5 text-right"><SortHeaderBtn field="latestPrice" label="Latest ₹ / Chg%" alignRight /></th>}
                {cupCols.rims && <th className="px-3 py-2.5">Rims & Bottom</th>}
                {cupCols.geometry && <th className="px-3 py-2.5 text-right"><SortHeaderBtn field="cupRecoveryPct" label="Depth / Rec / R²" alignRight /></th>}
                {cupCols.handle && <th className="px-3 py-2.5">Handle Status</th>}
                {cupCols.trigger && <th className="px-3 py-2.5 text-right"><SortHeaderBtn field="distanceToTriggerPct" label="Breakout & Dist%" alignRight /></th>}
                {cupCols.target && <th className="px-3 py-2.5 text-right"><SortHeaderBtn field="potentialMovePct" label="Target / Upside%" alignRight /></th>}
                {cupCols.duration && <th className="px-3 py-2.5 text-right"><SortHeaderBtn field="patternDurationBars" label="Duration" alignRight /></th>}
                {cupCols.indicators && <th className="px-3 py-2.5"><SortHeaderBtn field="rsVsNifty500Pct" label="RSI / RelVol / RS" /></th>}
                {cupCols.verification && <th className="px-3 py-2.5">Dual Engine</th>}
                {cupCols.scores && <th className="px-3 py-2.5 text-right"><SortHeaderBtn field="qualityScore" label="Quality / Opp" alignRight /></th>}
                {cupCols.stage && <th className="px-3 py-2.5"><SortHeaderBtn field="detectionDate" label="Stage & Date" /></th>}
                <th className="sticky right-0 z-30 bg-[var(--e6-surface-2)] px-3 py-2.5 border-l e6-divider text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y e6-divider">
              {sliced.map((p) => {
                const c = p.cup!;
                const nearBreakout = !c.breakoutConfirmed && p.distanceToTriggerPct <= 3 && p.distanceToTriggerPct >= -0.5;
                const confirmed = c.breakoutConfirmed && !c.failedBreakout;
                return (
                  <React.Fragment key={p.id}>
                    <tr
                      onClick={() => setSelectedPattern(p)}
                      className={`cursor-pointer transition-colors hover:bg-emerald-500/[0.06] ${
                        confirmed
                          ? 'bg-emerald-500/[0.07]'
                          : nearBreakout
                          ? 'bg-teal-500/[0.05]'
                          : ''
                      }`}
                    >
                      <td className="sticky left-0 z-10 bg-[var(--e6-surface)] px-3 py-2.5 font-mono text-[var(--e6-muted)] border-r e6-divider">
                        {p.visibleRank}
                      </td>
                      <td className="sticky left-12 z-10 bg-[var(--e6-surface)] px-3 py-2.5 border-r e6-divider">
                        <div className="font-mono font-bold text-[var(--e6-ink)]">{p.symbol}</div>
                        <div className="text-[10px] text-[var(--si-pos)] font-semibold">{p.patternLabel}</div>
                      </td>
                      {cupCols.company && (
                        <td className="px-3 py-2.5 max-w-[190px] truncate">
                          <div className="font-medium text-[var(--e6-ink)] truncate">{p.companyName}</div>
                          <div className="text-[10px] text-[var(--e6-muted)] truncate">
                            {p.sector} · {p.marketCapCategory}
                          </div>
                        </td>
                      )}
                      {cupCols.price && (
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          <div className="font-semibold">{formatInr(p.latestPrice)}</div>
                          <div className={p.dayChangePct >= 0 ? 'text-[var(--si-pos)] text-[10px]' : 'text-[var(--si-neg)] text-[10px]'}>
                            {formatPct(p.dayChangePct, true)}
                          </div>
                          {p.liveAlignmentStatus === 'COUNTER_PRICE' && (
                            <div className="text-[9px] text-[var(--si-warn)] whitespace-nowrap">
                              Counter-price
                            </div>
                          )}
                        </td>
                      )}
                      {cupCols.rims && (
                        <td className="px-3 py-2.5 font-mono text-[11px]">
                          <div>L: {formatInr(c.leftRimPrice)} ({c.leftRimDate.slice(2)})</div>
                          <div>B: {formatInr(c.cupBottomPrice)} ({c.cupBottomDate.slice(2)})</div>
                        </td>
                      )}
                      {cupCols.geometry && (
                        <td className="px-3 py-2.5 text-right font-mono">
                          <div>Depth {c.cupDepthPct.toFixed(1)}% · Rec {c.cupRecoveryPct.toFixed(1)}%</div>
                          <div className="text-[10px] text-[var(--e6-muted)]">
                            R² {c.roundedness.rSquared.toFixed(2)} · RimΔ {c.rimDiffPct.toFixed(1)}%
                          </div>
                        </td>
                      )}
                      {cupCols.handle && (
                        <td className="px-3 py-2.5 text-[11px]">
                          {c.handle.detected ? (
                            <div>
                              <span className="font-semibold text-[var(--si-pos)]">
                                {c.handle.handleDurationBars}d ({c.handle.handleDepthPct?.toFixed(1)}%)
                              </span>
                              <div className="text-[10px] text-[var(--e6-muted)]">{c.handle.stage}</div>
                            </div>
                          ) : (
                            <span className="text-[var(--e6-muted)]">{c.handle.stage}</span>
                          )}
                        </td>
                      )}
                      {cupCols.trigger && (
                        <td className="px-3 py-2.5 text-right font-mono">
                          <div className="font-semibold">{formatInr(p.triggerPrice)}</div>
                          <div className={`text-[10px] ${nearBreakout ? 'text-emerald-600 dark:text-emerald-300 font-bold' : 'text-[var(--e6-muted)]'}`}>
                            Dist: {p.distanceToTriggerPct.toFixed(2)}%
                          </div>
                        </td>
                      )}
                      {cupCols.target && (
                        <td className="px-3 py-2.5 text-right font-mono">
                          <div className="font-semibold">{formatInr(p.theoreticalTarget)}</div>
                          <div className="text-[10px] text-[var(--si-pos)]">
                            {p.potentialMovePct !== null ? `+${p.potentialMovePct.toFixed(1)}%` : 'N/A'}
                          </div>
                        </td>
                      )}
                      {cupCols.duration && (
                        <td className="px-3 py-2.5 text-right font-mono">{c.cupDurationBars}d</td>
                      )}
                      {cupCols.indicators && (
                        <td className="px-3 py-2.5 font-mono text-[11px]">
                          <div>RSI {p.indicators.rsi14?.toFixed(1) ?? 'NA'} · RV {p.indicators.relativeVolume?.toFixed(2) ?? 'NA'}x</div>
                          <div className="text-[10px] text-[var(--e6-muted)]">
                            RS {formatPct(p.indicators.rsVsNifty500Pct, true)}
                          </div>
                        </td>
                      )}
                      {cupCols.verification && <td className="px-3 py-2.5">{renderVerificationBadge(p)}</td>}
                      {cupCols.scores && (
                        <td className="px-3 py-2.5 text-right font-mono">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedScoreId((cur) => (cur === p.id ? null : p.id));
                            }}
                            title={p.ranking.explanationSummary}
                            className="font-bold text-[var(--e6-ink)] underline decoration-dotted cursor-pointer"
                          >
                            {p.qualityScore.toFixed(1)}
                          </button>
                          <div className="text-[10px] text-[var(--e6-muted)]">Opp {p.opportunityScore.toFixed(1)}</div>
                        </td>
                      )}
                      {cupCols.stage && (
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-[var(--e6-ink)]">{c.stage.split('—')[0].trim()}</div>
                          <div className="text-[10px] text-[var(--e6-muted)] font-mono">{p.detectionDate}</div>
                        </td>
                      )}
                      <td className="sticky right-0 z-10 bg-[var(--e6-surface)] px-3 py-2.5 border-l e6-divider">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedPattern(p);
                            }}
                            className="px-2 py-1 rounded-[6px] text-[11px] font-semibold e6-key"
                          >
                            View Chart
                          </button>
                          {onAskAboutStock && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onAskAboutStock(p.symbol);
                              }}
                              title="Ask StockIntel Assistant"
                              className="p-1.5 rounded-[6px] border e6-divider text-[var(--e6-muted)] hover:text-[var(--e6-ink)] cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {toggleWatchlistButton(p.symbol)}
                        </div>
                      </td>
                    </tr>
                    {expandedScoreId === p.id && (
                      <tr className="bg-[var(--e6-pocket)]">
                        <td colSpan={15} className="px-4 py-3 whitespace-normal">
                          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2 text-[11px]">
                            {p.scoreBreakdown.components.map((comp) => (
                              <div key={comp.key} className="e6-card p-2">
                                <div className="font-semibold flex justify-between">
                                  <span>{comp.label}</span>
                                  <span className="font-mono">{comp.score}/{comp.maxScore}</span>
                                </div>
                                <div className="text-[10px] text-[var(--e6-muted)] mt-0.5">{comp.reason}</div>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y e6-divider">
          {sliced.map((p) => (
            <div key={p.id} onClick={() => setSelectedPattern(p)} className="p-3.5 space-y-2 cursor-pointer">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono font-bold text-sm">{p.symbol}</span>
                  <span className="ml-2 text-xs text-[var(--si-pos)] font-semibold">{p.patternLabel}</span>
                  <div className="text-[11px] text-[var(--e6-muted)]">{p.companyName}</div>
                </div>
                <div className="text-right font-mono">
                  <div className="font-bold text-sm">{formatInr(p.latestPrice)}</div>
                  <div className="text-[11px]">Score {p.qualityScore.toFixed(1)}/100</div>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-[11px] font-mono e6-pocket p-2">
                <div>Trg: {formatInr(p.triggerPrice)}</div>
                <div>Dist: {p.distanceToTriggerPct.toFixed(1)}%</div>
                <div>Tgt: {formatInr(p.theoreticalTarget)}</div>
              </div>
              <div className="flex items-center justify-between">
                {renderVerificationBadge(p)}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedPattern(p);
                    }}
                    className="px-2.5 py-1 text-xs e6-key"
                  >
                    View Chart
                  </button>
                  {toggleWatchlistButton(p.symbol)}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Pagination */}
        <div className="px-4 py-2.5 border-t e6-divider flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-[var(--e6-muted)]">
            <span>Rows per page:</span>
            {[25, 50, 100].map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => {
                  setPageSize(sz);
                  setPage(1);
                }}
                className={`px-2 py-0.5 rounded-[5px] font-mono cursor-pointer ${
                  pageSize === sz ? 'e6-key' : 'e6-key-quiet'
                }`}
              >
                {sz}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[var(--e6-muted)]">
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((x) => Math.max(1, x - 1))}
              className="p-1 e6-key-quiet disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((x) => Math.min(totalPages, x + 1))}
              className="p-1 e6-key-quiet disabled:opacity-40"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  const progressPct =
    job && job.total > 0 ? Math.min(100, Math.round((job.completed / job.total) * 100)) : 0;

  return (
    <div className="space-y-5">
      {/* Top Hero Header & Controls */}
      <div className="e6-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Radar className="w-5 h-5 text-[var(--e6-accent)]" />
              <h1 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--e6-ink)]">
                AI Chart Pattern Scanner
              </h1>
              {summary?.isProvisionalIntraday && (
                <span className="px-2 py-0.5 rounded-[6px] text-[10px] font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30">
                  Provisional Intraday Latest Bar
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-[var(--e6-muted)]">
              Discover emerging bullish and bearish chart structures across the Top 1000 Nifty / NSE companies.
            </p>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-[var(--e6-muted)] pt-0.5">
              <span>
                Constituents: {summary?.totalConstituents ?? constituentMeta?.total ?? 1000} (
                {summary?.constituentSource ?? constituentMeta?.source ?? 'Top 1000 NSE'})
              </span>
              {(summary?.constituentUpdatedAt || constituentMeta?.updatedAt) && (
                <span>
                  Updated: {formatIst(summary?.constituentUpdatedAt ?? constituentMeta?.updatedAt)}
                </span>
              )}
              {latestMarketDate && <span>OHLCV Freshness: {latestMarketDate}</span>}
              {summary?.marketTrend && <span>Market Regime: {summary.marketTrend}</span>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {job?.status === 'running' ? (
              <button
                type="button"
                onClick={handleCancelScan}
                className="min-h-[38px] px-3.5 text-xs font-semibold rounded-[10px] bg-red-600 text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Cancel Scan</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartScan}
                className="min-h-[38px] px-4 text-xs font-semibold e6-key flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Scan Top 1000 Now</span>
              </button>
            )}

            <label className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-[9px] border e6-divider text-xs cursor-pointer select-none">
              <input
                type="checkbox"
                checked={forceRefreshCandles}
                onChange={(e) => setForceRefreshCandles(e.target.checked)}
              />
              <span>Force Refresh</span>
            </label>

            <button
              type="button"
              onClick={() => exportPatternsToExcel(filteredSortedPatterns, summary)}
              disabled={filteredSortedPatterns.length === 0}
              className="min-h-[36px] px-3 text-xs e6-key-quiet flex items-center gap-1.5 disabled:opacity-40"
              title="Export multi-sheet Excel Workbook"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={() => exportPatternsToCsv(filteredSortedPatterns, summary)}
              disabled={filteredSortedPatterns.length === 0}
              className="min-h-[36px] px-3 text-xs e6-key-quiet flex items-center gap-1.5 disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={() => exportPatternsToPdfPrint(filteredSortedPatterns, summary)}
              disabled={filteredSortedPatterns.length === 0}
              className="min-h-[36px] px-3 text-xs e6-key-quiet flex items-center gap-1.5 disabled:opacity-40"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>

            {typeof Notification !== 'undefined' && notifPerm !== 'granted' && (
              <button
                type="button"
                onClick={handleRequestNotification}
                className="min-h-[36px] px-3 text-xs e6-key-quiet flex items-center gap-1.5"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Enable Alerts</span>
              </button>
            )}
          </div>
        </div>

        {/* Dual-Engine Primary Toggle Bar + Quick Status */}
        <div className="pt-3 border-t e6-divider flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--e6-ink)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={filters.dualVerifiedOnly}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  dualVerifiedOnly: e.target.checked,
                  verificationClass: e.target.checked
                    ? prev.verificationClass
                    : 'ALL',
                }))
              }
            />
            <ShieldCheck className="w-4 h-4 text-[var(--si-pos)]" />
            <span>Show only patterns verified by both candle and closing price</span>
          </label>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[var(--e6-muted)]">
            {unreadAlerts.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('SCANNER_SETTINGS')}
                className="px-2.5 py-1 rounded-[7px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-semibold cursor-pointer"
              >
                {unreadAlerts.length} New Trigger Alert{unreadAlerts.length === 1 ? '' : 's'}
              </button>
            )}
            <span>Next scheduled EOD scan: {summary?.schedulerNextRunIst ?? '4:00 PM IST'}</span>
          </div>
        </div>

        {/* Live Scan Job Progress Bar */}
        {job?.status === 'running' && (
          <div className="e6-pocket p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--e6-accent)]" />
                Scanning Top 1000 NSE constituents ({job.completed}/{job.total}) — {job.currentSymbol ?? '...'}
              </span>
              <span className="font-mono text-[11px] text-[var(--e6-muted)]">
                {progressPct}% · Succeeded {job.succeeded} · Failed {job.failed}
                {job.estimatedRemainingSec !== null ? ` · ETA ~${job.estimatedRemainingSec}s` : ''}
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-[color-mix(in_srgb,var(--e6-ink)_10%,transparent)] overflow-hidden">
              <div
                className="h-full bg-[var(--e6-accent)] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        {loadError && (
          <div className="p-3 e6-card e6-card-rose text-xs text-[var(--si-neg)] flex items-center justify-between gap-2">
            <span>{loadError}</span>
            <button type="button" onClick={fetchLatest} className="underline font-semibold cursor-pointer">
              Retry
            </button>
          </div>
        )}
      </div>

      {/* 12 Institutional Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2.5">
        {[
          { label: 'Total Constituents', val: summary?.totalConstituents ?? constituentMeta?.total ?? 1000, sub: 'Top 1000 Nifty / NSE' },
          { label: 'Stocks Scanned', val: summary?.stocksScanned ?? 0, sub: `OK: ${summary?.stocksSucceeded ?? 0}` },
          { label: 'Double Tops', val: summary?.doubleTopsDetected ?? 0, sub: 'Bearish M-structures', tone: 'neg' },
          { label: 'Confirmed Breakdowns', val: summary?.confirmedBreakdowns ?? 0, sub: 'Active below neckline', tone: 'neg' },
          { label: 'Cups Detected', val: summary?.cupsDetected ?? 0, sub: 'Rounded U-bases', tone: 'pos' },
          { label: 'Cup & Handles', val: summary?.cupAndHandlesDetected ?? 0, sub: 'With right-rim handle', tone: 'pos' },
          { label: 'Confirmed Breakouts', val: summary?.confirmedBreakouts ?? 0, sub: 'Closed above resistance', tone: 'pos' },
          { label: 'Near Breakout', val: summary?.nearBreakoutCount ?? 0, sub: 'Within 5% resistance', tone: 'pos' },
          { label: 'Near Breakdown', val: summary?.nearBreakdownCount ?? 0, sub: 'Within 5% neckline', tone: 'neg' },
          { label: 'Failed Patterns', val: summary?.failedPatternsCount ?? 0, sub: 'False move traps' },
          { label: 'Data Unavailable', val: summary?.dataUnavailableCount ?? 0, sub: 'Click to inspect list', clickable: (summary?.dataUnavailableCount ?? 0) > 0 },
          { label: 'Last Successful Scan', val: summary ? new Date(summary.scannedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) : 'Pending', sub: summary ? `${(summary.durationMs / 1000).toFixed(1)}s runtime` : 'Click Scan Now' },
        ].map((kpi) => (
          <div
            key={kpi.label}
            onClick={kpi.clickable ? () => setShowUnavailableList((v) => !v) : undefined}
            className={`e6-card p-3 space-y-0.5 ${kpi.clickable ? 'cursor-pointer hover:border-[var(--e6-accent)]' : ''}`}
          >
            <div className="text-[11px] text-[var(--e6-muted)] truncate">{kpi.label}</div>
            <div
              className={`font-mono font-bold text-lg tabular-nums ${
                kpi.tone === 'pos'
                  ? 'text-[var(--si-pos)]'
                  : kpi.tone === 'neg'
                  ? 'text-[var(--si-neg)]'
                  : 'text-[var(--e6-ink)]'
              }`}
            >
              {kpi.val}
            </div>
            <div className="text-[10px] text-[var(--e6-muted)] truncate">{kpi.sub}</div>
          </div>
        ))}
      </div>

      {showUnavailableList && summary && summary.unavailableSymbols.length > 0 && (
        <div className="e6-pocket p-3 text-xs space-y-1.5">
          <div className="font-semibold flex items-center justify-between">
            <span>Symbols Marked "Market Data Unavailable" ({summary.unavailableSymbols.length})</span>
            <button type="button" onClick={() => setShowUnavailableList(false)} className="underline">
              Hide
            </button>
          </div>
          <div className="flex flex-wrap gap-2 font-mono text-[11px]">
            {summary.unavailableSymbols.map((u) => (
              <span key={u.symbol} className="px-2 py-0.5 rounded-[5px] border e6-divider">
                {u.symbol}: {u.reason}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* 13 Dashboard Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto thin-scroll pb-1">
        {TABS.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-2 rounded-[10px] text-xs whitespace-nowrap cursor-pointer transition-all ${
                active ? 'e6-key font-semibold' : 'e6-key-quiet font-medium'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Interactive Controls, Presets & Advanced Filters (shown for pattern list tabs) */}
      {activeTab !== 'HISTORICAL_PERFORMANCE' && activeTab !== 'SCANNER_SETTINGS' && (
        <div className="e6-card p-3.5 space-y-3">
          {/* Top Search & Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--e6-muted)]" />
              <input
                type="text"
                value={filters.search}
                onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                placeholder="Search symbol, company, sector, or pattern..."
                className="w-full pl-8 pr-3 py-2 text-xs rounded-[9px] border e6-divider bg-[var(--e6-surface)] text-[var(--e6-ink)]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setShowAdvancedFilters((s) => !s)}
                className={`px-3 py-2 rounded-[9px] flex items-center gap-1.5 cursor-pointer ${
                  showAdvancedFilters ? 'e6-key' : 'e6-key-quiet'
                }`}
              >
                <Filter className="w-3.5 h-3.5" />
                <span>Advanced Filters</span>
                {showAdvancedFilters ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowColumnsPopover((s) => !s)}
                  className="px-3 py-2 rounded-[9px] e6-key-quiet flex items-center gap-1.5 cursor-pointer"
                >
                  <Columns3 className="w-3.5 h-3.5" />
                  <span>Columns</span>
                </button>
                {showColumnsPopover && (
                  <div className="absolute right-0 mt-1.5 w-64 z-40 e6-slab p-3 space-y-2 text-xs">
                    <div className="font-semibold text-[11px] text-[var(--e6-muted)]">Double Top Columns</div>
                    <div className="grid grid-cols-1 gap-1">
                      {DT_COLUMN_OPTIONS.map((c) => (
                        <label key={c.key} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={dtCols[c.key]}
                            onChange={(e) => setDtCols((prev) => ({ ...prev, [c.key]: e.target.checked }))}
                          />
                          <span>{c.label}</span>
                        </label>
                      ))}
                    </div>
                    <div className="font-semibold text-[11px] text-[var(--e6-muted)] pt-2 border-t e6-divider">
                      Cup & Handle Columns
                    </div>
                    <div className="grid grid-cols-1 gap-1">
                      {CUP_COLUMN_OPTIONS.map((c) => (
                        <label key={c.key} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cupCols[c.key]}
                            onChange={(e) => setCupCols((prev) => ({ ...prev, [c.key]: e.target.checked }))}
                          />
                          <span>{c.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setFilters(DEFAULT_PATTERN_FILTER_STATE)}
                className="px-3 py-2 rounded-[9px] e6-key-quiet flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          {/* 11 Built-In Quick Presets + User Saved Custom Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            {BUILT_IN_PATTERN_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleApplyPreset(preset)}
                title={preset.description}
                className={`px-2.5 py-1 rounded-[7px] text-[11px] cursor-pointer ${
                  filters.activePresetId === preset.id ? 'e6-key font-semibold' : 'e6-key-quiet'
                }`}
              >
                {preset.name}
              </button>
            ))}
            {customPresets.map((preset) => (
              <div key={preset.id} className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleApplyPreset(preset)}
                  className={`px-2.5 py-1 rounded-l-[7px] text-[11px] cursor-pointer ${
                    filters.activePresetId === preset.id ? 'e6-key font-semibold' : 'e6-key-quiet'
                  }`}
                >
                  {preset.name}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteCustomPreset(preset.id)}
                  className="px-1.5 py-1 rounded-r-[7px] e6-key-quiet text-[var(--si-neg)]"
                  title="Delete preset"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>

          {/* Expandable Multi-Criteria Filter Drawer (All 25+ dimensions) */}
          {showAdvancedFilters && (
            <div className="pt-3 border-t e6-divider space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Pattern Type</span>
                  <select
                    value={filters.patternType}
                    onChange={(e) => setFilters((f) => ({ ...f, patternType: e.target.value as PatternFilterState['patternType'] }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)]"
                  >
                    <option value="ALL">All Pattern Labels</option>
                    <option value="Double Top">Double Top</option>
                    <option value="Double Top under formation">Double Top under formation</option>
                    <option value="Double Top near neckline breakdown">Double Top near neckline breakdown</option>
                    <option value="Confirmed Double Top breakdown">Confirmed Double Top breakdown</option>
                    <option value="Cup Formation">Cup Formation</option>
                    <option value="Cup under formation">Cup under formation</option>
                    <option value="Cup approaching resistance">Cup approaching resistance</option>
                    <option value="Confirmed Cup breakout">Confirmed Cup breakout</option>
                    <option value="Cup and Handle Formation">Cup and Handle Formation</option>
                    <option value="Cup and Handle breakout">Cup and Handle breakout</option>
                    <option value="Failed Double Top">Failed Double Top</option>
                    <option value="Failed Cup breakout">Failed Cup breakout</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Pattern Stage</span>
                  <select
                    value={filters.patternStage}
                    onChange={(e) => setFilters((f) => ({ ...f, patternStage: e.target.value }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)]"
                  >
                    <option value="ALL">All Stages</option>
                    {availableStages.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Sector</span>
                  <select
                    value={filters.sector}
                    onChange={(e) => setFilters((f) => ({ ...f, sector: e.target.value }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)]"
                  >
                    <option value="ALL">All Sectors</option>
                    {availableSectors.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Industry</span>
                  <select
                    value={filters.industry}
                    onChange={(e) => setFilters((f) => ({ ...f, industry: e.target.value }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)]"
                  >
                    <option value="ALL">All Industries</option>
                    {availableIndustries.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Market Cap</span>
                  <select
                    value={filters.marketCap}
                    onChange={(e) => setFilters((f) => ({ ...f, marketCap: e.target.value as PatternFilterState['marketCap'] }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)]"
                  >
                    <option value="ALL">All Market Caps</option>
                    <option value="Large Cap">Large Cap</option>
                    <option value="Mid Cap">Mid Cap</option>
                    <option value="Small Cap">Small Cap</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Verification Class</span>
                  <select
                    value={filters.verificationClass}
                    onChange={(e) => setFilters((f) => ({ ...f, verificationClass: e.target.value as PatternFilterState['verificationClass'] }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)]"
                  >
                    <option value="ALL">All Classifications</option>
                    <option value="Candle and Closing Price Verified">Candle & Closing Verified</option>
                    <option value="Candlestick Verified Only">Candlestick Only</option>
                    <option value="Closing Price Verified Only">Closing Price Only</option>
                    <option value="Developing Structure">Developing Structure</option>
                    <option value="Invalidated Structure">Invalidated Structure</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Min Quality Score</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={filters.minQualityScore ?? ''}
                    onChange={(e) => setFilters((f) => ({ ...f, minQualityScore: e.target.value === '' ? null : Number(e.target.value) }))}
                    placeholder="e.g. 75"
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)] font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Detection Window</span>
                  <select
                    value={filters.detectionWindow}
                    onChange={(e) => setFilters((f) => ({ ...f, detectionWindow: e.target.value as PatternFilterState['detectionWindow'] }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)]"
                  >
                    <option value="ALL">Any Date</option>
                    <option value="TODAY">Detected Today</option>
                    <option value="5D">Last 5 Sessions</option>
                    <option value="10D">Last 10 Sessions</option>
                    <option value="30D">Last 30 Sessions</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Price Range (Min ₹)</span>
                  <input
                    type="number"
                    value={filters.minPrice ?? ''}
                    onChange={(e) => setFilters((f) => ({ ...f, minPrice: e.target.value === '' ? null : Number(e.target.value) }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)] font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Price Range (Max ₹)</span>
                  <input
                    type="number"
                    value={filters.maxPrice ?? ''}
                    onChange={(e) => setFilters((f) => ({ ...f, maxPrice: e.target.value === '' ? null : Number(e.target.value) }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)] font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Min RSI(14)</span>
                  <input
                    type="number"
                    value={filters.minRsi ?? ''}
                    onChange={(e) => setFilters((f) => ({ ...f, minRsi: e.target.value === '' ? null : Number(e.target.value) }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)] font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Max RSI(14)</span>
                  <input
                    type="number"
                    value={filters.maxRsi ?? ''}
                    onChange={(e) => setFilters((f) => ({ ...f, maxRsi: e.target.value === '' ? null : Number(e.target.value) }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)] font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Min Cup Recovery %</span>
                  <input
                    type="number"
                    value={filters.minCupRecoveryPct ?? ''}
                    onChange={(e) => setFilters((f) => ({ ...f, minCupRecoveryPct: e.target.value === '' ? null : Number(e.target.value) }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)] font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Max Peak Diff % (DT)</span>
                  <input
                    type="number"
                    step="0.1"
                    value={filters.maxPeakDiffPct ?? ''}
                    onChange={(e) => setFilters((f) => ({ ...f, maxPeakDiffPct: e.target.value === '' ? null : Number(e.target.value) }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)] font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Min Rel Volume (x)</span>
                  <input
                    type="number"
                    step="0.1"
                    value={filters.minRelativeVolume ?? ''}
                    onChange={(e) => setFilters((f) => ({ ...f, minRelativeVolume: e.target.value === '' ? null : Number(e.target.value) }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)] font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Min Delivery %</span>
                  <input
                    type="number"
                    value={filters.minDeliveryPct ?? ''}
                    onChange={(e) => setFilters((f) => ({ ...f, minDeliveryPct: e.target.value === '' ? null : Number(e.target.value) }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)] font-mono"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">EMA 200 Position</span>
                  <select
                    value={filters.ema200Position}
                    onChange={(e) => setFilters((f) => ({ ...f, ema200Position: e.target.value as PatternFilterState['ema200Position'] }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)]"
                  >
                    <option value="ALL">Above or Below</option>
                    <option value="ABOVE">Above 200-EMA</option>
                    <option value="BELOW">Below 200-EMA</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">Trigger Proximity</span>
                  <select
                    value={filters.proximityBand}
                    onChange={(e) => setFilters((f) => ({ ...f, proximityBand: e.target.value as PatternFilterState['proximityBand'] }))}
                    className="w-full px-2 py-1.5 rounded-[8px] border e6-divider bg-[var(--e6-surface)]"
                  >
                    <option value="ALL">Any Distance</option>
                    <option value="1%">Within 1%</option>
                    <option value="2%">Within 2%</option>
                    <option value="3%">Within 3%</option>
                    <option value="5%">Within 5%</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={filters.volumeConfirmedOnly}
                      onChange={(e) => setFilters((f) => ({ ...f, volumeConfirmedOnly: e.target.checked }))}
                    />
                    <span>Volume Confirmed Only</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={filters.bullishDivergenceOnly}
                      onChange={(e) => setFilters((f) => ({ ...f, bullishDivergenceOnly: e.target.checked }))}
                    />
                    <span>Bullish Divergence</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={filters.bearishDivergenceOnly}
                      onChange={(e) => setFilters((f) => ({ ...f, bearishDivergenceOnly: e.target.checked }))}
                    />
                    <span>Bearish Divergence</span>
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    placeholder="Preset name..."
                    className="px-2.5 py-1.5 text-xs rounded-[8px] border e6-divider bg-[var(--e6-surface)]"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCustomPreset}
                    disabled={!newPresetName.trim()}
                    className="px-3 py-1.5 text-xs e6-key flex items-center gap-1 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Current Config</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB BODY CONTENT */}
      {loading ? (
        <div className="e6-card p-10 text-center space-y-2">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-[var(--e6-accent)]" />
          <div className="text-sm font-semibold">Loading Top 1000 NSE Pattern Scanner...</div>
        </div>
      ) : activeTab === 'EARLY_RADAR' ? (
        <div className="space-y-4">
          <div className="e6-card p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display font-bold text-base">Early Pattern Radar — Emerging Pre-Breakout & Pre-Breakdown</h2>
              <p className="text-xs text-[var(--e6-muted)]">
                Warning: Developing structures are NOT yet confirmed. Treat triggers strictly as monitored resistance/support levels.
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              {(['1%', '2%', '3%', '5%', 'ALL'] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setEarlyProximityBand(b)}
                  className={`px-2.5 py-1 rounded-[7px] font-mono cursor-pointer ${
                    earlyProximityBand === b ? 'e6-key' : 'e6-key-quiet'
                  }`}
                >
                  {b === 'ALL' ? 'All Radar' : `Within ${b}`}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Bullish Developing Opportunities */}
            <div className="e6-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm text-[var(--si-pos)] flex items-center gap-1.5">
                  <ArrowUpRight className="w-4 h-4" />
                  <span>Developing Bullish Cups & Handles ({earlyBullish.length})</span>
                </h3>
              </div>
              {earlyBullish.length === 0 ? (
                <div className="e6-pocket p-4 text-xs text-[var(--e6-muted)]">No developing bullish radar candidates in selected band.</div>
              ) : (
                <div className="space-y-2.5">
                  {earlyBullish.slice(0, 30).map((p) => (
                    <div
                      key={p.id}
                      onClick={() => setSelectedPattern(p)}
                      className="e6-pocket p-3 space-y-1.5 cursor-pointer hover:border-emerald-500/40"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="font-mono font-bold text-sm">{p.symbol}</span>
                          <span className="ml-2 text-xs text-[var(--si-pos)] font-semibold">{p.patternLabel}</span>
                        </div>
                        <span className="font-mono text-xs font-bold">Score {p.qualityScore.toFixed(1)}/100</span>
                      </div>
                      <div className="text-[11px] font-mono flex flex-wrap gap-3 text-[var(--e6-muted)]">
                        <span>CMP {formatInr(p.latestPrice)}</span>
                        <span className="text-[var(--e6-ink)] font-semibold">Confirm Above: {formatInr(p.triggerPrice)}</span>
                        <span>Dist: {p.distanceToTriggerPct.toFixed(2)}%</span>
                        <span>Rec: {p.cup?.cupRecoveryPct.toFixed(1)}%</span>
                      </div>
                      <div className="text-[11px] text-[var(--e6-ink-2)]">{p.earlyRadarReasons.join(' · ')}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Bearish Developing Opportunities */}
            <div className="e6-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm text-[var(--si-neg)] flex items-center gap-1.5">
                  <ArrowDownRight className="w-4 h-4" />
                  <span>Developing Bearish Double Tops ({earlyBearish.length})</span>
                </h3>
              </div>
              {earlyBearish.length === 0 ? (
                <div className="e6-pocket p-4 text-xs text-[var(--e6-muted)]">No developing bearish radar candidates in selected band.</div>
              ) : (
                <div className="space-y-2.5">
                  {earlyBearish.slice(0, 30).map((p) => (
                    <div
                      key={p.id}
                      onClick={() => setSelectedPattern(p)}
                      className="e6-pocket p-3 space-y-1.5 cursor-pointer hover:border-red-500/40"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="font-mono font-bold text-sm">{p.symbol}</span>
                          <span className="ml-2 text-xs text-[var(--si-neg)] font-semibold">{p.patternLabel}</span>
                        </div>
                        <span className="font-mono text-xs font-bold">Score {p.qualityScore.toFixed(1)}/100</span>
                      </div>
                      <div className="text-[11px] font-mono flex flex-wrap gap-3 text-[var(--e6-muted)]">
                        <span>CMP {formatInr(p.latestPrice)}</span>
                        <span className="text-[var(--e6-ink)] font-semibold">Confirm Below: {formatInr(p.triggerPrice)}</span>
                        <span>Dist: {p.distanceToTriggerPct.toFixed(2)}%</span>
                        <span>PeakΔ: {p.doubleTop?.peakDiffPct.toFixed(2)}%</span>
                      </div>
                      <div className="text-[11px] text-[var(--e6-ink-2)]">{p.earlyRadarReasons.join(' · ')}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : activeTab === 'HISTORICAL_PERFORMANCE' ? (
        <div className="space-y-4">
          <div className="e6-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display font-bold text-base flex items-center gap-2">
                  <History className="w-4 h-4 text-[var(--e6-accent)]" />
                  <span>Non-Repainting Walk-Forward Historical Backtest (5Y Daily)</span>
                </h2>
                <p className="text-xs text-[var(--e6-muted)]">
                  Zero look-ahead simulation using identifiable pivot dates + round-trip transaction slippage. Groups with fewer than 50 samples report "Insufficient Historical Sample".
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5">
                  <span>Slippage (bps):</span>
                  <input
                    type="number"
                    min={0}
                    max={200}
                    value={slippageBps}
                    onChange={(e) => setSlippageBps(Number(e.target.value) || 0)}
                    className="w-16 px-2 py-1 rounded-[7px] border e6-divider bg-[var(--e6-surface)] font-mono"
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  <span>Symbols:</span>
                  <input
                    type="number"
                    min={10}
                    max={500}
                    value={backtestMaxSymbols}
                    onChange={(e) => setBacktestMaxSymbols(Math.min(500, Math.max(10, Number(e.target.value) || 60)))}
                    className="w-16 px-2 py-1 rounded-[7px] border e6-divider bg-[var(--e6-surface)] font-mono"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleRunBacktest}
                  disabled={backtestLoading}
                  className="px-4 py-2 e6-key font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {backtestLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{backtestLoading ? 'Running Walk-Forward...' : 'Run 5Y Backtest'}</span>
                </button>
              </div>
            </div>
            {backtestError && (
              <div className="p-3 e6-card e6-card-rose text-xs text-[var(--si-neg)]">{backtestError}</div>
            )}
          </div>

          {backtest && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
                <div className="e6-card p-3">
                  <div className="text-[11px] text-[var(--e6-muted)]">Total Occurrences</div>
                  <div className="font-mono font-bold text-lg">{backtest.totalOccurrences}</div>
                  <div className="text-[10px] text-[var(--e6-muted)]">{backtest.symbolsTested} stocks tested</div>
                </div>
                <div className="e6-card p-3">
                  <div className="text-[11px] text-[var(--e6-muted)]">Cup Win Rate (95% CI)</div>
                  <div className="font-mono font-bold text-sm text-[var(--si-pos)]">{backtest.overallCupStats.probabilityDisplay}</div>
                  <div className="text-[10px] text-[var(--e6-muted)]">n={backtest.cupOccurrences}</div>
                </div>
                <div className="e6-card p-3">
                  <div className="text-[11px] text-[var(--e6-muted)]">Double Top Win Rate</div>
                  <div className="font-mono font-bold text-sm text-[var(--si-neg)]">{backtest.overallDoubleTopStats.probabilityDisplay}</div>
                  <div className="text-[10px] text-[var(--e6-muted)]">n={backtest.doubleTopOccurrences}</div>
                </div>
                <div className="e6-card p-3">
                  <div className="text-[11px] text-[var(--e6-muted)]">False Breakout Rate</div>
                  <div className="font-mono font-bold text-lg">{backtest.falseBreakoutRatePct !== null ? `${backtest.falseBreakoutRatePct}%` : 'Insufficient (<50)'}</div>
                  <div className="text-[10px] text-[var(--e6-muted)]">Failed / Confirmed</div>
                </div>
                <div className="e6-card p-3">
                  <div className="text-[11px] text-[var(--e6-muted)]">False Breakdown Rate</div>
                  <div className="font-mono font-bold text-lg">{backtest.falseBreakdownRatePct !== null ? `${backtest.falseBreakdownRatePct}%` : 'Insufficient (<50)'}</div>
                  <div className="text-[10px] text-[var(--e6-muted)]">Failed / Confirmed</div>
                </div>
                <div className="e6-card p-3">
                  <div className="text-[11px] text-[var(--e6-muted)]">Cost & Slippage</div>
                  <div className="font-mono font-bold text-lg">{backtest.slippageAndCostBps} bps</div>
                  <div className="text-[10px] text-[var(--e6-muted)]">Deducted per trade</div>
                </div>
              </div>

              <div className="e6-card p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display font-bold text-sm flex items-center gap-1.5">
                    <BarChart3 className="w-4 h-4 text-[var(--e6-accent)]" />
                    <span>Out-of-Sample Group Performance Breakdown</span>
                  </h3>
                  <select
                    value={backtestDimension}
                    onChange={(e) => setBacktestDimension(e.target.value as BacktestDimension)}
                    className="px-2.5 py-1.5 text-xs rounded-[8px] border e6-divider bg-[var(--e6-surface)]"
                  >
                    <option value="byPatternType">By Pattern Type</option>
                    <option value="byStage">By Pattern Stage</option>
                    <option value="byQualityBand">By Quality Score Band</option>
                    <option value="bySector">By Sector</option>
                    <option value="byMarketCap">By Market Cap</option>
                    <option value="byVolumeConfirmation">By Volume Confirmation</option>
                    <option value="byMarketRegime">By Market Regime</option>
                  </select>
                </div>

                <div className="overflow-x-auto thin-scroll">
                  <table className="w-full text-left border-collapse text-xs whitespace-nowrap">
                    <thead className="border-b e6-divider text-[11px] text-[var(--e6-muted)]">
                      <tr>
                        <th className="py-2 pr-3">Group</th>
                        <th className="py-2 px-3 text-right">n</th>
                        <th className="py-2 px-3">Historical Rate (95% CI)</th>
                        <th className="py-2 px-3 text-right">Avg 5D</th>
                        <th className="py-2 px-3 text-right">Avg 20D</th>
                        <th className="py-2 px-3 text-right">Avg 60D</th>
                        <th className="py-2 px-3 text-right">MFE / MAE</th>
                        <th className="py-2 px-3 text-right">&gt;5% / &gt;10% / &gt;15%</th>
                        <th className="py-2 pl-3 text-right">Avg Days</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y e6-divider font-mono">
                      {(backtest[backtestDimension] as BacktestGroupSummary[]).map((g) => (
                        <tr key={g.groupKey}>
                          <td className="py-2 pr-3 font-sans font-semibold">{g.groupLabel}</td>
                          <td className="py-2 px-3 text-right">{g.sampleSize}</td>
                          <td className="py-2 px-3 font-sans">{g.probabilityDisplay}</td>
                          <td className="py-2 px-3 text-right">{formatPct(g.avgForwardReturnByHorizon[5], true)}</td>
                          <td className="py-2 px-3 text-right">{formatPct(g.avgForwardReturnByHorizon[20], true)}</td>
                          <td className="py-2 px-3 text-right">{formatPct(g.avgForwardReturnByHorizon[60], true)}</td>
                          <td className="py-2 px-3 text-right">
                            {g.avgMfePct !== null ? `+${g.avgMfePct}%` : 'NA'} / {g.avgMaePct !== null ? `-${g.avgMaePct}%` : 'NA'}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {g.above5PctRate ?? 'NA'}% / {g.above10PctRate ?? 'NA'}% / {g.above15PctRate ?? 'NA'}%
                          </td>
                          <td className="py-2 pl-3 text-right">{g.avgDaysToTarget ?? 'NA'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="text-[11px] text-[var(--e6-muted)]">{backtest.sampleWarningNote}</div>
              </div>
            </div>
          )}
        </div>
      ) : activeTab === 'SCANNER_SETTINGS' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Quantitative Threshold Settings */}
          <div className="e6-card p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display font-bold text-sm flex items-center gap-2">
                <Settings2 className="w-4 h-4 text-[var(--e6-accent)]" />
                <span>Detection & Swing Parameters</span>
              </h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfig(DEFAULT_PATTERN_SCANNER_CONFIG);
                    saveLocalScannerConfig(DEFAULT_PATTERN_SCANNER_CONFIG);
                  }}
                  className="px-2.5 py-1 text-xs e6-key-quiet"
                >
                  Reset Defaults
                </button>
                <button
                  type="button"
                  onClick={() => {
                    saveLocalScannerConfig(config);
                    void handleStartScan();
                  }}
                  className="px-3 py-1 text-xs e6-key"
                >
                  Apply & Scan
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
              {(
                [
                  ['pivotLeftBars', 'Pivot Left Bars'],
                  ['pivotRightBars', 'Pivot Right Bars'],
                  ['minSwingPct', 'Min Swing %'],
                  ['minAtrMultiple', 'Min ATR Mult'],
                  ['dtMinPriorUptrendPct', 'DT Min Prior Uptrend %'],
                  ['dtMaxPeakDiffPct', 'DT Max Peak Diff %'],
                  ['dtMinSeparationBars', 'DT Min Sep Bars'],
                  ['dtMaxSeparationBars', 'DT Max Sep Bars'],
                  ['dtMinCorrectionPct', 'DT Min Correction %'],
                  ['dtMaxCorrectionPct', 'DT Max Correction %'],
                  ['cupMinDepthPct', 'Cup Min Depth %'],
                  ['cupMaxDepthPct', 'Cup Max Depth %'],
                  ['cupMinDurationBars', 'Cup Min Bars'],
                  ['cupMaxDurationBars', 'Cup Max Bars'],
                  ['cupMinRSquared', 'Cup Min R²'],
                  ['cupMaxRimDiffPct', 'Cup Max Rim Diff %'],
                  ['handleMinBars', 'Handle Min Bars'],
                  ['handleMaxBars', 'Handle Max Bars'],
                  ['handleMinDepthPct', 'Handle Min Depth %'],
                  ['handleMaxDepthPct', 'Handle Max Depth %'],
                  ['enginePivotMaxSessionDiff', 'Dual Engine Δ Bars'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="space-y-1">
                  <span className="text-[11px] text-[var(--e6-muted)]">{label}</span>
                  <input
                    type="number"
                    step={key === 'cupMinRSquared' ? '0.05' : '0.5'}
                    value={Number(config[key])}
                    onChange={(e) =>
                      setConfig((c) => ({ ...c, [key]: Number(e.target.value) }))
                    }
                    className="w-full px-2 py-1.5 rounded-[7px] border e6-divider bg-[var(--e6-surface)] font-mono"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Automation Scheduler + Alert History */}
          <div className="space-y-4">
            <div className="e6-card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="font-display font-bold text-sm flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[var(--e6-accent)]" />
                  <span>Daily 4:00 PM IST EOD Automation & Channels</span>
                </h2>
                <button
                  type="button"
                  onClick={handleStartScan}
                  className="px-3 py-1 text-xs e6-key"
                >
                  Trigger Now
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                <div className="e6-pocket p-2.5">
                  <div className="text-[10px] text-[var(--e6-muted)]">Telegram Hook</div>
                  <div className={channels.telegramConfigured ? 'text-[var(--si-pos)] font-semibold' : 'text-[var(--e6-muted)]'}>
                    {channels.telegramConfigured ? 'Configured (Env)' : 'Not Configured'}
                  </div>
                </div>
                <div className="e6-pocket p-2.5">
                  <div className="text-[10px] text-[var(--e6-muted)]">Email Webhook</div>
                  <div className={channels.emailConfigured ? 'text-[var(--si-pos)] font-semibold' : 'text-[var(--e6-muted)]'}>
                    {channels.emailConfigured ? 'Configured (Env)' : 'Not Configured'}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-[var(--e6-muted)]">
                Scheduler triggers automatically after 4:00 PM IST on NSE trading days and dispatches deduplicated alerts to configured channels.
              </p>
            </div>

            <div className="e6-card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[var(--e6-accent)]" />
                  <span>Deduplicated Pattern Alert History ({alerts.filter((a) => !a.dismissed).length})</span>
                </h3>
                <button
                  type="button"
                  onClick={() => handleAckAlert('ALL', { read: true })}
                  className="text-xs underline cursor-pointer"
                >
                  Mark All Read
                </button>
              </div>
              <div className="max-h-[340px] overflow-y-auto thin-scroll space-y-2">
                {alerts.filter((a) => !a.dismissed).length === 0 ? (
                  <div className="text-xs text-[var(--e6-muted)] p-3 e6-pocket">
                    No active alerts recorded yet. Run a Top 1000 NSE scan to capture trigger notifications.
                  </div>
                ) : (
                  alerts
                    .filter((a) => !a.dismissed)
                    .slice(0, 60)
                    .map((a) => (
                      <div
                        key={a.id}
                        className={`e6-pocket p-2.5 text-xs flex items-start justify-between gap-2 ${
                          a.read ? 'opacity-70' : 'border-[var(--e6-accent)]/40'
                        }`}
                      >
                        <div>
                          <div className="font-semibold flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-bold">{a.symbol}</span>
                            <span>— {a.triggerCondition}</span>
                            {a.isWatchlistMatch && (
                              <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--e6-accent)]/15 text-[var(--e6-accent)] text-[10px]">
                                Watchlist
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-[var(--e6-muted)]">
                            {a.patternLabel} · CMP {formatInr(a.currentPrice)} · Trigger {formatInr(a.triggerPrice)} · {formatIst(a.triggeredAt)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {!a.read && (
                            <button
                              type="button"
                              onClick={() => handleAckAlert(a.id, { read: true })}
                              className="p-1 e6-key-quiet"
                              title="Mark read"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleAckAlert(a.id, { dismissed: true })}
                            className="p-1 e6-key-quiet text-[var(--si-neg)]"
                            title="Dismiss"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {patterns.length === 0 && (
            <div className="e6-card p-6 text-center space-y-2">
              <AlertTriangle className="w-6 h-6 text-amber-500 mx-auto" />
              <div className="text-sm font-semibold">No Cached Top 1000 NSE Scan Found Yet</div>
              <p className="text-xs text-[var(--e6-muted)] max-w-lg mx-auto">
                Click "Scan Top 1000 Now" above to download 3-year adjusted OHLCV history across all Top 1000 Nifty / NSE constituents and detect verified Cup, Cup-with-Handle, and Double Top setups.
              </p>
            </div>
          )}

          {/* Render relevant specialized table(s) based on activeTab */}
          {(activeTab === 'CUP_FORMATION' ||
            activeTab === 'CUP_AND_HANDLE' ||
            activeTab === 'NEAR_BREAKOUT' ||
            activeTab === 'CONFIRMED_BREAKOUTS') &&
            renderCupTable(cupRows)}

          {(activeTab === 'DOUBLE_TOP' ||
            activeTab === 'NEAR_BREAKDOWN' ||
            activeTab === 'CONFIRMED_BREAKDOWNS') &&
            renderDoubleTopTable(doubleTopRows)}

          {(activeTab === 'ALL_PATTERNS' ||
            activeTab === 'FAILED_PATTERNS' ||
            activeTab === 'WATCHLIST') && (
            <>
              {renderCupTable(cupRows)}
              {renderDoubleTopTable(doubleTopRows)}
            </>
          )}
        </div>
      )}

      {/* Interactive Chart Modal */}
      {selectedPattern && (
        <PatternChartModal
          pattern={selectedPattern}
          onClose={() => setSelectedPattern(null)}
          backtestSampleCount={
            selectedPattern.patternFamily === 'DOUBLE_TOP'
              ? backtest?.doubleTopOccurrences ?? 0
              : backtest?.cupOccurrences ?? 0
          }
          backtestWinRateNote={
            selectedPattern.patternFamily === 'DOUBLE_TOP'
              ? backtest?.overallDoubleTopStats.probabilityDisplay
              : backtest?.overallCupStats.probabilityDisplay
          }
        />
      )}
    </div>
  );
};
