import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import type { MarketIndex } from '../types/market';

interface MarketTickerProps {
  indices: MarketIndex[];
}

export function MarketTicker({ indices }: MarketTickerProps) {
  return (
    <section
      aria-label="Market indices strip"
      className="border-b border-slate-200 dark:border-[#253249] bg-white dark:bg-[#111827]"
    >
      <div className="flex items-center overflow-x-auto no-scrollbar divide-x divide-slate-200 dark:divide-[#253249]">
        <div className="px-3 py-2.5 shrink-0 bg-slate-50 dark:bg-[#0B1120]/60">
          <span className="text-[11px] font-medium text-amber-700 dark:text-[#F59E0B] whitespace-nowrap">
            Demo Data
          </span>
        </div>
        {indices.map((item) => {
          const isUp = item.changePct >= 0;
          return (
            <div
              key={item.id}
              className="flex items-center gap-2.5 px-3.5 py-2 shrink-0 whitespace-nowrap"
            >
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {item.symbol}
              </span>
              <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
                {item.value.toLocaleString('en-IN', {
                  minimumFractionDigits: item.value < 100 ? 2 : 1,
                  maximumFractionDigits: item.value < 100 ? 2 : 1,
                })}
              </span>
              <span
                className={`inline-flex items-center gap-0.5 font-mono text-[11px] font-medium tabular-nums ${
                  isUp ? 'text-emerald-600 dark:text-[#22C55E]' : 'text-red-600 dark:text-[#EF4444]'
                }`}
              >
                {isUp ? (
                  <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <ArrowDownRight className="w-3 h-3" aria-hidden="true" />
                )}
                {isUp ? '+' : ''}
                {item.changePct.toFixed(2)}%
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
