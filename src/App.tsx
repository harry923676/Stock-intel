import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bookmark,
  CalendarDays,
  Crosshair,
  Layers,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Moon,
  Newspaper,
  Radar,
  Settings,
  SlidersHorizontal,
  Sun,
  TrendingUp,
  X,
} from 'lucide-react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  DEFAULT_ALERT_RULES,
  DEMO_INDICES,
  DEMO_PERFORMANCE_LEDGER,
  DEMO_SECTOR_HEATMAP,
} from './data/demoData';
import { AssistantView } from './components/AssistantView';
import { AuthButton } from './components/AuthButton';
import { BrandLogo } from './components/BrandLogo';
import { useMarketSession } from './hooks/useMarketSession';
import type { MarketSessionResponseMeta } from './lib/marketHours';
import { CalendarView } from './components/CalendarView';
import { DashboardView } from './components/DashboardView';
import { MarketTicker } from './components/MarketTicker';
import { NewsDeskView } from './components/NewsDeskView';
import { OptionChainView } from './components/OptionChainView';
import { PerformanceView } from './components/PerformanceView';
import { ScreenerView } from './components/ScreenerView';
import { SettingsView } from './components/SettingsView';
import { StockAnalysisView } from './components/StockAnalysisView';
import { WatchlistView } from './components/WatchlistView';
import { BigMovePredictorView } from './components/bmp/BigMovePredictorView';
import { PatternScannerView } from './components/PatternScannerView';
import { CatalystAlertsButton, CatalystToastStack } from './components/CatalystAlertsUI';
import {
  CATALYST_ALERT_POLL_MS,
  MAX_ALERT_HISTORY,
  detectNewCatalystAlerts,
  getNotificationPermission,
  loadAlertHistory,
  loadAlertPrefs,
  loadSeenAlertKeys,
  playCatalystChime,
  requestBrowserNotificationPermission,
  saveAlertHistory,
  saveAlertPrefs,
  saveSeenAlertKeys,
  sendBrowserCatalystNotification,
  type BrowserNotificationPermission,
  type CatalystAlertItem,
  type CatalystAlertPrefs,
} from './lib/catalystAlerts';
import {
  buildCatalystHistoryId,
  isEligibleForHistory,
  mergeCatalystHistoryRecords,
  type CatalystHistoryRecord,
} from './lib/catalystHistoryEngine';
import {
  loadCatalystHistoryCloud,
  syncCatalystHistoryToCloud,
  type CloudCatalystHistoryMeta,
} from './lib/catalystHistoryCloudStore';
import { useAuth } from './contexts/AuthContext';
import {
  createWatchlistCloud,
  deleteWatchlistCloud,
  removeStockCloud,
  saveStockCloud,
  syncLocalListsToCloud,
  upsertAlertRuleCloud,
  type CloudWatchlistRecord,
  type SavedListedStockRecord,
  type SavedStockInput,
} from './lib/cloudStore';
import type { SmartApiStatus } from './components/SmartApiCard';
import { db, handleFirestoreError, OperationType } from './lib/firebase';
import { buildSavedStockDocId, sanitizeDocId } from './lib/firestoreValidation';
import { readJsonSafe, tryReadJsonSafe } from './lib/httpJson';
import {
  applyQuotesToEvents,
  buildQuoteSymbolBatches,
  buildResolvedQuoteMap,
  type LiveSmartApiQuoteInput,
  type ResolvedQuote,
} from './lib/quoteResolver';
import type { ScreenerStock } from './lib/screenerEngine';
import type {
  AlertRule,
  MarketBreadthData,
  MarketIndex,
  NavView,
  NewsIntelligenceEvent,
  TimeZoneCode,
  Watchlist,
} from './types/market';

const STORAGE_KEY_WATCHLISTS = 'stockintel_watchlists_v1';
const STORAGE_KEY_ALERTS = 'stockintel_alerts_v1';
const STORAGE_KEY_THEME = 'stockintel_theme_v2';
const STORAGE_KEY_TZ = 'stockintel_tz_v1';

const DEFAULT_WATCHLISTS: Watchlist[] = [
  { id: 'wl-core', name: 'Core Research', symbols: ['HAL', 'HDFCBANK', 'TCS', 'SUNPHARMA'] },
];

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const {
    user,
    authReady,
    authError,
    profileSyncError,
    profileSyncing,
    retryProfileSync,
    clearAuthError,
  } = useAuth();
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY_THEME);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed === 'dark' || parsed === 'light') return parsed;
      }
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
    } catch {
      return 'light';
    }
  });
  const [timeZone, setTimeZone] = useState<TimeZoneCode>(() =>
    loadJson<TimeZoneCode>(STORAGE_KEY_TZ, 'IST')
  );
  const [view, setView] = useState<NavView>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const [rawLiveCatalysts, setRawLiveCatalysts] = useState<NewsIntelligenceEvent[]>([]);
  const [catalystsLoading, setCatalystsLoading] = useState<boolean>(true);
  const [catalystsError, setCatalystsError] = useState<string | null>(null);
  const [catalystsUpdatedAt, setCatalystsUpdatedAt] = useState<string | null>(null);
  const [alertPrefs, setAlertPrefs] = useState<CatalystAlertPrefs>(() => loadAlertPrefs());
  const [alertPermission, setAlertPermission] = useState<BrowserNotificationPermission>(() =>
    getNotificationPermission()
  );
  const [alertHistory, setAlertHistory] = useState<CatalystAlertItem[]>(() => loadAlertHistory());
  const [activeToasts, setActiveToasts] = useState<CatalystAlertItem[]>([]);
  const seenKeysRef = useRef<{ keys: string[]; initialized: boolean }>(loadSeenAlertKeys());
  const alertPrefsRef = useRef<CatalystAlertPrefs>(alertPrefs);
  const catalystsInflightRef = useRef<boolean>(false);
  const [catalystHistory, setCatalystHistory] = useState<CatalystHistoryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [historyVerifying, setHistoryVerifying] = useState<boolean>(false);
  const [historyVerifyMessage, setHistoryVerifyMessage] = useState<string | null>(null);
  const [historyUpdatedAt, setHistoryUpdatedAt] = useState<string | null>(null);
  const [historyCloudSynced, setHistoryCloudSynced] = useState<boolean>(false);
  const recordedHistoryIdsRef = useRef<Set<string>>(new Set());
  const cloudHistoryMapRef = useRef<Map<string, CloudCatalystHistoryMeta>>(new Map());
  const catalystHistoryRef = useRef<CatalystHistoryRecord[]>([]);
  const {
    session: marketSession,
    canRefreshChannel,
    isClosingSynced,
    markClosingSyncDone,
    syncClosingStateFromMeta,
  } = useMarketSession();
  catalystHistoryRef.current = catalystHistory;
  const verifyInflightRef = useRef<boolean>(false);
  const autoVerifiedPassRef = useRef<Set<string>>(new Set());
  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [assistantSymbol, setAssistantSymbol] = useState<string>('');
  const [optionChainSymbol, setOptionChainSymbol] = useState<string>('NIFTY');
  const [newsFilterInit, setNewsFilterInit] = useState<{
    sector?: string;
    direction?: string;
    withheldOnly?: boolean;
    key: number;
  }>({ key: 0 });

  const scrollContentToTop = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const mainEl = mainScrollRef.current;
    if (mainEl && window.innerWidth >= 1024) {
      mainEl.scrollTo({ top: 0, behavior });
    } else {
      window.scrollTo({ top: 0, behavior });
    }
  }, []);

  // Auto-hide mobile drawer on Escape or resize to desktop, and lock background scroll when open
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    const onResize = () => {
      if (window.innerWidth >= 1024) setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [mobileMenuOpen]);

  // Local fallback state (used when signed out and as source for optional 1-click cloud sync)
  const [localWatchlists, setLocalWatchlists] = useState<Watchlist[]>(() =>
    loadJson<Watchlist[]>(STORAGE_KEY_WATCHLISTS, DEFAULT_WATCHLISTS)
  );
  const [localAlertRules, setLocalAlertRules] = useState<AlertRule[]>(() =>
    loadJson<AlertRule[]>(STORAGE_KEY_ALERTS, DEFAULT_ALERT_RULES)
  );

  // Cloud state synced from Firestore when signed in
  const [cloudWatchlists, setCloudWatchlists] = useState<CloudWatchlistRecord[]>([]);
  const [cloudSavedStocks, setCloudSavedStocks] = useState<SavedListedStockRecord[]>([]);
  const [cloudAlertRules, setCloudAlertRules] = useState<AlertRule[]>([]);
  const [cloudLoadedFlags, setCloudLoadedFlags] = useState({
    watchlists: false,
    stocks: false,
  });
  const [syncingLocal, setSyncingLocal] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Angel One SmartAPI 24h TOTP session state & live indices
  const [smartApiStatus, setSmartApiStatus] = useState<SmartApiStatus | null>(null);
  const [smartApiLoading, setSmartApiLoading] = useState(false);
  const [liveIndices, setLiveIndices] = useState<MarketIndex[] | null>(null);
  const [marketIndices, setMarketIndices] = useState<MarketIndex[] | null>(null);

  // Unified stock CMP feed (SmartAPI live -> Real Market delayed -> NSE/BSE EOD close)
  const [eodQuotes, setEodQuotes] = useState<Record<string, ScreenerStock>>({});
  const [marketStockQuotes, setMarketStockQuotes] = useState<Record<string, LiveSmartApiQuoteInput>>({});
  const [liveStockQuotes, setLiveStockQuotes] = useState<Record<string, LiveSmartApiQuoteInput>>({});
  const [marketBreadth, setMarketBreadth] = useState<MarketBreadthData | null>(null);
  const [quoteTradeDate, setQuoteTradeDate] = useState<string | null>(null);
  const [quotesLoading, setQuotesLoading] = useState(false);

  const refreshSmartApiStatus = useCallback(async () => {
    if (!user) {
      setSmartApiStatus(null);
      setLiveIndices(null);
      return;
    }
    setSmartApiLoading(true);
    try {
      const token = await user.getIdToken();
      const resp = await fetch('/api/smartapi/status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return;
      const data = await tryReadJsonSafe<SmartApiStatus>(resp);
      if (!data) return;
      setSmartApiStatus(data);
      if (!data.connected) setLiveIndices(null);
    } catch {
      // Keep prior status on transient error
    } finally {
      setSmartApiLoading(false);
    }
  }, [user]);

  const fetchMarketIndices = useCallback(async () => {
    try {
      const resp = await fetch('/api/market/indices');
      if (!resp.ok) return;
      const data = await tryReadJsonSafe<{
        indices?: MarketIndex[];
        marketSession?: MarketSessionResponseMeta;
      }>(resp);
      if (data?.indices && data.indices.length > 0) {
        setMarketIndices(data.indices);
      }
      if (data?.marketSession) {
        syncClosingStateFromMeta('indices', data.marketSession);
      } else if (!marketSession.isMarketHours) {
        markClosingSyncDone('indices', marketSession.lastTradingDateIso);
      }
    } catch {
      // Retain prior real indices on transient network blip
    }
  }, [marketSession.isMarketHours, marketSession.lastTradingDateIso, markClosingSyncDone, syncClosingStateFromMeta]);

  const fetchMarketBreadth = useCallback(async () => {
    try {
      const resp = await fetch('/api/screener/status');
      if (!resp.ok) return;
      const data = await tryReadJsonSafe<{ breadth?: MarketBreadthData }>(resp);
      if (data?.breadth && data.breadth.total > 0) {
        setMarketBreadth(data.breadth);
      }
    } catch {
      // Retain last breadth on transient failure
    }
  }, []);

  const fetchLiveIndices = useCallback(async () => {
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const resp = await fetch('/api/smartapi/indices', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (resp.status === 401) {
        await refreshSmartApiStatus();
        return;
      }
      if (!resp.ok) return;
      const data = await tryReadJsonSafe<{
        indices?: MarketIndex[];
        marketSession?: MarketSessionResponseMeta;
      }>(resp);
      if (data?.indices && data.indices.length > 0) {
        setLiveIndices(data.indices);
      }
      if (data?.marketSession) {
        syncClosingStateFromMeta('live-indices', data.marketSession);
      } else if (!marketSession.isMarketHours) {
        markClosingSyncDone('live-indices', marketSession.lastTradingDateIso);
      }
    } catch {
      // Retain last indices on transient network blip
    }
  }, [user, refreshSmartApiStatus, marketSession.isMarketHours, marketSession.lastTradingDateIso, markClosingSyncDone, syncClosingStateFromMeta]);

  useEffect(() => {
    if (!authReady) return;
    void refreshSmartApiStatus();
  }, [authReady, refreshSmartApiStatus]);

  // Market indices: poll every 5s strictly during 09:00–15:30 IST (trading days); 1x closing sync after close
  useEffect(() => {
    if (!canRefreshChannel('indices')) return;
    let active = true;
    let inFlight = false;
    const run = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        await fetchMarketIndices();
      } finally {
        if (active) inFlight = false;
      }
    };
    void run();
    if (!marketSession.isMarketHours) {
      return () => {
        active = false;
      };
    }
    const tick = () => {
      if (document.visibilityState === 'visible') {
        void run();
      }
    };
    const timer = window.setInterval(tick, 5_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [fetchMarketIndices, marketSession.isMarketHours, marketSession.lastTradingDateIso, canRefreshChannel]);

  // Official NSE/BSE market breadth from universe cache
  useEffect(() => {
    void fetchMarketBreadth();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchMarketBreadth();
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [fetchMarketBreadth]);

  useEffect(() => {
    if (!user || !smartApiStatus?.connected) return;
    if (!canRefreshChannel('live-indices')) return;
    let active = true;
    let inFlight = false;
    const run = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        await fetchLiveIndices();
      } finally {
        if (active) inFlight = false;
      }
    };
    void run();
    if (!marketSession.isMarketHours) {
      return () => {
        active = false;
      };
    }
    const tick = () => {
      if (document.visibilityState === 'visible') {
        void run();
      }
    };
    const timer = window.setInterval(tick, 5_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [user, smartApiStatus?.connected, fetchLiveIndices, marketSession.isMarketHours, marketSession.lastTradingDateIso, canRefreshChannel]);

  // Sync Tailwind v4 .dark class on <html> and theme-color meta
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#0D0A12' : '#E3D2F8');
    }
    try {
      window.localStorage.setItem(STORAGE_KEY_THEME, JSON.stringify(theme));
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_TZ, JSON.stringify(timeZone));
    } catch {
      // Ignore
    }
  }, [timeZone]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_WATCHLISTS, JSON.stringify(localWatchlists));
    } catch {
      // Ignore
    }
  }, [localWatchlists]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_ALERTS, JSON.stringify(localAlertRules));
    } catch {
      // Ignore
    }
  }, [localAlertRules]);

  // Bounded Firestore onSnapshot listeners gated on authReady && user?.uid
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setCloudWatchlists([]);
      setCloudSavedStocks([]);
      setCloudAlertRules([]);
      setCloudLoadedFlags({ watchlists: false, stocks: false });
      return;
    }

    const uid = user.uid;
    const wlPath = `users/${uid}/watchlists`;
    const stockPath = `users/${uid}/savedStocks`;
    const alertPath = `users/${uid}/alertRules`;

    const wlQuery = query(
      collection(db, 'users', uid, 'watchlists'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const unsubWl = onSnapshot(
      wlQuery,
      (snap) => {
        const rows: CloudWatchlistRecord[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId ?? uid),
            name: String(data.name ?? 'Untitled'),
          };
        });
        setCloudWatchlists(rows);
        setCloudLoadedFlags((f) => ({ ...f, watchlists: true }));
      },
      (err) => {
        setSyncError('Could not load your cloud watchlists.');
        handleFirestoreError(err, OperationType.LIST, wlPath);
      }
    );

    const stockQuery = query(
      collection(db, 'users', uid, 'savedStocks'),
      where('ownerId', '==', uid),
      limit(300)
    );
    const unsubStocks = onSnapshot(
      stockQuery,
      (snap) => {
        const rows: SavedListedStockRecord[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId ?? uid),
            watchlistId: String(data.watchlistId ?? ''),
            symbol: String(data.symbol ?? ''),
            companyName: String(data.companyName ?? data.symbol ?? ''),
            exchanges:
              data.exchanges === 'NSE' || data.exchanges === 'BSE' || data.exchanges === 'NSE+BSE'
                ? data.exchanges
                : 'NSE',
            bseCode: typeof data.bseCode === 'string' ? data.bseCode : undefined,
            isin: typeof data.isin === 'string' ? data.isin : undefined,
            segment:
              data.segment === 'MAINBOARD' || data.segment === 'SME' || data.segment === 'OTHER'
                ? data.segment
                : 'MAINBOARD',
            lastClose: Number(data.lastClose ?? 0),
            lastChangePct: Number(data.lastChangePct ?? 0),
            tradeDate: String(data.tradeDate ?? ''),
          };
        });
        setCloudSavedStocks(rows);
        setCloudLoadedFlags((f) => ({ ...f, stocks: true }));
      },
      (err) => {
        setSyncError('Could not load your saved listed stocks.');
        handleFirestoreError(err, OperationType.LIST, stockPath);
      }
    );

    const alertQuery = query(
      collection(db, 'users', uid, 'alertRules'),
      where('ownerId', '==', uid),
      limit(30)
    );
    const unsubAlerts = onSnapshot(
      alertQuery,
      (snap) => {
        const rows: AlertRule[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            label: String(data.label ?? ''),
            enabled: Boolean(data.enabled),
            minImpactPct: Number(data.minImpactPct ?? 0),
            minConfidence: data.minConfidence as AlertRule['minConfidence'],
            channel: data.channel as AlertRule['channel'],
            frequency: data.frequency as AlertRule['frequency'],
          };
        });
        setCloudAlertRules(rows);
      },
      (err) => {
        setSyncError('Could not load your alert preferences.');
        handleFirestoreError(err, OperationType.LIST, alertPath);
      }
    );

    return () => {
      unsubWl();
      unsubStocks();
      unsubAlerts();
    };
  }, [authReady, user]);

  // Derived active watchlists & alert rules (Cloud when signed in, localStorage when signed out)
  const watchlists = useMemo<Watchlist[]>(() => {
    if (!user) return localWatchlists;
    return cloudWatchlists.map((wl) => ({
      id: wl.id,
      name: wl.name,
      symbols: cloudSavedStocks
        .filter((s) => s.watchlistId === wl.id)
        .map((s) => s.symbol)
        .sort(),
    }));
  }, [user, localWatchlists, cloudWatchlists, cloudSavedStocks]);

  const savedStocksMeta = useMemo<Record<string, SavedListedStockRecord>>(() => {
    const map: Record<string, SavedListedStockRecord> = {};
    for (const s of cloudSavedStocks) {
      const upper = s.symbol.toUpperCase();
      map[`${s.watchlistId}::${upper}`] = s;
      if (!map[upper]) map[upper] = s;
    }
    return map;
  }, [cloudSavedStocks]);

  const alertRules = useMemo<AlertRule[]>(() => {
    if (!user || cloudAlertRules.length === 0) return localAlertRules;
    const cloudById = new Map(cloudAlertRules.map((r) => [r.id, r]));
    return localAlertRules.map((def) => cloudById.get(sanitizeDocId(def.id, 'rule')) ?? def);
  }, [user, localAlertRules, cloudAlertRules]);

  const existingCloudWatchlistIds = useMemo(
    () => new Set(cloudWatchlists.map((w) => w.id)),
    [cloudWatchlists]
  );

  const existingCloudStockIds = useMemo(
    () => new Set(cloudSavedStocks.map((s) => s.id)),
    [cloudSavedStocks]
  );

  const hasLocalListsToSync = useMemo(() => {
    if (!user || !cloudLoadedFlags.watchlists || !cloudLoadedFlags.stocks) return false;
    for (const wl of localWatchlists) {
      const wlId = sanitizeDocId(wl.id, 'wl');
      if (!existingCloudWatchlistIds.has(wlId)) return true;
      for (const sym of wl.symbols) {
        const stockId = buildSavedStockDocId(wlId, sym.toUpperCase());
        if (!existingCloudStockIds.has(stockId)) return true;
      }
    }
    return false;
  }, [
    user,
    cloudLoadedFlags,
    localWatchlists,
    existingCloudWatchlistIds,
    existingCloudStockIds,
  ]);

  const allWatchlistSymbols = useMemo(
    () => Array.from(new Set(watchlists.flatMap((w) => w.symbols))),
    [watchlists]
  );

  useEffect(() => {
    alertPrefsRef.current = alertPrefs;
    saveAlertPrefs(alertPrefs);
  }, [alertPrefs]);

  const dispatchCatalystAlerts = useCallback(
    (items: CatalystAlertItem[]) => {
      if (items.length === 0) return;
      setAlertHistory((prev) => {
        const next = [...items, ...prev].slice(0, MAX_ALERT_HISTORY);
        saveAlertHistory(next);
        return next;
      });
      setActiveToasts((prev) => [...items, ...prev].slice(0, 6));
      if (alertPrefsRef.current.soundEnabled) {
        playCatalystChime();
      }
      // Show browser popups for up to 2 newest items at once to avoid desktop spam
      for (const item of items.slice(0, 2)) {
        sendBrowserCatalystNotification(item, (clicked) => {
          if (!clicked.isTest && clicked.eventId) {
            setSelectedEventId(clicked.eventId);
            setView('analysis');
          }
        });
      }
    },
    []
  );

  const fetchLiveCatalysts = useCallback(
    async (forceRefresh = false, silent = false) => {
      if (catalystsInflightRef.current) return;
      catalystsInflightRef.current = true;
      if (!silent) {
        setCatalystsLoading(true);
        setCatalystsError(null);
      }
      try {
        const resp = await fetch(`/api/news/live-catalysts${forceRefresh ? '?refresh=1' : ''}`);
        const json = await readJsonSafe<{
          events?: NewsIntelligenceEvent[];
          updatedAt?: string;
          error?: string;
        }>(resp);
        if (!resp.ok) {
          throw new Error(json.error || `HTTP ${resp.status}`);
        }
        const list = Array.isArray(json.events) ? json.events : [];
        setRawLiveCatalysts(list);
        if (json.updatedAt) setCatalystsUpdatedAt(json.updatedAt);
        setSelectedEventId((prev) =>
          prev && list.some((e) => e.id === prev) ? prev : list[0]?.id ?? ''
        );
        if (list.length === 0 && !silent) {
          setCatalystsError(
            'No verified live catalysts returned right now. Try refreshing in a moment.'
          );
        }

        if (list.length > 0 && alertPrefsRef.current.autoScanEnabled) {
          const isBaselineInit = !seenKeysRef.current.initialized;
          const result = detectNewCatalystAlerts(
            list,
            seenKeysRef.current.keys,
            isBaselineInit
          );
          seenKeysRef.current = {
            keys: result.updatedSeenKeys,
            initialized: result.initialized,
          };
          saveSeenAlertKeys(result.updatedSeenKeys);
          if (result.newAlerts.length > 0) {
            dispatchCatalystAlerts(result.newAlerts);
          }
        }
      } catch (err) {
        if (!silent) {
          setCatalystsError(err instanceof Error ? err.message : 'Unable to load live catalysts.');
        }
      } finally {
        catalystsInflightRef.current = false;
        if (!silent) {
          setCatalystsLoading(false);
        }
      }
    },
    [dispatchCatalystAlerts]
  );

  useEffect(() => {
    void fetchLiveCatalysts(false, false);
  }, [fetchLiveCatalysts]);

  // Automatic 5-minute background catalyst scan across all NSE/BSE stocks
  useEffect(() => {
    if (!alertPrefs.autoScanEnabled) return;
    const id = window.setInterval(() => {
      void fetchLiveCatalysts(false, true);
    }, CATALYST_ALERT_POLL_MS);
    return () => window.clearInterval(id);
  }, [alertPrefs.autoScanEnabled, fetchLiveCatalysts]);

  const handleUpdateAlertPrefs = useCallback((patch: Partial<CatalystAlertPrefs>) => {
    setAlertPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleRequestAlertPermission = useCallback(async () => {
    const next = await requestBrowserNotificationPermission();
    setAlertPermission(next);
  }, []);

  const handleTestCatalystAlert = useCallback(() => {
    const sample = rawLiveCatalysts[0];
    const nowIso = new Date().toISOString();
    const testItem: CatalystAlertItem = {
      key: `test-alert-${Date.now()}`,
      eventId: sample?.id ?? '',
      symbol: sample?.symbol ?? 'INFY',
      companyName: sample?.companyName ?? 'Infosys Limited',
      headline:
        sample?.headline ?? 'Sample alert: Officially confirmed NSE filing detected.',
      verificationStatus: sample?.verificationStatus ?? 'Officially confirmed',
      impactDirection: sample?.impactDirection ?? 'Positive',
      publishedAt: sample?.publishedAt ?? nowIso,
      detectedAt: nowIso,
      read: false,
      isTest: true,
    };
    dispatchCatalystAlerts([testItem]);
  }, [dispatchCatalystAlerts, rawLiveCatalysts]);

  const handleMarkAllAlertsRead = useCallback(() => {
    setAlertHistory((prev) => {
      const next = prev.map((a) => ({ ...a, read: true }));
      saveAlertHistory(next);
      return next;
    });
  }, []);

  const handleClearAlertHistory = useCallback(() => {
    setAlertHistory([]);
    saveAlertHistory([]);
  }, []);

  const handleDismissToast = useCallback((key: string) => {
    setActiveToasts((prev) => prev.filter((t) => t.key !== key));
  }, []);

  const handleOpenToastEvent = useCallback((item: CatalystAlertItem) => {
    setActiveToasts((prev) => prev.filter((t) => t.key !== item.key));
    setAlertHistory((prev) => {
      const next = prev.map((a) => (a.key === item.key ? { ...a, read: true } : a));
      saveAlertHistory(next);
      return next;
    });
    if (!item.isTest && item.eventId) {
      setSelectedEventId(item.eventId);
      setView('analysis');
    }
  }, []);

  const allTrackedSymbolsKey = useMemo(() => {
    const syms = new Set<string>();
    for (const ev of rawLiveCatalysts) {
      syms.add(ev.symbol.toUpperCase());
      for (const peer of ev.peers) {
        if (peer.symbol) syms.add(peer.symbol.toUpperCase());
      }
    }
    for (const sec of DEMO_SECTOR_HEATMAP) {
      if (sec.leadingStock) syms.add(sec.leadingStock.toUpperCase());
    }
    for (const s of allWatchlistSymbols) syms.add(s.toUpperCase());
    return Array.from(syms).sort().join(',');
  }, [rawLiveCatalysts, allWatchlistSymbols]);

  const fetchEodQuotes = useCallback(async () => {
    const syms = allTrackedSymbolsKey ? allTrackedSymbolsKey.split(',').filter(Boolean) : [];
    if (syms.length === 0) return;
    const batches = buildQuoteSymbolBatches(syms, 50);
    setQuotesLoading(true);
    try {
      const merged: Record<string, ScreenerStock> = {};
      let latestDate: string | null = null;
      await Promise.all(
        batches.map(async (batch) => {
          const resp = await fetch('/api/screener/quotes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ symbols: batch }),
          });
          if (!resp.ok) return;
          const payload = await tryReadJsonSafe<{
            quotes?: Record<string, ScreenerStock>;
            nseDate?: string | null;
            bseDate?: string | null;
          }>(resp);
          if (!payload) return;
          if (payload.quotes) {
            for (const [key, val] of Object.entries(payload.quotes)) {
              merged[key.toUpperCase()] = val;
            }
          }
          const d = payload.nseDate || payload.bseDate || null;
          if (d && (!latestDate || d > latestDate)) latestDate = d;
        })
      );
      if (Object.keys(merged).length > 0) {
        setEodQuotes((prev) => ({ ...prev, ...merged }));
      }
      if (latestDate) setQuoteTradeDate(latestDate);
    } catch {
      // Keep prior exchange quotes on transient network error
    } finally {
      setQuotesLoading(false);
    }
  }, [allTrackedSymbolsKey]);

  const fetchMarketStockQuotes = useCallback(async () => {
    const syms = allTrackedSymbolsKey ? allTrackedSymbolsKey.split(',').filter(Boolean) : [];
    if (syms.length === 0) return;
    const batches = buildQuoteSymbolBatches(syms, 30);
    try {
      const merged: Record<string, LiveSmartApiQuoteInput> = {};
      await Promise.all(
        batches.map(async (batch) => {
          const resp = await fetch('/api/market/quotes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ symbols: batch }),
          });
          if (!resp.ok) return;
          const json = await tryReadJsonSafe<{
            quotes?: Record<string, LiveSmartApiQuoteInput>;
            marketSession?: MarketSessionResponseMeta;
          }>(resp);
          if (json?.quotes) {
            for (const [key, val] of Object.entries(json.quotes)) {
              merged[key.toUpperCase()] = val;
            }
          }
          if (json?.marketSession) {
            syncClosingStateFromMeta('market-quotes', json.marketSession);
          }
        })
      );
      if (Object.keys(merged).length > 0) {
        setMarketStockQuotes((prev) => ({ ...prev, ...merged }));
      }
      if (!marketSession.isMarketHours) {
        markClosingSyncDone('market-quotes', marketSession.lastTradingDateIso);
      }
    } catch {
      // Retain prior real delayed quotes on transient network error
    }
  }, [allTrackedSymbolsKey, marketSession.isMarketHours, marketSession.lastTradingDateIso, markClosingSyncDone, syncClosingStateFromMeta]);

  const fetchLiveStockQuotes = useCallback(async () => {
    if (!user || !smartApiStatus?.connected) return;
    const syms = allTrackedSymbolsKey ? allTrackedSymbolsKey.split(',').filter(Boolean) : [];
    if (syms.length === 0) return;
    const batches = buildQuoteSymbolBatches(syms, 50);
    try {
      const token = await user.getIdToken();
      const merged: Record<string, LiveSmartApiQuoteInput> = {};
      await Promise.all(
        batches.map(async (batch) => {
          const resp = await fetch('/api/smartapi/quotes', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ symbols: batch }),
          });
          if (!resp.ok) return;
          const json = await tryReadJsonSafe<{
            quotes?: Record<string, LiveSmartApiQuoteInput>;
            marketSession?: MarketSessionResponseMeta;
          }>(resp);
          if (json?.quotes) {
            for (const [key, val] of Object.entries(json.quotes)) {
              merged[key.toUpperCase()] = val;
            }
          }
          if (json?.marketSession) {
            syncClosingStateFromMeta('live-quotes', json.marketSession);
          }
        })
      );
      if (Object.keys(merged).length > 0) {
        setLiveStockQuotes((prev) => ({ ...prev, ...merged }));
      }
      if (!marketSession.isMarketHours) {
        markClosingSyncDone('live-quotes', marketSession.lastTradingDateIso);
      }
    } catch {
      // Retain last live ticks on transient failure
    }
  }, [user, smartApiStatus?.connected, allTrackedSymbolsKey, marketSession.isMarketHours, marketSession.lastTradingDateIso, markClosingSyncDone, syncClosingStateFromMeta]);

  const refreshAllQuotes = useCallback(async () => {
    if (
      !marketSession.isMarketHours &&
      isClosingSynced('indices') &&
      isClosingSynced('market-quotes')
    ) {
      setSyncNotice(
        `${marketSession.statusLabel} · Closing CMP locked for ${marketSession.lastTradingDateIso}. Next open ${marketSession.nextOpenLabel}.`
      );
      return;
    }
    await Promise.all([
      fetchEodQuotes(),
      canRefreshChannel('market-quotes') ? fetchMarketStockQuotes() : Promise.resolve(),
      canRefreshChannel('indices') ? fetchMarketIndices() : Promise.resolve(),
      fetchMarketBreadth(),
      user && smartApiStatus?.connected
        ? Promise.all([
            canRefreshChannel('live-quotes') ? fetchLiveStockQuotes() : Promise.resolve(),
            canRefreshChannel('live-indices') ? fetchLiveIndices() : Promise.resolve(),
          ])
        : Promise.resolve(),
    ]);
  }, [
    marketSession,
    isClosingSynced,
    canRefreshChannel,
    fetchEodQuotes,
    fetchMarketStockQuotes,
    fetchMarketIndices,
    fetchMarketBreadth,
    fetchLiveStockQuotes,
    fetchLiveIndices,
    user,
    smartApiStatus?.connected,
  ]);

  useEffect(() => {
    void fetchEodQuotes();
  }, [fetchEodQuotes]);

  // Market stock quotes: poll every 5s strictly during 09:00–15:30 IST (trading days); 1x closing sync after close
  useEffect(() => {
    if (!canRefreshChannel('market-quotes')) return;
    let active = true;
    let inFlight = false;
    const run = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        await fetchMarketStockQuotes();
      } finally {
        if (active) inFlight = false;
      }
    };
    void run();
    if (!marketSession.isMarketHours) {
      return () => {
        active = false;
      };
    }
    const tick = () => {
      if (document.visibilityState === 'visible') {
        void run();
      }
    };
    const timer = window.setInterval(tick, 5_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [fetchMarketStockQuotes, marketSession.isMarketHours, marketSession.lastTradingDateIso, canRefreshChannel]);

  useEffect(() => {
    if (!user || !smartApiStatus?.connected) {
      setLiveStockQuotes({});
      return;
    }
    if (!canRefreshChannel('live-quotes')) return;
    let active = true;
    let inFlight = false;
    const run = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        await fetchLiveStockQuotes();
      } finally {
        if (active) inFlight = false;
      }
    };
    void run();
    if (!marketSession.isMarketHours) {
      return () => {
        active = false;
      };
    }
    const tick = () => {
      if (document.visibilityState === 'visible') {
        void run();
      }
    };
    const timer = window.setInterval(tick, 5_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [user, smartApiStatus?.connected, fetchLiveStockQuotes, marketSession.isMarketHours, marketSession.lastTradingDateIso, canRefreshChannel]);

  const displayedIndices = useMemo<MarketIndex[]>(() => {
    const base = marketIndices && marketIndices.length > 0 ? marketIndices : DEMO_INDICES;
    if (!liveIndices || liveIndices.length === 0) return base;
    const liveMap = new Map(liveIndices.map((idx) => [idx.symbol.toUpperCase(), idx]));
    return base.map((slot) => liveMap.get(slot.symbol.toUpperCase()) ?? slot);
  }, [marketIndices, liveIndices]);

  const resolvedQuotes = useMemo<Record<string, ResolvedQuote>>(() => {
    const syms = allTrackedSymbolsKey ? allTrackedSymbolsKey.split(',').filter(Boolean) : [];
    return buildResolvedQuoteMap({
      requestedSymbols: syms,
      liveQuotes: liveStockQuotes,
      marketQuotes: marketStockQuotes,
      eodQuotes,
    });
  }, [allTrackedSymbolsKey, liveStockQuotes, marketStockQuotes, eodQuotes]);

  const liveEvents = useMemo(
    () => applyQuotesToEvents(rawLiveCatalysts, resolvedQuotes),
    [rawLiveCatalysts, resolvedQuotes]
  );

  const handleVerifyCatalystOutcomes = useCallback(async (opts?: { silent?: boolean }) => {
    if (verifyInflightRef.current) return;
    verifyInflightRef.current = true;
    setHistoryVerifying(true);
    if (!opts?.silent) setHistoryVerifyMessage(null);
    try {
      const resp = await fetch('/api/news/history/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          records: catalystHistoryRef.current,
          forceRecheck: !opts?.silent,
        }),
      });
      const json = await readJsonSafe<{
        checked?: number;
        newlyEvaluated?: number;
        upgradedCount?: number;
        records?: CatalystHistoryRecord[];
        updatedAt?: string;
        error?: string;
      }>(resp);
      if (!resp.ok) throw new Error(json.error || `HTTP ${resp.status}`);
      if (Array.isArray(json.records)) {
        setCatalystHistory((prev) => mergeCatalystHistoryRecords(prev, json.records!));
        for (const r of json.records) recordedHistoryIdsRef.current.add(r.id);
      }
      if (json.updatedAt) setHistoryUpdatedAt(json.updatedAt);
      const upgradeNote =
        (json.upgradedCount ?? 0) > 0
          ? ` · ${json.upgradedCount} pending call(s) upgraded to 5–28d severity window`
          : '';
      if (!opts?.silent || (json.newlyEvaluated ?? 0) > 0) {
        setHistoryVerifyMessage(
          `Checked ${json.checked ?? 0} pending call(s) against daily NSE/BSE high/low candles · ${json.newlyEvaluated ?? 0} newly finalized${upgradeNote}.`
        );
      }
    } catch (err) {
      if (!opts?.silent) {
        setHistoryVerifyMessage(
          err instanceof Error ? err.message : 'Unable to verify outcomes right now.'
        );
      }
    } finally {
      verifyInflightRef.current = false;
      setHistoryVerifying(false);
    }
  }, []);

  // Load persisted server catalyst history on startup
  const loadCatalystHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const resp = await fetch('/api/news/history');
      if (!resp.ok) return;
      const json = await tryReadJsonSafe<{
        records?: CatalystHistoryRecord[];
        updatedAt?: string;
      }>(resp);
      if (!json) return;
      if (Array.isArray(json.records)) {
        setCatalystHistory((prev) => mergeCatalystHistoryRecords(prev, json.records!));
        for (const r of json.records) recordedHistoryIdsRef.current.add(r.id);
      }
      if (json.updatedAt) setHistoryUpdatedAt(json.updatedAt);
    } catch {
      // Retain prior history on transient failure
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalystHistory();
  }, [loadCatalystHistory]);

  // Load existing Firestore cloud map when user signs in and merge records preferring Evaluated/Target Hit
  useEffect(() => {
    if (!user) {
      cloudHistoryMapRef.current = new Map();
      setHistoryCloudSynced(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const cloudItems = await loadCatalystHistoryCloud(user.uid);
        if (cancelled) return;
        const map = new Map<string, CloudCatalystHistoryMeta>();
        for (const item of cloudItems) {
          map.set(item.id, {
            status: item.status,
            outcome: item.outcome,
            lastCheckedAt: item.lastCheckedAt,
            sessionsObserved: item.sessionsObserved,
            peakHigh: item.peakHigh,
            peakLow: item.peakLow,
          });
          recordedHistoryIdsRef.current.add(item.id);
        }
        cloudHistoryMapRef.current = map;
        if (cloudItems.length > 0) {
          setCatalystHistory((prev) => mergeCatalystHistoryRecords(prev, cloudItems));
        }
        setHistoryCloudSynced(true);
      } catch {
        setHistoryCloudSynced(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Auto-verify pending catalyst history once after history / cloud loads (and when opening Accuracy view)
  useEffect(() => {
    if (historyLoading || catalystHistory.length === 0) return;
    const hasPending = catalystHistory.some((r) => r.status === 'Pending');
    if (!hasPending) return;
    const passKey = `${user?.uid ?? 'anon'}:${historyCloudSynced ? 'cloud' : 'server'}:${view === 'performance' ? 'perf' : 'bg'}`;
    if (autoVerifiedPassRef.current.has(passKey)) return;
    autoVerifiedPassRef.current.add(passKey);
    void handleVerifyCatalystOutcomes({ silent: true });
  }, [catalystHistory, historyLoading, user?.uid, historyCloudSynced, view, handleVerifyCatalystOutcomes]);

  // Auto-record newly Price-Confirmed directional catalysts to immutable server disk ledger
  useEffect(() => {
    const eligible = liveEvents.filter((ev) => {
      if (!isEligibleForHistory(ev)) return false;
      const id = buildCatalystHistoryId(ev.symbol, ev.publishedAt, ev.headline);
      return !recordedHistoryIdsRef.current.has(id);
    });
    if (eligible.length === 0) return;

    for (const ev of eligible) {
      recordedHistoryIdsRef.current.add(
        buildCatalystHistoryId(ev.symbol, ev.publishedAt, ev.headline)
      );
    }

    void (async () => {
      try {
        const resp = await fetch('/api/news/history/record', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ events: eligible }),
        });
        if (!resp.ok) return;
        const json = await tryReadJsonSafe<{
          records?: CatalystHistoryRecord[];
          updatedAt?: string;
        }>(resp);
        if (!json) return;
        if (Array.isArray(json.records)) {
          setCatalystHistory((prev) => mergeCatalystHistoryRecords(prev, json.records!));
        }
        if (json.updatedAt) setHistoryUpdatedAt(json.updatedAt);
      } catch {
        // Retry next live cycle if transient failure occurs
        for (const ev of eligible) {
          recordedHistoryIdsRef.current.delete(
            buildCatalystHistoryId(ev.symbol, ev.publishedAt, ev.headline)
          );
        }
      }
    })();
  }, [liveEvents]);

  // Mirror newly captured or newly evaluated catalyst history records to signed-in user's Firestore
  useEffect(() => {
    if (!user || !historyCloudSynced || catalystHistory.length === 0) return;
    const timer = window.setTimeout(() => {
      void syncCatalystHistoryToCloud(user.uid, catalystHistory, cloudHistoryMapRef.current).catch(
        () => {
          setHistoryCloudSynced(false);
        }
      );
    }, 800);
    return () => window.clearTimeout(timer);
  }, [user, historyCloudSynced, catalystHistory]);

  const totalSavedStocksCount = useMemo(
    () => watchlists.reduce((acc, w) => acc + w.symbols.length, 0),
    [watchlists]
  );

  const selectedEvent = useMemo(
    () => liveEvents.find((e) => e.id === selectedEventId) ?? liveEvents[0] ?? null,
    [liveEvents, selectedEventId]
  );

  const buildStockFallbackMeta = useCallback(
    (symbol: string, provided?: SavedStockInput): SavedStockInput => {
      const upper = symbol.trim().toUpperCase();
      const q = resolvedQuotes[upper];
      if (provided) {
        return {
          ...provided,
          symbol: provided.symbol.toUpperCase(),
          ...(q && q.source !== 'none' && q.price > 0
            ? {
                lastClose: q.price,
                lastChangePct: q.changePct,
                tradeDate: q.tradeDate || provided.tradeDate,
              }
            : {}),
        };
      }
      const ev = liveEvents.find((e) => e.symbol.toUpperCase() === upper);
      if (q && q.source !== 'none' && q.price > 0) {
        return {
          symbol: upper,
          companyName: q.companyName || ev?.companyName || upper,
          exchanges: (q.exchange as SavedStockInput['exchanges']) || 'NSE+BSE',
          bseCode: q.bseCode || ev?.bseCode,
          isin: q.isin,
          segment: 'MAINBOARD',
          lastClose: q.price,
          lastChangePct: q.changePct,
          tradeDate: q.tradeDate || '',
        };
      }
      if (ev) {
        return {
          symbol: ev.symbol,
          companyName: ev.companyName,
          exchanges: 'NSE+BSE',
          bseCode: ev.bseCode,
          segment: 'MAINBOARD',
          lastClose: 0,
          lastChangePct: 0,
          tradeDate: '',
        };
      }
      return { symbol: upper };
    },
    [resolvedQuotes, liveEvents]
  );

  const handleSelectEvent = (id: string) => {
    setSelectedEventId(id);
    setView('analysis');
    scrollContentToTop('smooth');
  };

  const handleOpenNewsFilter = (filter: {
    sector?: string;
    direction?: string;
    withheldOnly?: boolean;
  }) => {
    setNewsFilterInit({ ...filter, key: Date.now() });
    setView('news');
    scrollContentToTop('smooth');
  };

  const handleTogglePrimaryWatchlist = useCallback(
    (symbol: string, metadata?: SavedStockInput) => {
      const upper = symbol.trim().toUpperCase();
      if (!upper) return;

      if (!user) {
        setLocalWatchlists((prev) => {
          if (prev.length === 0) {
            return [{ id: 'wl-core', name: 'Core Research', symbols: [upper] }];
          }
          const first = prev[0];
          const exists = first.symbols.includes(upper);
          const updated = {
            ...first,
            symbols: exists ? first.symbols.filter((s) => s !== upper) : [...first.symbols, upper],
          };
          return [updated, ...prev.slice(1)];
        });
        return;
      }

      setSyncError(null);
      void (async () => {
        try {
          let targetWlId = cloudWatchlists[0]?.id;
          if (!targetWlId) {
            targetWlId = await createWatchlistCloud(user.uid, 'wl-core', 'Core Research');
          }
          const alreadySaved = cloudSavedStocks.some(
            (s) => s.watchlistId === targetWlId && s.symbol.toUpperCase() === upper
          );
          if (alreadySaved) {
            await removeStockCloud(user.uid, targetWlId, upper);
          } else {
            await saveStockCloud(user.uid, targetWlId, buildStockFallbackMeta(upper, metadata));
          }
        } catch (err) {
          setSyncError(err instanceof Error ? 'Failed to update cloud watchlist.' : 'Cloud sync error.');
        }
      })();
    },
    [user, cloudWatchlists, cloudSavedStocks, buildStockFallbackMeta]
  );

  const handleToggleWatchlistSymbol = useCallback(
    (wlId: string, symbol: string, metadata?: SavedStockInput) => {
      const upper = symbol.trim().toUpperCase();
      if (!upper) return;

      if (!user) {
        setLocalWatchlists((prev) =>
          prev.map((w) => {
            if (w.id !== wlId) return w;
            const exists = w.symbols.includes(upper);
            return {
              ...w,
              symbols: exists ? w.symbols.filter((s) => s !== upper) : [...w.symbols, upper],
            };
          })
        );
        return;
      }

      setSyncError(null);
      void (async () => {
        try {
          const alreadySaved = cloudSavedStocks.some(
            (s) => s.watchlistId === wlId && s.symbol.toUpperCase() === upper
          );
          if (alreadySaved) {
            await removeStockCloud(user.uid, wlId, upper);
          } else {
            await saveStockCloud(user.uid, wlId, buildStockFallbackMeta(upper, metadata));
          }
        } catch (err) {
          setSyncError(err instanceof Error ? 'Failed to update listed stock in cloud.' : 'Cloud sync error.');
        }
      })();
    },
    [user, cloudSavedStocks, buildStockFallbackMeta]
  );

  const handleAddWatchlist = useCallback(
    (name: string) => {
      const newId = `wl-${Date.now()}`;
      if (!user) {
        setLocalWatchlists((prev) => [...prev, { id: newId, name, symbols: [] }]);
        return;
      }
      setSyncError(null);
      void createWatchlistCloud(user.uid, newId, name).catch(() => {
        setSyncError('Failed to create watchlist in cloud.');
      });
    },
    [user]
  );

  const handleDeleteWatchlist = useCallback(
    (id: string) => {
      if (!user) {
        setLocalWatchlists((prev) => prev.filter((w) => w.id !== id));
        return;
      }
      setSyncError(null);
      const childIds = cloudSavedStocks.filter((s) => s.watchlistId === id).map((s) => s.id);
      void deleteWatchlistCloud(user.uid, id, childIds).catch(() => {
        setSyncError('Failed to delete watchlist from cloud.');
      });
    },
    [user, cloudSavedStocks]
  );

  const handleToggleAlert = useCallback(
    (ruleId: string) => {
      const target = alertRules.find((r) => r.id === ruleId);
      if (!target) return;
      const updated: AlertRule = { ...target, enabled: !target.enabled };
      if (!user) {
        setLocalAlertRules((prev) => prev.map((r) => (r.id === ruleId ? updated : r)));
        return;
      }
      setSyncError(null);
      void upsertAlertRuleCloud(user.uid, updated).catch(() => {
        setSyncError('Failed to save alert preference to cloud.');
      });
    },
    [user, alertRules]
  );

  const handleSyncLocalToCloud = useCallback(async () => {
    if (!user) return;
    setSyncingLocal(true);
    setSyncError(null);
    setSyncNotice(null);
    try {
      const metaMap: Record<string, SavedStockInput> = {};
      for (const ev of liveEvents) {
        const upper = ev.symbol.toUpperCase();
        const q = resolvedQuotes[upper];
        metaMap[upper] = {
          symbol: ev.symbol,
          companyName: q?.companyName || ev.companyName,
          exchanges: (q?.exchange as SavedStockInput['exchanges']) || 'NSE+BSE',
          bseCode: q?.bseCode || ev.bseCode,
          isin: q?.isin,
          segment: 'MAINBOARD',
          lastClose: q && q.source !== 'none' ? q.price : 0,
          lastChangePct: q && q.source !== 'none' ? q.changePct : 0,
          tradeDate: q?.tradeDate || '',
        };
      }
      const res = await syncLocalListsToCloud({
        uid: user.uid,
        localWatchlists,
        localAlerts: localAlertRules,
        existingCloudWatchlistIds,
        existingCloudStockIds,
        metadataBySymbol: metaMap,
      });
      setSyncNotice(
        `Synced ${res.watchlistsSynced} list${res.watchlistsSynced === 1 ? '' : 's'} and ${res.stocksSynced} stock${res.stocksSynced === 1 ? '' : 's'} to your Google account.`
      );
      window.setTimeout(() => setSyncNotice(null), 5000);
    } catch {
      setSyncError('Could not sync local watchlists to cloud. Please try again.');
    } finally {
      setSyncingLocal(false);
    }
  }, [
    user,
    localWatchlists,
    localAlertRules,
    existingCloudWatchlistIds,
    existingCloudStockIds,
    liveEvents,
    resolvedQuotes,
  ]);

  const navItems: Array<{ id: NavView; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
    { id: 'bmp', label: 'Big Move Predictor AI', icon: Crosshair },
    { id: 'patterns', label: 'AI Chart Pattern Scanner', icon: Radar },
    { id: 'screener', label: 'Screener', icon: SlidersHorizontal },
    { id: 'options', label: 'Option Chain', icon: Layers },
    { id: 'news', label: 'News Desk', icon: Newspaper },
    { id: 'analysis', label: 'Analysis', icon: TrendingUp },
    { id: 'assistant', label: 'Assistant', icon: MessageSquare },
    { id: 'calendar', label: 'Calendar', icon: CalendarDays },
    { id: 'watchlist', label: 'Watchlist', icon: Bookmark },
    { id: 'performance', label: 'Accuracy', icon: Activity },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  // Mobile thumb-zone bottom tab bar (5 compact slots, height 60px)
  const mobileTabs: Array<{ id: NavView; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
    { id: 'screener', label: 'Screen', icon: SlidersHorizontal },
    { id: 'news', label: 'News', icon: Newspaper },
    { id: 'assistant', label: 'Ask AI', icon: MessageSquare },
    { id: 'watchlist', label: 'Lists', icon: Bookmark },
  ];

  const handleNavigateView = (nextView: NavView) => {
    setView(nextView);
    setMobileMenuOpen(false);
    scrollContentToTop('smooth');
  };

  const renderSidebarContent = (isDrawer: boolean) => (
    <>
      <div className="h-14 px-4 flex items-center justify-between gap-2.5 border-b e6-divider shrink-0">
        <button
          type="button"
          onClick={() => handleNavigateView('dashboard')}
          className="group min-h-[40px] flex items-center gap-2.5 min-w-0 font-display text-[17px] font-extrabold tracking-[-0.02em] text-[var(--e6-ink)] whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--e6-accent)] rounded-[10px] px-1"
        >
          <BrandLogo size="md" />
          <span className="truncate">StockIntel AI</span>
        </button>
        {isDrawer && (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center e6-key-quiet shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <nav
        aria-label={isDrawer ? 'Mobile slide-out navigation' : 'Main navigation'}
        className="flex-1 p-3 space-y-1.5 overflow-y-auto thin-scroll"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-active={active ? 'true' : undefined}
              aria-pressed={active}
              onClick={() => handleNavigateView(item.id)}
              className={`w-full min-h-[40px] px-3 py-2 flex items-center justify-between gap-2 text-[13px] whitespace-nowrap cursor-pointer transition-all ${
                active
                  ? 'e6-key-quiet text-[var(--e6-ink)] font-semibold'
                  : 'rounded-[10px] text-[var(--e6-ink-2)] hover:text-[var(--e6-ink)] hover:bg-[color-mix(in_srgb,var(--e6-ink)_4%,transparent)] font-medium'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${active ? 'text-[var(--e6-accent)]' : ''}`}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </span>
              <span className="e6-led" data-on={active ? 'true' : 'false'} aria-hidden="true" />
            </button>
          );
        })}
      </nav>

      <div className="p-3.5 border-t e6-divider shrink-0">
        <div className="e6-pocket p-3 text-[11px] text-[var(--e6-muted)] space-y-1">
          <p className="font-semibold flex items-center gap-2 text-[var(--e6-ink)]">
            <span
              className={
                marketSession.isMarketHours
                  ? smartApiStatus?.connected || displayedIndices.some((i) => i.status === 'NSE Live')
                    ? 'e6-led-sage'
                    : 'e6-led'
                  : 'e6-led'
              }
              aria-hidden="true"
            />
            <span className="truncate">{marketSession.statusLabel}</span>
          </p>
          <p className="leading-relaxed">
            {marketSession.isMarketHours
              ? smartApiStatus?.connected
                ? '5s broker ticks (09:00–15:30 IST). Closing sync locks after 15:30.'
                : '5s market refresh (09:00–15:30 IST) + official Bhavcopy archive.'
              : `CMP locked at ${marketSession.lastTradingDateIso} close · Next open ${marketSession.nextOpenLabel}.`}
          </p>
        </div>
      </div>
    </>
  );

  return (
    <div className="min-h-screen lg:h-dvh lg:overflow-hidden bg-[var(--e6-table)] text-[var(--e6-ink)] flex lg:p-3 lg:gap-3">
      {/* Desktop Fixed Tactile Slab Sidebar (244px, always open) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[244px] lg:shrink-0 e6-slab h-full overflow-hidden">
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Auto-Hide Slide-Out Left Drawer */}
      <div
        className={`lg:hidden fixed inset-0 z-50 transition-opacity duration-200 motion-reduce:transition-none ${
          mobileMenuOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden={!mobileMenuOpen}
      >
        <div
          className="absolute inset-0 bg-[#0d0a12]/60 backdrop-blur-[2px]"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
        <aside
          id="mobile-left-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
          className={`relative z-10 h-full w-[min(280px,82vw)] flex flex-col e6-slab rounded-none rounded-r-[22px] pb-safe overflow-hidden transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${
            mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {renderSidebarContent(true)}
        </aside>
      </div>

      {/* Main Content Area (header + ticker pinned on desktop; <main> scrolls independently) */}
      <div className="flex-1 min-w-0 flex flex-col gap-2.5 lg:gap-3 lg:min-h-0 lg:overflow-hidden">
        {/* Compact Top Header Slab */}
        <header className="sticky top-0 lg:static z-30 shrink-0 h-[52px] lg:h-14 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-4 e6-slab-compact rounded-none lg:rounded-[18px]">
          <div className="flex items-center gap-2 min-w-0 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-left-drawer"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center e6-key-quiet shrink-0"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => handleNavigateView('dashboard')}
              className="group min-h-[40px] flex items-center gap-2 font-display text-base font-extrabold tracking-[-0.02em] text-[var(--e6-ink)] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--e6-accent)] rounded-[10px] pr-1"
            >
              <BrandLogo size="sm" />
              <span>StockIntel AI</span>
            </button>
          </div>

          <div className="hidden lg:flex items-center gap-2 text-xs text-[var(--e6-muted)] whitespace-nowrap">
            <span>NSE / BSE Intelligence</span>
            <span aria-hidden="true">/</span>
            <span className="font-semibold text-[var(--e6-ink)]">
              {navItems.find((n) => n.id === view)?.label}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setTimeZone(timeZone === 'IST' ? 'UTC' : timeZone === 'UTC' ? 'EST' : 'IST')}
              aria-label={`Switch timezone from ${timeZone}`}
              className="hidden sm:inline-flex min-h-[34px] px-3 items-center text-[11px] font-mono font-semibold e6-key-quiet whitespace-nowrap"
            >
              {timeZone}
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={theme === 'dark'}
              aria-label={`Switch to ${theme === 'dark' ? 'light lavender' : 'dark obsidian'} theme`}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="e6-switch"
            >
              <Sun className="e6-switch-sun" aria-hidden="true" />
              <Moon className="e6-switch-moon" aria-hidden="true" />
              <span className="e6-switch-knob" aria-hidden="true" />
            </button>

            <AuthButton onOpenWatchlists={() => handleNavigateView('watchlist')} />

            <button
              type="button"
              onClick={() => handleNavigateView('settings')}
              aria-label="Open settings and compliance"
              className="hidden sm:flex lg:hidden min-h-[36px] min-w-[36px] items-center justify-center e6-key-quiet"
            >
              <Settings className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Scrollable Recessed Market Indices Pocket (pinned on desktop) */}
        <div className="shrink-0">
          <MarketTicker
            indices={displayedIndices}
            isLive={Boolean(liveIndices && liveIndices.length > 0)}
            marketSession={marketSession}
            onConnectBroker={() => handleNavigateView('settings')}
          />
        </div>

        {/* Workspace Viewport Slab (scrolls independently on desktop) */}
        <main
          ref={mainScrollRef}
          className="flex-1 w-full max-w-[1680px] 2xl:max-w-[1840px] mx-auto px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-24 lg:pb-8 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain thin-scroll e6-slab rounded-none lg:rounded-[26px]"
        >
          {(authError || profileSyncError || syncError) && (
            <div
              role="alert"
              className="mb-4 px-4 py-2.5 e6-card e6-card-rose text-xs text-[var(--si-neg)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            >
              <span className="leading-relaxed">{authError || profileSyncError || syncError}</span>
              <div className="flex items-center gap-3 shrink-0">
                {!authError && profileSyncError && user && (
                  <button
                    type="button"
                    disabled={profileSyncing}
                    onClick={() => void retryProfileSync()}
                    className="min-h-[36px] px-3 text-xs e6-key disabled:opacity-60"
                  >
                    {profileSyncing ? 'Retrying...' : 'Retry Sync'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    clearAuthError();
                    setSyncError(null);
                  }}
                  className="min-h-[36px] font-semibold underline shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {syncNotice && (
            <div
              role="status"
              className="mb-4 px-4 py-2.5 e6-card e6-card-sage text-xs text-[var(--si-pos)] flex items-center justify-between gap-3"
            >
              <span>{syncNotice}</span>
              <button
                type="button"
                onClick={() => setSyncNotice(null)}
                className="font-semibold underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          <div key={view} className="e6-page-enter">
          {view === 'dashboard' && (
            <DashboardView
              events={liveEvents}
              ledger={DEMO_PERFORMANCE_LEDGER}
              watchlistSymbols={allWatchlistSymbols}
              resolvedQuotes={resolvedQuotes}
              savedStocksMeta={savedStocksMeta}
              marketBreadth={marketBreadth}
              quotesLoading={quotesLoading}
              quoteTradeDate={quoteTradeDate}
              smartApiConnected={Boolean(smartApiStatus?.connected)}
              onRefreshQuotes={() => void refreshAllQuotes()}
              catalystsLoading={catalystsLoading}
              catalystsError={catalystsError}
              catalystsUpdatedAt={catalystsUpdatedAt}
              onRefreshCatalysts={() => void fetchLiveCatalysts(true, false)}
              alertsControl={
                <CatalystAlertsButton
                  prefs={alertPrefs}
                  permission={alertPermission}
                  history={alertHistory}
                  timeZone={timeZone}
                  onUpdatePrefs={handleUpdateAlertPrefs}
                  onRequestPermission={() => void handleRequestAlertPermission()}
                  onTestAlert={handleTestCatalystAlert}
                  onMarkAllRead={handleMarkAllAlertsRead}
                  onClearHistory={handleClearAlertHistory}
                  onSelectEvent={handleSelectEvent}
                />
              }
              timeZone={timeZone}
              onSelectEvent={handleSelectEvent}
              onOpenNewsFilter={handleOpenNewsFilter}
              onAskAboutStock={(sym) => {
                setAssistantSymbol(sym);
                handleNavigateView('assistant');
              }}
              onNavigate={handleNavigateView}
            />
          )}

          {view === 'bmp' && (
            <BigMovePredictorView
              watchlistSymbols={allWatchlistSymbols}
              onToggleWatchlist={handleTogglePrimaryWatchlist}
              smartApiConnected={Boolean(smartApiStatus?.connected)}
            />
          )}

          {view === 'patterns' && (
            <PatternScannerView
              watchlistSymbols={allWatchlistSymbols}
              onToggleWatchlist={handleTogglePrimaryWatchlist}
              onAskAboutStock={(sym) => {
                setAssistantSymbol(sym);
                handleNavigateView('assistant');
              }}
            />
          )}

          {view === 'screener' && (
            <ScreenerView
              watchlistSymbols={allWatchlistSymbols}
              featuredEvents={liveEvents}
              smartApiConnected={Boolean(smartApiStatus?.connected)}
              onToggleWatchlist={handleTogglePrimaryWatchlist}
              onAskAboutStock={(sym) => {
                setAssistantSymbol(sym);
                handleNavigateView('assistant');
              }}
              onOpenOptionChain={(sym) => {
                setOptionChainSymbol(sym);
                handleNavigateView('options');
              }}
              onSelectFeaturedEvent={handleSelectEvent}
            />
          )}

          {view === 'options' && (
            <OptionChainView
              initialSymbol={optionChainSymbol}
              smartApiConnected={Boolean(smartApiStatus?.connected)}
              onOpenSettings={() => handleNavigateView('settings')}
              onAskAboutStock={(sym) => {
                setAssistantSymbol(sym);
                handleNavigateView('assistant');
              }}
            />
          )}

          {view === 'news' && (
            <NewsDeskView
              key={newsFilterInit.key}
              events={liveEvents}
              watchlistSymbols={allWatchlistSymbols}
              timeZone={timeZone}
              initialSector={newsFilterInit.sector}
              initialDirection={newsFilterInit.direction}
              initialWithheldOnly={newsFilterInit.withheldOnly}
              quotesLoading={quotesLoading}
              catalystsLoading={catalystsLoading}
              catalystsError={catalystsError}
              catalystsUpdatedAt={catalystsUpdatedAt}
              onRefreshCatalysts={() => void fetchLiveCatalysts(true)}
              onRefreshQuotes={() => void refreshAllQuotes()}
              onSelectEvent={handleSelectEvent}
            />
          )}

          {view === 'analysis' && (
            selectedEvent ? (
              <StockAnalysisView
                event={selectedEvent}
                allEvents={liveEvents}
                inWatchlist={allWatchlistSymbols.includes(selectedEvent.symbol)}
                resolvedQuotes={resolvedQuotes}
                timeZone={timeZone}
                quotesLoading={quotesLoading}
                onRefreshQuotes={() => void refreshAllQuotes()}
                onToggleWatchlist={handleTogglePrimaryWatchlist}
                onBack={() => setView('news')}
                onSwitchEvent={setSelectedEventId}
                onAskAboutStock={(sym) => {
                  setAssistantSymbol(sym);
                  setView('assistant');
                }}
              />
            ) : (
              <div className="e6-card p-10 text-center space-y-3">
                <p className="font-display text-base font-semibold text-[var(--e6-ink)]">
                  {catalystsLoading ? 'Loading live verified catalysts…' : 'No catalyst selected'}
                </p>
                <p className="text-sm text-[var(--e6-muted)]">
                  {catalystsError || 'Return to the Dashboard or News Desk to pick a live NSE/BSE catalyst.'}
                </p>
                <button
                  type="button"
                  onClick={() => setView('news')}
                  className="min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg e6-key cursor-pointer"
                >
                  Open News Desk
                </button>
              </div>
            )
          )}

          {view === 'assistant' && (
            <AssistantView
              events={liveEvents}
              initialSymbol={assistantSymbol}
              timeZone={timeZone}
            />
          )}

          {view === 'calendar' && <CalendarView timeZone={timeZone} />}

          {view === 'watchlist' && (
            <WatchlistView
              watchlists={watchlists}
              alertRules={alertRules}
              events={liveEvents}
              savedStocksMeta={savedStocksMeta}
              resolvedQuotes={resolvedQuotes}
              quotesLoading={quotesLoading}
              quoteTradeDate={quoteTradeDate}
              onRefreshQuotes={() => void refreshAllQuotes()}
              cloudLoading={Boolean(user) && (!cloudLoadedFlags.watchlists || !cloudLoadedFlags.stocks)}
              smartApiConnected={Boolean(smartApiStatus?.connected)}
              hasLocalListsToSync={hasLocalListsToSync}
              syncingLocal={syncingLocal}
              onSyncLocalToCloud={handleSyncLocalToCloud}
              onAddWatchlist={handleAddWatchlist}
              onDeleteWatchlist={handleDeleteWatchlist}
              onToggleSymbol={handleToggleWatchlistSymbol}
              onToggleAlert={handleToggleAlert}
              onSelectEvent={handleSelectEvent}
              onOpenScreener={() => handleNavigateView('screener')}
              onAskAboutStock={(sym) => {
                setAssistantSymbol(sym);
                handleNavigateView('assistant');
              }}
            />
          )}

          {view === 'performance' && (
            <PerformanceView
              records={catalystHistory}
              loading={historyLoading}
              verifying={historyVerifying}
              verifyMessage={historyVerifyMessage}
              cloudSynced={historyCloudSynced}
              signedIn={Boolean(user)}
              updatedAt={historyUpdatedAt}
              timeZone={timeZone}
              onVerifyOutcomes={() => void handleVerifyCatalystOutcomes()}
              onRefreshLiveCatalysts={() => void fetchLiveCatalysts(true, false)}
            />
          )}

          {view === 'settings' && (
            <SettingsView
              theme={theme}
              timeZone={timeZone}
              watchlistCount={watchlists.length}
              savedStockCount={totalSavedStocksCount}
              smartApiStatus={smartApiStatus}
              smartApiLoading={smartApiLoading}
              onRefreshSmartApiStatus={refreshSmartApiStatus}
              onSmartApiConnected={async () => {
                await refreshSmartApiStatus();
                await fetchLiveIndices();
              }}
              onChangeTheme={setTheme}
              onChangeTimeZone={setTimeZone}
            />
          )}
          </div>
        </main>
      </div>

      {/* Fixed Smartphone Bottom Thumb-Zone Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="mobile-bottom-nav lg:hidden fixed bottom-0 left-0 right-0 z-40 h-[60px] pb-safe e6-slab-compact rounded-none border-t e6-divider grid grid-cols-5 items-center"
      >
        {mobileTabs.map((t) => {
          const Icon = t.icon;
          const active = view === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => handleNavigateView(t.id)}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
                active ? 'text-[var(--e6-accent)] font-semibold' : 'text-[var(--e6-muted)]'
              }`}
            >
              <Icon className="w-5 h-5" aria-hidden="true" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Global Live Catalyst Toast Stack */}
      <CatalystToastStack
        toasts={activeToasts}
        timeZone={timeZone}
        onDismiss={handleDismissToast}
        onOpenEvent={handleOpenToastEvent}
      />
    </div>
  );
}
