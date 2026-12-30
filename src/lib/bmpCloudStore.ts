import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type {
  BmpAlertItem,
  BmpImmutablePrediction,
  BmpPredictionOutcome,
  BmpScannerPreset,
} from '../types/bmp';
import { db, handleFirestoreError, OperationType } from './firebase';

const LOCAL_KEYS = {
  presets: 'stockintel_bmp_presets_v1',
  predictions: 'stockintel_bmp_predictions_v1',
  outcomes: 'stockintel_bmp_outcomes_v1',
  alerts: 'stockintel_bmp_alerts_v1',
  settings: 'stockintel_bmp_settings_v1',
};

function sanitizeId(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 80);
  return cleaned || `bmp_${Date.now()}`;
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
    // Storage quota or unavailable
  }
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

export function loadLocalBmpPresets(): BmpScannerPreset[] {
  return readLocal<BmpScannerPreset[]>(LOCAL_KEYS.presets, []);
}

export async function loadBmpPresets(uid: string | null): Promise<BmpScannerPreset[]> {
  if (!uid || !db) return loadLocalBmpPresets();
  const path = `users/${uid}/bmpPresets`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data.name ?? 'Preset'),
        settings: JSON.parse(String(data.settingsJson ?? '{}')),
        savedAt: String(data.savedAt ?? new Date().toISOString()),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return loadLocalBmpPresets();
  }
}

export async function saveBmpPreset(
  uid: string | null,
  preset: BmpScannerPreset
): Promise<void> {
  const id = sanitizeId(preset.id);
  const local = loadLocalBmpPresets().filter((p) => p.id !== id);
  writeLocal(LOCAL_KEYS.presets, [{ ...preset, id }, ...local].slice(0, 20));

  if (!uid || !db) return;
  const path = `users/${uid}/bmpPresets/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'bmpPresets', id), {
      ownerId: uid,
      id,
      name: preset.name.slice(0, 80),
      mode: preset.settings.mode,
      settingsJson: JSON.stringify(preset.settings),
      savedAt: preset.savedAt,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteBmpPreset(uid: string | null, presetId: string): Promise<void> {
  const id = sanitizeId(presetId);
  writeLocal(
    LOCAL_KEYS.presets,
    loadLocalBmpPresets().filter((p) => p.id !== id)
  );
  if (!uid || !db) return;
  const path = `users/${uid}/bmpPresets/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'bmpPresets', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Immutable Predictions (never update after creation!)
// ---------------------------------------------------------------------------

export function loadLocalBmpPredictions(): BmpImmutablePrediction[] {
  return readLocal<BmpImmutablePrediction[]>(LOCAL_KEYS.predictions, []);
}

export async function loadBmpPredictions(uid: string | null): Promise<BmpImmutablePrediction[]> {
  if (!uid || !db) return loadLocalBmpPredictions();
  const path = `users/${uid}/bmpPredictions`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return JSON.parse(String(data.payloadJson ?? '{}')) as BmpImmutablePrediction;
      })
      .filter((p) => Boolean(p.predictionId))
      .sort((a, b) => Date.parse(b.predictionTimestamp) - Date.parse(a.predictionTimestamp));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return loadLocalBmpPredictions();
  }
}

export async function recordImmutablePrediction(
  uid: string | null,
  prediction: BmpImmutablePrediction
): Promise<boolean> {
  const id = sanitizeId(prediction.predictionId);
  const existing = loadLocalBmpPredictions();
  if (existing.some((p) => p.predictionId === id)) {
    return false; // Immutable — never overwrite
  }
  const cleanPred = { ...prediction, predictionId: id };
  writeLocal(LOCAL_KEYS.predictions, [cleanPred, ...existing].slice(0, 500));

  if (!uid || !db) return true;
  const path = `users/${uid}/bmpPredictions/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'bmpPredictions', id), {
      ownerId: uid,
      predictionId: id,
      symbol: cleanPred.symbol.slice(0, 24),
      targetSession: cleanPred.targetSession.slice(0, 16),
      predictedDirection: cleanPred.predictedDirection,
      researchScore: cleanPred.researchScore,
      predictionTimestamp: cleanPred.predictionTimestamp,
      payloadJson: JSON.stringify(cleanPred),
    });
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Prediction Outcomes (stored separately from immutable predictions)
// ---------------------------------------------------------------------------

export function loadLocalBmpOutcomes(): BmpPredictionOutcome[] {
  return readLocal<BmpPredictionOutcome[]>(LOCAL_KEYS.outcomes, []);
}

export async function loadBmpOutcomes(uid: string | null): Promise<BmpPredictionOutcome[]> {
  if (!uid || !db) return loadLocalBmpOutcomes();
  const path = `users/${uid}/bmpPredictionOutcomes`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return JSON.parse(String(data.payloadJson ?? '{}')) as BmpPredictionOutcome;
      })
      .filter((o) => Boolean(o.outcomeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return loadLocalBmpOutcomes();
  }
}

export async function saveBmpOutcome(
  uid: string | null,
  outcome: BmpPredictionOutcome
): Promise<void> {
  const id = sanitizeId(outcome.outcomeId);
  const existing = loadLocalBmpOutcomes().filter((o) => o.predictionId !== outcome.predictionId);
  const cleanOut = { ...outcome, outcomeId: id };
  writeLocal(LOCAL_KEYS.outcomes, [cleanOut, ...existing].slice(0, 500));

  if (!uid || !db) return;
  const path = `users/${uid}/bmpPredictionOutcomes/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'bmpPredictionOutcomes', id), {
      ownerId: uid,
      outcomeId: id,
      predictionId: sanitizeId(outcome.predictionId),
      targetSession: outcome.targetSession.slice(0, 16),
      closingTargetAchieved: Boolean(outcome.closingTargetAchieved),
      evaluatedAt: outcome.evaluatedAt,
      payloadJson: JSON.stringify(cleanOut),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------

export function loadLocalBmpAlerts(): BmpAlertItem[] {
  return readLocal<BmpAlertItem[]>(LOCAL_KEYS.alerts, []);
}

export async function loadBmpAlerts(uid: string | null): Promise<BmpAlertItem[]> {
  if (!uid || !db) return loadLocalBmpAlerts();
  const path = `users/${uid}/bmpAlerts`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          ...(JSON.parse(String(data.payloadJson ?? '{}')) as BmpAlertItem),
          read: Boolean(data.read),
          dismissed: Boolean(data.dismissed),
        };
      })
      .filter((a) => Boolean(a.id))
      .sort((a, b) => Date.parse(b.predictionTimestamp) - Date.parse(a.predictionTimestamp));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return loadLocalBmpAlerts();
  }
}

export async function upsertBmpAlert(
  uid: string | null,
  alert: BmpAlertItem
): Promise<void> {
  const id = sanitizeId(alert.id);
  const existing = loadLocalBmpAlerts();
  // Deduplicate by fingerprint
  if (existing.some((a) => a.fingerprint === alert.fingerprint && a.id !== id)) {
    return;
  }
  const cleanAlert = { ...alert, id };
  writeLocal(
    LOCAL_KEYS.alerts,
    [cleanAlert, ...existing.filter((a) => a.id !== id)].slice(0, 200)
  );

  if (!uid || !db) return;
  const path = `users/${uid}/bmpAlerts/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'bmpAlerts', id), {
      ownerId: uid,
      id,
      fingerprint: alert.fingerprint.slice(0, 120),
      symbol: alert.symbol.slice(0, 24),
      read: Boolean(alert.read),
      dismissed: Boolean(alert.dismissed),
      predictionTimestamp: alert.predictionTimestamp,
      payloadJson: JSON.stringify(cleanAlert),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateBmpAlertState(
  uid: string | null,
  alertId: string,
  patch: { read?: boolean; dismissed?: boolean }
): Promise<void> {
  const id = sanitizeId(alertId);
  const updated = loadLocalBmpAlerts().map((a) => (a.id === id ? { ...a, ...patch } : a));
  writeLocal(LOCAL_KEYS.alerts, updated);

  if (!uid || !db) return;
  const path = `users/${uid}/bmpAlerts/${id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'bmpAlerts', id), {
      ...(patch.read !== undefined ? { read: Boolean(patch.read) } : {}),
      ...(patch.dismissed !== undefined ? { dismissed: Boolean(patch.dismissed) } : {}),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
