import { classifyImpactScore } from '../lib/quantEngine';

interface ImpactMeterProps {
  score: number; // -100 to +100
  compact?: boolean;
}

export function ImpactMeter({ score, compact = false }: ImpactMeterProps) {
  const clamped = Math.max(-100, Math.min(100, Math.round(score)));
  const percent = ((clamped + 100) / 200) * 100;
  const label = classifyImpactScore(clamped);

  const colorClass =
    clamped >= 21
      ? 'text-emerald-600 dark:text-[#22C55E]'
      : clamped <= -21
      ? 'text-red-600 dark:text-[#EF4444]'
      : 'text-slate-600 dark:text-[#94A3B8]';

  return (
    <div className="w-full">
      <div className="flex items-baseline justify-between gap-2 mb-1.5">
        <span className={`font-mono font-semibold tabular-nums ${compact ? 'text-xs' : 'text-sm'} ${colorClass}`}>
          {clamped > 0 ? `+${clamped}` : clamped} / 100
        </span>
        <span className={`${compact ? 'text-[11px]' : 'text-xs'} text-slate-600 dark:text-[#94A3B8] truncate`}>
          {label}
        </span>
      </div>
      <div className="relative h-2 w-full rounded-full bg-gradient-to-r from-red-500/80 via-slate-300 dark:via-slate-600 to-emerald-500/80">
        <div
          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white dark:bg-[#F8FAFC] border-2 border-slate-900 dark:border-[#0B1120] shadow-sm transition-transform duration-150"
          style={{ left: `${percent}%` }}
          role="img"
          aria-label={`Impact score ${clamped} out of 100, ${label}`}
        />
      </div>
      {!compact && (
        <div className="flex justify-between mt-1 font-mono text-[10px] tabular-nums text-slate-500 dark:text-[#94A3B8]">
          <span>-100</span>
          <span>0</span>
          <span>+100</span>
        </div>
      )}
    </div>
  );
}
