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
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-[#F8FAFC]">
          Prediction Performance Tracker
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-[#94A3B8]">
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
          <div key={m.label} className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-4">
            <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8]">{m.label}</span>
            <span className="block mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
              {m.value}
            </span>
          </div>
        ))}
      </div>

      {/* Forecast vs Actual Chart */}
      <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5">
        <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC] mb-4">
          Predicted Midpoint vs Actual Return (%)
        </h2>
        <div className="h-[260px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#94A3B8' }} />
              <YAxis tick={{ fontSize: 11, fill: '#94A3B8' }} unit="%" width={44} />
              <ReferenceLine y={0} stroke="#64748B" />
              <Tooltip
                contentStyle={{ backgroundColor: '#111827', borderColor: '#253249', borderRadius: '8px', fontSize: '12px', color: '#F8FAFC' }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="predictedMid" name="Predicted Midpoint %" fill="#3B82F6" radius={[4, 4, 0, 0]} />
              <Bar dataKey="actual" name="Actual Return %" fill="#22C55E" radius={[4, 4, 0, 0]} />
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
                ? 'bg-[#3B82F6] border-[#3B82F6] text-white'
                : 'border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-700 dark:text-slate-300'
            }`}
          >
            {o}
          </button>
        ))}
      </div>

      {/* Immutable Ledger Table */}
      <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] overflow-x-auto thin-scroll">
        <table className="w-full text-left text-xs min-w-[820px]">
          <thead>
            <tr className="border-b border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#111827] text-slate-600 dark:text-[#94A3B8]">
              <th className="py-3 px-4">Issued</th>
              <th className="py-3 px-3">Stock &amp; Event</th>
              <th className="py-3 px-3 text-right">Base Price</th>
              <th className="py-3 px-3 text-right">Predicted Range</th>
              <th className="py-3 px-3 text-right">Actual</th>
              <th className="py-3 px-3">Outcome</th>
              <th className="py-3 px-4">Model</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-[#253249]">
            {rows.map((r) => {
              const tone =
                r.outcome === 'Accurate'
                  ? 'text-emerald-600 dark:text-[#22C55E]'
                  : r.outcome === 'Missed'
                  ? 'text-red-600 dark:text-[#EF4444]'
                  : r.outcome === 'Withheld'
                  ? 'text-amber-700 dark:text-[#F59E0B]'
                  : 'text-slate-600 dark:text-[#94A3B8]';
              return (
                <tr key={r.id}>
                  <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-slate-500 dark:text-[#94A3B8]">
                    {formatDateDDMMMYYYY(r.issuedAt, timeZone)}
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-medium text-slate-900 dark:text-[#F8FAFC]">
                      <span className="font-mono font-bold mr-2">{r.symbol}</span>
                      {r.eventTitle}
                    </div>
                    {r.revisionNote && (
                      <div className="text-[11px] text-slate-500 dark:text-[#94A3B8] mt-0.5">{r.revisionNote}</div>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatINR(r.forecastPrice)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-[#F8FAFC] whitespace-nowrap">
                    {r.predictedPctLow === null
                      ? 'Withheld'
                      : `${formatSignedPct(r.predictedPctLow, 1)} to ${formatSignedPct(r.predictedPctHigh, 1)}`}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold">
                    {typeof r.actualPct === 'number' ? formatSignedPct(r.actualPct, 1) : r.status}
                  </td>
                  <td className={`py-3 px-3 font-semibold whitespace-nowrap ${tone}`}>{r.outcome}</td>
                  <td className="py-3 px-4 font-mono text-[11px] text-slate-500 dark:text-[#94A3B8] whitespace-nowrap">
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
