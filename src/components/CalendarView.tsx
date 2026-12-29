import { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { DEMO_CALENDAR_EVENTS } from '../data/demoData';
import { formatDateDDMMMYYYY, formatDateTime } from '../lib/quantEngine';
import type { TimeZoneCode } from '../types/market';

interface CalendarViewProps {
  timeZone: TimeZoneCode;
}

export function CalendarView({ timeZone }: CalendarViewProps) {
  const [category, setCategory] = useState('All');
  const categories = useMemo(
    () => ['All', ...Array.from(new Set(DEMO_CALENDAR_EVENTS.map((c) => c.category)))],
    []
  );

  const items = useMemo(
    () => DEMO_CALENDAR_EVENTS.filter((e) => category === 'All' || e.category === category),
    [category]
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-[var(--e6-ink)]">
          Economic &amp; Corporate Calendar
        </h1>
        <p className="mt-1 text-sm text-[var(--e6-ink-2)]">
          Confirmed and estimated event dates affecting Indian equities ({timeZone}).
        </p>
      </div>

      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              category === cat
                ? 'e6-key border-0'
                : 'border-[var(--e6-edge)] bg-[var(--e6-tile-top)] text-[var(--e6-ink-2)]'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="space-y-3">
        {items.map((ev) => (
          <article
            key={ev.id}
            className="e6-card p-4 sm:p-5 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--e6-muted)] mb-1">
                  <span className="font-medium text-[var(--e6-accent)]">{ev.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{ev.dateStatus} date</span>
                  <span aria-hidden="true">·</span>
                  <span className={ev.importance === 'High' ? 'text-[var(--si-warn)] font-medium' : ''}>
                    {ev.importance} importance
                  </span>
                </div>
                <h2 className="font-display text-base font-bold text-[var(--e6-ink)]">
                  {ev.title}
                </h2>
              </div>
              <div className="font-mono text-xs tabular-nums text-[var(--e6-ink-2)] sm:text-right shrink-0">
                <div className="font-bold text-[var(--e6-ink)]">
                  {formatDateDDMMMYYYY(ev.date, timeZone)}
                </div>
                <div className="text-[11px] text-[var(--e6-muted)]">
                  {formatDateTime(ev.date, timeZone)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs pt-2 border-t border-[color-mix(in_srgb,var(--e6-ink)_8%,transparent)]">
              <div>
                <span className="block text-[var(--e6-muted)] mb-0.5">Market Expectation</span>
                <p className="text-[var(--e6-ink-2)]">{ev.expectation}</p>
              </div>
              <div>
                <span className="block text-[var(--e6-muted)] mb-0.5">Historical Reaction</span>
                <p className="text-[var(--e6-ink-2)]">{ev.historicalReaction}</p>
              </div>
              <div>
                <span className="block text-[var(--e6-muted)] mb-0.5">Potential Scenario</span>
                <p className="text-[var(--e6-ink-2)]">{ev.scenarios}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
              <div className="text-[var(--e6-muted)]">
                Affected:{' '}
                <span className="font-mono font-semibold text-[var(--e6-ink)]">
                  {ev.affectedStocks.join(', ')}
                </span>
              </div>
              <a
                href={ev.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[var(--e6-accent)] hover:underline font-medium"
              >
                <span>{ev.sourceName}</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
