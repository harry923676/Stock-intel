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
      ? 'text-[var(--si-pos)]'
      : clamped <= -21
      ? 'text-[var(--si-neg)]'
      : 'text-[var(--e6-muted)]';

  return (
    <div className="w-full">
      <div className="flex items-baseline justify-between gap-2 mb-1.5">
        <span className={`font-mono font-semibold tabular-nums ${compact ? 'text-[11px]' : 'text-xs'} ${colorClass}`}>
          {clamped > 0 ? `+${clamped}` : clamped} / 100
        </span>
        <span className={`${compact ? 'text-[11px]' : 'text-xs'} text-[var(--e6-muted)] truncate`}>
          {label}
        </span>
      </div>
      <div
        className="relative h-2.5 w-full rounded-full overflow-visible"
        style={{
          background:
            'linear-gradient(90deg, color-mix(in srgb, var(--si-neg) 65%, transparent), var(--e6-well) 50%, color-mix(in srgb, var(--si-pos) 65%, transparent))',
          boxShadow: 'inset 0 1px 2px rgba(var(--e6-shade), 0.18), 0 1px 0 var(--e6-lip)',
        }}
      >
        <div
          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full transition-transform duration-150"
          style={{
            left: `${percent}%`,
            background: 'linear-gradient(180deg, var(--e6-tile-top), var(--e6-tile-bot))',
            boxShadow:
              'inset 0 1px 0 var(--e6-lip), 0 0 0 1.5px var(--e6-ink), 0 2px 4px rgba(var(--e6-shade), 0.25)',
          }}
          role="img"
          aria-label={`Impact score ${clamped} out of 100, ${label}`}
        />
      </div>
      {!compact && (
        <div className="flex justify-between mt-1 font-mono text-[10px] tabular-nums text-[var(--e6-muted)]">
          <span>-100</span>
          <span>0</span>
          <span>+100</span>
        </div>
      )}
    </div>
  );
}
