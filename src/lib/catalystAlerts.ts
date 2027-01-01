import type {
  ImpactDirection,
  NewsIntelligenceEvent,
  VerificationStatus,
} from '../types/market.ts';
import { resolveEventSeverityWindow } from './quantEngine.ts';

export const CATALYST_ALERT_POLL_MS = 5 * 60 * 1000;
export const MAX_SEEN_ALERT_KEYS = 200;
export const MAX_ALERT_HISTORY = 40;

const STORAGE_PREFS_KEY = 'stockintel.catalystAlerts.prefs.v1';
const STORAGE_SEEN_KEY = 'stockintel.catalystAlerts.seen.v1';
const STORAGE_HISTORY_KEY = 'stockintel.catalystAlerts.history.v1';

export const ALERT_QUALIFYING_STATUSES: ReadonlySet<VerificationStatus> = new Set([
  'Officially confirmed',
  'Independently verified',
  'Partially verified',
]);

export interface CatalystAlertPrefs {
  autoScanEnabled: boolean;
  soundEnabled: boolean;
}

export interface CatalystAlertItem {
  key: string;
  eventId: string;
  symbol: string;
  companyName: string;
  headline: string;
  verificationStatus: VerificationStatus;
  impactDirection: ImpactDirection;
  publishedAt: string;
  detectedAt: string;
  read: boolean;
  isTest?: boolean;
  horizon?: string;
  timeframeSessions?: number;
}

export type BrowserNotificationPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export const DEFAULT_ALERT_PREFS: CatalystAlertPrefs = {
  autoScanEnabled: true,
  soundEnabled: true,
};

export function isQualifyingVerificationStatus(status: VerificationStatus): boolean {
  return ALERT_QUALIFYING_STATUSES.has(status);
}

/**
 * Deterministic fingerprint independent of array-index IDs so re-sorting or
 * inserting newer RSS items never causes duplicate alerts for the same story.
 */
export function getCatalystAlertKey(
  event: Pick<NewsIntelligenceEvent, 'symbol' | 'publishedAt' | 'headline'>
): string {
  const sym = (event.symbol || 'UNKNOWN').trim().toUpperCase();
  const datePart = (event.publishedAt || '').slice(0, 10) || 'undated';
  const normHeadline = (event.headline || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 64);
  return `${sym}|${datePart}|${normHeadline}`;
}

export interface DetectAlertsResult {
  newAlerts: CatalystAlertItem[];
  updatedSeenKeys: string[];
  initialized: boolean;
}

/**
 * Pure detector for qualifying new catalysts.
 * On first load (isBaselineInit = true), seeds seenKeys without firing alerts
 * so users are not flooded with pre-existing items.
 */
export function detectNewCatalystAlerts(
  events: NewsIntelligenceEvent[],
  existingSeenKeys: string[],
  isBaselineInit: boolean,
  nowIso: string = new Date().toISOString(),
  maxSeen: number = MAX_SEEN_ALERT_KEYS
): DetectAlertsResult {
  const seenSet = new Set(existingSeenKeys);
  const appendedKeys: string[] = [];
  const newAlerts: CatalystAlertItem[] = [];

  for (const ev of events) {
    if (!isQualifyingVerificationStatus(ev.verificationStatus)) continue;
    // Never fire an alert for an unconfirmed / conflicting directional label
    if (
      ev.priceConfirmation !== undefined &&
      ev.priceConfirmation !== 'CONFIRMED'
    ) {
      continue;
    }
    const key = getCatalystAlertKey(ev);
    if (seenSet.has(key)) continue;
    seenSet.add(key);
    appendedKeys.push(key);

    if (!isBaselineInit) {
      const severityWin = resolveEventSeverityWindow(ev.expectedPctLow, ev.expectedPctHigh);
      newAlerts.push({
        key,
        eventId: ev.id,
        symbol: ev.symbol,
        companyName: ev.companyName,
        headline: ev.headline,
        verificationStatus: ev.verificationStatus,
        impactDirection: ev.impactDirection,
        publishedAt: ev.publishedAt,
        detectedAt: nowIso,
        read: false,
        horizon: severityWin.horizon,
        timeframeSessions: severityWin.sessions,
      });
    }
  }

  // Keep the most recent maxSeen fingerprints
  const merged = [...existingSeenKeys, ...appendedKeys];
  const updatedSeenKeys =
    merged.length > maxSeen ? merged.slice(merged.length - maxSeen) : merged;

  return {
    newAlerts,
    updatedSeenKeys,
    initialized: true,
  };
}

export function loadAlertPrefs(): CatalystAlertPrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_ALERT_PREFS };
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFS_KEY);
    if (!raw) return { ...DEFAULT_ALERT_PREFS };
    const parsed = JSON.parse(raw) as Partial<CatalystAlertPrefs>;
    return {
      autoScanEnabled:
        typeof parsed.autoScanEnabled === 'boolean' ? parsed.autoScanEnabled : true,
      soundEnabled: typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
    };
  } catch {
    return { ...DEFAULT_ALERT_PREFS };
  }
}

export function saveAlertPrefs(prefs: CatalystAlertPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Non-fatal in private/quota-restricted browsers
  }
}

export function loadSeenAlertKeys(): { keys: string[]; initialized: boolean } {
  if (typeof window === 'undefined') return { keys: [], initialized: false };
  try {
    const raw = window.localStorage.getItem(STORAGE_SEEN_KEY);
    if (!raw) return { keys: [], initialized: false };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { keys: [], initialized: false };
    return {
      keys: parsed.filter((x): x is string => typeof x === 'string').slice(-MAX_SEEN_ALERT_KEYS),
      initialized: true,
    };
  } catch {
    return { keys: [], initialized: false };
  }
}

export function saveSeenAlertKeys(keys: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      STORAGE_SEEN_KEY,
      JSON.stringify(keys.slice(-MAX_SEEN_ALERT_KEYS))
    );
  } catch {
    // Non-fatal
  }
}

export function loadAlertHistory(): CatalystAlertItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_ALERT_HISTORY) as CatalystAlertItem[];
  } catch {
    return [];
  }
}

export function saveAlertHistory(items: CatalystAlertItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      STORAGE_HISTORY_KEY,
      JSON.stringify(items.slice(0, MAX_ALERT_HISTORY))
    );
  } catch {
    // Non-fatal
  }
}

export function getNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function sendBrowserCatalystNotification(
  item: CatalystAlertItem,
  onClick?: (item: CatalystAlertItem) => void
): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  try {
    const windowSuffix = item.timeframeSessions ? ` (up to ${item.timeframeSessions} sessions)` : '';
    const n = new Notification(`${item.symbol} · ${item.verificationStatus}${windowSuffix}`, {
      body: item.headline,
      tag: item.key,
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus errors in restricted frames
      }
      onClick?.(item);
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

let sharedAudioCtx: AudioContext | null = null;

/**
 * Gentle dual-tone Web Audio API chime (A5 -> E6). Zero external audio assets.
 * Fails silently if the browser blocks autoplay prior to user interaction.
 */
export function playCatalystChime(): boolean {
  if (typeof window === 'undefined') return false;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return false;
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    const ctx = sharedAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const notes = [
      { freq: 880, start: 0, dur: 0.22, peak: 0.1 },
      { freq: 1318.5, start: 0.14, dur: 0.34, peak: 0.085 },
    ];
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(note.peak, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.dur + 0.02);
    }
    return true;
  } catch {
    return false;
  }
}
