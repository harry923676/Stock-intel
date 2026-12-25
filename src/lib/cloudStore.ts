import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type { AlertRule, ConfidenceCategory, Watchlist } from '../types/market';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  buildSavedStockDocId,
  MAX_ALERT_LABEL,
  sanitizeDocId,
  sanitizeStockPayload,
  sanitizeWatchlistName,
} from './firestoreValidation';

export interface SavedStockInput {
  symbol: string;
  companyName?: string;
  exchanges?: 'NSE' | 'BSE' | 'NSE+BSE' | string;
  bseCode?: string;
  isin?: string;
  segment?: 'MAINBOARD' | 'SME' | 'OTHER' | string;
  lastClose?: number;
  lastChangePct?: number;
  tradeDate?: string;
}

export interface SavedListedStockRecord {
  id: string;
  ownerId: string;
  watchlistId: string;
  symbol: string;
  companyName: string;
  exchanges: 'NSE' | 'BSE' | 'NSE+BSE';
  bseCode?: string;
  isin?: string;
  segment: 'MAINBOARD' | 'SME' | 'OTHER';
  lastClose: number;
  lastChangePct: number;
  tradeDate: string;
}

export interface CloudWatchlistRecord {
  id: string;
  ownerId: string;
  name: string;
}

const VALID_CONFIDENCE: ReadonlySet<string> = new Set([
  'Very High',
  'High',
  'Moderate',
  'Low',
  'Insufficient evidence',
]);

const VALID_CHANNELS: ReadonlySet<string> = new Set(['Web', 'Push', 'Email', 'Telegram']);
const VALID_FREQUENCIES: ReadonlySet<string> = new Set([
  'Instant',
  'Hourly Digest',
  'End of Day',
]);

export async function createWatchlistCloud(
  uid: string,
  rawId: string,
  rawName: string
): Promise<string> {
  const watchlistId = sanitizeDocId(rawId, 'wl');
  const name = sanitizeWatchlistName(rawName);
  if (!name) throw new Error('Watchlist name cannot be empty.');

  const path = `users/${uid}/watchlists/${watchlistId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'watchlists', watchlistId), {
      ownerId: uid,
      name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return watchlistId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function renameWatchlistCloud(
  uid: string,
  watchlistId: string,
  rawName: string
): Promise<void> {
  const safeWlId = sanitizeDocId(watchlistId, 'wl');
  const name = sanitizeWatchlistName(rawName);
  if (!name) throw new Error('Watchlist name cannot be empty.');

  const path = `users/${uid}/watchlists/${safeWlId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'watchlists', safeWlId), {
      name,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteWatchlistCloud(
  uid: string,
  watchlistId: string,
  savedStockIds: string[]
): Promise<void> {
  const safeWlId = sanitizeDocId(watchlistId, 'wl');
  const path = `users/${uid}/watchlists/${safeWlId}`;

  try {
    // Delete child saved stocks first in chunks of 400 (Firestore batch limit is 500 ops).
    const chunkSize = 400;
    for (let i = 0; i < savedStockIds.length; i += chunkSize) {
      const batch = writeBatch(db);
      const chunk = savedStockIds.slice(i, i + chunkSize);
      for (const stockId of chunk) {
        batch.delete(doc(db, 'users', uid, 'savedStocks', stockId));
      }
      if (i + chunkSize >= savedStockIds.length) {
        batch.delete(doc(db, 'users', uid, 'watchlists', safeWlId));
      }
      await batch.commit();
    }
    if (savedStockIds.length === 0) {
      await deleteDoc(doc(db, 'users', uid, 'watchlists', safeWlId));
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveStockCloud(
  uid: string,
  watchlistId: string,
  stockInput: SavedStockInput
): Promise<string> {
  const safeWlId = sanitizeDocId(watchlistId, 'wl');
  const sanitized = sanitizeStockPayload(stockInput);
  if (!sanitized) {
    throw new Error(`Invalid stock symbol: ${stockInput.symbol}`);
  }

  const stockId = buildSavedStockDocId(safeWlId, sanitized.symbol);
  const path = `users/${uid}/savedStocks/${stockId}`;
  const ref = doc(db, 'users', uid, 'savedStocks', stockId);

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!snap.exists()) {
    try {
      await setDoc(ref, {
        ownerId: uid,
        watchlistId: safeWlId,
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  } else {
    const updatePayload: Record<string, unknown> = {
      companyName: sanitized.companyName,
      exchanges: sanitized.exchanges,
      segment: sanitized.segment,
      lastClose: sanitized.lastClose,
      lastChangePct: sanitized.lastChangePct,
      tradeDate: sanitized.tradeDate,
      updatedAt: serverTimestamp(),
    };
    if (sanitized.bseCode !== undefined) updatePayload.bseCode = sanitized.bseCode;
    if (sanitized.isin !== undefined) updatePayload.isin = sanitized.isin;
    try {
      await updateDoc(ref, updatePayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
  return stockId;
}

export async function removeStockCloud(
  uid: string,
  watchlistId: string,
  symbol: string
): Promise<void> {
  const safeWlId = sanitizeDocId(watchlistId, 'wl');
  const stockId = buildSavedStockDocId(safeWlId, symbol);
  const path = `users/${uid}/savedStocks/${stockId}`;

  try {
    await deleteDoc(doc(db, 'users', uid, 'savedStocks', stockId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertAlertRuleCloud(uid: string, rule: AlertRule): Promise<void> {
  const ruleId = sanitizeDocId(rule.id, 'rule');
  const path = `users/${uid}/alertRules/${ruleId}`;
  const ref = doc(db, 'users', uid, 'alertRules', ruleId);

  const label = (rule.label.trim() || 'Alert rule').slice(0, MAX_ALERT_LABEL);
  const minImpactPct = Number.isFinite(rule.minImpactPct)
    ? Math.max(0, Math.min(100, rule.minImpactPct))
    : 0;
  const minConfidence: ConfidenceCategory = VALID_CONFIDENCE.has(rule.minConfidence)
    ? rule.minConfidence
    : 'Moderate';
  const channel = VALID_CHANNELS.has(rule.channel) ? rule.channel : 'Web';
  const frequency = VALID_FREQUENCIES.has(rule.frequency) ? rule.frequency : 'Instant';

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  const payload = {
    label,
    enabled: Boolean(rule.enabled),
    minImpactPct,
    minConfidence,
    channel,
    frequency,
    updatedAt: serverTimestamp(),
  };

  if (!snap.exists()) {
    try {
      await setDoc(ref, { ownerId: uid, ...payload });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(ref, payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
}

export async function syncLocalListsToCloud(params: {
  uid: string;
  localWatchlists: Watchlist[];
  localAlerts: AlertRule[];
  existingCloudWatchlistIds: Set<string>;
  existingCloudStockIds: Set<string>;
  metadataBySymbol: Record<string, SavedStockInput>;
}): Promise<{ watchlistsSynced: number; stocksSynced: number; alertsSynced: number }> {
  const {
    uid,
    localWatchlists,
    localAlerts,
    existingCloudWatchlistIds,
    existingCloudStockIds,
    metadataBySymbol,
  } = params;

  let watchlistsSynced = 0;
  let stocksSynced = 0;
  let alertsSynced = 0;

  // Step 1: Commit all missing watchlists FIRST because savedStocks create rule checks exists(parent watchlist).
  const wlBatch = writeBatch(db);
  let wlBatchOps = 0;
  const createdWlIds = new Set<string>();

  for (const wl of localWatchlists) {
    const wlId = sanitizeDocId(wl.id, 'wl');
    const name = sanitizeWatchlistName(wl.name);
    if (!name || existingCloudWatchlistIds.has(wlId) || createdWlIds.has(wlId)) continue;
    wlBatch.set(doc(db, 'users', uid, 'watchlists', wlId), {
      ownerId: uid,
      name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    createdWlIds.add(wlId);
    wlBatchOps++;
    watchlistsSynced++;
  }

  if (wlBatchOps > 0) {
    try {
      await wlBatch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/watchlists`);
    }
  }

  // Step 2: Commit missing savedStocks + alert rules in chunked batches.
  const pendingStocks: Array<{ stockId: string; wlId: string; data: ReturnType<typeof sanitizeStockPayload> }> = [];
  for (const wl of localWatchlists) {
    const wlId = sanitizeDocId(wl.id, 'wl');
    for (const rawSym of wl.symbols) {
      const upper = rawSym.trim().toUpperCase();
      const stockId = buildSavedStockDocId(wlId, upper);
      if (existingCloudStockIds.has(stockId)) continue;
      const meta = metadataBySymbol[upper] ?? { symbol: upper };
      const sanitized = sanitizeStockPayload({ ...meta, symbol: upper });
      if (!sanitized) continue;
      pendingStocks.push({ stockId, wlId, data: sanitized });
    }
  }

  const chunkSize = 350;
  for (let i = 0; i < pendingStocks.length; i += chunkSize) {
    const batch = writeBatch(db);
    const chunk = pendingStocks.slice(i, i + chunkSize);
    for (const item of chunk) {
      if (!item.data) continue;
      batch.set(doc(db, 'users', uid, 'savedStocks', item.stockId), {
        ownerId: uid,
        watchlistId: item.wlId,
        ...item.data,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      stocksSynced++;
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/savedStocks`);
    }
  }

  for (const rule of localAlerts) {
    await upsertAlertRuleCloud(uid, rule);
    alertsSynced++;
  }

  return { watchlistsSynced, stocksSynced, alertsSynced };
}
