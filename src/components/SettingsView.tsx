import { Cloud, Loader2, LogOut, Moon, ShieldCheck, Sun } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { SOURCE_COVERAGE_STATUS } from '../data/demoData';
import { sanitizePhotoUrl } from '../lib/firestoreValidation';
import type { TimeZoneCode } from '../types/market';
import { GoogleLogo } from './AuthButton';
import { SmartApiCard, type SmartApiStatus } from './SmartApiCard';

interface SettingsViewProps {
  theme: 'dark' | 'light';
  timeZone: TimeZoneCode;
  watchlistCount?: number;
  savedStockCount?: number;
  smartApiStatus?: SmartApiStatus | null;
  smartApiLoading?: boolean;
  onRefreshSmartApiStatus?: () => Promise<void>;
  onSmartApiConnected?: () => Promise<void>;
  onChangeTheme: (theme: 'dark' | 'light') => void;
  onChangeTimeZone: (tz: TimeZoneCode) => void;
}

export function SettingsView({
  theme,
  timeZone,
  watchlistCount = 0,
  savedStockCount = 0,
  smartApiStatus = null,
  smartApiLoading = false,
  onRefreshSmartApiStatus = async () => {},
  onSmartApiConnected = async () => {},
  onChangeTheme,
  onChangeTimeZone,
}: SettingsViewProps) {
  const {
    user,
    signingIn,
    profileSyncing,
    authError,
    profileSyncError,
    signInWithGoogle,
    signOutUser,
    retryProfileSync,
    clearAuthError,
  } = useAuth();
  const safePhoto = sanitizePhotoUrl(user?.photoURL);

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-[#F8FAFC]">
          Settings, Sources &amp; Compliance
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-[#94A3B8]">
          Account sync, display preferences, source hierarchy coverage, and regulatory transparency disclosures.
        </p>
      </div>

      {/* Account & Cloud Sync */}
      <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {user ? (
              safePhoto ? (
                <img
                  src={safePhoto}
                  alt=""
                  className="w-10 h-10 rounded-full object-cover shrink-0 border border-slate-200 dark:border-[#253249]"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-[#3B82F6] text-white text-sm font-bold flex items-center justify-center shrink-0">
                  {(user.displayName || user.email || 'I').charAt(0).toUpperCase()}
                </div>
              )
            ) : (
              <div className="w-10 h-10 rounded-full bg-[#3B82F6]/12 text-[#3B82F6] flex items-center justify-center shrink-0">
                <Cloud className="w-5 h-5" aria-hidden="true" />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate">
                {user ? user.displayName || 'Google Account' : 'Cloud Watchlist Sync'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#94A3B8] truncate">
                {user
                  ? `${user.email} · ${watchlistCount} lists · ${savedStockCount} listed stocks synced`
                  : 'Sign in with Google to save your watchlists, NSE/BSE listed stocks, and alert preferences across devices.'}
              </p>
            </div>
          </div>

          {user ? (
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="min-h-[40px] px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg border border-red-500/40 text-red-600 dark:text-[#EF4444] hover:bg-red-50 dark:hover:bg-[#EF4444]/10 shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          ) : (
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
          )}
        </div>

        {(authError || profileSyncError) && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-lg border border-red-500/40 bg-red-50 dark:bg-[#EF4444]/10 text-xs text-red-700 dark:text-[#EF4444]">
            <span className="leading-relaxed">{authError || profileSyncError}</span>
            <div className="flex items-center gap-3 shrink-0">
              {!authError && profileSyncError && user && (
                <button
                  type="button"
                  disabled={profileSyncing}
                  onClick={() => void retryProfileSync()}
                  className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {profileSyncing ? 'Retrying...' : 'Retry Sync'}
                </button>
              )}
              <button
                type="button"
                onClick={clearAuthError}
                className="min-h-[36px] font-semibold underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Angel One SmartAPI Live Connection */}
      <SmartApiCard
        status={smartApiStatus}
        loading={smartApiLoading}
        onRefreshStatus={onRefreshSmartApiStatus}
        onConnected={onSmartApiConnected}
      />

      {/* Preferences */}
      <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">Appearance</h2>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8]">Switch between professional dark mode and daylight light mode.</p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B1120]">
            <button
              type="button"
              onClick={() => onChangeTheme('dark')}
              className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-md cursor-pointer ${
                theme === 'dark' ? 'bg-[#172033] text-[#F8FAFC]' : 'text-slate-600'
              }`}
            >
              <Moon className="w-3.5 h-3.5" aria-hidden="true" />
              Dark
            </button>
            <button
              type="button"
              onClick={() => onChangeTheme('light')}
              className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-md cursor-pointer ${
                theme === 'light' ? 'bg-white text-slate-900 shadow-sm' : 'text-[#94A3B8]'
              }`}
            >
              <Sun className="w-3.5 h-3.5" aria-hidden="true" />
              Light
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-200 dark:border-[#253249]">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">Display Timezone</h2>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8]">Indian Standard Time (IST) is default for NSE/BSE schedules.</p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B1120]">
            {(['IST', 'UTC', 'EST'] as TimeZoneCode[]).map((tz) => (
              <button
                key={tz}
                type="button"
                onClick={() => onChangeTimeZone(tz)}
                className={`min-h-[36px] px-3 text-xs font-mono font-semibold rounded-md cursor-pointer ${
                  timeZone === tz
                    ? 'bg-white dark:bg-[#172033] text-slate-900 dark:text-[#F8FAFC]'
                    : 'text-slate-600 dark:text-[#94A3B8]'
                }`}
              >
                {tz}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Source Coverage Panel */}
      <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-[#253249] flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#3B82F6]" aria-hidden="true" />
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
            Source Coverage Hierarchy (Levels 1–4)
          </h2>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-[#253249]">
          {SOURCE_COVERAGE_STATUS.map((row) => (
            <div key={row.tier} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-semibold text-slate-900 dark:text-[#F8FAFC]">{row.tier}</p>
                <p className="text-slate-500 dark:text-[#94A3B8] mt-0.5">{row.sources}</p>
              </div>
              <div className="sm:text-right shrink-0">
                <p className="font-medium text-slate-800 dark:text-slate-200">{row.status}</p>
                <p className="text-slate-500 dark:text-[#94A3B8]">{row.access}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Compliance Notice */}
      <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
        <h2 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
          Financial Risk &amp; Anti-Hallucination Disclosures
        </h2>
        <ul className="list-disc pl-5 space-y-1">
          <li>Demonstration Mode prices, financial statements, and historical analogs are seeded illustrative records and are never labeled as live exchange feeds.</li>
          <li>The AI Research Assistant and Headline Verifier run live Google Search grounding on the server and cite returned URLs only.</li>
          <li>Unverified rumours, social media speculation, or disputed claims automatically fail the verification gate and withhold numerical predictions.</li>
          <li>Predictions represent probabilistic research estimates — stock investments involve risk, historical performance does not guarantee future results, and automated trade execution is disabled.</li>
          <li>Before commercial deployment, review SEBI investment research regulations and authorised exchange data licensing requirements.</li>
        </ul>
      </div>
    </div>
  );
}
