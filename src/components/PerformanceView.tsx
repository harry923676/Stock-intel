import { useMemo, useState } from 'react';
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
  calculatePerformanceMetrics,
  formatDateDDMMMYYYY,
  formatINR,
  formatSignedPct,
} from '../lib/quantEngine';
import type { StockPredictionRecord, TimeZoneCode } from '../types/market';

interface PerformanceViewProps {
  ledger: StockPredictionRecord[];
  timeZone: TimeZoneCode;
}

export function PerformanceView({ ledger, timeZone }: PerformanceViewProps) {
  const [outcomeFilter, setOutcomeFilter] = useState('All');
  const stats = useMemo(() => calculatePerformanceMetrics(ledger), [ledger]);

  const rows = useMemo(
    () =>
      ledger.filter((r) => {
        if (outcomeFilter === 'All') return true;
        return r.outcome === outcomeFilter;
      }),
    [ledger, outcomeFilter]
  );

  const chartData = useMemo(
    () =>
      ledger
        .filter((r) => r.status === 'Evaluated' && typeof r.actualPct === 'number' && r.predictedPctLow !== null && r.predictedPctHigh !== null)
        .map((r) => ({
          label: `${r.symbol} (${formatDateDDMMMYYYY(r.issuedAt, timeZone).slice(3)})`,
          predictedMid: Number((((r.predictedPctLow as number) + (r.predictedPctHigh as number)) / 2).toFixed(2)),
          actual: r.actualPct,
        })),
    [ledger, timeZone]
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[var(--e6-ink)]">
          Prediction Performance Tracker
        </h1>
        <p className="mt-1 text-sm text-[var(--e6-ink-2)]">
          Immutable record of published forecasts, missed calls, and withheld rumours (Demo Seed).
        </p>
      </div>

      {/* Calibrated Metrics Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {[
          { label: 'Directional Accuracy', value: stats.directionalAccuracyPct !== null ? `${stats.directionalAccuracyPct}%` : 'N/A' },
          { label: 'Mean Abs. Error', value: stats.maePct !== null ? `${stats.maePct}%` : 'N/A' },
          { label: 'RMSE', value: stats.rmsePct !== null ? `${stats.rmsePct}%` : 'N/A' },
          { label: 'Brier Score', value: stats.brierScore !== null ? String(stats.brierScore) : 'N/A' },
          { label: 'Interval Coverage', value: stats.intervalCoveragePct !== null ? `${stats.intervalCoveragePct}%` : 'N/A' },
          { label: 'Withheld Rate', value: `${stats.withheldRatePct}%` },
        ].map((m) => (
          <div key={m.label} className="e6-card p-4">
            <span className="block text-[11px] text-[var(--e6-muted)]">{m.label}</span>
            <span className="block mt-1 font-mono text-xl font-bold tabular-nums text-[var(--e6-ink)]">
              {m.value}
            </span>
          </div>
        ))}
      </div>

      {/* Forecast vs Actual Chart */}
      <div className="e6-card p-5">
        <h2 className="font-display text-base font-bold text-[var(--e6-ink)] mb-4">
          Predicted Midpoint vs Actual Return (%)
        </h2>
        <div className="h-[260px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--si-chart-grid)" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--si-chart-axis)' }} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--si-chart-axis)' }} unit="%" width={44} />
              <ReferenceLine y={0} stroke="var(--si-chart-axis)" />
              <Tooltip
                contentStyle={{ backgroundColor: 'var(--si-tooltip-bg)', borderColor: 'var(--si-tooltip-border)', borderRadius: '8px', fontSize: '12px', color: 'var(--si-tooltip-text)' }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="predictedMid" name="Predicted Midpoint %" fill="var(--e6-key)" radius={[4, 4, 0, 0]} />
              <Bar dataKey="actual" name="Actual Return %" fill="var(--si-pos)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {['All', 'Accurate', 'Partial', 'Missed', 'Withheld', 'Pending'].map((o) => (
          <button
            key={o}
            type="button"
            onClick={() => setOutcomeFilter(o)}
            className={`min-h-[36px] px-3 text-xs font-medium rounded-lg border cursor-pointer ${
              outcomeFilter === o
                ? 'e6-key border-0'
                : 'border-[var(--e6-edge)] bg-[var(--e6-tile-top)] text-[var(--e6-ink-2)]'
            }`}
          >
            {o}
          </button>
        ))}
      </div>

      {/* Immutable Ledger Table */}
      <div className="e6-card overflow-x-auto thin-scroll">
        <table className="w-full text-left text-xs min-w-[820px]">
          <thead>
            <tr className="border-b border-[var(--e6-edge)] bg-[var(--e6-pocket)] text-[var(--e6-ink-2)]">
              <th className="py-3 px-4">Issued</th>
              <th className="py-3 px-3">Stock &amp; Event</th>
              <th className="py-3 px-3 text-right">Base Price</th>
              <th className="py-3 px-3 text-right">Predicted Range</th>
              <th className="py-3 px-3 text-right">Actual</th>
              <th className="py-3 px-3">Outcome</th>
              <th className="py-3 px-4">Model</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)]">
            {rows.map((r) => {
              const tone =
                r.outcome === 'Accurate'
                  ? 'text-[var(--si-pos)]'
                  : r.outcome === 'Missed'
                  ? 'text-[var(--si-neg)]'
                  : r.outcome === 'Withheld'
                  ? 'text-[var(--si-warn)]'
                  : 'text-[var(--e6-ink-2)]';
              return (
                <tr key={r.id}>
                  <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-[var(--e6-muted)]">
                    {formatDateDDMMMYYYY(r.issuedAt, timeZone)}
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-medium text-[var(--e6-ink)]">
                      <span className="font-mono font-bold mr-2">{r.symbol}</span>
                      {r.eventTitle}
                    </div>
                    {r.revisionNote && (
                      <div className="text-[11px] text-[var(--e6-muted)] mt-0.5">{r.revisionNote}</div>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-[var(--e6-ink-2)]">
                    {formatINR(r.forecastPrice)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-[var(--e6-ink)] whitespace-nowrap">
                    {r.predictedPctLow === null
                      ? 'Withheld'
                      : `${formatSignedPct(r.predictedPctLow, 1)} to ${formatSignedPct(r.predictedPctHigh, 1)}`}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold">
                    {typeof r.actualPct === 'number' ? formatSignedPct(r.actualPct, 1) : r.status}
                  </td>
                  <td className={`py-3 px-3 font-semibold whitespace-nowrap ${tone}`}>{r.outcome}</td>
                  <td className="py-3 px-4 font-mono text-[11px] text-[var(--e6-muted)] whitespace-nowrap">
                    {r.modelVersion}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
