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
        <h1 className="font-display text-2xl font-bold text-[var(--e6-ink)]">
          Settings, Sources &amp; Compliance
        </h1>
        <p className="mt-1 text-sm text-[var(--e6-ink-2)]">
          Account sync, display preferences, source hierarchy coverage, and regulatory transparency disclosures.
        </p>
      </div>

      {/* Account & Cloud Sync */}
      <div className="e6-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {user ? (
              safePhoto ? (
                <img
                  src={safePhoto}
                  alt=""
                  className="w-10 h-10 rounded-full object-cover shrink-0 border border-[var(--e6-edge)]"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-10 h-10 rounded-full e6-key text-sm font-bold flex items-center justify-center shrink-0">
                  {(user.displayName || user.email || 'I').charAt(0).toUpperCase()}
                </div>
              )
            ) : (
              <div className="w-10 h-10 rounded-full bg-[var(--si-violet-soft)] text-[var(--e6-accent)] flex items-center justify-center shrink-0">
                <Cloud className="w-5 h-5" aria-hidden="true" />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="font-display text-sm font-bold text-[var(--e6-ink)] truncate">
                {user ? user.displayName || 'Google Account' : 'Cloud Watchlist Sync'}
              </h2>
              <p className="text-xs text-[var(--e6-muted)] truncate">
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
              className="min-h-[40px] px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-[11px] border border-[color-mix(in_srgb,var(--si-neg)_40%,transparent)] text-[var(--si-neg)] hover:bg-[var(--si-neg-soft)] shrink-0 cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              disabled={signingIn}
              className="min-h-[40px] px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg e6-key disabled:opacity-60 shrink-0 cursor-pointer"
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
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-lg border border-[color-mix(in_srgb,var(--si-neg)_34%,transparent)] bg-[var(--si-neg-soft)] text-xs text-[var(--si-neg)]">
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
      <div className="e6-card p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-bold text-[var(--e6-ink)]">Appearance</h2>
            <p className="text-xs text-[var(--e6-muted)]">Switch between Light Lavender Slab and Dark Obsidian-Violet Slab.</p>
          </div>
          <div className="e6-pocket flex items-center gap-1.5 p-1.5 rounded-[12px]">
            <button
              type="button"
              aria-pressed={theme === 'light'}
              onClick={() => onChangeTheme('light')}
              className={`min-h-[34px] inline-flex items-center gap-2 px-3 text-xs cursor-pointer ${
                theme === 'light' ? 'e6-key-quiet font-semibold' : 'text-[var(--e6-muted)] hover:text-[var(--e6-ink)] rounded-[9px]'
              }`}
            >
              <Sun className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Light Lavender</span>
              <span className="e6-led" data-on={theme === 'light' ? 'true' : 'false'} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-pressed={theme === 'dark'}
              onClick={() => onChangeTheme('dark')}
              className={`min-h-[34px] inline-flex items-center gap-2 px-3 text-xs cursor-pointer ${
                theme === 'dark' ? 'e6-key-quiet font-semibold' : 'text-[var(--e6-muted)] hover:text-[var(--e6-ink)] rounded-[9px]'
              }`}
            >
              <Moon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Dark Obsidian</span>
              <span className="e6-led" data-on={theme === 'dark' ? 'true' : 'false'} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t e6-divider">
          <div>
            <h2 className="font-display text-sm font-bold text-[var(--e6-ink)]">Display Timezone</h2>
            <p className="text-xs text-[var(--e6-muted)]">Indian Standard Time (IST) is default for NSE/BSE schedules.</p>
          </div>
          <div className="e6-pocket flex items-center gap-1.5 p-1.5 rounded-[12px]">
            {(['IST', 'UTC', 'EST'] as TimeZoneCode[]).map((tz) => (
              <button
                key={tz}
                type="button"
                aria-pressed={timeZone === tz}
                onClick={() => onChangeTimeZone(tz)}
                className={`min-h-[34px] px-3 text-xs font-mono font-semibold cursor-pointer ${
                  timeZone === tz
                    ? 'e6-key-quiet'
                    : 'text-[var(--e6-muted)] hover:text-[var(--e6-ink)] rounded-[9px]'
                }`}
              >
                {tz}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Source Coverage Panel */}
      <div className="e6-card overflow-hidden">
        <div className="p-5 border-b border-[var(--e6-edge)] flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[var(--e6-accent)]" aria-hidden="true" />
          <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
            Source Coverage Hierarchy (Levels 1–4)
          </h2>
        </div>
        <div className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)]">
          {SOURCE_COVERAGE_STATUS.map((row) => (
            <div key={row.tier} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-semibold text-[var(--e6-ink)]">{row.tier}</p>
                <p className="text-[var(--e6-muted)] mt-0.5">{row.sources}</p>
              </div>
              <div className="sm:text-right shrink-0">
                <p className="font-medium text-[var(--e6-ink)]">{row.status}</p>
                <p className="text-[var(--e6-muted)]">{row.access}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Compliance Notice */}
      <div className="e6-card p-5 space-y-2 text-xs text-[var(--e6-ink-2)] leading-relaxed">
        <h2 className="font-display text-sm font-bold text-[var(--e6-ink)]">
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
