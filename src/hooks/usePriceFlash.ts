import { useEffect, useRef, useState } from 'react';

export type PriceFlashDir = 'up' | 'down' | null;

/**
 * Tracks symbol price deltas across live refreshes and emits a brief
 * directional flash ('up' | 'down') strictly for symbols whose value moved.
 */
export function usePriceFlashMap(prices: Record<string, number>): Record<string, PriceFlashDir> {
  const prevRef = useRef<Record<string, number>>({});
  const timerRef = useRef<number | null>(null);
  const [flashes, setFlashes] = useState<Record<string, PriceFlashDir>>({});

  useEffect(() => {
    const prev = prevRef.current;
    const nextFlashes: Record<string, PriceFlashDir> = {};
    let changed = false;

    for (const [key, val] of Object.entries(prices)) {
      if (!Number.isFinite(val)) continue;
      const old = prev[key];
      if (old !== undefined && Number.isFinite(old) && old !== val) {
        nextFlashes[key] = val > old ? 'up' : 'down';
        changed = true;
      }
      prev[key] = val;
    }

    if (changed) {
      setFlashes(nextFlashes);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setFlashes({}), 750);
    }

    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [prices]);

  return flashes;
}
