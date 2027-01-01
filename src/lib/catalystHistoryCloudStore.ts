import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  upgradePendingRecordWindow,
  type CatalystHistoryRecord,
} from './catalystHistoryEngine';
import { db, handleFirestoreError, OperationType } from './firebase';

export interface CloudCatalystHistoryMeta {
  status: string;
  outcome: string;
  lastCheckedAt: string | null;
  sessionsObserved?: number;
  peakHigh?: number | null;
  peakLow?: number | null;
}

function splitRecordPayload(rec: CatalystHistoryRecord): {
  predictionJson: string;
  outcomeJson: string;
} {
  const predictionPart = {
    companyName: rec.companyName.slice(0, 120),
    headline: rec.headline.slice(0, 320),
    sourceName: rec.sourceName.slice(0, 80),
    sourceUrl: rec.sourceUrl ? rec.sourceUrl.slice(0, 500) : null,
    verificationStatus: rec.verificationStatus,
    recordedAt: rec.recordedAt,
    issuedDate: rec.issuedDate,
    predictedPctLow: rec.predictedPctLow,
    predictedPctHigh: rec.predictedPctHigh,
    targetPriceLow: rec.targetPriceLow,
    targetPriceHigh: rec.targetPriceHigh,
    targetPointsLow: rec.targetPointsLow,
    targetPointsHigh: rec.targetPointsHigh,
    horizon: rec.horizon.slice(0, 60),
    timeframeSessions: rec.timeframeSessions,
  };
  const outcomePart = {
    fullBandHit: rec.fullBandHit,
    sessionsObserved: rec.sessionsObserved,
    peakHigh: rec.peakHigh,
    peakLow: rec.peakLow,
    mfePct: rec.mfePct,
    maePct: rec.maePct,
    mfePoints: rec.mfePoints,
    maePoints: rec.maePoints,
    actualPct: rec.actualPct,
    targetHitDate: rec.targetHitDate,
    daysToHit: rec.daysToHit,
    evaluatedAt: rec.evaluatedAt,
    effectiveTimeframeSessions: rec.timeframeSessions,
    effectiveHorizon: rec.horizon.slice(0, 60),
    upgradedFromSessions: rec.upgradedFromSessions ?? null,
  };
  return {
    predictionJson: JSON.stringify(predictionPart).slice(0, 8000),
    outcomeJson: JSON.stringify(outcomePart).slice(0, 4000),
  };
}

/**
 * Loads up to 200 persisted catalyst history records for the signed-in user.
 */
export async function loadCatalystHistoryCloud(
  uid: string
): Promise<CatalystHistoryRecord[]> {
  if (!uid || !db) return [];
  const path = `users/${uid}/catalystHistory`;
  try {
    const q = query(
      collection(db, 'users', uid, 'catalystHistory'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    const items: CatalystHistoryRecord[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      try {
        const pred = JSON.parse(String(data.predictionJson || '{}')) as Partial<CatalystHistoryRecord>;
        const out = JSON.parse(String(data.outcomeJson || '{}')) as Partial<CatalystHistoryRecord> & {
          effectiveTimeframeSessions?: number;
          effectiveHorizon?: string;
        };
        const rawRec: CatalystHistoryRecord = {
          id: String(data.id || d.id),
          symbol: String(data.symbol || ''),
          issuedAt: String(data.issuedAt || ''),
          direction: data.direction === 'Negative' ? 'Negative' : 'Positive',
          entryPrice: Number(data.entryPrice || 0),
          status: data.status === 'Evaluated' ? 'Evaluated' : 'Pending',
          outcome:
            data.outcome === 'Target Hit' ||
            data.outcome === 'Direction Right' ||
            data.outcome === 'Wrong Direction'
              ? data.outcome
              : 'Pending',
          lastCheckedAt: data.lastCheckedAt ? String(data.lastCheckedAt) : null,
          companyName: String(pred.companyName || data.symbol || ''),
          headline: String(pred.headline || ''),
          sourceName: String(pred.sourceName || 'Financial News'),
          sourceUrl: pred.sourceUrl ? String(pred.sourceUrl) : null,
          verificationStatus: pred.verificationStatus ?? 'Partially verified',
          recordedAt: String(pred.recordedAt || data.issuedAt || ''),
          issuedDate: String(pred.issuedDate || String(data.issuedAt || '').slice(0, 10)),
          predictedPctLow: Number(pred.predictedPctLow ?? 0),
          predictedPctHigh: Number(pred.predictedPctHigh ?? 0),
          targetPriceLow: Number(pred.targetPriceLow ?? 0),
          targetPriceHigh: Number(pred.targetPriceHigh ?? 0),
          targetPointsLow: Number(pred.targetPointsLow ?? 0),
          targetPointsHigh: Number(pred.targetPointsHigh ?? 0),
          horizon: String(out.effectiveHorizon || pred.horizon || '5 trading sessions'),
          timeframeSessions: Number(out.effectiveTimeframeSessions ?? pred.timeframeSessions ?? 5),
          upgradedFromSessions:
            typeof out.upgradedFromSessions === 'number' ? out.upgradedFromSessions : null,
          fullBandHit: Boolean(out.fullBandHit),
          sessionsObserved: Number(out.sessionsObserved ?? 0),
          peakHigh: typeof out.peakHigh === 'number' ? out.peakHigh : null,
          peakLow: typeof out.peakLow === 'number' ? out.peakLow : null,
          mfePct: typeof out.mfePct === 'number' ? out.mfePct : null,
          maePct: typeof out.maePct === 'number' ? out.maePct : null,
          mfePoints: typeof out.mfePoints === 'number' ? out.mfePoints : null,
          maePoints: typeof out.maePoints === 'number' ? out.maePoints : null,
          actualPct: typeof out.actualPct === 'number' ? out.actualPct : null,
          targetHitDate: typeof out.targetHitDate === 'string' ? out.targetHitDate : null,
          daysToHit: typeof out.daysToHit === 'number' ? out.daysToHit : null,
          evaluatedAt: typeof out.evaluatedAt === 'string' ? out.evaluatedAt : null,
        };
        items.push(upgradePendingRecordWindow(rawRec).record);
      } catch {
        // Skip malformed legacy doc
      }
    }
    return items.sort((a, b) => {
      const ta = Date.parse(a.issuedAt || a.recordedAt);
      const tb = Date.parse(b.issuedAt || b.recordedAt);
      const na = Number.isFinite(ta) ? ta : 0;
      const nb = Number.isFinite(tb) ? tb : 0;
      if (na !== nb) return nb - na;
      return b.id.localeCompare(a.id);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

/**
 * Syncs newly captured or newly evaluated catalyst history records to Firestore.
 * Existing docs only receive outcome updates so original prediction fields stay immutable.
 */
export async function syncCatalystHistoryToCloud(
  uid: string,
  records: CatalystHistoryRecord[],
  existingCloudMap: Map<string, CloudCatalystHistoryMeta>
): Promise<number> {
  if (!uid || !db || records.length === 0) return 0;
  let synced = 0;

  for (const rec of records.slice(0, 100)) {
    const safeId = rec.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    if (!safeId || !rec.symbol || !Number.isFinite(rec.entryPrice) || rec.entryPrice <= 0) {
      continue;
    }
    const { predictionJson, outcomeJson } = splitRecordPayload(rec);
    const existing = existingCloudMap.get(safeId);
    const docRef = doc(db, 'users', uid, 'catalystHistory', safeId);
    const path = `users/${uid}/catalystHistory/${safeId}`;
    const lastCheckedIso = (rec.lastCheckedAt || new Date().toISOString()).slice(0, 40);

    if (!existing) {
      try {
        await setDoc(docRef, {
          ownerId: uid,
          id: safeId,
          symbol: rec.symbol.slice(0, 32),
          issuedAt: (rec.issuedAt || '').slice(0, 40),
          direction: rec.direction,
          entryPrice: rec.entryPrice,
          status: rec.status,
          outcome: rec.outcome,
          predictionJson,
          outcomeJson,
          lastCheckedAt: lastCheckedIso,
        });
        existingCloudMap.set(safeId, {
          status: rec.status,
          outcome: rec.outcome,
          lastCheckedAt: lastCheckedIso,
          sessionsObserved: rec.sessionsObserved,
          peakHigh: rec.peakHigh,
          peakLow: rec.peakLow,
        });
        synced += 1;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
      continue;
    }

    // Only write outcome update when evaluation status, outcome, or observed price stats actually changed
    if (
      existing.status === rec.status &&
      existing.outcome === rec.outcome &&
      (existing.sessionsObserved ?? 0) === rec.sessionsObserved &&
      (existing.peakHigh ?? null) === (rec.peakHigh ?? null) &&
      (existing.peakLow ?? null) === (rec.peakLow ?? null)
    ) {
      continue;
    }

    try {
      await updateDoc(docRef, {
        status: rec.status,
        outcome: rec.outcome,
        outcomeJson,
        lastCheckedAt: lastCheckedIso,
      });
      existingCloudMap.set(safeId, {
        status: rec.status,
        outcome: rec.outcome,
        lastCheckedAt: lastCheckedIso,
        sessionsObserved: rec.sessionsObserved,
        peakHigh: rec.peakHigh,
        peakLow: rec.peakLow,
      });
      synced += 1;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
  return synced;
}
