import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import type { MarketIndex } from '../types/market';

interface MarketTickerProps {
  indices: MarketIndex[];
  isLive?: boolean;
  onConnectBroker?: () => void;
}

export function MarketTicker({ indices, isLive = false, onConnectBroker }: MarketTickerProps) {
  const hasNseLive = !isLive && indices.some((i) => i.status === 'NSE Live');
  const hasRealNonLiveFeed =
    !isLive &&
    (hasNseLive || indices.some((i) => i.status === 'NSE EOD' || i.status === 'Delayed' || i.status === 'Market'));

  return (
    <section
      aria-label="Market indices strip"
      className="border-b border-slate-200 dark:border-[#253249] bg-white dark:bg-[#111827]"
    >
      <div className="flex items-center overflow-x-auto no-scrollbar divide-x divide-slate-200 dark:divide-[#253249]">
        <div className="px-3 py-2.5 shrink-0 bg-slate-50 dark:bg-[#0B1120]/60">
          {isLive ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-600 dark:text-[#22C55E] whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
              Angel One Live
            </span>
          ) : hasRealNonLiveFeed ? (
            onConnectBroker ? (
              <button
                type="button"
                onClick={onConnectBroker}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-sky-600 dark:text-[#38BDF8] hover:underline whitespace-nowrap cursor-pointer"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${hasNseLive ? 'bg-emerald-500' : 'bg-sky-500'}`}
                  aria-hidden="true"
                />
                {hasNseLive ? 'NSE Live · Connect Broker' : 'NSE/Global Market · Connect Live'}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-sky-600 dark:text-[#38BDF8] whitespace-nowrap">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${hasNseLive ? 'bg-emerald-500' : 'bg-sky-500'}`}
                  aria-hidden="true"
                />
                {hasNseLive ? 'NSE Live' : 'NSE/Global Market'}
              </span>
            )
          ) : onConnectBroker ? (
            <button
              type="button"
              onClick={onConnectBroker}
              className="text-[11px] font-medium text-amber-700 dark:text-[#F59E0B] hover:underline whitespace-nowrap cursor-pointer"
            >
              Demo Data · Connect Live
            </button>
          ) : (
            <span className="text-[11px] font-medium text-amber-700 dark:text-[#F59E0B] whitespace-nowrap">
              Demo Data
            </span>
          )}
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
