import { useMemo } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import type { MarketIndex } from '../types/market';
import type { MarketSessionSnapshot } from '../lib/marketHours';
import { usePriceFlashMap } from '../hooks/usePriceFlash';

interface MarketTickerProps {
  indices: MarketIndex[];
  isLive?: boolean;
  marketSession?: MarketSessionSnapshot;
  onConnectBroker?: () => void;
}

export function MarketTicker({
  indices,
  isLive = false,
  marketSession,
  onConnectBroker,
}: MarketTickerProps) {
  const isClosed = marketSession ? !marketSession.isMarketHours : false;
  const hasNseLive = !isLive && !isClosed && indices.some((i) => i.status === 'NSE Live');
  const hasRealNonLiveFeed =
    !isLive &&
    (hasNseLive || indices.some((i) => i.status === 'NSE EOD' || i.status === 'Delayed' || i.status === 'Market'));

  const priceMap = useMemo(() => {
    const out: Record<string, number> = {};
    for (const item of indices) out[item.id] = item.value;
    return out;
  }, [indices]);

  const flashes = usePriceFlashMap(priceMap);

  return (
    <section
      aria-label="Market indices strip"
      className="e6-pocket mx-3 lg:mx-0 overflow-hidden rounded-[14px]"
    >
      <div className="flex items-center overflow-x-auto no-scrollbar divide-x divide-[color-mix(in_srgb,var(--e6-ink)_9%,transparent)]">
        <div className="px-3.5 py-2.5 shrink-0">
          {isClosed && marketSession ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--e6-muted)] whitespace-nowrap">
              <span>{marketSession.isHoliday ? `Holiday · ${marketSession.holidayName}` : 'Market Closed'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-[10px] tabular-nums">Close {marketSession.lastTradingDateIso.slice(5)}</span>
            </span>
          ) : isLive ? (
            <span className="inline-flex items-center gap-2 text-[11px] font-semibold text-[var(--si-pos)] whitespace-nowrap">
              <span className="e6-led-sage" aria-hidden="true" />
              {marketSession?.status === 'PRE_OPEN' ? 'Pre-Open · Broker Live' : 'Angel One Live'}
            </span>
          ) : hasRealNonLiveFeed ? (
            onConnectBroker ? (
              <button
                type="button"
                onClick={onConnectBroker}
                className="inline-flex items-center gap-2 text-[11px] font-semibold text-[var(--e6-accent)] hover:underline whitespace-nowrap cursor-pointer"
              >
                <span className={hasNseLive ? 'e6-led-sage' : 'e6-led'} data-on="true" aria-hidden="true" />
                {marketSession?.status === 'PRE_OPEN'
                  ? 'Pre-Open · Connect Live'
                  : hasNseLive
                    ? 'NSE Live · Connect Broker'
                    : 'NSE/Global Market · Connect Live'}
              </button>
            ) : (
              <span className="inline-flex items-center gap-2 text-[11px] font-semibold text-[var(--e6-accent)] whitespace-nowrap">
                <span className={hasNseLive ? 'e6-led-sage' : 'e6-led'} data-on="true" aria-hidden="true" />
                {marketSession?.status === 'PRE_OPEN'
                  ? 'Pre-Open · Live'
                  : hasNseLive
                    ? 'NSE Live'
                    : 'NSE/Global Market'}
              </span>
            )
          ) : onConnectBroker ? (
            <button
              type="button"
              onClick={onConnectBroker}
              className="text-[11px] font-semibold text-[var(--si-warn)] hover:underline whitespace-nowrap cursor-pointer"
            >
              Demo Data · Connect Live
            </button>
          ) : (
            <span className="text-[11px] font-semibold text-[var(--si-warn)] whitespace-nowrap">
              Demo Data
            </span>
          )}
        </div>
        {indices.map((item) => {
          const isUp = item.changePct >= 0;
          const flash = flashes[item.id];
          return (
            <div
              key={item.id}
              className={`flex items-center gap-2 px-3.5 py-2 shrink-0 whitespace-nowrap transition-colors ${
                flash === 'up' ? 'e6-flash-up' : flash === 'down' ? 'e6-flash-down' : ''
              }`}
            >
              <span className="text-[11px] font-medium text-[var(--e6-ink-2)]">
                {item.symbol}
              </span>
              <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--e6-ink)]">
                {item.value.toLocaleString('en-IN', {
                  minimumFractionDigits: item.value < 100 ? 2 : 1,
                  maximumFractionDigits: item.value < 100 ? 2 : 1,
                })}
              </span>
              <span
                className={`inline-flex items-center gap-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                  isUp ? 'text-[var(--si-pos)]' : 'text-[var(--si-neg)]'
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
