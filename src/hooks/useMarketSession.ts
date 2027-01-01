import { useCallback, useEffect, useState } from 'react';
import {
  getMarketSessionSnapshot,
  shouldRefreshCmpNow,
  type MarketSessionResponseMeta,
  type MarketSessionSnapshot,
} from '../lib/marketHours';

const TICK_MS = 15_000;

// Shared per-channel closing-sync date store so all mounted views agree immediately
const closingSyncDates = new Map<string, string>();
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

export function getClosingSyncDate(channel: string): string | null {
  return closingSyncDates.get(channel) ?? null;
}

export function markClosingSyncDone(channel: string, lastTradingDateIso: string): void {
  if (!lastTradingDateIso) return;
  if (closingSyncDates.get(channel) === lastTradingDateIso) return;
  closingSyncDates.set(channel, lastTradingDateIso);
  notifyListeners();
}

export function syncClosingStateFromMeta(
  channel: string,
  meta?: MarketSessionResponseMeta | null
): void {
  if (!meta) return;
  if (!meta.isMarketHours && meta.closingSyncDone && meta.lastTradingDate) {
    markClosingSyncDone(channel, meta.lastTradingDate);
  }
}

export function useMarketSession() {
  const [session, setSession] = useState<MarketSessionSnapshot>(() => getMarketSessionSnapshot());
  const [, setVersion] = useState(0);

  useEffect(() => {
    const onSync = () => setVersion((v) => v + 1);
    listeners.add(onSync);

    const refreshClock = () => {
      const next = getMarketSessionSnapshot();
      setSession((prev) =>
        prev.status === next.status &&
        prev.istDateIso === next.istDateIso &&
        prev.lastTradingDateIso === next.lastTradingDateIso &&
        prev.nextOpenDateIso === next.nextOpenDateIso &&
        prev.isMarketHours === next.isMarketHours
          ? prev
          : next
      );
    };

    const timer = window.setInterval(refreshClock, TICK_MS);
    const onVis = () => {
      if (document.visibilityState === 'visible') refreshClock();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      listeners.delete(onSync);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const canRefreshChannel = useCallback(
    (channel: string) => shouldRefreshCmpNow(session, getClosingSyncDate(channel)),
    [session]
  );

  const isClosingSynced = useCallback(
    (channel: string) =>
      !session.isMarketHours && getClosingSyncDate(channel) === session.lastTradingDateIso,
    [session]
  );

  return {
    session,
    canRefreshChannel,
    isClosingSynced,
    markClosingSyncDone,
    syncClosingStateFromMeta,
  };
}
