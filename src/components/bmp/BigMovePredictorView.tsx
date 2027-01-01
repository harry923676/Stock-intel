import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  Bookmark,
  Calculator,
  CalendarDays,
  Clock,
  Crosshair,
  Database,
  Download,
  ExternalLink,
  History,
  Loader2,
  Newspaper,
  Printer,
  Radar,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { DEMO_CALENDAR_EVENTS } from '../../data/demoData';
import { useAuth } from '../../contexts/AuthContext';
import {
  BMP_EMPTY_OPPORTUNITIES_MSG,
  BMP_PROBABILITY_NOTICE,
  buildCsvDocument,
  DEFAULT_BMP_SETTINGS,
  EVENT_CATEGORY_LABELS,
  formatCr,
  formatExactPct,
  formatInr,
  MODE_DEFAULT_PRESETS,
  triggerBrowserDownload,
} from '../../lib/bmpCore';
import { BMP_IST_SCHEDULE, getIstClockSnapshot } from '../../lib/bmpAnalytics';
import { readJsonSafe, tryReadJsonSafe } from '../../lib/httpJson';
import {
  deleteBmpPreset,
  loadBmpAlerts,
  loadBmpOutcomes,
  loadBmpPredictions,
  loadBmpPresets,
  recordImmutablePrediction,
  saveBmpOutcome,
  saveBmpPreset,
  updateBmpAlertState,
} from '../../lib/bmpCloudStore';
import { BmpAnalyticsPanels } from './BmpAnalyticsPanels';
import { BmpFundamentalsWorkbench } from './BmpFundamentalsWorkbench';
import { BmpInvestigationPanel } from './BmpInvestigationPanel';
import type {
  BmpAlertItem,
  BmpCalibrationSummary,
  BmpCandidate,
  BmpEventCategory,
  BmpImmutablePrediction,
  BmpMissedOpportunity,
  BmpPredictionOutcome,
  BmpProviderHealth,
  BmpScannerPreset,
  BmpScannerSettings,
  BmpScanMode,
  BmpScanRunSummary,
  BmpSubsectionId,
  BmpTargetId,
} from '../../types/bmp';

interface BigMovePredictorViewProps {
  watchlistSymbols: string[];
  onToggleWatchlist: (symbol: string) => void;
  smartApiConnected: boolean;
}

interface RadarEvent {
  id: string;
  symbol: string;
  companyName: string;
  title: string;
  category: BmpEventCategory;
  direction: 'Positive' | 'Negative' | 'Mixed' | 'Neutral';
  publishedAt: string;
  sourceName: string;
  verificationStatus: string;
  materialityNote: string;
  risks: string;
}

const SUBSECTIONS: Array<{ id: BmpSubsectionId; label: string; icon: typeof Radar }> = [
  { id: 'dashboard', label: 'Prediction Dashboard', icon: Crosshair },
  { id: 'premarket', label: 'Pre-Market Scanner', icon: Clock },
  { id: 'bullish', label: 'Bullish Opportunities', icon: TrendingUp },
  { id: 'bearish', label: 'Bearish Opportunities', icon: TrendingDown },
  { id: 'event-radar', label: 'Corporate Event Radar', icon: Radar },
  { id: 'breaking-news', label: 'Breaking News Intelligence', icon: Newspaper },
  { id: 'fundamentals', label: 'Fundamental Impact Analysis', icon: Calculator },
  { id: 'momentum', label: 'Early Momentum Detection', icon: Zap },
  { id: 'calendar', label: 'Upcoming Events Calendar', icon: CalendarDays },
  { id: 'history', label: 'Historical Predictions', icon: History },
  { id: 'backtest', label: 'Backtesting and Accuracy', icon: Activity },
  { id: 'missed', label: 'Missed Opportunities', icon: AlertTriangle },
  { id: 'alerts', label: 'Alerts and Notifications', icon: Bell },
  { id: 'health', label: 'Data Source Health', icon: Database },
  { id: 'settings', label: 'Scanner Settings', icon: Settings2 },
];

const TARGET_LABELS: Record<BmpTargetId, string> = {
  TARGET_A_BULLISH_CLOSE: 'Target A · >+10% Close',
  TARGET_B_BEARISH_CLOSE: 'Target B · <-10% Close',
  TARGET_C_INTRADAY_EXTREME: 'Target C · ±10% Intraday',
  TARGET_D_EARLY_CONTINUATION: 'Target D · Early Continuation',
};

const STATUS_LABELS: Record<string, string> = {
  PRE_MOVE: 'Pre-Move',
  EARLY_MOVEMENT: 'Early Move',
  MOVEMENT_IN_PROGRESS: 'In Progress',
  TARGET_ALREADY_REACHED: 'Already ≥10%',
  CATALYST_CONFIRMED: 'Confirmed',
  WATCHLIST: 'Watch',
  WITHHELD: 'Withheld',
};

function formatStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatEvidenceTier(c: BmpCandidate): { label: string; cls: string } {
  if (c.eventTitle && c.sourceLinks.length > 0) {
    return { label: 'Grounded', cls: 'e6-card-sage text-[var(--si-pos)]' };
  }
  if (c.atrPct !== null && c.atrPct !== undefined) {
    return { label: 'Tech + EOD', cls: 'e6-card-indigo text-[var(--si-violet)]' };
  }
  return { label: 'EOD Only', cls: 'e6-well text-[var(--e6-muted)]' };
}

function formatConfidenceBadge(tier?: 'HIGH' | 'MEDIUM' | 'LOW'): { label: string; cls: string } {
  if (tier === 'HIGH') return { label: 'HIGH CONF', cls: 'e6-card-sage text-[var(--si-pos)]' };
  if (tier === 'MEDIUM') return { label: 'MED CONF', cls: 'e6-card-indigo text-[var(--si-violet)]' };
  return { label: 'LOW CONF', cls: 'e6-well text-[var(--e6-muted)]' };
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function formatTrendBadge(trend?: string): { label: string; cls: string } | null {
  if (trend === 'STRONG_UP') return { label: 'EMA20>50>200', cls: 'e6-card-sage text-[var(--si-pos)]' };
  if (trend === 'UP') return { label: 'Uptrend >EMA20', cls: 'e6-card-sage text-[var(--si-pos)]' };
  if (trend === 'STRONG_DOWN') return { label: 'EMA20<50<200', cls: 'e6-card-rose text-[var(--si-neg)]' };
  if (trend === 'DOWN') return { label: 'Downtrend <EMA20', cls: 'e6-card-rose text-[var(--si-neg)]' };
  if (trend === 'NEUTRAL') return { label: 'Neutral EMA', cls: 'e6-well text-[var(--e6-muted)]' };
  return null;
}

function LikelihoodBar({
  plusPct,
  minusPct,
  basis,
  horizonSessions,
  calibrated,
}: {
  plusPct: number | null;
  minusPct: number | null;
  basis?: string[];
  horizonSessions?: number;
  calibrated?: boolean;
}) {
  if (plusPct === null && minusPct === null) {
    return <span className="text-[10px] font-mono text-[var(--e6-muted)]">Insufficient data</span>;
  }
  const p = Math.max(0, Math.min(100, plusPct ?? 0));
  const m = Math.max(0, Math.min(100, minusPct ?? 0));
  const tooltip = basis && basis.length > 0
    ? `${horizonSessions ?? 10}D ${calibrated ? 'ML-calibrated intraday touch' : 'fresh-price'} basis (from current close):\n• ${basis.join('\n• ')}`
    : calibrated
      ? 'Walk-forward ML-calibrated intraday high/low touch probability'
      : 'Fresh-price heuristic volatility/technical estimate';
  return (
    <div className="space-y-1 min-w-[132px]" title={tooltip}>
      <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums">
        <span className="text-[var(--si-pos)] font-semibold">+10%: {p.toFixed(0)}%</span>
        <span className="text-[var(--si-neg)] font-semibold">−10%: {m.toFixed(0)}%</span>
      </div>
      <div className="grid grid-cols-2 gap-1">
        <div className="h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden flex justify-end">
          <div className="h-full rounded-full bg-[var(--si-pos)]" style={{ width: `${Math.min(100, p * 1.25)}%` }} />
        </div>
        <div className="h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
          <div className="h-full rounded-full bg-[var(--si-neg)]" style={{ width: `${Math.min(100, m * 1.25)}%` }} />
        </div>
      </div>
      <div className="text-[9px] font-mono text-[var(--e6-muted)]">
        {calibrated ? 'ML Touch' : 'Fresh from LTP'} · {horizonSessions ?? 10}D
      </div>
    </div>
  );
}

export function BigMovePredictorView({
  watchlistSymbols,
  onToggleWatchlist,
  smartApiConnected,
}: BigMovePredictorViewProps) {
  const { user } = useAuth();
  const uid = user?.uid ?? null;

  const [subsection, setSubsection] = useState<BmpSubsectionId>('dashboard');
  const [settings, setSettings] = useState<BmpScannerSettings>(DEFAULT_BMP_SETTINGS);
  const [target, setTarget] = useState<BmpTargetId>('TARGET_A_BULLISH_CLOSE');
  const [horizonSessions, setHorizonSessions] = useState<number>(10);
  const [includeAiCatalysts, setIncludeAiCatalysts] = useState<boolean>(true);

  // Live IST clock
  const [clock, setClock] = useState(() => getIstClockSnapshot());
  useEffect(() => {
    const id = window.setInterval(() => setClock(getIstClockSnapshot()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Data state
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanSummary, setScanSummary] = useState<BmpScanRunSummary | null>(null);
  const [qualifiedCandidates, setQualifiedCandidates] = useState<BmpCandidate[]>([]);
  const [bullishCandidates, setBullishCandidates] = useState<BmpCandidate[]>([]);
  const [bearishCandidates, setBearishCandidates] = useState<BmpCandidate[]>([]);
  const [earlyMomentum, setEarlyMomentum] = useState<BmpCandidate[]>([]);
  const [watchUniverse, setWatchUniverse] = useState<BmpCandidate[]>([]);
  const [corporateActionReview, setCorporateActionReview] = useState<BmpCandidate[]>([]);
  const [missedOpportunities, setMissedOpportunities] = useState<BmpMissedOpportunity[]>([]);

  // Provider health & cloud persistence
  const [providers, setProviders] = useState<BmpProviderHealth[]>([]);
  const [importedCounts, setImportedCounts] = useState<Record<string, number>>({});
  const [calibration, setCalibration] = useState<BmpCalibrationSummary | null>(null);
  const [presets, setPresets] = useState<BmpScannerPreset[]>([]);
  const [predictions, setPredictions] = useState<BmpImmutablePrediction[]>([]);
  const [outcomes, setOutcomes] = useState<BmpPredictionOutcome[]>([]);
  const [alerts, setAlerts] = useState<BmpAlertItem[]>([]);

  // Table search/filter/sort
  const [searchQuery, setSearchQuery] = useState('');
  const [hideAlreadyMoved, setHideAlreadyMoved] = useState(true);
  const [foOnly, setFoOnly] = useState(false);
  const [tableScope, setTableScope] = useState<'ranked' | 'bullish' | 'bearish' | 'momentum' | 'watch'>('ranked');
  const [sortBy, setSortBy] = useState<'score' | 'probPlus' | 'probMinus' | 'move' | 'turnover' | 'symbol'>('score');
  const [investigating, setInvestigating] = useState<BmpCandidate | null>(null);

  // Corporate Event Radar live Gemini scan
  const [radarCategory, setRadarCategory] = useState<string>('ALL');
  const [radarFocus, setRadarFocus] = useState('');
  const [radarLoading, setRadarLoading] = useState(false);
  const [radarError, setRadarError] = useState<string | null>(null);
  const [radarEvents, setRadarEvents] = useState<RadarEvent[]>([]);
  const [radarSources, setRadarSources] = useState<Array<{ url: string; title?: string }>>([]);

  // Calendar horizon filter
  const [calHorizon, setCalHorizon] = useState<'ALL' | 'TODAY' | 'TOMORROW' | '3D' | '7D' | '30D'>('ALL');

  const refreshHealth = useCallback(async () => {
    try {
      const resp = await fetch('/api/bmp/health');
      if (!resp.ok) return;
      const data = await tryReadJsonSafe<{
        providers?: BmpProviderHealth[];
        importedCounts?: Record<string, number>;
        calibration?: BmpCalibrationSummary | null;
      }>(resp);
      if (!data) return;
      if (data.providers) setProviders(data.providers);
      if (data.importedCounts) setImportedCounts(data.importedCounts);
      if (data.calibration !== undefined) setCalibration(data.calibration);
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
    void (async () => {
      const [p, pr, o, a] = await Promise.all([
        loadBmpPresets(uid),
        loadBmpPredictions(uid),
        loadBmpOutcomes(uid),
        loadBmpAlerts(uid),
      ]);
      setPresets(p);
      setPredictions(pr);
      setOutcomes(o);
      setAlerts(a);
    })();
  }, [uid, refreshHealth]);

  const runScan = useCallback(
    async (overrideSettings?: BmpScannerSettings, overrideHorizon?: number) => {
      const activeSettings = overrideSettings ?? settings;
      const activeHorizon = overrideHorizon ?? horizonSessions;
      setScanning(true);
      setScanError(null);
      try {
        const resp = await fetch('/api/bmp/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            settings: activeSettings,
            target,
            horizonSessions: activeHorizon,
            includeAiCatalysts,
          }),
        });
        const data = await readJsonSafe<Record<string, unknown> & { error?: string }>(resp);
        if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        const summaryData = data.summary as BmpScanRunSummary;
        setScanSummary(summaryData);
        if (summaryData.calibration !== undefined) {
          setCalibration(summaryData.calibration ?? null);
        }
        setQualifiedCandidates((data.qualifiedCandidates ?? []) as BmpCandidate[]);
        setBullishCandidates((data.bullishCandidates ?? []) as BmpCandidate[]);
        setBearishCandidates((data.bearishCandidates ?? []) as BmpCandidate[]);
        setEarlyMomentum((data.earlyMomentumCandidates ?? []) as BmpCandidate[]);
        setWatchUniverse((data.watchUniverse ?? []) as BmpCandidate[]);
        setCorporateActionReview((data.corporateActionReview ?? []) as BmpCandidate[]);
        setMissedOpportunities((data.missedOpportunities ?? []) as BmpMissedOpportunity[]);
        if (Array.isArray(data.radarEvents) && data.radarEvents.length > 0) {
          setRadarEvents(data.radarEvents as RadarEvent[]);
        }
        if (Array.isArray(data.radarSources) && data.radarSources.length > 0) {
          setRadarSources(data.radarSources as Array<{ url: string; title?: string }>);
        }
        void refreshHealth();
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Unable to execute scan.');
      } finally {
        setScanning(false);
      }
    },
    [settings, target, horizonSessions, includeAiCatalysts, refreshHealth]
  );

  const runRadarScan = async () => {
    setRadarLoading(true);
    setRadarError(null);
    try {
      const resp = await fetch('/api/bmp/ai-radar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: radarCategory, focus: radarFocus }),
      });
      const data = await readJsonSafe<{
        events?: RadarEvent[];
        sources?: Array<{ url: string; title?: string }>;
        error?: string;
      }>(resp, 'Radar scan failed.');
      if (!resp.ok) throw new Error(data.error || 'Radar scan failed.');
      setRadarEvents((data.events ?? []) as RadarEvent[]);
      setRadarSources((data.sources ?? []) as Array<{ url: string; title?: string }>);
    } catch (err) {
      setRadarError(err instanceof Error ? err.message : 'Unable to fetch corporate announcements.');
    } finally {
      setRadarLoading(false);
    }
  };

  const handleInspectSymbol = (sym: string) => {
    const upper = sym.toUpperCase();
    const match =
      [
        ...qualifiedCandidates,
        ...bullishCandidates,
        ...bearishCandidates,
        ...earlyMomentum,
        ...watchUniverse,
        ...corporateActionReview,
      ].find((c) => c.symbol.toUpperCase() === upper) ?? null;
    if (match) {
      setInvestigating(match);
      return;
    }
    const missedMatch = missedOpportunities.find((m) => m.symbol.toUpperCase() === upper);
    if (missedMatch) {
      setInvestigating({
        id: `missed_${missedMatch.symbol}`,
        rank: 0,
        companyName: missedMatch.companyName,
        symbol: missedMatch.symbol,
        exchange: missedMatch.exchange,
        segment: missedMatch.segment,
        isFoEligible: false,
        sector: missedMatch.segment === 'SME' ? 'SME Board' : 'Mainboard',
        marketCapCr: null,
        prevClose: missedMatch.prevClose,
        adjustedPrevClose: missedMatch.prevClose,
        currentPrice: missedMatch.close,
        open: missedMatch.open,
        high: missedMatch.high,
        low: missedMatch.low,
        volume: missedMatch.volume,
        turnoverCr: missedMatch.turnoverCr,
        deliveryPct: null,
        tradeDate: missedMatch.tradeDate,
        currentMovementPct: missedMatch.dailyReturnPct,
        remainingToPlus10Pct: 0,
        remainingToMinus10Pct: 0,
        target,
        predictedDirection: 'WATCH',
        confirmationStatus: 'TARGET_ALREADY_REACHED',
        bucket: 'ELIGIBLE',
        eventCategory: null,
        eventTitle: null,
        eventTimestamp: null,
        eventMaterialityPct: null,
        expectedEpsImpactPct: null,
        fundamentalScore: 0,
        technicalScore: 0,
        researchScore: 0,
        priorityBand: 'Watchlist',
        historicalComparableCount: 0,
        historicalHitRatePct: null,
        probPlus10Pct: null,
        probMinus10Pct: null,
        expectedMoveRange: 'Post-move forensic review',
        expectedImpactHorizon: settings.targetHorizon,
        liquidityStatus: missedMatch.turnoverCr < settings.minMedianDailyTurnoverCr ? 'FAIL' : 'INSUFFICIENT_DATA',
        priceBandPct: null,
        evidenceQuality: 'NO_CATALYST',
        predictionStatus: 'TARGET_ALREADY_REACHED',
        riskLevel: 'Very High',
        rejectionReasons: [missedMatch.explanation],
        missingDataFields: ['verifiedCorporateCatalyst', 'priceBandPct', 'bidAskSpreadPct'],
        sourceLinks: [],
        dataKind: 'EOD_EXCHANGE',
        explanationSummary: missedMatch.explanation,
        isRecentlyListed: false,
      });
      return;
    }
    setInvestigating({
      id: `lookup_${upper}`,
      rank: 0,
      companyName: upper,
      symbol: upper,
      exchange: 'NSE',
      segment: 'MAINBOARD',
      isFoEligible: false,
      sector: 'Mainboard',
      marketCapCr: null,
      prevClose: 0,
      adjustedPrevClose: 0,
      currentPrice: 0,
      open: 0,
      high: 0,
      low: 0,
      volume: 0,
      turnoverCr: 0,
      deliveryPct: null,
      tradeDate: clock.istDateIso,
      currentMovementPct: 0,
      remainingToPlus10Pct: 0,
      remainingToMinus10Pct: 0,
      target,
      predictedDirection: 'WATCH',
      confirmationStatus: 'PRE_MOVE',
      bucket: 'ELIGIBLE',
      eventCategory: null,
      eventTitle: null,
      eventTimestamp: null,
      eventMaterialityPct: null,
      expectedEpsImpactPct: null,
      fundamentalScore: 0,
      technicalScore: 0,
      researchScore: 0,
      priorityBand: 'Watchlist',
      historicalComparableCount: 0,
      historicalHitRatePct: null,
      probPlus10Pct: null,
      probMinus10Pct: null,
      expectedMoveRange: 'On-demand inspection',
      expectedImpactHorizon: settings.targetHorizon,
      liquidityStatus: 'INSUFFICIENT_DATA',
      priceBandPct: null,
      evidenceQuality: 'NO_CATALYST',
      predictionStatus: 'WATCHLIST',
      riskLevel: 'High',
      rejectionReasons: [],
      missingDataFields: ['verifiedCorporateCatalyst'],
      sourceLinks: [],
      dataKind: 'EOD_EXCHANGE',
      explanationSummary: 'Opened via direct symbol lookup. Run Gemini Filing Check to investigate catalysts.',
      isRecentlyListed: false,
    });
  };

  const activeBullish = useMemo(
    () =>
      bullishCandidates.length > 0
        ? bullishCandidates
        : qualifiedCandidates.filter((c) => c.predictedDirection === 'UP'),
    [bullishCandidates, qualifiedCandidates]
  );

  const activeBearish = useMemo(
    () =>
      bearishCandidates.length > 0
        ? bearishCandidates
        : qualifiedCandidates.filter((c) => c.predictedDirection === 'DOWN'),
    [bearishCandidates, qualifiedCandidates]
  );

  const displayedWatchRows = useMemo(() => {
    let base: BmpCandidate[];
    if (subsection === 'bullish') {
      base = activeBullish;
    } else if (subsection === 'bearish') {
      base = activeBearish;
    } else if (subsection === 'momentum') {
      base = earlyMomentum;
    } else if (tableScope === 'bullish') {
      base = activeBullish;
    } else if (tableScope === 'bearish') {
      base = activeBearish;
    } else if (tableScope === 'momentum') {
      base = earlyMomentum;
    } else if (tableScope === 'watch') {
      base = watchUniverse;
    } else {
      const seen = new Set<string>();
      base = [...qualifiedCandidates, ...activeBullish, ...activeBearish, ...earlyMomentum, ...watchUniverse].filter(
        (c) => {
          const key = c.symbol.toUpperCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }
      );
    }

    const q = searchQuery.trim().toLowerCase();
    const filtered = base.filter((c) => {
      if (hideAlreadyMoved && c.confirmationStatus === 'TARGET_ALREADY_REACHED') return false;
      if (foOnly && !c.isFoEligible) return false;
      if (q && !c.symbol.toLowerCase().includes(q) && !c.companyName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (sortBy === 'symbol') return a.symbol.localeCompare(b.symbol);
      if (sortBy === 'turnover') return b.turnoverCr - a.turnoverCr;
      if (sortBy === 'move') return Math.abs(b.currentMovementPct) - Math.abs(a.currentMovementPct);
      if (sortBy === 'probPlus') return (b.probPlus10Pct ?? -1) - (a.probPlus10Pct ?? -1);
      if (sortBy === 'probMinus') return (b.probMinus10Pct ?? -1) - (a.probMinus10Pct ?? -1);
      return b.researchScore - a.researchScore;
    });
  }, [
    subsection,
    tableScope,
    qualifiedCandidates,
    activeBullish,
    activeBearish,
    earlyMomentum,
    watchUniverse,
    searchQuery,
    hideAlreadyMoved,
    foOnly,
    sortBy,
  ]);

  const filteredCalendar = useMemo(() => {
    const now = Date.now();
    return DEMO_CALENDAR_EVENTS.filter((ev) => {
      if (calHorizon === 'ALL') return true;
      const diffDays = (Date.parse(ev.date) - now) / (1000 * 60 * 60 * 24);
      if (calHorizon === 'TODAY') return diffDays >= -0.5 && diffDays <= 1;
      if (calHorizon === 'TOMORROW') return diffDays > 0 && diffDays <= 2;
      if (calHorizon === '3D') return diffDays >= -0.5 && diffDays <= 3;
      if (calHorizon === '7D') return diffDays >= -0.5 && diffDays <= 7;
      return diffDays >= -0.5 && diffDays <= 30;
    });
  }, [calHorizon]);

  const handleExportCsv = () => {
    const rows = displayedWatchRows.map((c) => [
      c.rank,
      c.symbol,
      c.companyName,
      c.exchange,
      c.segment,
      c.isFoEligible ? 'Yes' : 'No',
      c.predictedDirection,
      c.setupLabel ?? '',
      c.researchScore,
      c.probPlus10Pct ?? '',
      c.probMinus10Pct ?? '',
      c.horizonSessions ?? horizonSessions,
      c.expectedMoveRange,
      c.prevClose,
      c.currentPrice,
      c.currentMovementPct.toFixed(2),
      c.remainingToPlus10Pct.toFixed(2),
      c.remainingToMinus10Pct.toFixed(2),
      c.turnoverCr.toFixed(2),
      formatStatusLabel(c.confirmationStatus),
      c.keyDriver ?? '',
    ]);
    const csv = buildCsvDocument(
      [
        'Rank', 'Symbol', 'Company', 'Exchange', 'Segment', 'F&O',
        'Direction', 'Setup', 'Score', 'EstProb+10%', 'EstProb-10%', 'HorizonDays', 'ExpectedRange',
        'PrevClose', 'Price', 'MovePct', 'To+10%', 'To-10%', 'TurnoverCr', 'Status', 'KeyDriver',
      ],
      rows
    );
    triggerBrowserDownload(`bmp_scan_${clock.istDateIso}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const activeCalHorizon = calibration?.horizons[String(horizonSessions)] ?? calibration?.horizons['5'] ?? calibration?.horizons['10'] ?? (calibration ? Object.values(calibration.horizons)[0] ?? null : null);
  const isCalValidated = calibration?.status === 'VALIDATED';

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      probabilityMethod: isCalValidated ? 'ML_CALIBRATED_LOGISTIC' : 'HEURISTIC_VOL_TECH_CATALYST',
      horizonSessions,
      probabilityNotice: isCalValidated && calibration ? calibration.summaryText : BMP_PROBABILITY_NOTICE,
      calibration,
      summary: scanSummary,
      qualifiedCandidates,
      bullishCandidates: activeBullish,
      bearishCandidates: activeBearish,
      earlyMomentumCandidates: earlyMomentum,
      watchUniverse,
      missedOpportunities,
    };
    triggerBrowserDownload(`bmp_scan_${clock.istDateIso}.json`, JSON.stringify(payload, null, 2), 'application/json');
  };

  const kpiCards = [
    { label: 'Total Stocks Scanned', value: scanSummary ? scanSummary.totalStocksScanned.toLocaleString('en-IN') : '—' },
    { label: 'Verified Events', value: scanSummary ? String(scanSummary.verifiedEventsDetected) : '—' },
    { label: 'Bullish Candidates', value: scanSummary ? String(scanSummary.bullishCandidatesCount) : '—', tone: 'pos' },
    { label: 'Bearish Candidates', value: scanSummary ? String(scanSummary.bearishCandidatesCount) : '—', tone: 'neg' },
    { label: 'High Priority', value: scanSummary ? String(scanSummary.highPriorityCount) : '—' },
    { label: 'Low-Liquidity Excluded', value: scanSummary ? scanSummary.lowLiquidityExcluded.toLocaleString('en-IN') : '—' },
    { label: 'SME Bucket', value: scanSummary ? scanSummary.smeCount.toLocaleString('en-IN') : '—' },
    { label: 'Newly Listed', value: scanSummary ? scanSummary.newlyListedCount.toLocaleString('en-IN') : '—' },
    { label: 'Corp-Action Review', value: scanSummary ? scanSummary.corporateActionReviewCount.toLocaleString('en-IN') : '—' },
    { label: 'Already Moved ≥10%', value: scanSummary ? scanSummary.alreadyMovedCount.toLocaleString('en-IN') : '—' },
    { label: 'Active Alerts', value: String(alerts.filter((a) => !a.dismissed).length) },
  ];

  return (
    <div className="space-y-4">
      {/* Persistent Module Header */}
      <div className="e6-card p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <Crosshair className="w-5 h-5 text-[var(--si-violet)]" />
              <h1 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--e6-ink)]">
                Big Move Predictor AI
              </h1>
              <span className="px-2 py-0.5 rounded-[5px] text-[10px] font-mono font-bold e6-card-indigo text-[var(--si-violet)]">
                v1.0 · &gt;{settings.targetMovementPct}% RESEARCH
              </span>
              {isCalValidated && calibration ? (
                <button
                  type="button"
                  onClick={() => setSubsection('backtest')}
                  title={`Walk-forward OOS validated on ${calibration.testDateRange}. Up Brier: ${activeCalHorizon?.upsideMetrics.brierScore.toFixed(4) ?? '—'} (Skill ${(activeCalHorizon?.upsideMetrics.brierSkillScore ?? 0) >= 0 ? '+' : ''}${((activeCalHorizon?.upsideMetrics.brierSkillScore ?? 0) * 100).toFixed(1)}%). Click to inspect Reliability Chart.`}
                  className="px-2 py-0.5 rounded-[5px] text-[10px] font-mono font-bold e6-card-sage text-[var(--si-pos)] hover:opacity-90 cursor-pointer"
                >
                  ML-CALIBRATED · n={calibration.oosSamples.toLocaleString('en-IN')} OOS
                  {activeCalHorizon ? ` · AUC ${activeCalHorizon.upsideMetrics.rocAuc.toFixed(2)}` : ''}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setSubsection('backtest')}
                  title="Walk-forward ML calibration has not been validated yet. Click to open Backtesting and train on 3Y history."
                  className="px-2 py-0.5 rounded-[5px] text-[10px] font-mono e6-card-amber text-[var(--si-warn)] hover:opacity-90 cursor-pointer"
                >
                  UNVALIDATED · RECALIBRATE
                </button>
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-[var(--e6-muted)]">
              <span>{clock.istTime}</span>
              <span>Market: <strong className="text-[var(--e6-ink)]">{clock.marketStatus.replace(/_/g, ' ')}</strong></span>
              <span>Target Session: <strong className="text-[var(--e6-ink)]">{clock.targetSession}</strong></span>
              <span>Next Slot: <strong className="text-[var(--e6-ink)]">{clock.nextSlot.timeIst} IST</strong></span>
              <span>Data: <strong className="text-[var(--e6-ink)]">{smartApiConnected ? 'Live Broker + EOD' : 'Official EOD'}</strong></span>
              {scanSummary && <span>Last Scan: <strong className="text-[var(--e6-ink)]">{new Date(scanSummary.runAt).toLocaleTimeString('en-IN')}</strong></span>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runScan()}
              className="e6-key px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
            >
              {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              {scanning ? 'Scanning NSE/BSE…' : 'Run Scan Now'}
            </button>
            <button type="button" onClick={handleExportCsv} className="e6-key-quiet px-2.5 py-2 text-xs font-medium flex items-center gap-1">
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            <button type="button" onClick={handleExportJson} className="e6-key-quiet px-2.5 py-2 text-xs font-medium flex items-center gap-1">
              <Download className="w-3.5 h-3.5" /> JSON
            </button>
            <button type="button" onClick={() => window.print()} className="e6-key-quiet px-2.5 py-2 text-xs font-medium flex items-center gap-1">
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
            <button type="button" onClick={() => setSubsection('settings')} className="e6-key-quiet px-2.5 py-2 text-xs font-medium flex items-center gap-1">
              <Settings2 className="w-3.5 h-3.5" /> Settings
            </button>
          </div>
        </div>

        {/* Mode, Horizon, Live Catalysts & Target Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t e6-divider">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-[var(--e6-muted)] mr-0.5">Mode:</span>
              {(['STRICT', 'BALANCED', 'AGGRESSIVE'] as BmpScanMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSettings(MODE_DEFAULT_PRESETS[m])}
                  className={`px-2.5 py-1 rounded-[6px] text-[11px] font-mono font-semibold ${
                    settings.mode === m ? 'e6-key text-[var(--e6-key-ink)]' : 'e6-key-quiet text-[var(--e6-muted)]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-medium text-[var(--e6-muted)] mr-0.5">Horizon:</span>
              {[5, 10, 18, 28].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setHorizonSessions(d)}
                  className={`px-2 py-1 rounded-[6px] text-[11px] font-mono font-semibold ${
                    horizonSessions === d ? 'e6-key text-[var(--e6-key-ink)]' : 'e6-key-quiet text-[var(--e6-muted)]'
                  }`}
                >
                  {d}D
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--e6-ink)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeAiCatalysts}
                onChange={(e) => setIncludeAiCatalysts(e.target.checked)}
                className="accent-[var(--si-violet)]"
              />
              Live Catalysts
            </label>
          </div>
          <select
            aria-label="Prediction Target"
            value={target}
            onChange={(e) => setTarget(e.target.value as BmpTargetId)}
            className="e6-input px-2.5 py-1 text-[11px] font-mono"
          >
            {(Object.keys(TARGET_LABELS) as BmpTargetId[]).map((t) => (
              <option key={t} value={t}>{TARGET_LABELS[t]}</option>
            ))}
          </select>
        </div>

        {scanError && (
          <div className="e6-card-rose p-2.5 text-xs text-[var(--si-neg)]">{scanError}</div>
        )}
      </div>

      {/* 15-Item Scrollable Subsection Bar */}
      <div className="e6-pocket p-1.5 overflow-x-auto thin-scroll">
        <div className="flex items-center gap-1.5 min-w-max">
          {SUBSECTIONS.map((s) => {
            const Icon = s.icon;
            const active = subsection === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSubsection(s.id)}
                className={`px-2.5 py-1.5 rounded-[7px] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  active ? 'e6-key text-[var(--e6-key-ink)] font-semibold' : 'e6-key-quiet text-[var(--e6-muted)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {s.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Honesty Notice Banner */}
      <div className="e6-well px-3.5 py-2 flex items-center gap-2 text-[11px] text-[var(--e6-muted)]">
        <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-[var(--si-violet)]" />
        <span>
          <strong className="text-[var(--e6-ink)]">Fresh ±10% move from current price · 1Y trend &amp; exhaustion gated.</strong> Bullish &amp; Bearish lists strictly exclude overbought spikes, oversold crashes, and counter-trend conflicts.{' '}
          {isCalValidated && calibration
            ? `Intraday high/low touch probabilities ML-calibrated on ${calibration.symbolsTrained} NSE stocks (${calibration.oosSamples.toLocaleString('en-IN')} unseen OOS samples, ${calibration.testDateRange}).`
            : 'Click "UNVALIDATED · RECALIBRATE" above to run 3Y walk-forward ML calibration.'}
        </span>
      </div>

      {/* 11 Summary KPI Cards (on Dashboard / Pre-Market) */}
      {(subsection === 'dashboard' || subsection === 'premarket') && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-11 gap-2">
          {kpiCards.map((k) => (
            <div key={k.label} className="e6-pocket p-2.5">
              <div className="text-[10px] text-[var(--e6-muted)] leading-tight">{k.label}</div>
              <div
                className={`mt-1 text-base font-mono font-bold tabular-nums ${
                  k.tone === 'pos'
                    ? 'text-[var(--si-pos)]'
                    : k.tone === 'neg'
                    ? 'text-[var(--si-neg)]'
                    : 'text-[var(--e6-ink)]'
                }`}
              >
                {k.value}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ---------------- SUBSECTION CONTENT ---------------- */}

      {/* Prediction Dashboard / Bullish / Bearish / Early Momentum */}
      {(subsection === 'dashboard' || subsection === 'bullish' || subsection === 'bearish' || subsection === 'momentum') && (
        <div className="space-y-4">
          {/* Executive Scan Verdict Banner */}
          {scanSummary && (
            <div className="e6-card-indigo p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--si-violet)]">
                  Executive Scan Verdict
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                  <span className="px-2 py-0.5 rounded-[5px] e6-well text-[var(--e6-ink)]">
                    Horizon: {scanSummary.horizonSessions ?? horizonSessions}D (LTP Base)
                  </span>
                  <span className="px-2 py-0.5 rounded-[5px] e6-well text-[var(--e6-ink)]">
                    1Y Enriched: {scanSummary.technicalsEnrichedCount ?? 0}
                  </span>
                  <span className="px-2 py-0.5 rounded-[5px] e6-card-amber text-[var(--si-warn)]">
                    Filtered: {(scanSummary.excludedExhaustedCount ?? 0) + (scanSummary.excludedConflictCount ?? 0) + (scanSummary.excludedLowScoreCount ?? 0)}
                  </span>
                  <span className="px-2 py-0.5 rounded-[5px] e6-well text-[var(--e6-ink)]">
                    Verified Catalysts: {scanSummary.verifiedEventsDetected}
                  </span>
                </div>
              </div>
              <p className="text-sm text-[var(--e6-ink)] leading-relaxed">
                {scanSummary.executiveSummary || scanSummary.note}
              </p>
              {(scanSummary.excludedExhaustedCount !== undefined || scanSummary.excludedConflictCount !== undefined) && (
                <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] font-mono text-[var(--e6-muted)]">
                  <span>Exhausted/Extended filtered: <strong className="text-[var(--e6-ink)]">{scanSummary.excludedExhaustedCount ?? 0}</strong></span>
                  <span>Trend-conflict filtered: <strong className="text-[var(--e6-ink)]">{scanSummary.excludedConflictCount ?? 0}</strong></span>
                  <span>Low-conviction filtered: <strong className="text-[var(--e6-ink)]">{scanSummary.excludedLowScoreCount ?? 0}</strong></span>
                </div>
              )}
            </div>
          )}

          {/* Top Bullish & Top Bearish Split Cards */}
          {subsection !== 'momentum' && (
            <div className={`grid grid-cols-1 ${subsection === 'dashboard' ? 'lg:grid-cols-2' : ''} gap-4`}>
              {(subsection === 'dashboard' || subsection === 'bullish') && (
                <div className="e6-card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[var(--si-pos)] flex items-center gap-1.5">
                      <TrendingUp className="w-4 h-4" />
                      {subsection === 'bullish' ? 'Top Bullish Setups' : 'Top 3 Bullish Setups'}
                    </h2>
                    <span className="text-[11px] font-mono text-[var(--e6-muted)]">
                      {activeBullish.length} ranked
                    </span>
                  </div>
                  {activeBullish.length === 0 ? (
                    <div className="e6-pocket p-4 text-center text-xs text-[var(--e6-muted)]">
                      {scanSummary
                        ? BMP_EMPTY_OPPORTUNITIES_MSG
                        : 'Click "Run Scan Now" to screen real NSE/BSE prices, Yahoo technicals, and live corporate catalysts.'}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {activeBullish.slice(0, subsection === 'bullish' ? 6 : 3).map((c) => {
                        const conf = formatConfidenceBadge(c.confidenceTier);
                        const ev = formatEvidenceTier(c);
                        const firstSafeLink = c.sourceLinks.find((l) => isSafeHttpUrl(l.url));
                        return (
                          <div key={`bull_${c.id}`} className="e6-card-sage p-3 space-y-2 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-mono font-bold text-sm text-[var(--e6-ink)]">{c.symbol}</span>
                                  <span className="px-1.5 py-0.5 rounded-[4px] text-[9px] font-mono font-bold e6-well text-[var(--e6-ink)]">
                                    {conf.label}
                                  </span>
                                  <span className={`px-1.5 py-0.5 rounded-[4px] text-[9px] font-mono ${ev.cls}`}>
                                    {ev.label}
                                  </span>
                                  {formatTrendBadge(c.trendState) && (
                                    <span className={`px-1.5 py-0.5 rounded-[4px] text-[9px] font-mono ${formatTrendBadge(c.trendState)?.cls}`}>
                                      {formatTrendBadge(c.trendState)?.label}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-[var(--e6-ink)] font-medium mt-0.5">
                                  {c.setupLabel || formatStatusLabel(c.confirmationStatus)}
                                  {c.rsi14 !== null && c.rsi14 !== undefined ? ` · RSI ${c.rsi14.toFixed(0)}` : ''}
                                  {c.rsVsNiftyPct !== null && c.rsVsNiftyPct !== undefined ? ` · RS ${c.rsVsNiftyPct >= 0 ? '+' : ''}${c.rsVsNiftyPct.toFixed(1)}%` : ''}
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="font-mono font-bold text-sm text-[var(--e6-ink)] tabular-nums">
                                  {c.researchScore}<span className="text-[10px] text-[var(--e6-muted)]">/100</span>
                                </div>
                                <div className="h-1 w-16 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden mt-1 ml-auto">
                                  <div className="h-full rounded-full bg-[var(--si-pos)]" style={{ width: `${c.researchScore}%` }} />
                                </div>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                              <LikelihoodBar
                                plusPct={c.probPlus10Pct}
                                minusPct={c.probMinus10Pct}
                                basis={c.probabilityBasis}
                                horizonSessions={c.horizonSessions ?? horizonSessions}
                                calibrated={c.probabilityMethod === 'ML_CALIBRATED_LOGISTIC'}
                              />
                              <div className="text-right font-mono tabular-nums space-y-0.5">
                                <div className="text-[var(--e6-ink)] font-semibold">
                                  {formatInr(c.currentPrice)}{' '}
                                  <span className={c.currentMovementPct >= 0 ? 'text-[var(--si-pos)]' : 'text-[var(--si-neg)]'}>
                                    {formatExactPct(c.currentMovementPct)}
                                  </span>
                                </div>
                                <div className="text-[10px] text-[var(--e6-muted)]">Range: {c.expectedMoveRange}</div>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1 border-t e6-divider">
                              <div className="text-[11px] text-[var(--e6-muted)] truncate flex items-center gap-1.5 min-w-0">
                                <span className="truncate">{c.keyDriver || c.explanationSummary}</span>
                                {firstSafeLink && (
                                  <a
                                    href={firstSafeLink.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[var(--si-violet)] shrink-0 hover:underline"
                                    aria-label={`Source citation for ${c.symbol}`}
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => setInvestigating(c)}
                                className="e6-key-quiet px-2 py-1 text-[11px] font-medium shrink-0"
                              >
                                Investigate
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {(subsection === 'dashboard' || subsection === 'bearish') && (
                <div className="e6-card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[var(--si-neg)] flex items-center gap-1.5">
                      <TrendingDown className="w-4 h-4" />
                      {subsection === 'bearish' ? 'Top Bearish Setups' : 'Top 3 Bearish Setups'}
                    </h2>
                    <span className="text-[11px] font-mono text-[var(--e6-muted)]">
                      {activeBearish.length} ranked
                    </span>
                  </div>
                  {activeBearish.length === 0 ? (
                    <div className="e6-pocket p-4 text-center text-xs text-[var(--e6-muted)]">
                      {scanSummary
                        ? BMP_EMPTY_OPPORTUNITIES_MSG
                        : 'Click "Run Scan Now" to screen real NSE/BSE prices, Yahoo technicals, and live corporate catalysts.'}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {activeBearish.slice(0, subsection === 'bearish' ? 6 : 3).map((c) => {
                        const conf = formatConfidenceBadge(c.confidenceTier);
                        const ev = formatEvidenceTier(c);
                        const firstSafeLink = c.sourceLinks.find((l) => isSafeHttpUrl(l.url));
                        return (
                          <div key={`bear_${c.id}`} className="e6-card-rose p-3 space-y-2 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-mono font-bold text-sm text-[var(--e6-ink)]">{c.symbol}</span>
                                  <span className="px-1.5 py-0.5 rounded-[4px] text-[9px] font-mono font-bold e6-well text-[var(--e6-ink)]">
                                    {conf.label}
                                  </span>
                                  <span className={`px-1.5 py-0.5 rounded-[4px] text-[9px] font-mono ${ev.cls}`}>
                                    {ev.label}
                                  </span>
                                  {formatTrendBadge(c.trendState) && (
                                    <span className={`px-1.5 py-0.5 rounded-[4px] text-[9px] font-mono ${formatTrendBadge(c.trendState)?.cls}`}>
                                      {formatTrendBadge(c.trendState)?.label}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-[var(--e6-ink)] font-medium mt-0.5">
                                  {c.setupLabel || formatStatusLabel(c.confirmationStatus)}
                                  {c.rsi14 !== null && c.rsi14 !== undefined ? ` · RSI ${c.rsi14.toFixed(0)}` : ''}
                                  {c.rsVsNiftyPct !== null && c.rsVsNiftyPct !== undefined ? ` · RS ${c.rsVsNiftyPct >= 0 ? '+' : ''}${c.rsVsNiftyPct.toFixed(1)}%` : ''}
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="font-mono font-bold text-sm text-[var(--e6-ink)] tabular-nums">
                                  {c.researchScore}<span className="text-[10px] text-[var(--e6-muted)]">/100</span>
                                </div>
                                <div className="h-1 w-16 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden mt-1 ml-auto">
                                  <div className="h-full rounded-full bg-[var(--si-neg)]" style={{ width: `${c.researchScore}%` }} />
                                </div>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                              <LikelihoodBar
                                plusPct={c.probPlus10Pct}
                                minusPct={c.probMinus10Pct}
                                basis={c.probabilityBasis}
                                horizonSessions={c.horizonSessions ?? horizonSessions}
                                calibrated={c.probabilityMethod === 'ML_CALIBRATED_LOGISTIC'}
                              />
                              <div className="text-right font-mono tabular-nums space-y-0.5">
                                <div className="text-[var(--e6-ink)] font-semibold">
                                  {formatInr(c.currentPrice)}{' '}
                                  <span className={c.currentMovementPct >= 0 ? 'text-[var(--si-pos)]' : 'text-[var(--si-neg)]'}>
                                    {formatExactPct(c.currentMovementPct)}
                                  </span>
                                </div>
                                <div className="text-[10px] text-[var(--e6-muted)]">Range: {c.expectedMoveRange}</div>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1 border-t e6-divider">
                              <div className="text-[11px] text-[var(--e6-muted)] truncate flex items-center gap-1.5 min-w-0">
                                <span className="truncate">{c.keyDriver || c.explanationSummary}</span>
                                {firstSafeLink && (
                                  <a
                                    href={firstSafeLink.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[var(--si-violet)] shrink-0 hover:underline"
                                    aria-label={`Source citation for ${c.symbol}`}
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => setInvestigating(c)}
                                className="e6-key-quiet px-2 py-1 text-[11px] font-medium shrink-0"
                              >
                                Investigate
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Full Ranked Results & Watch Universe Table */}
          <div className="e6-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--e6-ink)]">
                  {subsection === 'bullish'
                    ? 'All Bullish Ranked Candidates'
                    : subsection === 'bearish'
                    ? 'All Bearish Ranked Candidates'
                    : subsection === 'momentum'
                    ? 'Early Momentum Detection (Real EOD 2.5%–10% Zone)'
                    : 'Scan Results & Eligible Liquid Universe'}
                </h3>
                <p className="text-[11px] text-[var(--e6-muted)]">
                  Click any stock to open its full A–I Investigation Panel with the itemized probability &amp; score breakdown.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--e6-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Filter symbol…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="e6-input pl-8 pr-2.5 py-1 text-xs w-36"
                  />
                </div>
                <label className="flex items-center gap-1 text-[11px] text-[var(--e6-muted)] cursor-pointer">
                  <input type="checkbox" checked={hideAlreadyMoved} onChange={(e) => setHideAlreadyMoved(e.target.checked)} className="accent-[var(--si-violet)]" />
                  Hide ≥10%
                </label>
                <label className="flex items-center gap-1 text-[11px] text-[var(--e6-muted)] cursor-pointer">
                  <input type="checkbox" checked={foOnly} onChange={(e) => setFoOnly(e.target.checked)} className="accent-[var(--si-violet)]" />
                  F&amp;O Only
                </label>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as 'score' | 'probPlus' | 'probMinus' | 'move' | 'turnover' | 'symbol')}
                  className="e6-input px-2 py-1 text-[11px] font-mono"
                >
                  <option value="score">Sort: Score</option>
                  <option value="probPlus">Sort: +10% Est.</option>
                  <option value="probMinus">Sort: −10% Est.</option>
                  <option value="move">Sort: Move %</option>
                  <option value="turnover">Sort: Turnover</option>
                  <option value="symbol">Sort: Symbol</option>
                </select>
              </div>
            </div>

            {subsection === 'dashboard' && (
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  ['ranked', 'All Ranked'],
                  ['bullish', `Bullish (${activeBullish.length})`],
                  ['bearish', `Bearish (${activeBearish.length})`],
                  ['momentum', `Early Move (${earlyMomentum.length})`],
                  ['watch', `Watch / Filtered (${watchUniverse.length})`],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTableScope(key)}
                    className={`px-2.5 py-1 rounded-[6px] text-[11px] font-mono font-medium ${
                      tableScope === key ? 'e6-key text-[var(--e6-key-ink)]' : 'e6-key-quiet text-[var(--e6-muted)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            {displayedWatchRows.length === 0 ? (
              <div className="e6-pocket p-6 text-center text-xs text-[var(--e6-muted)]">
                {scanSummary
                  ? 'No rows match the current filter.'
                  : 'Run a scan to populate ranked NSE/BSE setups, heuristic ±10% likelihoods, and Yahoo Finance technicals.'}
              </div>
            ) : (
              <div className="overflow-x-auto thin-scroll">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="e6-table-header text-left">
                      <th className="py-2 px-2">Stock</th>
                      <th className="py-2 px-2">Setup / Dir</th>
                      <th className="py-2 px-2">Score</th>
                      <th className="py-2 px-2">Est. ±10% Likelihood</th>
                      <th className="py-2 px-2">Expected Range</th>
                      <th className="py-2 px-2 text-right">Price / Move</th>
                      <th className="py-2 px-2">Key Driver / Catalyst</th>
                      <th className="py-2 px-2">Evidence</th>
                      <th className="py-2 px-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--e6-muted)]/15">
                    {displayedWatchRows.slice(0, 60).map((c) => {
                      const watched = watchlistSymbols.includes(c.symbol);
                      const ev = formatEvidenceTier(c);
                      const firstSafeLink = c.sourceLinks.find((l) => isSafeHttpUrl(l.url));
                      const isBull = c.predictedDirection === 'UP';
                      const isBear = c.predictedDirection === 'DOWN';
                      return (
                        <tr key={c.id} className="hover:bg-black/5 dark:hover:bg-white/5 align-top">
                          <td className="py-2.5 px-2">
                            <div className="font-mono font-semibold text-[var(--e6-ink)]">{c.symbol}</div>
                            <div className="text-[10px] text-[var(--e6-muted)] max-w-[155px] truncate">{c.companyName}</div>
                            <div className="text-[9px] font-mono text-[var(--e6-muted)]">
                              {c.exchange}{c.isFoEligible ? ' · F&O' : ''} · {formatCr(c.turnoverCr)}
                            </div>
                          </td>
                          <td className="py-2.5 px-2">
                            <div
                              className={`font-mono text-[10px] font-bold ${
                                isBull
                                  ? 'text-[var(--si-pos)]'
                                  : isBear
                                  ? 'text-[var(--si-neg)]'
                                  : 'text-[var(--e6-muted)]'
                              }`}
                            >
                              {isBull ? '▲ Bullish' : isBear ? '▼ Bearish' : '◆ Watch'}
                            </div>
                            <div className="text-[11px] font-medium text-[var(--e6-ink)] max-w-[160px] leading-snug">
                              {c.setupLabel || formatStatusLabel(c.confirmationStatus)}
                            </div>
                            <div className="text-[9px] font-mono text-[var(--e6-muted)] flex flex-wrap gap-1 mt-0.5">
                              {c.trendState && <span>{c.trendState.replace(/_/g, ' ')}</span>}
                              {c.rsi14 !== null && c.rsi14 !== undefined && <span>· RSI {c.rsi14.toFixed(0)}</span>}
                              {c.return5dPct !== null && c.return5dPct !== undefined && (
                                <span>· 5D {c.return5dPct >= 0 ? '+' : ''}{c.return5dPct.toFixed(1)}%</span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 min-w-[76px]">
                            <div className="font-mono font-bold text-[var(--e6-ink)] tabular-nums">
                              {c.researchScore}<span className="text-[10px] text-[var(--e6-muted)]">/100</span>
                            </div>
                            <div className="h-1.5 w-14 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden mt-1">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(4, c.researchScore)}%`,
                                  backgroundColor: isBull
                                    ? 'var(--si-pos)'
                                    : isBear
                                    ? 'var(--si-neg)'
                                    : 'var(--si-violet)',
                                }}
                              />
                            </div>
                          </td>
                          <td className="py-2.5 px-2">
                            <LikelihoodBar
                              plusPct={c.probPlus10Pct}
                              minusPct={c.probMinus10Pct}
                              basis={c.probabilityBasis}
                              horizonSessions={c.horizonSessions ?? horizonSessions}
                            />
                          </td>
                          <td className="py-2.5 px-2 font-mono text-[11px] text-[var(--e6-ink)] whitespace-nowrap">
                            {c.expectedMoveRange}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="text-[var(--e6-ink)] font-semibold">{formatInr(c.currentPrice)}</div>
                            <div className={`text-[11px] font-semibold inline-flex items-center gap-0.5 ${c.currentMovementPct >= 0 ? 'text-[var(--si-pos)]' : 'text-[var(--si-neg)]'}`}>
                              {c.currentMovementPct >= 0 ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                              {formatExactPct(c.currentMovementPct)}
                            </div>
                            <div className="text-[9px] text-[var(--e6-muted)]">
                              vs prev ±10%: {formatExactPct(c.remainingToPlus10Pct)} / {formatExactPct(c.remainingToMinus10Pct)}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 max-w-[230px]">
                            <div className="text-[11px] text-[var(--e6-ink)] leading-snug line-clamp-2">
                              {c.keyDriver || c.eventTitle || c.explanationSummary}
                            </div>
                            {firstSafeLink && (
                              <a
                                href={firstSafeLink.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-[var(--si-violet)] hover:underline"
                              >
                                <ExternalLink className="w-2.5 h-2.5" />
                                {firstSafeLink.title || 'Citation'}
                              </a>
                            )}
                          </td>
                          <td className="py-2.5 px-2 whitespace-nowrap">
                            <span className={`inline-block px-2 py-0.5 rounded-[5px] text-[10px] font-mono ${ev.cls}`}>
                              {ev.label}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onToggleWatchlist(c.symbol)}
                                aria-label={`Toggle ${c.symbol} watchlist`}
                                className="e6-key-quiet p-1"
                              >
                                <Bookmark className="w-3 h-3" fill={watched ? 'currentColor' : 'none'} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setInvestigating(c)}
                                className="e6-key-quiet px-2 py-1 text-[11px] font-medium"
                              >
                                Investigate
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <p className="text-[10px] text-[var(--e6-muted)] pt-2 border-t e6-divider">
              Likelihoods measure a fresh ±10% move from the current close over the selected session horizon using 1Y ATR volatility, multi-EMA trend alignment, exhaustion gates, volume/delivery, and verified disclosures — not yet ML-calibrated on 200+ out-of-sample outcomes.
            </p>
          </div>
        </div>
      )}

      {/* Pre-Market Scanner (11-slot IST Schedule) */}
      {subsection === 'premarket' && (
        <div className="e6-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[var(--e6-ink)] flex items-center gap-2">
                <Clock className="w-4 h-4 text-[var(--si-violet)]" />
                Pre-Market IST Scanning Schedule (11 Slots)
              </h2>
              <p className="text-xs text-[var(--e6-muted)]">
                Browser timers stop when closed. Configure an external cron/Cloud Scheduler calling <code className="font-mono">POST /api/bmp/scheduler/run</code> with <code className="font-mono">X-BMP-Scheduler-Secret</code>.
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-[6px] font-mono text-[11px] e6-well text-[var(--e6-ink)]">
              Cutoff Lock: {settings.preMarketCutoffIst} IST
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {BMP_IST_SCHEDULE.map((slot) => {
              const isNext = slot.timeIst === clock.nextSlot.timeIst;
              return (
                <div
                  key={slot.timeIst}
                  className={`p-3 rounded-[10px] space-y-1 ${isNext ? 'e6-card-indigo' : 'e6-pocket'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[var(--e6-ink)]">{slot.timeIst} IST</span>
                    <span className="text-[10px] font-mono text-[var(--si-violet)]">
                      {isNext ? 'NEXT SLOT' : slot.phase.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="font-medium text-[var(--e6-ink)]">{slot.label}</div>
                  <p className="text-[11px] text-[var(--e6-muted)]">{slot.description}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Corporate Event Radar & Breaking News Intelligence */}
      {(subsection === 'event-radar' || subsection === 'breaking-news') && (
        <div className="e6-card p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[var(--e6-ink)] flex items-center gap-2">
                <Radar className="w-4 h-4 text-[var(--si-violet)]" />
                {subsection === 'breaking-news'
                  ? 'Breaking News Intelligence (Grounded Verification)'
                  : 'Corporate Event Radar (Categories A–I)'}
              </h2>
              <p className="text-xs text-[var(--e6-muted)]">
                Queries Gemini + Google Search on-demand for real NSE/BSE corporate announcements from the last 72 hours. Prioritizes Level 1 official filings and Level 2 publications.
              </p>
            </div>
            <button
              type="button"
              disabled={radarLoading}
              onClick={() => void runRadarScan()}
              className="e6-key px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
            >
              {radarLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radar className="w-3.5 h-3.5" />}
              {radarLoading ? 'Scanning disclosures…' : 'Scan Live Disclosures'}
            </button>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            <select
              value={radarCategory}
              onChange={(e) => setRadarCategory(e.target.value)}
              className="e6-input px-2.5 py-1.5 font-mono"
            >
              <option value="ALL">All Categories (A–I)</option>
              {(Object.keys(EVENT_CATEGORY_LABELS) as BmpEventCategory[]).map((k) => (
                <option key={k} value={k}>{EVENT_CATEGORY_LABELS[k]}</option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Optional focus (e.g. defence orders, pharma USFDA, SEBI)…"
              value={radarFocus}
              onChange={(e) => setRadarFocus(e.target.value)}
              className="e6-input px-3 py-1.5 flex-1 min-w-[220px]"
            />
          </div>

          {radarError && <div className="e6-card-rose p-3 text-xs text-[var(--si-neg)]">{radarError}</div>}

          {radarEvents.length === 0 && !radarLoading ? (
            <div className="e6-pocket p-6 text-center text-xs text-[var(--e6-muted)]">
              Click <strong>Scan Live Disclosures</strong> to search verified NSE/BSE corporate filings and Level 2 financial news. Zero placeholder events are shown.
            </div>
          ) : (
            <div className="space-y-2.5">
              {radarEvents.map((ev) => (
                <div key={ev.id} className="e6-pocket p-3.5 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-bold text-[var(--e6-ink)]">{ev.symbol}</span>
                      <span className="px-1.5 py-0.5 rounded-[4px] e6-well font-mono text-[10px]">
                        {ev.direction}
                      </span>
                      <span className="text-[10px] font-mono text-[var(--si-violet)]">
                        {EVENT_CATEGORY_LABELS[ev.category]}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-[var(--e6-muted)]">
                      {ev.publishedAt} · {ev.verificationStatus}
                    </span>
                  </div>
                  <div className="font-semibold text-[var(--e6-ink)]">{ev.title}</div>
                  <div className="text-[var(--e6-muted)]">{ev.materialityNote}</div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-[var(--e6-muted)]">Source: {ev.sourceName} · Risk: {ev.risks}</span>
                    <button
                      type="button"
                      onClick={() => handleInspectSymbol(ev.symbol)}
                      className="e6-key-quiet px-2 py-1 text-[11px]"
                    >
                      Investigate {ev.symbol}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {radarSources.length > 0 && (
            <div className="e6-well p-2.5 flex flex-wrap gap-2 text-[11px]">
              <span className="font-semibold text-[var(--e6-ink)]">Citations:</span>
              {radarSources.map((s) => (
                <a
                  key={s.url}
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--si-violet)] hover:underline"
                >
                  <ExternalLink className="w-3 h-3" /> {s.title || new URL(s.url).hostname}
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Fundamental Impact Analysis */}
      {subsection === 'fundamentals' && <BmpFundamentalsWorkbench settings={settings} />}

      {/* Upcoming Events Calendar */}
      {subsection === 'calendar' && (
        <div className="e6-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[var(--e6-ink)] flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-[var(--si-violet)]" />
                Upcoming Events Calendar (Seeded Research Schedule)
              </h2>
              <p className="text-xs text-[var(--e6-muted)]">
                Reuses StockIntel AI's scheduled event feed. Always verify confirmed dates directly on NSE/BSE corporate calendars.
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              {(['ALL', 'TODAY', 'TOMORROW', '3D', '7D', '30D'] as const).map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setCalHorizon(h)}
                  className={`px-2 py-1 text-[11px] font-mono rounded-[5px] ${
                    calHorizon === h ? 'e6-key text-[var(--e6-key-ink)]' : 'e6-key-quiet text-[var(--e6-muted)]'
                  }`}
                >
                  {h}
                </button>
              ))}
            </div>
          </div>
          {filteredCalendar.length === 0 ? (
            <div className="e6-pocket p-6 text-center text-xs text-[var(--e6-muted)]">
              No scheduled events within this horizon window.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {filteredCalendar.map((ev) => (
                <div key={ev.id} className="e6-pocket p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-[var(--si-violet)]">{ev.category} · {ev.dateStatus}</span>
                    <span className="font-mono text-[10px] text-[var(--e6-muted)]">{ev.date.slice(0, 10)}</span>
                  </div>
                  <div className="font-semibold text-[var(--e6-ink)]">{ev.title}</div>
                  <div className="text-[11px] text-[var(--e6-muted)]">{ev.expectation}</div>
                  <div className="text-[10px] font-mono text-[var(--e6-muted)] pt-1">
                    Affected: {ev.affectedStocks.join(', ')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* History / Backtest / Missed / Alerts / Health / Settings */}
      {(subsection === 'history' ||
        subsection === 'backtest' ||
        subsection === 'missed' ||
        subsection === 'alerts' ||
        subsection === 'health' ||
        subsection === 'settings') && (
        <BmpAnalyticsPanels
          subsection={subsection}
          settings={settings}
          onChangeSettings={setSettings}
          presets={presets}
          onSavePreset={async (name, st) => {
            const p: BmpScannerPreset = {
              id: `preset_${Date.now()}`,
              name,
              settings: st,
              savedAt: new Date().toISOString(),
            };
            await saveBmpPreset(uid, p);
            setPresets(await loadBmpPresets(uid));
          }}
          onDeletePreset={async (id) => {
            await deleteBmpPreset(uid, id);
            setPresets(await loadBmpPresets(uid));
          }}
          predictions={predictions}
          outcomes={outcomes}
          onSaveOutcome={async (out) => {
            await saveBmpOutcome(uid, out);
            setOutcomes(await loadBmpOutcomes(uid));
          }}
          missedOpportunities={missedOpportunities}
          alerts={alerts}
          onUpdateAlert={async (id, patch) => {
            await updateBmpAlertState(uid, id, patch);
            setAlerts(await loadBmpAlerts(uid));
          }}
          providers={providers}
          importedCounts={importedCounts}
          onRefreshHealth={refreshHealth}
          onInspectSymbol={handleInspectSymbol}
          calibration={calibration}
          onCalibrationUpdated={(next) => {
            setCalibration(next);
            void refreshHealth();
          }}
        />
      )}

      {/* Stock Investigation Slide-Over Panel */}
      <BmpInvestigationPanel
        candidate={investigating}
        settings={settings}
        isWatched={investigating ? watchlistSymbols.includes(investigating.symbol) : false}
        onToggleWatchlist={onToggleWatchlist}
        onSaveImmutablePrediction={async (pred) => {
          await recordImmutablePrediction(uid, pred);
          setPredictions(await loadBmpPredictions(uid));
        }}
        onClose={() => setInvestigating(null)}
      />
    </div>
  );
}
