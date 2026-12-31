import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type {
  BacktestSummary,
  PatternAlertItem,
  PatternScannerConfig,
  PatternScannerPreset,
} from '../types/patterns';
import { DEFAULT_PATTERN_SCANNER_CONFIG } from '../types/patterns';
import { db, handleFirestoreError, OperationType } from './firebase';

const LOCAL_KEYS = {
  presets: 'stockintel_pattern_presets_v1',
  config: 'stockintel_pattern_config_v1',
  alerts: 'stockintel_pattern_alerts_v1',
  backtest: 'stockintel_pattern_backtest_v1',
};

function sanitizeId(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 80);
  return cleaned || `pat_${Date.now()}`;
}

function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocal<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota
  }
}

export function loadLocalScannerConfig(): PatternScannerConfig {
  const stored = readLocal<Partial<PatternScannerConfig>>(LOCAL_KEYS.config, {});
  return { ...DEFAULT_PATTERN_SCANNER_CONFIG, ...stored };
}

export function saveLocalScannerConfig(cfg: PatternScannerConfig): void {
  writeLocal(LOCAL_KEYS.config, cfg);
}

// ---------------------------------------------------------------------------
// Custom Scanner Presets & Configurations
// ---------------------------------------------------------------------------

export function loadLocalPatternPresets(): PatternScannerPreset[] {
  return readLocal<PatternScannerPreset[]>(LOCAL_KEYS.presets, []);
}

export async function loadPatternPresets(uid: string | null): Promise<PatternScannerPreset[]> {
  if (!uid || !db) return loadLocalPatternPresets();
  const path = `users/${uid}/patternPresets`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return JSON.parse(String(data.payloadJson ?? '{}')) as PatternScannerPreset;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return loadLocalPatternPresets();
  }
}

export async function savePatternPreset(
  uid: string | null,
  preset: PatternScannerPreset
): Promise<void> {
  const id = sanitizeId(preset.id);
  const clean: PatternScannerPreset = {
    ...preset,
    id,
    name: preset.name.trim().slice(0, 80) || 'Custom Preset',
    isBuiltIn: false,
  };
  const local = loadLocalPatternPresets().filter((p) => p.id !== id);
  writeLocal(LOCAL_KEYS.presets, [clean, ...local].slice(0, 25));

  if (!uid || !db) return;
  const path = `users/${uid}/patternPresets/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'patternPresets', id), {
      ownerId: uid,
      id,
      name: clean.name,
      payloadJson: JSON.stringify(clean).slice(0, 24000),
      savedAt: clean.savedAt.slice(0, 40),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deletePatternPreset(uid: string | null, presetId: string): Promise<void> {
  const id = sanitizeId(presetId);
  writeLocal(
    LOCAL_KEYS.presets,
    loadLocalPatternPresets().filter((p) => p.id !== id)
  );
  if (!uid || !db) return;
  const path = `users/${uid}/patternPresets/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'patternPresets', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Alerts History (Deduplicated)
// ---------------------------------------------------------------------------

export function loadLocalPatternAlerts(): PatternAlertItem[] {
  return readLocal<PatternAlertItem[]>(LOCAL_KEYS.alerts, []);
}

export async function syncPatternAlertsToCloud(
  uid: string | null,
  alerts: PatternAlertItem[]
): Promise<void> {
  writeLocal(LOCAL_KEYS.alerts, alerts.slice(0, 200));
  if (!uid || !db || alerts.length === 0) return;

  // Store up to top 20 recent alerts efficiently without burning Firestore write quota
  for (const a of alerts.slice(0, 20)) {
    const id = sanitizeId(a.id);
    const path = `users/${uid}/patternAlerts/${id}`;
    try {
      await setDoc(doc(db, 'users', uid, 'patternAlerts', id), {
        ownerId: uid,
        id,
        fingerprint: a.fingerprint.slice(0, 160),
        symbol: a.symbol.slice(0, 32),
        read: Boolean(a.read),
        dismissed: Boolean(a.dismissed),
        triggeredAt: a.triggeredAt.slice(0, 40),
        payloadJson: JSON.stringify({ ...a, id }).slice(0, 16000),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }
}

export async function updatePatternAlertCloud(
  uid: string | null,
  alertId: string,
  patch: { read?: boolean; dismissed?: boolean }
): Promise<void> {
  const id = sanitizeId(alertId);
  const next = loadLocalPatternAlerts().map((a) => (a.id === id ? { ...a, ...patch } : a));
  writeLocal(LOCAL_KEYS.alerts, next);

  if (!uid || !db) return;
  const path = `users/${uid}/patternAlerts/${id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'patternAlerts', id), {
      ...(patch.read !== undefined ? { read: Boolean(patch.read) } : {}),
      ...(patch.dismissed !== undefined ? { dismissed: Boolean(patch.dismissed) } : {}),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Backtest Summary Persistence
// ---------------------------------------------------------------------------

export function loadLocalPatternBacktest(): BacktestSummary | null {
  return readLocal<BacktestSummary | null>(LOCAL_KEYS.backtest, null);
}

export async function savePatternBacktest(
  uid: string | null,
  summary: BacktestSummary
): Promise<void> {
  const compact: BacktestSummary = {
    ...summary,
    occurrences: summary.occurrences.slice(0, 120),
  };
  writeLocal(LOCAL_KEYS.backtest, compact);
  if (!uid || !db) return;

  const id = 'latest_nifty500_backtest';
  const path = `users/${uid}/patternBacktests/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'patternBacktests', id), {
      ownerId: uid,
      id,
      runAt: summary.runAt.slice(0, 40),
      totalOccurrences: summary.totalOccurrences,
      payloadJson: JSON.stringify(compact).slice(0, 120000),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
