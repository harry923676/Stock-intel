import { useMemo, useRef, useState } from 'react';
import {
  Bell,
  Check,
  Database,
  Download,
  FileSpreadsheet,
  History,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BMP_CSV_TEMPLATES,
  buildCsvDocument,
  formatCr,
  formatExactPct,
  formatInr,
  MODE_DEFAULT_PRESETS,
  triggerBrowserDownload,
  type BmpTemplateKind,
} from '../../lib/bmpCore';
import {
  computeBacktestMetrics,
  evaluatePredictionOutcome,
  REGRESSION_RESEARCH_CASES,
} from '../../lib/bmpAnalytics';
import { readJsonSafe } from '../../lib/httpJson';
import type {
  BmpAlertItem,
  BmpCalibrationSummary,
  BmpImmutablePrediction,
  BmpMissedOpportunity,
  BmpPredictionOutcome,
  BmpProviderHealth,
  BmpScannerPreset,
  BmpScannerSettings,
  BmpScanMode,
} from '../../types/bmp';

interface AnalyticsPanelsProps {
  subsection: 'history' | 'backtest' | 'missed' | 'alerts' | 'health' | 'settings';
  settings: BmpScannerSettings;
  onChangeSettings: (next: BmpScannerSettings) => void;
  presets: BmpScannerPreset[];
  onSavePreset: (name: string, settings: BmpScannerSettings) => Promise<void>;
  onDeletePreset: (id: string) => Promise<void>;
  predictions: BmpImmutablePrediction[];
  outcomes: BmpPredictionOutcome[];
  onSaveOutcome: (out: BmpPredictionOutcome) => Promise<void>;
  missedOpportunities: BmpMissedOpportunity[];
  alerts: BmpAlertItem[];
  onUpdateAlert: (id: string, patch: { read?: boolean; dismissed?: boolean }) => Promise<void>;
  providers: BmpProviderHealth[];
  importedCounts: Record<string, number>;
  onRefreshHealth: () => Promise<void>;
  onInspectSymbol: (symbol: string) => void;
  calibration?: BmpCalibrationSummary | null;
  onCalibrationUpdated?: (next: BmpCalibrationSummary) => void;
}

export function BmpAnalyticsPanels({
  subsection,
  settings,
  onChangeSettings,
  presets,
  onSavePreset,
  onDeletePreset,
  predictions,
  outcomes,
  onSaveOutcome,
  missedOpportunities,
  alerts,
  onUpdateAlert,
  providers,
  importedCounts,
  onRefreshHealth,
  onInspectSymbol,
  calibration,
  onCalibrationUpdated,
}: AnalyticsPanelsProps) {
  const [calHorizon, setCalHorizon] = useState<'1' | '3' | '5'>('3');
  const [training, setTraining] = useState(false);
  const [trainError, setTrainError] = useState<string | null>(null);

  const handleRecalibrate = async () => {
    setTraining(true);
    setTrainError(null);
    try {
      const resp = await fetch('/api/bmp/calibration/train', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPct: 10, step: 2 }),
      });
      const data = await readJsonSafe<{ calibration?: BmpCalibrationSummary; error?: string }>(resp);
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      if (data.calibration && onCalibrationUpdated) {
        onCalibrationUpdated(data.calibration);
      }
    } catch (err) {
      setTrainError(err instanceof Error ? err.message : 'Recalibration failed.');
    } finally {
      setTraining(false);
    }
  };
  const [presetName, setPresetName] = useState('');
  const [importKind, setImportKind] = useState<BmpTemplateKind>('historical_events');
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Manual outcome entry for immutable ledger
  const [evalPredId, setEvalPredId] = useState<string | null>(null);
  const [evalOpen, setEvalOpen] = useState('');
  const [evalHigh, setEvalHigh] = useState('');
  const [evalLow, setEvalLow] = useState('');
  const [evalClose, setEvalClose] = useState('');

  // Missed opportunity filter
  const [missedFilter, setMissedFilter] = useState<string>('ALL');

  const outcomeMap = useMemo(() => {
    const m = new Map<string, BmpPredictionOutcome>();
    for (const o of outcomes) m.set(o.predictionId, o);
    return m;
  }, [outcomes]);

  const backtestMetrics = useMemo(
    () =>
      computeBacktestMetrics({
        mode: settings.mode,
        strategy: `${settings.mode} Rule Baseline`,
        predictions,
        outcomes,
        missedOpportunitiesCount: missedOpportunities.length,
      }),
    [settings.mode, predictions, outcomes, missedOpportunities.length]
  );

  const filteredMissed = useMemo(() => {
    if (missedFilter === 'ALL') return missedOpportunities;
    return missedOpportunities.filter((m) => m.rootCause === missedFilter);
  }, [missedOpportunities, missedFilter]);

  const handleEvaluateOutcome = async (pred: BmpImmutablePrediction) => {
    const openP = Number(evalOpen);
    const highP = Number(evalHigh);
    const lowP = Number(evalLow);
    const closeP = Number(evalClose);
    if (![openP, highP, lowP, closeP].every((n) => Number.isFinite(n) && n > 0)) return;
    const out = evaluatePredictionOutcome(pred, {
      openPrice: openP,
      dayHigh: highP,
      dayLow: lowP,
      closePrice: closeP,
      targetPct: settings.targetMovementPct,
    });
    await onSaveOutcome(out);
    setEvalPredId(null);
    setEvalOpen('');
    setEvalHigh('');
    setEvalLow('');
    setEvalClose('');
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    setImportStatus(null);
    try {
      const text = await file.text();
      let rows: Array<Record<string, unknown>> = [];
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed)) throw new Error('JSON file must contain an array of records.');
        rows = parsed.slice(0, 5000);
      } else {
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lines.length < 2) throw new Error('CSV must include a header row and at least one data row.');
        const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
        for (const line of lines.slice(1, 5001)) {
          const vals = line.split(',').map((v) => v.trim().replace(/^"|"$/g, ''));
          const row: Record<string, unknown> = {};
          headers.forEach((h, i) => {
            row[h] = vals[i] ?? '';
          });
          rows.push(row);
        }
      }
      const resp = await fetch('/api/bmp/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: importKind, rows }),
      });
      const data = await readJsonSafe<{ warning?: string; rowsAccepted?: number; error?: string }>(
        resp,
        'Import failed.'
      );
      if (!resp.ok) throw new Error(data.error || 'Import failed.');
      setImportStatus(
        data.warning || `Successfully validated and imported ${data.rowsAccepted ?? rows.length} ${importKind} rows.`
      );
      await onRefreshHealth();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to parse uploaded file.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const requestBrowserNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      await Notification.requestPermission();
    } catch {
      // Ignored if blocked
    }
  };

  // -------------------------------------------------------------------------
  // Historical Predictions
  // -------------------------------------------------------------------------
  if (subsection === 'history') {
    return (
      <div className="e6-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-[var(--e6-ink)] flex items-center gap-2">
              <History className="w-4 h-4 text-[var(--si-violet)]" />
              Immutable Historical Predictions Ledger
            </h3>
            <p className="text-xs text-[var(--e6-muted)]">
              Original prediction records are locked (update/delete denied in Firestore rules). Outcomes are evaluated and stored separately.
            </p>
          </div>
          {predictions.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const csv = buildCsvDocument(
                  ['predictionId', 'symbol', 'targetSession', 'direction', 'researchScore', 'prevAdjClose', 'actualReturnPct', 'targetAchieved'],
                  predictions.map((p) => {
                    const o = outcomeMap.get(p.predictionId);
                    return [
                      p.predictionId,
                      p.symbol,
                      p.targetSession,
                      p.predictedDirection,
                      p.researchScore,
                      p.previousAdjustedClose,
                      o ? o.actualDailyReturnPct.toFixed(2) : '',
                      o ? String(o.closingTargetAchieved) : '',
                    ];
                  })
                );
                triggerBrowserDownload('bmp_prediction_ledger.csv', csv, 'text/csv;charset=utf-8');
              }}
              className="e6-key-quiet px-3 py-1.5 text-xs font-medium flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
          )}
        </div>

        {predictions.length === 0 ? (
          <div className="e6-pocket p-6 text-center text-xs text-[var(--e6-muted)]">
            No immutable predictions logged yet. Open any stock in the Investigation Panel and click <strong>Log Immutable Record</strong> before market outcomes are known.
          </div>
        ) : (
          <div className="overflow-x-auto thin-scroll">
            <table className="w-full text-xs">
              <thead>
                <tr className="e6-table-header text-left">
                  <th className="py-2 px-2">Session</th>
                  <th className="py-2 px-2">Symbol</th>
                  <th className="py-2 px-2">Mode</th>
                  <th className="py-2 px-2">Dir</th>
                  <th className="py-2 px-2 text-right">Prev Adj Close</th>
                  <th className="py-2 px-2 text-right">Score</th>
                  <th className="py-2 px-2">Outcome</th>
                  <th className="py-2 px-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--e6-muted)]/15">
                {predictions.map((p) => {
                  const out = outcomeMap.get(p.predictionId);
                  return (
                    <tr key={p.predictionId} className="hover:bg-black/5 dark:hover:bg-white/5">
                      <td className="py-2 px-2 font-mono">{p.targetSession}</td>
                      <td className="py-2 px-2 font-mono font-semibold">{p.symbol}</td>
                      <td className="py-2 px-2 font-mono text-[10px]">{p.mode}</td>
                      <td className="py-2 px-2 font-mono">{p.predictedDirection}</td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums">{formatInr(p.previousAdjustedClose)}</td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums">{p.researchScore}</td>
                      <td className="py-2 px-2">
                        {out ? (
                          <span className={`font-mono ${out.closingTargetAchieved ? 'text-[var(--si-pos)]' : 'text-[var(--e6-muted)]'}`}>
                            {formatExactPct(out.actualDailyReturnPct)} · {out.closingTargetAchieved ? 'HIT' : 'MISS'}
                          </span>
                        ) : (
                          <span className="text-[var(--e6-muted)]">Pending close</span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-right">
                        {!out && (
                          <button
                            type="button"
                            onClick={() => {
                              setEvalPredId(p.predictionId);
                              setEvalOpen(String(p.previousAdjustedClose));
                              setEvalHigh(String(p.previousAdjustedClose));
                              setEvalLow(String(p.previousAdjustedClose));
                              setEvalClose(String(p.previousAdjustedClose));
                            }}
                            className="e6-key-quiet px-2 py-1 text-[11px]"
                          >
                            Evaluate Outcome
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {evalPredId && (() => {
          const pred = predictions.find((x) => x.predictionId === evalPredId);
          if (!pred) return null;
          return (
            <div className="e6-pocket p-4 space-y-3">
              <div className="text-xs font-semibold text-[var(--e6-ink)]">
                Evaluate Outcome for {pred.symbol} ({pred.targetSession}) — Original record remains locked
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <label>
                  <span className="text-[10px] text-[var(--e6-muted)]">Open (₹)</span>
                  <input type="number" step="any" value={evalOpen} onChange={(e) => setEvalOpen(e.target.value)} className="e6-input w-full px-2 py-1 font-mono" />
                </label>
                <label>
                  <span className="text-[10px] text-[var(--e6-muted)]">Day High (₹)</span>
                  <input type="number" step="any" value={evalHigh} onChange={(e) => setEvalHigh(e.target.value)} className="e6-input w-full px-2 py-1 font-mono" />
                </label>
                <label>
                  <span className="text-[10px] text-[var(--e6-muted)]">Day Low (₹)</span>
                  <input type="number" step="any" value={evalLow} onChange={(e) => setEvalLow(e.target.value)} className="e6-input w-full px-2 py-1 font-mono" />
                </label>
                <label>
                  <span className="text-[10px] text-[var(--e6-muted)]">Close (₹)</span>
                  <input type="number" step="any" value={evalClose} onChange={(e) => setEvalClose(e.target.value)} className="e6-input w-full px-2 py-1 font-mono" />
                </label>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => handleEvaluateOutcome(pred)} className="e6-key px-3 py-1.5 text-xs font-semibold">
                  Save Separate Outcome
                </button>
                <button type="button" onClick={() => setEvalPredId(null)} className="e6-key-quiet px-3 py-1.5 text-xs">
                  Cancel
                </button>
              </div>
            </div>
          );
        })()}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Backtesting & Accuracy
  // -------------------------------------------------------------------------
  if (subsection === 'backtest') {
    const activeCal = calibration?.horizons[calHorizon] ?? calibration?.horizons['3'] ?? null;
    const bucketOrder = ['0–5%', '5–10%', '10–20%', '20–35%', '35–50%', '50%+'];
    const bucketMidpoints: Record<string, number> = {
      '0–5%': 2.5,
      '5–10%': 7.5,
      '10–20%': 15,
      '20–35%': 27.5,
      '35–50%': 42.5,
      '50%+': 60,
    };
    const upByLabel = new Map(
      (activeCal?.upsideMetrics.calibrationBins ?? []).map((b) => [b.bucketLabel, b])
    );
    const dnByLabel = new Map(
      (activeCal?.downsideMetrics.calibrationBins ?? []).map((b) => [b.bucketLabel, b])
    );
    const reliabilityData = activeCal
      ? bucketOrder
          .filter((label) => upByLabel.has(label) || dnByLabel.has(label))
          .map((label) => {
            const upBin = upByLabel.get(label);
            const dnBin = dnByLabel.get(label);
            const predVals = [upBin?.predictedMeanPct, dnBin?.predictedMeanPct].filter(
              (v): v is number => typeof v === 'number' && Number.isFinite(v)
            );
            const ideal =
              predVals.length > 0
                ? predVals.reduce((s, v) => s + v, 0) / predVals.length
                : bucketMidpoints[label] ?? 0;
            return {
              bucket: label,
              ideal: Number(ideal.toFixed(1)),
              upsideActual: upBin ? Number(upBin.actualRatePct.toFixed(1)) : null,
              upsidePred: upBin ? Number(upBin.predictedMeanPct.toFixed(1)) : null,
              upsideCount: upBin?.count ?? 0,
              downsideActual: dnBin ? Number(dnBin.actualRatePct.toFixed(1)) : null,
              downsidePred: dnBin ? Number(dnBin.predictedMeanPct.toFixed(1)) : null,
              downsideCount: dnBin?.count ?? 0,
            };
          })
      : [];

    const maxRate = Math.max(
      35,
      ...reliabilityData.flatMap((d) => [d.ideal, d.upsideActual ?? 0, d.downsideActual ?? 0])
    );

    return (
      <div className="space-y-4">
        {/* 3Y Walk-Forward ML Probability Calibration & Reliability Chart */}
        <div className="e6-card p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[var(--e6-ink)] flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[var(--si-pos)]" />
                3Y Walk-Forward ML Probability Calibration
              </h3>
              <p className="text-xs text-[var(--e6-muted)] mt-0.5">
                L2-regularized logistic regression with held-out Platt scaling predicting intraday ±10% high/low touch across strictly chronological Train / Cal / unseen OOS splits (purged gap between splits).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                {(['1', '3', '5'] as const).map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setCalHorizon(h)}
                    className={`px-2 py-1 rounded-[6px] text-[11px] font-mono font-semibold ${
                      calHorizon === h ? 'e6-key text-[var(--e6-key-ink)]' : 'e6-key-quiet text-[var(--e6-muted)]'
                    }`}
                  >
                    {h}D
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={training}
                onClick={() => void handleRecalibrate()}
                className="e6-key px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
              >
                {training ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                {training ? 'Training 3Y Model…' : 'Recalibrate Model'}
              </button>
              <span
                className={`px-2.5 py-1 rounded-[6px] font-mono text-[11px] font-bold ${
                  calibration?.status === 'VALIDATED'
                    ? 'e6-card-sage text-[var(--si-pos)]'
                    : 'e6-card-amber text-[var(--si-warn)]'
                }`}
              >
                {calibration?.status === 'VALIDATED'
                  ? `ML-CALIBRATED · n=${calibration.oosSamples.toLocaleString('en-IN')} OOS`
                  : 'UNVALIDATED'}
              </span>
            </div>
          </div>

          {trainError && (
            <div className="e6-card-rose p-2.5 text-xs text-[var(--si-neg)]">{trainError}</div>
          )}

          {!calibration || !activeCal ? (
            <div className="e6-pocket p-6 text-center text-xs text-[var(--e6-muted)] space-y-2">
              <p>No walk-forward ML calibration model trained yet.</p>
              <p>Click <strong>Recalibrate Model</strong> above to train and validate on your cached 3-year NSE daily histories.</p>
            </div>
          ) : (
            <>
              <div className="e6-well p-3 text-xs text-[var(--e6-ink)] space-y-1">
                <div>{calibration.summaryText}</div>
                <div className="font-mono text-[10px] text-[var(--e6-muted)]">
                  Train: {calibration.trainDateRange} ({calibration.trainSamples.toLocaleString('en-IN')}) · Cal (Platt): {calibration.calDateRange} ({calibration.calSamples.toLocaleString('en-IN')}) · Unseen OOS Test: {calibration.testDateRange} ({calibration.oosSamples.toLocaleString('en-IN')})
                </div>
              </div>

              {/* Reliability Curve Chart */}
              <div className="e6-pocket p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[var(--e6-ink)]">
                    Out-of-Sample Reliability Diagram ({activeCal.horizonSessions}D ±{activeCal.targetPct}% Intraday Touch)
                  </div>
                  <div className="text-[10px] font-mono text-[var(--e6-muted)]">
                    Closer to Ideal Diagonal = better calibrated probabilities
                  </div>
                </div>
                <div className="h-[260px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={reliabilityData} margin={{ top: 10, right: 20, bottom: 8, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.2)" />
                      <XAxis dataKey="bucket" tick={{ fontSize: 11 }} stroke="currentColor" className="text-[var(--e6-muted)]" />
                      <YAxis
                        domain={[0, Math.min(100, Math.ceil(maxRate / 10) * 10)]}
                        tickFormatter={(v) => `${v}%`}
                        tick={{ fontSize: 11 }}
                        stroke="currentColor"
                        className="text-[var(--e6-muted)]"
                      />
                      <Tooltip
                        formatter={(value: unknown, name: unknown) => {
                          if (value === null || value === undefined) return ['—', String(name)];
                          return [`${Number(value).toFixed(1)}%`, String(name)];
                        }}
                        contentStyle={{
                          background: 'var(--e6-card-bg, #18181b)',
                          border: '1px solid rgba(128,128,128,0.3)',
                          borderRadius: 8,
                          fontSize: 11,
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Line
                        type="monotone"
                        dataKey="ideal"
                        name="Ideal Diagonal"
                        stroke="#94a3b8"
                        strokeDasharray="5 5"
                        strokeWidth={1.5}
                        dot={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="upsideActual"
                        name="Upside +10% Actual"
                        stroke="#16a34a"
                        strokeWidth={2.5}
                        dot={{ r: 4 }}
                        connectNulls
                      />
                      <Line
                        type="monotone"
                        dataKey="downsideActual"
                        name="Downside −10% Actual"
                        stroke="#dc2626"
                        strokeWidth={2.5}
                        dot={{ r: 4 }}
                        connectNulls
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* OOS Calibration Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                {[
                  ['Symbols Trained', `${calibration.symbolsTrained} NSE`],
                  ['OOS Samples', activeCal.upsideMetrics.oosCount.toLocaleString('en-IN')],
                  ['Up Brier (vs Base)', `${activeCal.upsideMetrics.brierScore.toFixed(4)} (${activeCal.upsideMetrics.baselineBrierScore.toFixed(4)})`],
                  ['Up Skill / AUC', `${(activeCal.upsideMetrics.brierSkillScore * 100).toFixed(1)}% · ${activeCal.upsideMetrics.rocAuc.toFixed(3)}`],
                  ['Up Log-Loss', activeCal.upsideMetrics.logLoss.toFixed(4)],
                  ['Up Base / Top-10%', `${activeCal.upsideMetrics.baseRatePct.toFixed(1)}% → ${activeCal.upsideMetrics.topDecileHitRatePct?.toFixed(1) ?? '—'}% (${activeCal.upsideMetrics.topDecileLift ?? '—'}×)`],
                  ['Down Brier (vs Base)', `${activeCal.downsideMetrics.brierScore.toFixed(4)} (${activeCal.downsideMetrics.baselineBrierScore.toFixed(4)})`],
                  ['Down Skill / AUC', `${(activeCal.downsideMetrics.brierSkillScore * 100).toFixed(1)}% · ${activeCal.downsideMetrics.rocAuc.toFixed(3)}`],
                  ['Down Log-Loss', activeCal.downsideMetrics.logLoss.toFixed(4)],
                  ['Down Base / Top-10%', `${activeCal.downsideMetrics.baseRatePct.toFixed(1)}% → ${activeCal.downsideMetrics.topDecileHitRatePct?.toFixed(1) ?? '—'}% (${activeCal.downsideMetrics.topDecileLift ?? '—'}×)`],
                  ['Target Outcome', 'Intraday H/L ±10%'],
                  ['Last Trained', new Date(calibration.trainedAt).toLocaleDateString('en-IN')],
                ].map(([label, val]) => (
                  <div key={label} className="e6-pocket p-2.5">
                    <div className="text-[10px] text-[var(--e6-muted)]">{label}</div>
                    <div className="font-mono font-semibold text-[var(--e6-ink)] mt-0.5 tabular-nums text-[11px]">{val}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Immutable Live Prediction Ledger Audit */}
        <div className="e6-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-[var(--e6-ink)] flex items-center gap-2">
                <History className="w-4 h-4 text-[var(--si-violet)]" />
                Live Immutable Prediction Ledger Audit
              </h3>
              <p className="text-xs text-[var(--e6-muted)]">
                Tracks your saved live prediction–outcome pairs net of realistic transaction costs.
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-[6px] font-mono text-[11px] e6-card-amber text-[var(--si-warn)]">
              {backtestMetrics.status} · n = {backtestMetrics.sampleSize}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs">
            {[
              ['Evaluated Pairs', String(backtestMetrics.sampleSize)],
              ['Bullish Precision', backtestMetrics.bullishPrecisionPct !== null ? `${backtestMetrics.bullishPrecisionPct.toFixed(1)}%` : 'Insufficient data'],
              ['Bearish Precision', backtestMetrics.bearishPrecisionPct !== null ? `${backtestMetrics.bearishPrecisionPct.toFixed(1)}%` : 'Insufficient data'],
              ['Recall', backtestMetrics.recallPct !== null ? `${backtestMetrics.recallPct.toFixed(1)}%` : 'Insufficient data'],
              ['F1 Score', backtestMetrics.f1Score !== null ? backtestMetrics.f1Score.toFixed(3) : 'Insufficient data'],
              ['Ledger Brier', backtestMetrics.brierScore !== null ? backtestMetrics.brierScore.toFixed(4) : 'Not enough pairs'],
              ['Lift vs Base Rate', backtestMetrics.liftOverBaseRate !== null ? `${backtestMetrics.liftOverBaseRate.toFixed(2)}×` : 'N/A'],
              ['Avg Favourable (MFE)', backtestMetrics.avgFavourableMovePct !== null ? formatExactPct(backtestMetrics.avgFavourableMovePct) : 'N/A'],
              ['Avg Adverse (MAE)', backtestMetrics.avgAdverseMovePct !== null ? formatExactPct(backtestMetrics.avgAdverseMovePct) : 'N/A'],
              ['Max Drawdown', backtestMetrics.maxDrawdownPct !== null ? `${backtestMetrics.maxDrawdownPct.toFixed(2)}%` : 'N/A'],
              ['Net-of-Cost Avg', backtestMetrics.netOfCostReturnPct !== null ? formatExactPct(backtestMetrics.netOfCostReturnPct) : 'N/A'],
            ].map(([label, val]) => (
              <div key={label} className="e6-pocket p-2.5">
                <div className="text-[10px] text-[var(--e6-muted)]">{label}</div>
                <div className="font-mono font-semibold text-[var(--e6-ink)] mt-0.5 tabular-nums">{val}</div>
              </div>
            ))}
          </div>

          <div className="e6-pocket p-3 text-[11px] text-[var(--e6-muted)]">
            <strong>Assumed Round-Trip Transaction Costs:</strong> Brokerage {backtestMetrics.costAssumptions.brokerageBps} bps/side · STT &amp; taxes {backtestMetrics.costAssumptions.sttAndTaxesBps} bps/side · Slippage {backtestMetrics.costAssumptions.slippageBps} bps/side · Spread {backtestMetrics.costAssumptions.spreadBps} bps/side.
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Missed Opportunities + 6 Mandatory Regression Research Cases
  // -------------------------------------------------------------------------
  if (subsection === 'missed') {
    const categories = ['ALL', ...Array.from(new Set(missedOpportunities.map((m) => m.rootCause)))];
    return (
      <div className="space-y-4">
        <div className="e6-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-[var(--e6-ink)]">
                Missed Opportunities Analysis (Actual ≥{settings.targetMovementPct}% Movers)
              </h3>
              <p className="text-xs text-[var(--e6-muted)]">
                Real NSE/BSE EOD movers classified into the 9 root-cause categories. Never fabricates hindsight catalysts.
              </p>
            </div>
            <select
              value={missedFilter}
              onChange={(e) => setMissedFilter(e.target.value)}
              className="e6-input px-2.5 py-1.5 text-xs font-mono"
            >
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          {filteredMissed.length === 0 ? (
            <div className="e6-pocket p-6 text-center text-xs text-[var(--e6-muted)]">
              Run a scan from the header to inspect real ≥{settings.targetMovementPct}% movers from the latest NSE/BSE EOD snapshot.
            </div>
          ) : (
            <div className="overflow-x-auto thin-scroll">
              <table className="w-full text-xs">
                <thead>
                  <tr className="e6-table-header text-left">
                    <th className="py-2 px-2">Symbol</th>
                    <th className="py-2 px-2">Segment</th>
                    <th className="py-2 px-2 text-right">Move %</th>
                    <th className="py-2 px-2 text-right">Turnover</th>
                    <th className="py-2 px-2">Root Cause Classification</th>
                    <th className="py-2 px-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--e6-muted)]/15">
                  {filteredMissed.map((m) => (
                    <tr key={`${m.symbol}_${m.tradeDate}`} className="hover:bg-black/5 dark:hover:bg-white/5">
                      <td className="py-2 px-2 font-mono font-semibold">{m.symbol}</td>
                      <td className="py-2 px-2 font-mono text-[10px]">{m.segment}</td>
                      <td className={`py-2 px-2 text-right font-mono font-semibold tabular-nums ${m.dailyReturnPct >= 0 ? 'text-[var(--si-pos)]' : 'text-[var(--si-neg)]'}`}>
                        {formatExactPct(m.dailyReturnPct)}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums">{formatCr(m.turnoverCr)}</td>
                      <td className="py-2 px-2">
                        <div className="font-mono text-[10px] text-[var(--si-violet)]">{m.rootCause}</div>
                        <div className="text-[11px] text-[var(--e6-muted)]">{m.explanation}</div>
                      </td>
                      <td className="py-2 px-2">
                        <button type="button" onClick={() => onInspectSymbol(m.symbol)} className="e6-key-quiet px-2 py-1 text-[11px]">
                          Investigate
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 6 Mandatory Regression Research Cases */}
        <div className="e6-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-[var(--e6-ink)]">
                Mandatory Regression Research Case Specifications
              </h4>
              <p className="text-[11px] text-[var(--e6-muted)]">
                Reference behavioral specifications (synthetic regression checklists — NOT live predictions or backtest results).
              </p>
            </div>
            <span className="px-2 py-0.5 rounded-[5px] text-[10px] font-mono e6-card-amber text-[var(--si-warn)]">
              SYNTHETIC TEST SPECS
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {REGRESSION_RESEARCH_CASES.map((rc) => (
              <div key={rc.id} className="e6-pocket p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-[var(--e6-ink)]">{rc.symbol}</span>
                  <span className="text-[10px] font-mono text-[var(--e6-muted)]">{rc.reportedMoveApprox}</span>
                </div>
                <div className="font-medium text-[var(--si-violet)]">{rc.scenarioTitle}</div>
                <ul className="text-[11px] text-[var(--e6-muted)] space-y-0.5">
                  {rc.expectedSystemBehavior.map((b, i) => <li key={i}>• {b}</li>)}
                </ul>
                <div className="text-[11px] text-[var(--e6-ink)] pt-1 border-t e6-divider">
                  <strong>Lesson:</strong> {rc.keyLesson}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Alerts & Notifications
  // -------------------------------------------------------------------------
  if (subsection === 'alerts') {
    const canNotify = typeof window !== 'undefined' && 'Notification' in window;
    return (
      <div className="e6-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-[var(--e6-ink)] flex items-center gap-2">
              <Bell className="w-4 h-4 text-[var(--si-violet)]" />
              Alerts &amp; Notifications (Deduplicated)
            </h3>
            <p className="text-xs text-[var(--e6-muted)]">
              In-app and browser Web Notifications are active. Telegram &amp; Email require server environment credentials.
            </p>
          </div>
          {canNotify && (
            <button type="button" onClick={requestBrowserNotifications} className="e6-key-quiet px-3 py-1.5 text-xs font-medium">
              Enable Browser Notifications
            </button>
          )}
        </div>

        {alerts.filter((a) => !a.dismissed).length === 0 ? (
          <div className="e6-pocket p-6 text-center text-xs text-[var(--e6-muted)]">
            No active high-priority alerts. Alerts are generated strictly when verified catalysts pass eligibility and score thresholds.
          </div>
        ) : (
          <div className="space-y-2">
            {alerts
              .filter((a) => !a.dismissed)
              .map((a) => (
                <div key={a.id} className="e6-pocket p-3 flex flex-wrap items-start justify-between gap-3 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-[var(--e6-ink)]">{a.symbol}</span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-[4px] e6-well">{a.direction}</span>
                      <span className="text-[10px] text-[var(--e6-muted)]">{a.researchPriority}</span>
                    </div>
                    <div className="text-[var(--e6-ink)]">{a.triggerEvent}</div>
                    <div className="text-[11px] text-[var(--e6-muted)]">
                      {a.financialImpact} · Risk: {a.riskWarning}
                    </div>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    {!a.read && (
                      <button type="button" onClick={() => onUpdateAlert(a.id, { read: true })} className="e6-key-quiet px-2 py-1 text-[11px] flex items-center gap-1">
                        <Check className="w-3 h-3" /> Read
                      </button>
                    )}
                    <button type="button" onClick={() => onUpdateAlert(a.id, { dismissed: true })} className="e6-key-quiet px-2 py-1 text-[11px]">
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Data Source Health + Authorized CSV/JSON Import + 6 Templates
  // -------------------------------------------------------------------------
  if (subsection === 'health') {
    const statusTone = (st: string) =>
      st === 'CONNECTED'
        ? 'text-[var(--si-pos)]'
        : st === 'DELAYED_DATA'
        ? 'text-[var(--si-warn)]'
        : st === 'NOT_CONFIGURED'
        ? 'text-[var(--e6-muted)]'
        : 'text-[var(--si-neg)]';

    return (
      <div className="space-y-4">
        <div className="e6-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-[var(--e6-ink)] flex items-center gap-2">
                <Database className="w-4 h-4 text-[var(--si-violet)]" />
                Data Source Health Monitor
              </h3>
              <p className="text-xs text-[var(--e6-muted)]">
                Honest live connectivity status for every data source. Missing feeds are never simulated.
              </p>
            </div>
            <button type="button" onClick={onRefreshHealth} className="e6-key-quiet px-3 py-1.5 text-xs font-medium flex items-center gap-1.5">
              <RotateCcw className="w-3.5 h-3.5" /> Re-check Health
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {providers.map((p) => (
              <div key={p.id} className="e6-pocket p-3 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-[var(--e6-ink)]">{p.name}</span>
                  <span className={`font-mono text-[10px] font-bold shrink-0 ${statusTone(p.status)}`}>{p.status}</span>
                </div>
                <div className="text-[11px] text-[var(--e6-muted)]">{p.detail}</div>
                {p.envHint && (
                  <div className="text-[10px] font-mono text-[var(--si-violet)]">Env: {p.envHint}</div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Authorized Data Import & 6 Templates */}
        <div className="e6-card p-4 space-y-4">
          <div>
            <h4 className="text-sm font-semibold text-[var(--e6-ink)] flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-[var(--si-violet)]" />
              Authorized CSV / JSON Import &amp; 6 Standard Templates
            </h4>
            <p className="text-xs text-[var(--e6-muted)]">
              Upload your own licensed exchange files, corporate announcements, financials, or historical event datasets (up to 5,000 rows per upload).
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {(Object.keys(BMP_CSV_TEMPLATES) as BmpTemplateKind[]).map((kind) => {
              const t = BMP_CSV_TEMPLATES[kind];
              return (
                <div key={kind} className="e6-pocket p-3 flex flex-col justify-between gap-2">
                  <div>
                    <div className="font-mono font-semibold text-[var(--e6-ink)]">{kind}</div>
                    <div className="text-[11px] text-[var(--e6-muted)] mt-0.5">{t.description}</div>
                    <div className="text-[10px] font-mono text-[var(--e6-muted)] mt-1">
                      Imported this session: {importedCounts[kind] ?? 0} rows
                    </div>
                  </div>
                  <a
                    href={`/api/bmp/templates/${kind}`}
                    download={t.filename}
                    className="e6-key-quiet px-2.5 py-1.5 text-[11px] font-medium inline-flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3 h-3" /> Download CSV Template
                  </a>
                </div>
              );
            })}
          </div>

          <div className="e6-well p-3 flex flex-wrap items-center gap-3 text-xs">
            <select
              value={importKind}
              onChange={(e) => setImportKind(e.target.value as BmpTemplateKind)}
              className="e6-input px-2.5 py-1.5 font-mono text-xs"
            >
              {(Object.keys(BMP_CSV_TEMPLATES) as BmpTemplateKind[]).map((k) => (
                <option key={k} value={k}>{k}</option>
              ))}
            </select>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.json"
              onChange={(e) => handleFileUpload(e.target.files?.[0])}
              className="text-xs text-[var(--e6-muted)]"
            />
            <Upload className="w-4 h-4 text-[var(--si-violet)]" />
          </div>
          {importStatus && <div className="e6-card-sage p-2.5 text-xs text-[var(--si-pos)]">{importStatus}</div>}
          {importError && <div className="e6-card-rose p-2.5 text-xs text-[var(--si-neg)]">{importError}</div>}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Scanner Settings & Presets
  // -------------------------------------------------------------------------
  return (
    <div className="space-y-4">
      <div className="e6-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-[var(--e6-ink)] flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-[var(--si-violet)]" />
              Scanner Parameters &amp; Mode Presets
            </h3>
            <p className="text-xs text-[var(--e6-muted)]">
              All settings apply live to scans and are snapshotted into every immutable prediction record. Automatic trading is permanently disabled.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(['STRICT', 'BALANCED', 'AGGRESSIVE'] as BmpScanMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeSettings(MODE_DEFAULT_PRESETS[m])}
                className={`px-3 py-1.5 text-xs font-mono font-semibold rounded-[7px] ${
                  settings.mode === m ? 'e6-key text-[var(--e6-key-ink)]' : 'e6-key-quiet text-[var(--e6-muted)]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
          {[
            ['Target Move (%)', 'targetMovementPct', 5, 30],
            ['Min Share Price (₹)', 'minSharePrice', 1, 5000],
            ['Min Daily Turnover (₹ Cr)', 'minMedianDailyTurnoverCr', 0, 500],
            ['Min History (sessions)', 'minTradingHistorySessions', 1, 250],
            ['Min Active (of 20)', 'minActiveSessions', 1, 20],
            ['Max Bid-Ask Spread (%)', 'maxBidAskSpreadPct', 0.05, 5],
            ['Min EPS Impact (%)', 'minFundamentalEpsImpactPct', 0.5, 50],
            ['High Priority Score', 'minHighPriorityScore', 40, 95],
            ['Highest Priority Score', 'highestPriorityScore', 50, 99],
          ].map(([label, key, min, max]) => (
            <label key={String(key)} className="block">
              <span className="block text-[11px] text-[var(--e6-muted)] mb-1">{String(label)}</span>
              <input
                type="number"
                min={Number(min)}
                max={Number(max)}
                step="any"
                value={Number(settings[key as keyof BmpScannerSettings])}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) {
                    onChangeSettings({ ...settings, [key]: val });
                  }
                }}
                className="e6-input w-full px-2.5 py-1.5 font-mono tabular-nums"
              />
            </label>
          ))}
          <label className="block">
            <span className="block text-[11px] text-[var(--e6-muted)] mb-1">Pre-Market Cutoff (IST)</span>
            <input
              type="time"
              value={settings.preMarketCutoffIst}
              onChange={(e) => onChangeSettings({ ...settings, preMarketCutoffIst: e.target.value })}
              className="e6-input w-full px-2.5 py-1.5 font-mono"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
          {[
            ['requireVerifiedEvidence', 'Require verified evidence'],
            ['excludeAlreadyMoved', 'Exclude stocks already ≥ target'],
            ['excludeUnresolvedCorporateActions', 'Exclude unresolved corporate actions'],
            ['includeSmeInStrictMode', 'Include SME in Strict mode'],
            ['includeRecentlyListedInStrictMode', 'Include newly listed in Strict mode'],
            ['enableHistoricalComparison', 'Enable historical similarity check'],
            ['enableTechnicalConfirmation', 'Enable technical confirmation'],
            ['enableMissedOpportunityAnalysis', 'Enable missed-opportunity review'],
            ['enableScheduledScanning', 'Flag scheduled IST scans active'],
          ].map(([key, label]) => (
            <label key={key} className="e6-pocket px-3 py-2 flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settings[key as keyof BmpScannerSettings])}
                onChange={(e) => onChangeSettings({ ...settings, [key]: e.target.checked })}
                className="accent-[var(--si-violet)]"
              />
              <span className="text-[var(--e6-ink)]">{label}</span>
            </label>
          ))}
        </div>

        <div className="e6-well p-3 flex items-center gap-2 text-xs text-[var(--e6-muted)]">
          <Info className="w-4 h-4 shrink-0 text-[var(--si-violet)]" />
          <span>Automatic trading is hardcoded to <strong>DISABLED (false)</strong> — Big Move Predictor AI is a research and risk-analysis module only.</span>
        </div>

        {/* Save/Load Presets */}
        <div className="pt-3 border-t e6-divider space-y-3">
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              placeholder="Preset name (e.g. Strict Mainboard F&O)"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              className="e6-input px-3 py-1.5 text-xs flex-1 min-w-[200px]"
            />
            <button
              type="button"
              onClick={async () => {
                if (!presetName.trim()) return;
                await onSavePreset(presetName.trim(), settings);
                setPresetName('');
              }}
              className="e6-key px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> Save Preset
            </button>
          </div>
          {presets.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {presets.map((p) => (
                <div key={p.id} className="e6-pocket px-2.5 py-1.5 flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => onChangeSettings({ ...p.settings, enableAutomaticTrading: false })}
                    className="font-medium text-[var(--e6-ink)] hover:text-[var(--si-violet)]"
                  >
                    {p.name} ({p.settings.mode})
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeletePreset(p.id)}
                    aria-label={`Delete preset ${p.name}`}
                    className="text-[var(--e6-muted)] hover:text-[var(--si-neg)]"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
