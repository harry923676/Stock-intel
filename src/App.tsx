import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bookmark,
  CalendarDays,
  LayoutDashboard,
  MessageSquare,
  Moon,
  Newspaper,
  Settings,
  SlidersHorizontal,
  Sun,
  TrendingUp,
} from 'lucide-react';
import {
  DEFAULT_ALERT_RULES,
  DEMO_INDICES,
  DEMO_NEWS_EVENTS,
  DEMO_PERFORMANCE_LEDGER,
} from './data/demoData';
import { AssistantView } from './components/AssistantView';
import { CalendarView } from './components/CalendarView';
import { DashboardView } from './components/DashboardView';
import { MarketTicker } from './components/MarketTicker';
import { NewsDeskView } from './components/NewsDeskView';
import { PerformanceView } from './components/PerformanceView';
import { ScreenerView } from './components/ScreenerView';
import { SettingsView } from './components/SettingsView';
import { StockAnalysisView } from './components/StockAnalysisView';
import { WatchlistView } from './components/WatchlistView';
import type { AlertRule, NavView, TimeZoneCode, Watchlist } from './types/market';

const STORAGE_KEY_WATCHLISTS = 'stockintel_watchlists_v1';
const STORAGE_KEY_ALERTS = 'stockintel_alerts_v1';
const STORAGE_KEY_THEME = 'stockintel_theme_v1';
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
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    loadJson<'dark' | 'light'>(STORAGE_KEY_THEME, 'dark')
  );
  const [timeZone, setTimeZone] = useState<TimeZoneCode>(() =>
    loadJson<TimeZoneCode>(STORAGE_KEY_TZ, 'IST')
  );
  const [view, setView] = useState<NavView>('dashboard');
  const [selectedEventId, setSelectedEventId] = useState<string>(DEMO_NEWS_EVENTS[0].id);
  const [assistantSymbol, setAssistantSymbol] = useState<string>('');
  const [newsFilterInit, setNewsFilterInit] = useState<{
    sector?: string;
    direction?: string;
    withheldOnly?: boolean;
    key: number;
  }>({ key: 0 });

  const [watchlists, setWatchlists] = useState<Watchlist[]>(() =>
    loadJson<Watchlist[]>(STORAGE_KEY_WATCHLISTS, DEFAULT_WATCHLISTS)
  );
  const [alertRules, setAlertRules] = useState<AlertRule[]>(() =>
    loadJson<AlertRule[]>(STORAGE_KEY_ALERTS, DEFAULT_ALERT_RULES)
  );

  // Sync Tailwind v4 .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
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
      window.localStorage.setItem(STORAGE_KEY_WATCHLISTS, JSON.stringify(watchlists));
    } catch {
      // Ignore
    }
  }, [watchlists]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_ALERTS, JSON.stringify(alertRules));
    } catch {
      // Ignore
    }
  }, [alertRules]);

  const allWatchlistSymbols = useMemo(
    () => Array.from(new Set(watchlists.flatMap((w) => w.symbols))),
    [watchlists]
  );

  const selectedEvent = useMemo(
    () => DEMO_NEWS_EVENTS.find((e) => e.id === selectedEventId) ?? DEMO_NEWS_EVENTS[0],
    [selectedEventId]
  );

  const handleSelectEvent = (id: string) => {
    setSelectedEventId(id);
    setView('analysis');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenNewsFilter = (filter: {
    sector?: string;
    direction?: string;
    withheldOnly?: boolean;
  }) => {
    setNewsFilterInit({ ...filter, key: Date.now() });
    setView('news');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleTogglePrimaryWatchlist = (symbol: string) => {
    setWatchlists((prev) => {
      if (prev.length === 0) {
        return [{ id: 'wl-core', name: 'Core Research', symbols: [symbol] }];
      }
      const first = prev[0];
      const exists = first.symbols.includes(symbol);
      const updated = {
        ...first,
        symbols: exists ? first.symbols.filter((s) => s !== symbol) : [...first.symbols, symbol],
      };
      return [updated, ...prev.slice(1)];
    });
  };

  const handleToggleWatchlistSymbol = (wlId: string, symbol: string) => {
    setWatchlists((prev) =>
      prev.map((w) => {
        if (w.id !== wlId) return w;
        const exists = w.symbols.includes(symbol);
        return {
          ...w,
          symbols: exists ? w.symbols.filter((s) => s !== symbol) : [...w.symbols, symbol],
        };
      })
    );
  };

  const navItems: Array<{ id: NavView; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
    { id: 'screener', label: 'Screener', icon: SlidersHorizontal },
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

  return (
    <div className="min-h-screen bg-[#F4F6FA] dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC] flex">
      {/* Desktop Sidebar (240px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:shrink-0 border-r border-slate-200 dark:border-[#253249] bg-white dark:bg-[#111827] sticky top-0 h-screen">
        <div className="h-14 px-5 flex items-center border-b border-slate-200 dark:border-[#253249]">
          <button
            type="button"
            onClick={() => setView('dashboard')}
            className="font-display text-lg font-extrabold tracking-tight text-slate-900 dark:text-[#F8FAFC] whitespace-nowrap cursor-pointer"
          >
            StockIntel AI
          </button>
        </div>

        <nav aria-label="Main navigation" className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`w-full min-h-[42px] px-3 py-2 flex items-center gap-3 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#3B82F6]/12 text-[#3B82F6] dark:bg-[#3B82F6]/18 dark:text-[#60A5FA]'
                    : 'text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100 dark:hover:bg-[#172033] hover:text-slate-900 dark:hover:text-[#F8FAFC]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-[#253249] text-[11px] text-slate-500 dark:text-[#94A3B8] space-y-1">
          <p className="font-semibold text-amber-700 dark:text-[#F59E0B]">Demonstration Mode</p>
          <p>Seeded market figures. AI research uses live web grounding.</p>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact Top Header: 52px on mobile so Top (52px) + Bottom Nav (60px) = 112px <= 15% of 844px */}
        <header className="sticky top-0 z-30 h-[52px] lg:h-14 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-[#253249] bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md">
          <button
            type="button"
            onClick={() => setView('dashboard')}
            className="lg:hidden font-display text-base font-extrabold tracking-tight text-slate-900 dark:text-[#F8FAFC] whitespace-nowrap shrink-0 cursor-pointer"
          >
            StockIntel AI
          </button>

          <div className="hidden lg:flex items-center gap-2 text-xs text-slate-500 dark:text-[#94A3B8] whitespace-nowrap">
            <span>NSE / BSE Intelligence</span>
            <span aria-hidden="true">/</span>
            <span className="font-medium text-slate-900 dark:text-[#F8FAFC] capitalize">
              {navItems.find((n) => n.id === view)?.label}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTimeZone(timeZone === 'IST' ? 'UTC' : timeZone === 'UTC' ? 'EST' : 'IST')}
              aria-label={`Switch timezone from ${timeZone}`}
              className="min-h-[38px] px-2.5 text-xs font-mono font-semibold rounded-lg border border-slate-200 dark:border-[#253249] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033] whitespace-nowrap cursor-pointer"
            >
              {timeZone}
            </button>
            <button
              type="button"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#253249] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033] cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setView('settings')}
              aria-label="Open settings and compliance"
              className="lg:hidden min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#253249] text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              <Settings className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Scrollable Market Indices Strip */}
        <MarketTicker indices={DEMO_INDICES} />

        {/* Secondary Compact Links for Mobile/Tablet (Calendar & Accuracy) */}
        <div className="lg:hidden flex items-center gap-2 px-4 pt-3 overflow-x-auto no-scrollbar">
          {[
            { id: 'analysis' as NavView, label: 'Stock Dossier' },
            { id: 'calendar' as NavView, label: 'Calendar' },
            { id: 'performance' as NavView, label: 'Accuracy' },
            { id: 'settings' as NavView, label: 'Sources & Rules' },
          ].map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setView(s.id)}
              className={`min-h-[34px] px-3 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 cursor-pointer ${
                view === s.id
                  ? 'bg-[#3B82F6] border-[#3B82F6] text-white'
                  : 'border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-600 dark:text-[#94A3B8]'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {/* Workspace Viewport */}
        <main className="flex-1 w-full max-w-[1400px] mx-auto px-4 sm:px-6 py-5 sm:py-6 pb-24 lg:pb-8">
          {view === 'dashboard' && (
            <DashboardView
              events={DEMO_NEWS_EVENTS}
              ledger={DEMO_PERFORMANCE_LEDGER}
              watchlistSymbols={allWatchlistSymbols}
              timeZone={timeZone}
              onSelectEvent={handleSelectEvent}
              onOpenNewsFilter={handleOpenNewsFilter}
              onNavigate={(v) => {
                setView(v);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}

          {view === 'screener' && (
            <ScreenerView
              watchlistSymbols={allWatchlistSymbols}
              featuredEvents={DEMO_NEWS_EVENTS}
              onToggleWatchlist={handleTogglePrimaryWatchlist}
              onAskAboutStock={(sym) => {
                setAssistantSymbol(sym);
                setView('assistant');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onSelectFeaturedEvent={handleSelectEvent}
            />
          )}

          {view === 'news' && (
            <NewsDeskView
              key={newsFilterInit.key}
              events={DEMO_NEWS_EVENTS}
              watchlistSymbols={allWatchlistSymbols}
              timeZone={timeZone}
              initialSector={newsFilterInit.sector}
              initialDirection={newsFilterInit.direction}
              initialWithheldOnly={newsFilterInit.withheldOnly}
              onSelectEvent={handleSelectEvent}
            />
          )}

          {view === 'analysis' && (
            <StockAnalysisView
              event={selectedEvent}
              allEvents={DEMO_NEWS_EVENTS}
              inWatchlist={allWatchlistSymbols.includes(selectedEvent.symbol)}
              timeZone={timeZone}
              onToggleWatchlist={handleTogglePrimaryWatchlist}
              onBack={() => setView('news')}
              onSwitchEvent={setSelectedEventId}
              onAskAboutStock={(sym) => {
                setAssistantSymbol(sym);
                setView('assistant');
              }}
            />
          )}

          {view === 'assistant' && (
            <AssistantView
              events={DEMO_NEWS_EVENTS}
              initialSymbol={assistantSymbol}
              timeZone={timeZone}
            />
          )}

          {view === 'calendar' && <CalendarView timeZone={timeZone} />}

          {view === 'watchlist' && (
            <WatchlistView
              watchlists={watchlists}
              alertRules={alertRules}
              events={DEMO_NEWS_EVENTS}
              onAddWatchlist={(name) =>
                setWatchlists((prev) => [
                  ...prev,
                  { id: `wl-${Date.now()}`, name, symbols: [] },
                ])
              }
              onDeleteWatchlist={(id) =>
                setWatchlists((prev) => prev.filter((w) => w.id !== id))
              }
              onToggleSymbol={handleToggleWatchlistSymbol}
              onToggleAlert={(ruleId) =>
                setAlertRules((prev) =>
                  prev.map((r) => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r))
                )
              }
              onSelectEvent={handleSelectEvent}
              onOpenScreener={() => {
                setView('screener');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onAskAboutStock={(sym) => {
                setAssistantSymbol(sym);
                setView('assistant');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}

          {view === 'performance' && (
            <PerformanceView ledger={DEMO_PERFORMANCE_LEDGER} timeZone={timeZone} />
          )}

          {view === 'settings' && (
            <SettingsView
              theme={theme}
              timeZone={timeZone}
              onChangeTheme={setTheme}
              onChangeTimeZone={setTimeZone}
            />
          )}
        </main>
      </div>

      {/* Fixed Smartphone Bottom Thumb-Zone Tab Bar (60px height) */}
      <nav
        aria-label="Mobile navigation"
        className="mobile-bottom-nav lg:hidden fixed bottom-0 left-0 right-0 z-40 h-[60px] pb-safe border-t border-slate-200 dark:border-[#253249] bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md grid grid-cols-5 items-center"
      >
        {mobileTabs.map((t) => {
          const Icon = t.icon;
          const active = view === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setView(t.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
                active ? 'text-[#3B82F6]' : 'text-slate-500 dark:text-[#94A3B8]'
              }`}
            >
              <Icon className="w-5 h-5" aria-hidden="true" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
