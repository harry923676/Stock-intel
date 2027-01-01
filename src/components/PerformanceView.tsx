import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildCatalystHistoryCsv,
  compareCatalystByIssuedAt,
  computeCatalystHistoryStats,
  type CatalystHistoryRecord,
} from '../lib/catalystHistoryEngine';
import { formatINR, formatSignedPct, resolveEventSeverityWindow } from '../lib/quantEngine';
import type { TimeZoneCode } from '../types/market';
import { NewsTimestamp } from './ui/Helpers';

interface PerformanceViewProps {
  records: CatalystHistoryRecord[];
  loading?: boolean;
  verifying?: boolean;
  verifyMessage?: string | null;
  cloudSynced?: boolean;
  signedIn?: boolean;
  updatedAt?: string | null;
  timeZone: TimeZoneCode;
  onVerifyOutcomes?: () => void;
  onRefreshLiveCatalysts?: () => void;
}

const OUTCOME_FILTERS = ['All', 'Target Hit', 'Direction Right', 'Wrong Direction', 'Pending'] as const;
const DIRECTION_FILTERS = ['All', 'Positive', 'Negative'] as const;

export function PerformanceView({
  records,
  loading = false,
  verifying = false,
  verifyMessage = null,
  cloudSynced = false,
  signedIn = false,
  updatedAt = null,
  timeZone,
  onVerifyOutcomes,
  onRefreshLiveCatalysts,
}: PerformanceViewProps) {
  const [outcomeFilter, setOutcomeFilter] = useState<(typeof OUTCOME_FILTERS)[number]>('All');
  const [directionFilter, setDirectionFilter] = useState<(typeof DIRECTION_FILTERS)[number]>('All');
  const [issuedSortDir, setIssuedSortDir] = useState<'desc' | 'asc'>('desc');

  const stats = useMemo(() => computeCatalystHistoryStats(records), [records]);

  const rows = useMemo(
    () =>
      records
        .filter((r) => {
          if (outcomeFilter !== 'All' && r.outcome !== outcomeFilter) return false;
          if (directionFilter !== 'All' && r.direction !== directionFilter) return false;
          return true;
        })
        .sort((a, b) => compareCatalystByIssuedAt(a, b, issuedSortDir)),
    [records, outcomeFilter, directionFilter, issuedSortDir]
  );

  const chartData = useMemo(
    () =>
      records
        .filter((r) => r.status === 'Evaluated' || r.mfePct !== null)
        .slice(0, 14)
        .reverse()
        .map((r) => ({
          label: `${r.symbol}`,
          predictedMid: Number(((r.predictedPctLow + r.predictedPctHigh) / 2).toFixed(2)),
          peakMove: r.mfePct ?? r.actualPct ?? 0,
        })),
    [records]
  );

  const handleExportCsv = () => {
    const csv = buildCatalystHistoryCsv(rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stockintel-catalyst-history-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--e6-ink)]">
            Verified Catalyst Performance Tracker
          </h1>
          <p className="mt-1 text-sm text-[var(--e6-ink-2)]">
            Immutable record of Price-Confirmed directional news catalysts verified against real
            intraday high/low targets over 5–28 trading sessions based on severity tier (Low 5 · Med
            10 · High 18 · Crit 28).
          </p>
          <p className="mt-1 text-[11px] font-mono text-[var(--e6-muted)]">
            Stored on server disk
            {signedIn ? (cloudSynced ? ' · Synced to private Firestore' : ' · Syncing to Firestore…') : ' · Sign in to enable cloud backup'}
            {updatedAt ? ` · Last updated ${new Date(updatedAt).toLocaleTimeString('en-IN')}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onVerifyOutcomes && (
            <button
              type="button"
              disabled={verifying || records.length === 0}
              onClick={onVerifyOutcomes}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg e6-key disabled:opacity-55 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${verifying ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{verifying ? 'Verifying OHLC…' : 'Verify Outcomes'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={rows.length === 0}
            onClick={handleExportCsv}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium e6-card rounded-lg text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {verifyMessage && (
        <div
          role="status"
          className="e6-card px-4 py-2.5 text-xs font-mono text-[var(--e6-ink-2)]"
        >
          {verifyMessage}
        </div>
      )}

      {/* Real KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {[
          {
            label: 'Target Hit Rate',
            value: stats.targetHitRatePct !== null ? `${stats.targetHitRatePct}%` : 'Pending',
            sub: stats.evaluatedCount > 0 ? `${stats.targetHitCount}/${stats.evaluatedCount} hit` : 'Awaiting evaluation',
          },
          {
            label: 'Directional Accuracy',
            value: stats.directionalAccuracyPct !== null ? `${stats.directionalAccuracyPct}%` : 'Pending',
            sub: stats.evaluatedCount > 0 ? `${stats.targetHitCount + stats.directionRightCount} right` : '5–28d severity window',
          },
          {
            label: 'Avg. Days to Hit',
            value: stats.avgDaysToHit !== null ? `${stats.avgDaysToHit}d` : '—',
            sub: stats.fullBandHitCount > 0 ? `${stats.fullBandHitCount} full band` : 'Intraday touch',
          },
          {
            label: 'Mean Abs. Error',
            value: stats.maePct !== null ? `${stats.maePct}%` : '—',
            sub: 'vs est. midpoint',
          },
          {
            label: 'Interval Coverage',
            value: stats.intervalCoveragePct !== null ? `${stats.intervalCoveragePct}%` : '—',
            sub: 'touched target zone',
          },
          {
            label: 'Tracked Calls',
            value: String(stats.totalTracked),
            sub: `${stats.pendingCount} pending · ${stats.evaluatedCount} closed`,
          },
        ].map((m) => (
          <div key={m.label} className="e6-card p-4">
            <span className="block text-[11px] text-[var(--e6-muted)]">{m.label}</span>
            <span className="block mt-1 font-mono text-xl font-bold tabular-nums text-[var(--e6-ink)]">
              {m.value}
            </span>
            <span className="block mt-0.5 text-[10px] font-mono text-[var(--e6-muted)]">
              {m.sub}
            </span>
          </div>
        ))}
      </div>

      {/* Predicted vs Achieved Peak Chart */}
      {chartData.length > 0 && (
        <div className="e6-card p-5">
          <h2 className="font-display text-base font-bold text-[var(--e6-ink)] mb-1">
            Estimated Move Midpoint vs Peak Intraday Return (%)
          </h2>
          <p className="text-xs text-[var(--e6-muted)] mb-4">
            Real outcomes for Top 1000 NSE stocks tracked from frozen entry CMP using daily high/low candles.
          </p>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--si-chart-grid)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--si-chart-axis)' }} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--si-chart-axis)' }} tickFormatter={(v) => `${v}%`} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--e6-card)',
                    border: '1px solid var(--e6-edge)',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: 'var(--e6-ink)',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <ReferenceLine y={0} stroke="var(--si-chart-axis)" />
                <Bar dataKey="predictedMid" name="Est. Midpoint (%)" fill="var(--e6-accent)" radius={[4, 4, 0, 0]} />
                <Bar dataKey="peakMove" name="Peak MFE / Actual (%)" fill="var(--si-pos)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Immutable Audit Ledger */}
      <div className="e6-card overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-[var(--e6-edge)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
              Immutable Catalyst Prediction Ledger
            </h2>
            <p className="text-xs text-[var(--e6-muted)]">
              Entry price, direction, and ₹ target points are permanently frozen when first captured.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[var(--e6-pocket)] rounded-lg">
              {OUTCOME_FILTERS.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setOutcomeFilter(f)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    outcomeFilter === f
                      ? 'bg-[var(--e6-card)] text-[var(--e6-ink)] shadow-sm'
                      : 'text-[var(--e6-muted)] hover:text-[var(--e6-ink)]'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 p-1 bg-[var(--e6-pocket)] rounded-lg">
              {DIRECTION_FILTERS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDirectionFilter(d)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    directionFilter === d
                      ? 'bg-[var(--e6-card)] text-[var(--e6-ink)] shadow-sm'
                      : 'text-[var(--e6-muted)] hover:text-[var(--e6-ink)]'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading && records.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--e6-muted)] flex flex-col items-center gap-2">
            <RefreshCw className="w-5 h-5 animate-spin text-[var(--e6-accent)]" aria-hidden="true" />
            <span>Loading immutable catalyst verification history…</span>
          </div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center space-y-2.5">
            <p className="font-display text-sm font-semibold text-[var(--e6-ink)]">
              {records.length === 0
                ? 'No Price-Confirmed catalysts recorded yet'
                : 'No records match the current filters'}
            </p>
            <p className="text-xs text-[var(--e6-muted)] max-w-md mx-auto leading-relaxed">
              {records.length === 0
                ? 'Only live catalysts whose price move agrees with their news sentiment are automatically logged here. Conflicts and unquoted headlines are excluded.'
                : 'Switch the outcome or direction filter above to view other tracked calls.'}
            </p>
            {records.length === 0 && onRefreshLiveCatalysts && (
              <button
                type="button"
                onClick={onRefreshLiveCatalysts}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg e6-key cursor-pointer"
              >
                Scan Live Catalysts Now
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto thin-scroll">
            <table className="w-full text-left border-collapse min-w-[1020px]">
              <thead>
                <tr className="border-b border-[var(--e6-edge)] bg-[var(--e6-pocket)] text-[11px] font-semibold text-[var(--e6-ink-2)]">
                  <th
                    className="py-3 px-4 whitespace-nowrap"
                    aria-sort={issuedSortDir === 'desc' ? 'descending' : 'ascending'}
                  >
                    <button
                      type="button"
                      onClick={() => setIssuedSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
                      title={`Sort by issued time (${issuedSortDir === 'desc' ? 'newest first — click for oldest first' : 'oldest first — click for newest first'})`}
                      className="inline-flex items-center gap-1 font-semibold text-[var(--e6-ink)] hover:text-[var(--e6-accent)] transition-colors cursor-pointer"
                    >
                      <span>Issued ({timeZone})</span>
                      {issuedSortDir === 'desc' ? (
                        <ArrowDown className="w-3 h-3 text-[var(--e6-accent)]" aria-hidden="true" />
                      ) : (
                        <ArrowUp className="w-3 h-3 text-[var(--e6-accent)]" aria-hidden="true" />
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-3 whitespace-nowrap">Stock &amp; Direction</th>
                  <th className="py-3 px-3 min-w-[210px]">Verified Headline</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Entry CMP</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Target Band (₹ / pts)</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Intraday Peak</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">MFE / MAE</th>
                  <th className="py-3 px-4 whitespace-nowrap">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)] text-xs">
                {rows.map((r) => {
                  const isPos = r.direction === 'Positive';
                  return (
                    <tr
                      key={r.id}
                      className="hover:bg-[color-mix(in_srgb,var(--e6-ink)_3%,transparent)] transition-colors"
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <NewsTimestamp
                          publishedAt={r.issuedAt}
                          timeZone={timeZone}
                          layout="stacked"
                        />
                        <div className="mt-0.5 text-[10px] font-mono text-[var(--e6-muted)]">
                          {resolveEventSeverityWindow(r.predictedPctLow, r.predictedPctHigh).severity} ·{' '}
                          {r.timeframeSessions} sessions ({r.sessionsObserved} seen)
                          {r.upgradedFromSessions ? ` · from ${r.upgradedFromSessions}d` : ''}
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-mono font-bold text-[var(--e6-ink)]">{r.symbol}</div>
                        <div
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                            isPos ? 'text-[var(--si-pos)]' : 'text-[var(--si-neg)]'
                          }`}
                        >
                          {isPos ? (
                            <TrendingUp className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <TrendingDown className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>{r.direction}</span>
                        </div>
                      </td>

                      <td className="py-3 px-3 max-w-[260px]">
                        <p className="text-[var(--e6-ink)] leading-snug line-clamp-2">
                          {r.headline}
                        </p>
                        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-[var(--e6-muted)]">
                          <span>{r.verificationStatus}</span>
                          <span aria-hidden="true">·</span>
                          {r.sourceUrl ? (
                            <a
                              href={r.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 text-[var(--e6-accent)] hover:underline"
                            >
                              <span>{r.sourceName}</span>
                              <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                            </a>
                          ) : (
                            <span>{r.sourceName}</span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[var(--e6-ink)] whitespace-nowrap">
                        {formatINR(r.entryPrice)}
                      </td>

                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-[var(--e6-ink)]">
                          {formatINR(isPos ? r.targetPriceLow : r.targetPriceHigh)} →{' '}
                          {formatINR(isPos ? r.targetPriceHigh : r.targetPriceLow)}
                        </div>
                        <div className="text-[10px] text-[var(--e6-muted)]">
                          {formatSignedPct(r.predictedPctLow, 1)} to {formatSignedPct(r.predictedPctHigh, 1)} ·{' '}
                          {r.targetPointsLow >= 0 ? '+' : ''}₹{Math.abs(r.targetPointsLow).toFixed(2)} to{' '}
                          {r.targetPointsHigh >= 0 ? '+' : ''}₹{Math.abs(r.targetPointsHigh).toFixed(2)} pts
                        </div>
                      </td>

                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {r.peakHigh !== null && r.peakLow !== null ? (
                          <>
                            <div className="text-[var(--si-pos)]">H: {formatINR(r.peakHigh)}</div>
                            <div className="text-[var(--si-neg)]">L: {formatINR(r.peakLow)}</div>
                          </>
                        ) : (
                          <span className="text-[var(--e6-muted)]">Awaiting bar</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {r.mfePct !== null ? (
                          <>
                            <div className="font-semibold text-[var(--e6-ink)]">
                              MFE {formatSignedPct(r.mfePct, 2)}
                            </div>
                            <div className="text-[10px] text-[var(--e6-muted)]">
                              MAE {formatSignedPct(r.maePct, 2)}
                            </div>
                          </>
                        ) : (
                          <span className="text-[var(--e6-muted)]">—</span>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {r.outcome === 'Target Hit' ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 font-semibold text-[var(--si-pos)]">
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Target Hit{r.fullBandHit ? ' (Full)' : ''}</span>
                            </span>
                            {r.targetHitDate && (
                              <div className="text-[10px] font-mono text-[var(--e6-muted)]">
                                {r.targetHitDate} · {r.daysToHit === 0 ? 'Same day' : `Day ${r.daysToHit}`}
                              </div>
                            )}
                          </div>
                        ) : r.outcome === 'Direction Right' ? (
                          <div className="space-y-0.5">
                            <span className="font-medium text-[var(--e6-accent)]">
                              Direction Right
                            </span>
                            <div className="text-[10px] font-mono text-[var(--e6-muted)]">
                              Missed target ({formatSignedPct(r.actualPct, 2)})
                            </div>
                          </div>
                        ) : r.outcome === 'Wrong Direction' ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 font-semibold text-[var(--si-neg)]">
                              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Wrong Direction</span>
                            </span>
                            <div className="text-[10px] font-mono text-[var(--e6-muted)]">
                              Close {formatSignedPct(r.actualPct, 2)}
                            </div>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[var(--e6-muted)]">
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Pending</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
