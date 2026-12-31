import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BellOff,
  CheckCheck,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  BrowserNotificationPermission,
  CatalystAlertItem,
  CatalystAlertPrefs,
} from '../lib/catalystAlerts';
import type { TimeZoneCode } from '../types/market';
import { NewsTimestamp } from './ui/Helpers';

interface CatalystAlertsButtonProps {
  prefs: CatalystAlertPrefs;
  permission: BrowserNotificationPermission;
  history: CatalystAlertItem[];
  timeZone: TimeZoneCode;
  onUpdatePrefs: (patch: Partial<CatalystAlertPrefs>) => void;
  onRequestPermission: () => void;
  onTestAlert: () => void;
  onMarkAllRead: () => void;
  onClearHistory: () => void;
  onSelectEvent: (eventId: string) => void;
}

export function CatalystAlertsButton({
  prefs,
  permission,
  history,
  timeZone,
  onUpdatePrefs,
  onRequestPermission,
  onTestAlert,
  onMarkAllRead,
  onClearHistory,
  onSelectEvent,
}: CatalystAlertsButtonProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const unreadCount = history.filter((item) => !item.read).length;

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const permissionLabel =
    permission === 'granted'
      ? 'Allowed'
      : permission === 'denied'
      ? 'Blocked in browser'
      : permission === 'unsupported'
      ? 'Not supported'
      : 'Not enabled';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium e6-card rounded-lg text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
      >
        {prefs.autoScanEnabled ? (
          <Bell className="w-3.5 h-3.5 text-[var(--e6-accent)]" aria-hidden="true" />
        ) : (
          <BellOff className="w-3.5 h-3.5 text-[var(--e6-muted)]" aria-hidden="true" />
        )}
        <span>Alerts</span>
        {unreadCount > 0 && (
          <span className="font-mono tabular-nums text-[11px] font-semibold text-[var(--si-pos)]">
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Live catalyst alerts settings and history"
          className="absolute right-0 mt-2 w-[320px] sm:w-[360px] max-w-[calc(100vw-2rem)] z-50 e6-card shadow-lg overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[var(--e6-edge)] flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-[var(--e6-ink)]">
                Verified Catalyst Alerts
              </h3>
              <p className="text-[11px] text-[var(--e6-muted)]">
                Top 1000 NSE · Official, Independent &amp; Partial · 5m scan
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close alerts panel"
              className="p-1 text-[var(--e6-muted)] hover:text-[var(--e6-ink)] cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {/* Controls */}
          <div className="p-4 space-y-3 border-b border-[var(--e6-edge)] text-xs">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-medium text-[var(--e6-ink)]">Auto-Alerting (5m scan)</div>
                <div className="text-[11px] text-[var(--e6-muted)]">
                  Monitors new live headlines automatically
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.autoScanEnabled}
                onClick={() => onUpdatePrefs({ autoScanEnabled: !prefs.autoScanEnabled })}
                className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  prefs.autoScanEnabled
                    ? 'bg-[var(--si-pos-soft)] text-[var(--si-pos)]'
                    : 'bg-[var(--e6-pocket)] text-[var(--e6-muted)]'
                }`}
              >
                {prefs.autoScanEnabled ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                {prefs.soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 text-[var(--e6-accent)]" aria-hidden="true" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-[var(--e6-muted)]" aria-hidden="true" />
                )}
                <span className="font-medium text-[var(--e6-ink)]">Sound Chime</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.soundEnabled}
                onClick={() => onUpdatePrefs({ soundEnabled: !prefs.soundEnabled })}
                className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  prefs.soundEnabled
                    ? 'bg-[var(--si-pos-soft)] text-[var(--si-pos)]'
                    : 'bg-[var(--e6-pocket)] text-[var(--e6-muted)]'
                }`}
              >
                {prefs.soundEnabled ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-medium text-[var(--e6-ink)]">Browser Popups</div>
                <div
                  className={`text-[11px] ${
                    permission === 'granted'
                      ? 'text-[var(--si-pos)]'
                      : permission === 'denied'
                      ? 'text-[var(--si-warn)]'
                      : 'text-[var(--e6-muted)]'
                  }`}
                >
                  {permissionLabel}
                </div>
              </div>
              {permission === 'default' && (
                <button
                  type="button"
                  onClick={onRequestPermission}
                  className="px-2.5 py-1 rounded-md text-[11px] font-semibold e6-key whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Enable Popups
                </button>
              )}
            </div>

            <div className="pt-1 flex items-center gap-2">
              <button
                type="button"
                onClick={onTestAlert}
                className="flex-1 py-1.5 px-3 text-[11px] font-semibold e6-key-quiet rounded-lg whitespace-nowrap cursor-pointer"
              >
                Test Alert (Toast + Popup + Chime)
              </button>
            </div>
          </div>

          {/* Recent Alert History */}
          <div className="max-h-[260px] overflow-y-auto thin-scroll">
            <div className="px-4 py-2 flex items-center justify-between text-[11px] text-[var(--e6-muted)] border-b border-[color-mix(in_srgb,var(--e6-ink)_7%,transparent)]">
              <span className="font-medium">Recent Triggers ({history.length})</span>
              {history.length > 0 && (
                <div className="flex items-center gap-2.5">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="inline-flex items-center gap-1 hover:text-[var(--e6-ink)] cursor-pointer"
                    >
                      <CheckCheck className="w-3 h-3" aria-hidden="true" />
                      <span>Read all</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClearHistory}
                    className="inline-flex items-center gap-1 hover:text-[var(--si-neg)] cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                </div>
              )}
            </div>

            {history.length === 0 ? (
              <p className="p-4 text-xs text-[var(--e6-muted)] leading-relaxed">
                No new alerts triggered yet. Existing headlines are baselined on first load—new
                verified catalysts detected on the 5-minute scan will appear here.
              </p>
            ) : (
              <div className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_7%,transparent)]">
                {history.slice(0, 12).map((item) => (
                  <button
                    key={`${item.key}-${item.detectedAt}`}
                    type="button"
                    onClick={() => {
                      if (!item.isTest && item.eventId) {
                        onSelectEvent(item.eventId);
                        setOpen(false);
                      }
                    }}
                    className={`w-full text-left px-4 py-2.5 hover:bg-[color-mix(in_srgb,var(--e6-ink)_3.5%,transparent)] transition-colors cursor-pointer ${
                      item.read ? 'opacity-75' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--e6-muted)]">
                      <span className="font-mono font-semibold text-[var(--e6-ink)]">
                        {item.symbol}
                        {item.isTest ? ' · Test' : ''}
                      </span>
                      <span
                        className={
                          item.verificationStatus === 'Officially confirmed'
                            ? 'text-[var(--si-pos)] font-medium'
                            : item.verificationStatus === 'Independently verified'
                            ? 'text-[var(--e6-accent)] font-medium'
                            : 'text-[var(--si-warn)]'
                        }
                      >
                        {item.verificationStatus}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--e6-ink-2)] line-clamp-2 leading-snug">
                      {item.headline}
                    </p>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[10px]">
                      <NewsTimestamp publishedAt={item.publishedAt} timeZone={timeZone} />
                      {item.timeframeSessions ? (
                        <span className="font-mono text-[var(--e6-muted)] whitespace-nowrap">
                          {item.timeframeSessions} sessions
                        </span>
                      ) : null}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface CatalystToastStackProps {
  toasts: CatalystAlertItem[];
  timeZone: TimeZoneCode;
  onDismiss: (key: string) => void;
  onOpenEvent: (item: CatalystAlertItem) => void;
}

export function CatalystToastStack({
  toasts,
  timeZone,
  onDismiss,
  onOpenEvent,
}: CatalystToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-5 right-3 sm:right-5 z-50 flex flex-col gap-2.5 w-[320px] sm:w-[360px] max-w-[calc(100vw-1.5rem)] pointer-events-none"
    >
      {toasts.slice(0, 3).map((item) => (
        <div
          key={`${item.key}-${item.detectedAt}`}
          className="pointer-events-auto e6-card p-3.5 shadow-lg transition-all duration-150"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--e6-muted)] min-w-0">
              <span className="font-mono font-bold text-[var(--e6-ink)]">
                {item.symbol}
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  item.verificationStatus === 'Officially confirmed'
                    ? 'text-[var(--si-pos)] font-semibold'
                    : item.verificationStatus === 'Independently verified'
                    ? 'text-[var(--e6-accent)] font-medium'
                    : 'text-[var(--si-warn)] font-medium'
                }
              >
                {item.verificationStatus}
              </span>
              {item.timeframeSessions ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[var(--e6-muted)]">
                    {item.timeframeSessions}D window
                  </span>
                </>
              ) : null}
              {item.isTest && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[var(--e6-accent)]">Test preview</span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(item.key)}
              aria-label={`Dismiss alert for ${item.symbol}`}
              className="p-0.5 text-[var(--e6-muted)] hover:text-[var(--e6-ink)] shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <p className="mt-1.5 text-xs font-medium text-[var(--e6-ink)] leading-snug line-clamp-2">
            {item.headline}
          </p>

          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="text-[10px] min-w-0">
              <NewsTimestamp publishedAt={item.publishedAt} timeZone={timeZone} />
            </div>
            {!item.isTest && (
              <button
                type="button"
                onClick={() => onOpenEvent(item)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--e6-accent)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Open</span>
                <ArrowRight className="w-3 h-3" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
