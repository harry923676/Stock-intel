import type { ImpactDirection, PriceConfirmationStatus, PricedInStatus } from '../types/market.ts';

export type TrendDirectionState = 'Uptrend' | 'Downtrend' | 'Sideways' | 'Unavailable';

export type DirectionAlignmentStatus =
  | 'CONFIRMED'
  | 'OVERRIDDEN'
  | 'CONFLICT'
  | 'AWAITING'
  | 'UNAVAILABLE';

export interface ComputedTrendMetrics {
  trendState: TrendDirectionState;
  ema20: number | null;
  ema50: number | null;
  slope5dPct: number | null;
  slope20dPct: number | null;
}

export interface PriceTrendAlignmentInput {
  rawDirection: ImpactDirection;
  dayChangePct: number;
  hasQuote: boolean;
  trendState?: TrendDirectionState;
  trendSlope5dPct?: number | null;
  thresholdPct?: number;
}

export interface PriceTrendAlignmentResult {
  effectiveDirection: ImpactDirection;
  priceConfirmation: PriceConfirmationStatus;
  alignmentStatus: DirectionAlignmentStatus;
  directionOverridden: boolean;
  confirmationNote: string;
  pricedInOverride?: PricedInStatus;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function calcEma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let ema = 0;
  for (let i = 0; i < period; i++) ema += values[i];
  ema /= period;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return Number.isFinite(ema) ? round2(ema) : null;
}

/**
 * Pure short-term trend classifier from daily adjusted closes (oldest -> newest).
 * Combines EMA20/EMA50 positioning with 5-session & 20-session price slopes.
 */
export function computeTrendStateFromCloses(
  closes: number[],
  livePrice?: number
): ComputedTrendMetrics {
  const valid = closes.filter((c) => Number.isFinite(c) && c > 0);
  if (valid.length < 6) {
    return {
      trendState: 'Unavailable',
      ema20: null,
      ema50: null,
      slope5dPct: null,
      slope20dPct: null,
    };
  }

  const series =
    livePrice !== undefined && Number.isFinite(livePrice) && livePrice > 0
      ? [...valid.slice(0, -1), livePrice]
      : valid;

  const last = series[series.length - 1];
  const ema20 = calcEma(series, 20);
  const ema50 = calcEma(series, 50);

  const ref5 = series.length >= 6 ? series[series.length - 6] : series[0];
  const slope5dPct = ref5 > 0 ? round2(((last - ref5) / ref5) * 100) : null;

  const ref20 = series.length >= 21 ? series[series.length - 21] : null;
  const slope20dPct = ref20 && ref20 > 0 ? round2(((last - ref20) / ref20) * 100) : null;

  let trendState: TrendDirectionState = 'Sideways';
  const s5 = slope5dPct ?? 0;

  const aboveEma20 = ema20 !== null ? last >= ema20 : null;
  const emaBullStack = ema20 !== null && ema50 !== null ? ema20 >= ema50 * 0.995 : true;
  const emaBearStack = ema20 !== null && ema50 !== null ? ema20 <= ema50 * 1.005 : true;

  if (aboveEma20 === true && (emaBullStack || s5 >= 0.5)) {
    trendState = 'Uptrend';
  } else if (aboveEma20 === false && (emaBearStack || s5 <= -0.5)) {
    trendState = 'Downtrend';
  } else if (s5 >= 1.5 && aboveEma20 !== false) {
    trendState = 'Uptrend';
  } else if (s5 <= -1.5 && aboveEma20 !== true) {
    trendState = 'Downtrend';
  } else if (ema20 === null) {
    trendState = s5 >= 1.0 ? 'Uptrend' : s5 <= -1.0 ? 'Downtrend' : 'Sideways';
  }

  return {
    trendState,
    ema20,
    ema50,
    slope5dPct,
    slope20dPct,
  };
}

/**
 * Authoritative shared Price + Trend Direction Gate.
 * Guarantees:
 * - Never returns 'Positive' when live dayChangePct < 0 or trend is 'Downtrend'
 * - Never returns 'Negative' when live dayChangePct > 0 or trend is 'Uptrend'
 * - Missing/flat quotes or price-vs-trend conflicts strictly become 'Neutral'
 * - When live price AND trend agree against a raw headline, aligns strictly to market direction
 */
export function evaluatePriceTrendAlignment(
  input: PriceTrendAlignmentInput
): PriceTrendAlignmentResult {
  const {
    rawDirection,
    dayChangePct,
    hasQuote,
    trendState = 'Unavailable',
    trendSlope5dPct = null,
    thresholdPct = 0.25,
  } = input;

  if (!hasQuote || !Number.isFinite(dayChangePct)) {
    return {
      effectiveDirection: 'Neutral',
      priceConfirmation: 'UNAVAILABLE',
      alignmentStatus: 'UNAVAILABLE',
      directionOverridden: rawDirection === 'Positive' || rawDirection === 'Negative',
      confirmationNote: 'Exchange quote pending — directional label held at Neutral until live price is verified.',
    };
  }

  const moveStr = `${dayChangePct >= 0 ? '+' : ''}${dayChangePct.toFixed(2)}%`;
  const slopeStr =
    trendSlope5dPct !== null && Number.isFinite(trendSlope5dPct)
      ? `, 5D ${trendSlope5dPct >= 0 ? '+' : ''}${trendSlope5dPct.toFixed(1)}%`
      : '';
  const trendLabel =
    trendState === 'Unavailable' ? 'Live Price' : `${trendState}${slopeStr}`;

  if (Math.abs(dayChangePct) < thresholdPct) {
    return {
      effectiveDirection: 'Neutral',
      priceConfirmation: 'AWAITING',
      alignmentStatus: 'AWAITING',
      directionOverridden: rawDirection === 'Positive' || rawDirection === 'Negative',
      confirmationNote: `Flat move (${moveStr} · ${trendLabel}) — held at Neutral awaiting directional follow-through.`,
    };
  }

  if (dayChangePct >= thresholdPct) {
    if (trendState === 'Downtrend') {
      return {
        effectiveDirection: 'Neutral',
        priceConfirmation: 'CONFLICT',
        alignmentStatus: 'CONFLICT',
        directionOverridden: rawDirection === 'Positive' || rawDirection === 'Negative',
        confirmationNote: `Bounce (${moveStr}) vs ${trendLabel} — held at Neutral until price & trend align.`,
        pricedInOverride: 'Possible market overreaction',
      };
    }

    if (rawDirection === 'Positive') {
      return {
        effectiveDirection: 'Positive',
        priceConfirmation: 'CONFIRMED',
        alignmentStatus: 'CONFIRMED',
        directionOverridden: false,
        confirmationNote: `Aligned Positive: ${moveStr} · ${trendLabel}.`,
      };
    }

    return {
      effectiveDirection: 'Positive',
      priceConfirmation: 'CONFIRMED',
      alignmentStatus: 'OVERRIDDEN',
      directionOverridden: true,
      confirmationNote:
        rawDirection === 'Negative'
          ? `Headline: Negative · Market: ${trendLabel} (${moveStr}) — aligned strictly to live price & trend.`
          : `Aligned to live ${trendLabel} (${moveStr}).`,
      pricedInOverride: rawDirection === 'Negative' ? 'Possible market overreaction' : undefined,
    };
  }

  // dayChangePct <= -thresholdPct
  if (trendState === 'Uptrend') {
    return {
      effectiveDirection: 'Neutral',
      priceConfirmation: 'CONFLICT',
      alignmentStatus: 'CONFLICT',
      directionOverridden: rawDirection === 'Positive' || rawDirection === 'Negative',
      confirmationNote: `Pullback (${moveStr}) vs ${trendLabel} — held at Neutral until price & trend align.`,
      pricedInOverride: 'Possibly fully priced in',
    };
  }

  if (rawDirection === 'Negative') {
    return {
      effectiveDirection: 'Negative',
      priceConfirmation: 'CONFIRMED',
      alignmentStatus: 'CONFIRMED',
      directionOverridden: false,
      confirmationNote: `Aligned Negative: ${moveStr} · ${trendLabel}.`,
    };
  }

  return {
    effectiveDirection: 'Negative',
    priceConfirmation: 'CONFIRMED',
    alignmentStatus: 'OVERRIDDEN',
    directionOverridden: true,
    confirmationNote:
      rawDirection === 'Positive'
        ? `Headline: Positive · Market: ${trendLabel} (${moveStr}) — aligned strictly to live price & trend.`
        : `Aligned to live ${trendLabel} (${moveStr}).`,
    pricedInOverride: rawDirection === 'Positive' ? 'Possibly fully priced in' : undefined,
  };
}

/**
 * Re-anchors a target percentage range to the aligned direction without flipping
 * sign inconsistently. Returns null when aligned direction is Neutral/Mixed.
 */
export function alignExpectedPctBand(
  alignedDirection: ImpactDirection,
  absLowPct = 1.0,
  absHighPct = 3.0
): { low: number | null; high: number | null } {
  const lo = Math.max(0.5, Math.min(absLowPct, absHighPct));
  const hi = Math.max(lo, Math.max(absLowPct, absHighPct));
  if (alignedDirection === 'Positive') {
    return { low: round2(lo), high: round2(hi) };
  }
  if (alignedDirection === 'Negative') {
    return { low: round2(-hi), high: round2(-lo) };
  }
  return { low: null, high: null };
}

/**
 * Checks whether a geometric chart pattern bias (BULLISH / BEARISH) agrees with
 * the stock's current live price change and trend state.
 */
export function evaluatePatternLiveAlignment(
  bias: 'BULLISH' | 'BEARISH',
  dayChangePct: number,
  hasQuote: boolean,
  trendState: TrendDirectionState = 'Unavailable'
): {
  status: 'ALIGNED' | 'COUNTER_PRICE' | 'FLAT' | 'UNAVAILABLE';
  note: string;
} {
  if (!hasQuote || !Number.isFinite(dayChangePct)) {
    return { status: 'UNAVAILABLE', note: 'Live quote pending' };
  }
  const moveStr = `${dayChangePct >= 0 ? '+' : ''}${dayChangePct.toFixed(2)}%`;
  if (Math.abs(dayChangePct) < 0.05) {
    return { status: 'FLAT', note: `Flat (${moveStr})` };
  }
  if (bias === 'BULLISH') {
    if (dayChangePct < 0 || trendState === 'Downtrend') {
      return {
        status: 'COUNTER_PRICE',
        note: `Counter-price (${moveStr}${trendState !== 'Unavailable' ? ` · ${trendState}` : ''})`,
      };
    }
    return {
      status: 'ALIGNED',
      note: `Aligned (${moveStr}${trendState !== 'Unavailable' ? ` · ${trendState}` : ''})`,
    };
  }
  // BEARISH
  if (dayChangePct > 0 || trendState === 'Uptrend') {
    return {
      status: 'COUNTER_PRICE',
      note: `Counter-price (${moveStr}${trendState !== 'Unavailable' ? ` · ${trendState}` : ''})`,
    };
  }
  return {
    status: 'ALIGNED',
    note: `Aligned (${moveStr}${trendState !== 'Unavailable' ? ` · ${trendState}` : ''})`,
  };
}
