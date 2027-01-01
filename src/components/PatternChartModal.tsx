import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
} from 'lucide-react';
import type {
  AdjustedOhlcvCandle,
  DetectedPatternRecord,
  PatternAiExplanation,
  TechnicalIndicatorSuite,
} from '../types/patterns';
import { readJsonSafe } from '../lib/httpJson';

interface StockSeriesData {
  symbol: string;
  yahooSymbol: string;
  candles: AdjustedOhlcvCandle[];
  corporateActionNotes: string[];
  series: {
    ema9: Array<number | null>;
    ema20: Array<number | null>;
    ema50: Array<number | null>;
    ema200: Array<number | null>;
    sma50: Array<number | null>;
    sma200: Array<number | null>;
    rsi14: Array<number | null>;
    macd: Array<number | null>;
    macdSignal: Array<number | null>;
    macdHistogram: Array<number | null>;
  };
  indicators: TechnicalIndicatorSuite;
}

interface OverlayToggleState {
  p1Marker: boolean;
  p2Marker: boolean;
  valleyMarker: boolean;
  mOverlay: boolean;
  resistanceZone: boolean;
  neckline: boolean;
  breakdownTrigger: boolean;
  confirmationCandle: boolean;
  targetLine: boolean;
  invalidationLine: boolean;
  durationSpan: boolean;
  leftRim: boolean;
  cupBottom: boolean;
  rightRim: boolean;
  quadraticCurve: boolean;
  cupDepth: boolean;
  handleTrendlines: boolean;
}

const DEFAULT_OVERLAYS: OverlayToggleState = {
  p1Marker: true,
  p2Marker: true,
  valleyMarker: true,
  mOverlay: true,
  resistanceZone: true,
  neckline: true,
  breakdownTrigger: true,
  confirmationCandle: true,
  targetLine: true,
  invalidationLine: true,
  durationSpan: true,
  leftRim: true,
  cupBottom: true,
  rightRim: true,
  quadraticCurve: true,
  cupDepth: true,
  handleTrendlines: true,
};

type ChartViewMode = 'CANDLE' | 'CLOSE' | 'SIDE_BY_SIDE';
type TimeRangeKey = '3M' | '6M' | '1Y' | '2Y' | '3Y';

interface Props {
  pattern: DetectedPatternRecord;
  onClose: () => void;
  backtestSampleCount?: number;
  backtestWinRateNote?: string;
}

function drawChartFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  candles: AdjustedOhlcvCandle[],
  series: StockSeriesData['series'],
  pattern: DetectedPatternRecord,
  mode: 'CANDLE' | 'CLOSE',
  overlays: OverlayToggleState,
  maVisibility: { ema20: boolean; ema50: boolean; ema200: boolean; sma50: boolean },
  sliceStart: number,
  sliceEnd: number,
  hoverIdx: number | null,
  isDark: boolean,
  scaleFactor = 1
) {
  const padL = Math.round(74 * scaleFactor);
  const padR = Math.round(88 * scaleFactor);
  const padT = Math.round(44 * scaleFactor);
  const padB = Math.round(30 * scaleFactor);

  const subGap = Math.round(14 * scaleFactor);
  const totalInnerH = height - padT - padB;
  const priceH = Math.round(totalInnerH * 0.56);
  const volH = Math.round(totalInnerH * 0.13);
  const rsiH = Math.round(totalInnerH * 0.14);
  const macdH = Math.max(40, totalInnerH - priceH - volH - rsiH - subGap * 3);

  const priceTop = padT;
  const volTop = priceTop + priceH + subGap;
  const rsiTop = volTop + volH + subGap;
  const macdTop = rsiTop + rsiH + subGap;
  const plotW = width - padL - padR;

  const visible = candles.slice(sliceStart, sliceEnd + 1);
  if (visible.length === 0) return;

  // Theme colors
  const bg = isDark ? '#14101c' : '#fcfaff';
  const gridColor = isDark ? 'rgba(182, 160, 224, 0.10)' : 'rgba(113, 52, 181, 0.10)';
  const textColor = isDark ? '#e6def4' : '#241a35';
  const mutedColor = isDark ? '#9e8fbc' : '#6f5f87';
  const bullColor = '#1f7a58';
  const bearColor = '#b24159';
  const accentColor = '#7134b5';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Price bounds across visible slice + key pattern targets/invalidations if nearby
  let pMin = Infinity;
  let pMax = -Infinity;
  for (const c of visible) {
    if (mode === 'CLOSE') {
      pMin = Math.min(pMin, c.close);
      pMax = Math.max(pMax, c.close);
    } else {
      pMin = Math.min(pMin, c.low);
      pMax = Math.max(pMax, c.high);
    }
  }

  // Include active trigger & invalidation & cup quadratic curve in bounds lightly
  const includeLevel = (val: number | null | undefined) => {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      if (val >= pMin * 0.6 && val <= pMax * 1.4) {
        pMin = Math.min(pMin, val);
        pMax = Math.max(pMax, val);
      }
    }
  };
  if (overlays.neckline || overlays.breakdownTrigger) includeLevel(pattern.triggerPrice);
  if (overlays.invalidationLine) includeLevel(pattern.invalidationPrice);
  if (overlays.targetLine) includeLevel(pattern.theoreticalTarget);

  const pPad = Math.max(0.5, (pMax - pMin) * 0.08);
  pMin -= pPad;
  pMax += pPad;
  const pSpan = Math.max(1e-6, pMax - pMin);

  const xOfGlobal = (globalIdx: number) =>
    padL + ((globalIdx - sliceStart + 0.5) / visible.length) * plotW;
  const yOfPrice = (price: number) => priceTop + ((pMax - price) / pSpan) * priceH;

  // Header metadata inside canvas (essential for 4K PNG clarity)
  ctx.fillStyle = textColor;
  ctx.font = `700 ${Math.round(13 * scaleFactor)}px Archivo, sans-serif`;
  ctx.fillText(
    `${pattern.symbol} (${pattern.companyName}) — ${mode === 'CANDLE' ? 'Daily Candlestick' : 'Daily Closing Line'} | ${pattern.patternLabel} | Score ${pattern.qualityScore.toFixed(1)}/100`,
    padL,
    Math.round(24 * scaleFactor)
  );
  ctx.fillStyle = mutedColor;
  ctx.font = `500 ${Math.round(11 * scaleFactor)}px "Martian Mono", monospace`;
  ctx.textAlign = 'right';
  ctx.fillText(
    `CMP ₹${pattern.latestPrice.toFixed(2)} | Trigger ₹${pattern.triggerPrice.toFixed(2)} | As of ${pattern.dataFreshness}`,
    width - padR,
    Math.round(24 * scaleFactor)
  );
  ctx.textAlign = 'left';

  // Grid lines & right Y-axis labels for Price panel
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = Math.max(1, scaleFactor);
  ctx.font = `500 ${Math.round(10 * scaleFactor)}px "Martian Mono", monospace`;
  const priceTicks = 5;
  for (let t = 0; t <= priceTicks; t++) {
    const val = pMin + (pSpan * t) / priceTicks;
    const y = yOfPrice(val);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(width - padR, y);
    ctx.stroke();
    ctx.fillStyle = mutedColor;
    ctx.fillText(`₹${val.toFixed(1)}`, width - padR + Math.round(6 * scaleFactor), y + Math.round(3 * scaleFactor));
  }

  // Vertical month gridlines
  let lastMonth = '';
  const stepSkip = Math.max(1, Math.floor(visible.length / 8));
  for (let k = 0; k < visible.length; k++) {
    const d = visible[k].date;
    const ym = d.slice(0, 7);
    if (ym !== lastMonth && k % Math.max(1, Math.floor(stepSkip / 2)) === 0) {
      lastMonth = ym;
      const x = xOfGlobal(sliceStart + k);
      ctx.beginPath();
      ctx.moveTo(x, priceTop);
      ctx.lineTo(x, macdTop + macdH);
      ctx.stroke();
      ctx.fillStyle = mutedColor;
      ctx.fillText(d.slice(2, 7), x - Math.round(16 * scaleFactor), height - Math.round(10 * scaleFactor));
    }
  }

  // Draw Moving Averages
  const drawMa = (arr: Array<number | null>, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4 * scaleFactor;
    ctx.beginPath();
    let started = false;
    for (let i = sliceStart; i <= sliceEnd; i++) {
      const v = arr[i];
      if (v === null || v === undefined) {
        started = false;
        continue;
      }
      const x = xOfGlobal(i);
      const y = yOfPrice(v);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  };
  if (maVisibility.ema20) drawMa(series.ema20, '#38bdf8');
  if (maVisibility.ema50) drawMa(series.ema50, '#a855f7');
  if (maVisibility.ema200) drawMa(series.ema200, '#f59e0b');
  if (maVisibility.sma50) drawMa(series.sma50, '#ec4899');

  // Helper horizontal line
  const drawHLine = (price: number, color: string, label: string, dashed = true) => {
    if (price < pMin || price > pMax) return;
    const y = yOfPrice(price);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5 * scaleFactor;
    if (dashed) ctx.setLineDash([6 * scaleFactor, 4 * scaleFactor]);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(width - padR, y);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = color;
    ctx.font = `700 ${Math.round(10 * scaleFactor)}px "Martian Mono", monospace`;
    ctx.fillText(`${label} ₹${price.toFixed(1)}`, padL + Math.round(6 * scaleFactor), y - Math.round(4 * scaleFactor));
  };

  const drawPivotBadge = (globalIdx: number, price: number, label: string, color: string, above = true) => {
    if (globalIdx < sliceStart || globalIdx > sliceEnd) return;
    const x = xOfGlobal(globalIdx);
    const y = yOfPrice(price);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 4.5 * scaleFactor, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `700 ${Math.round(10 * scaleFactor)}px Archivo, sans-serif`;
    const offsetY = above ? -10 * scaleFactor : 16 * scaleFactor;
    ctx.fillText(`${label} ₹${price.toFixed(1)}`, x - Math.round(24 * scaleFactor), y + offsetY);
  };

  // Price Candles OR Closing Price Line
  const barW = Math.max(1.5 * scaleFactor, (plotW / visible.length) * 0.65);
  if (mode === 'CLOSE') {
    ctx.strokeStyle = isDark ? '#c084fc' : accentColor;
    ctx.lineWidth = 2.2 * scaleFactor;
    ctx.beginPath();
    for (let i = sliceStart; i <= sliceEnd; i++) {
      const x = xOfGlobal(i);
      const y = yOfPrice(candles[i].close);
      if (i === sliceStart) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else {
    for (let i = sliceStart; i <= sliceEnd; i++) {
      const c = candles[i];
      const x = xOfGlobal(i);
      const isUp = c.close >= c.open;
      const col = isUp ? bullColor : bearColor;
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = Math.max(1, 1.2 * scaleFactor);
      ctx.beginPath();
      ctx.moveTo(x, yOfPrice(c.high));
      ctx.lineTo(x, yOfPrice(c.low));
      ctx.stroke();

      const yTop = yOfPrice(Math.max(c.open, c.close));
      const yBot = yOfPrice(Math.min(c.open, c.close));
      const h = Math.max(1.5 * scaleFactor, yBot - yTop);
      ctx.fillRect(x - barW / 2, yTop, barW, h);
    }
  }

  // Pattern-specific exact coordinate overlays
  if (pattern.doubleTop) {
    const dt = pattern.doubleTop;
    if (overlays.resistanceZone) {
      const yHi = yOfPrice(dt.resistanceZoneHigh);
      const yLo = yOfPrice(dt.resistanceZoneLow);
      ctx.fillStyle = 'rgba(178, 65, 89, 0.14)';
      ctx.fillRect(padL, yHi, plotW, Math.max(4 * scaleFactor, yLo - yHi));
    }
    if (overlays.mOverlay) {
      const p1X = xOfGlobal(Math.max(sliceStart, dt.p1Index));
      const p1Y = yOfPrice(dt.p1Price);
      const vX = xOfGlobal(dt.valleyIndex);
      const vY = yOfPrice(dt.valleyPrice);
      const p2X = xOfGlobal(dt.p2Index);
      const p2Y = yOfPrice(dt.p2Price);
      ctx.save();
      ctx.strokeStyle = bearColor;
      ctx.lineWidth = 2.4 * scaleFactor;
      ctx.beginPath();
      ctx.moveTo(p1X, p1Y);
      ctx.lineTo(vX, vY);
      ctx.lineTo(p2X, p2Y);
      ctx.stroke();
      ctx.restore();
    }
    if (overlays.p1Marker) drawPivotBadge(dt.p1Index, dt.p1Price, 'P1', bearColor, true);
    if (overlays.p2Marker) drawPivotBadge(dt.p2Index, dt.p2Price, dt.p2Provisional ? 'P2*' : 'P2', bearColor, true);
    if (overlays.valleyMarker) drawPivotBadge(dt.valleyIndex, dt.valleyPrice, 'Valley', '#d97706', false);
    if (overlays.neckline) {
      drawHLine(dt.candleNecklinePrice, '#e11d48', 'Candle Neckline');
      if (Math.abs(dt.candleNecklinePrice - dt.closeNecklinePrice) > 0.2) {
        drawHLine(dt.closeNecklinePrice, '#f97316', 'Close Neckline');
      }
    }
    if (overlays.breakdownTrigger) drawHLine(dt.breakdownTriggerPrice, '#be123c', 'Breakdown Trigger', false);
    if (overlays.targetLine && dt.theoreticalDownsideTarget) drawHLine(dt.theoreticalDownsideTarget, '#9f1239', 'Target');
    if (overlays.invalidationLine) drawHLine(dt.invalidationPrice, '#64748b', 'Invalidation');
    if (overlays.confirmationCandle && dt.breakdownConfirmDate) {
      const cIdx = candles.findIndex((c) => c.date === dt.breakdownConfirmDate);
      if (cIdx >= sliceStart && cIdx <= sliceEnd) {
        const cx = xOfGlobal(cIdx);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2 * scaleFactor;
        ctx.strokeRect(cx - barW * 0.9, priceTop, barW * 1.8, priceH);
      }
    }
    if (overlays.durationSpan && dt.p1Index >= sliceStart && dt.p2Index <= sliceEnd) {
      ctx.fillStyle = mutedColor;
      ctx.font = `600 ${Math.round(10 * scaleFactor)}px "Martian Mono", monospace`;
      ctx.fillText(
        `Duration: ${dt.separationBars}d`,
        (xOfGlobal(dt.p1Index) + xOfGlobal(dt.p2Index)) / 2 - 30 * scaleFactor,
        priceTop + 18 * scaleFactor
      );
    }
  }

  if (pattern.cup) {
    const c = pattern.cup;
    if (overlays.quadraticCurve && c.roundedness.curvePoints.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#0ea5e9';
      ctx.lineWidth = 2.5 * scaleFactor;
      ctx.beginPath();
      let started = false;
      for (const pt of c.roundedness.curvePoints) {
        if (pt.index < sliceStart || pt.index > sliceEnd) continue;
        const x = xOfGlobal(pt.index);
        const y = yOfPrice(pt.fittedPrice);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }
    if (overlays.leftRim) drawPivotBadge(c.leftRimIndex, c.leftRimPrice, 'Left Rim', bullColor, true);
    if (overlays.cupBottom) drawPivotBadge(c.cupBottomIndex, c.cupBottomPrice, 'Bottom', '#0ea5e9', false);
    if (overlays.rightRim) drawPivotBadge(c.rightRimIndex, c.rightRimPrice, c.rightRimProvisional ? 'Right*' : 'Right Rim', bullColor, true);
    if (overlays.cupDepth && c.cupBottomIndex >= sliceStart && c.cupBottomIndex <= sliceEnd) {
      const bx = xOfGlobal(c.cupBottomIndex);
      ctx.save();
      ctx.strokeStyle = 'rgba(14, 165, 233, 0.7)';
      ctx.setLineDash([4 * scaleFactor, 4 * scaleFactor]);
      ctx.beginPath();
      ctx.moveTo(bx, yOfPrice(c.leftRimPrice));
      ctx.lineTo(bx, yOfPrice(c.cupBottomPrice));
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#0284c7';
      ctx.font = `700 ${Math.round(10 * scaleFactor)}px "Martian Mono", monospace`;
      ctx.fillText(`Depth ${c.cupDepthPct.toFixed(1)}%`, bx + 6 * scaleFactor, (yOfPrice(c.leftRimPrice) + yOfPrice(c.cupBottomPrice)) / 2);
    }
    if (overlays.handleTrendlines && c.handle.detected && c.handle.handleStartIndex !== null && c.handle.handleEndIndex !== null) {
      const hs = c.handle.handleStartIndex;
      const he = c.handle.handleEndIndex;
      if (he >= sliceStart && hs <= sliceEnd) {
        ctx.save();
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 2 * scaleFactor;
        ctx.strokeRect(
          xOfGlobal(Math.max(sliceStart, hs)),
          yOfPrice(c.handle.handleHigh!),
          Math.max(6 * scaleFactor, xOfGlobal(Math.min(sliceEnd, he)) - xOfGlobal(Math.max(sliceStart, hs))),
          Math.max(4 * scaleFactor, yOfPrice(c.handle.handleLow!) - yOfPrice(c.handle.handleHigh!))
        );
        ctx.restore();
      }
    }
    if (overlays.resistanceZone) drawHLine(c.breakoutLevel, '#059669', 'Resistance');
    if (overlays.breakdownTrigger) drawHLine(c.breakoutTriggerPrice, '#15803d', 'Breakout Trigger', false);
    if (overlays.targetLine) drawHLine(c.theoreticalUpsideTarget, '#0d9488', 'Target');
    if (overlays.invalidationLine) drawHLine(c.invalidationPrice, '#64748b', 'Invalidation');
    if (overlays.confirmationCandle && c.breakoutConfirmDate) {
      const cIdx = candles.findIndex((x) => x.date === c.breakoutConfirmDate);
      if (cIdx >= sliceStart && cIdx <= sliceEnd) {
        const cx = xOfGlobal(cIdx);
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 2 * scaleFactor;
        ctx.strokeRect(cx - barW * 0.9, priceTop, barW * 1.8, priceH);
      }
    }
  }

  // Volume panel
  const maxVol = Math.max(1, ...visible.map((v) => v.volume));
  ctx.fillStyle = mutedColor;
  ctx.font = `600 ${Math.round(9.5 * scaleFactor)}px "Martian Mono", monospace`;
  ctx.fillText('VOL', padL, volTop + Math.round(10 * scaleFactor));
  for (let i = sliceStart; i <= sliceEnd; i++) {
    const c = candles[i];
    const x = xOfGlobal(i);
    const h = (c.volume / maxVol) * (volH - 6 * scaleFactor);
    ctx.fillStyle = c.close >= c.open ? 'rgba(31, 122, 88, 0.55)' : 'rgba(178, 65, 89, 0.55)';
    ctx.fillRect(x - barW / 2, volTop + volH - h, barW, h);
  }

  // RSI panel
  ctx.strokeStyle = gridColor;
  for (const lvl of [30, 50, 70]) {
    const y = rsiTop + ((100 - lvl) / 100) * rsiH;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(width - padR, y);
    ctx.stroke();
  }
  ctx.fillStyle = mutedColor;
  ctx.fillText('RSI(14)', padL, rsiTop + Math.round(10 * scaleFactor));
  ctx.strokeStyle = '#9855e8';
  ctx.lineWidth = 1.5 * scaleFactor;
  ctx.beginPath();
  let rsiStarted = false;
  for (let i = sliceStart; i <= sliceEnd; i++) {
    const r = series.rsi14[i];
    if (r === null || r === undefined) {
      rsiStarted = false;
      continue;
    }
    const x = xOfGlobal(i);
    const y = rsiTop + ((100 - Math.max(0, Math.min(100, r))) / 100) * rsiH;
    if (!rsiStarted) {
      ctx.moveTo(x, y);
      rsiStarted = true;
    } else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // MACD panel
  let mMin = Infinity;
  let mMax = -Infinity;
  for (let i = sliceStart; i <= sliceEnd; i++) {
    const m = series.macd[i];
    const s = series.macdSignal[i];
    const h = series.macdHistogram[i];
    if (m !== null) {
      mMin = Math.min(mMin, m);
      mMax = Math.max(mMax, m);
    }
    if (s !== null) {
      mMin = Math.min(mMin, s);
      mMax = Math.max(mMax, s);
    }
    if (h !== null) {
      mMin = Math.min(mMin, h);
      mMax = Math.max(mMax, h);
    }
  }
  if (!Number.isFinite(mMin)) {
    mMin = -1;
    mMax = 1;
  }
  const mSpan = Math.max(1e-6, mMax - mMin);
  const yOfMacd = (v: number) => macdTop + ((mMax - v) / mSpan) * macdH;
  const zeroY = yOfMacd(0);
  ctx.fillStyle = mutedColor;
  ctx.fillText('MACD(12,26,9)', padL, macdTop + Math.round(10 * scaleFactor));

  for (let i = sliceStart; i <= sliceEnd; i++) {
    const h = series.macdHistogram[i];
    if (h === null) continue;
    const x = xOfGlobal(i);
    const yVal = yOfMacd(h);
    ctx.fillStyle = h >= 0 ? 'rgba(31, 122, 88, 0.6)' : 'rgba(178, 65, 89, 0.6)';
    ctx.fillRect(x - barW / 2, Math.min(zeroY, yVal), barW, Math.max(1, Math.abs(yVal - zeroY)));
  }

  const drawMacdLine = (arr: Array<number | null>, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.3 * scaleFactor;
    ctx.beginPath();
    let started = false;
    for (let i = sliceStart; i <= sliceEnd; i++) {
      const v = arr[i];
      if (v === null) continue;
      const x = xOfGlobal(i);
      const y = yOfMacd(v);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else ctx.lineTo(x, y);
    }
    ctx.stroke();
  };
  drawMacdLine(series.macd, '#38bdf8');
  drawMacdLine(series.macdSignal, '#f59e0b');

  // Crosshair
  if (hoverIdx !== null && hoverIdx >= sliceStart && hoverIdx <= sliceEnd) {
    const hx = xOfGlobal(hoverIdx);
    const hc = candles[hoverIdx];
    const hy = yOfPrice(hc.close);
    ctx.save();
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.35)' : 'rgba(36,26,53,0.35)';
    ctx.setLineDash([4 * scaleFactor, 4 * scaleFactor]);
    ctx.beginPath();
    ctx.moveTo(hx, priceTop);
    ctx.lineTo(hx, macdTop + macdH);
    ctx.moveTo(padL, hy);
    ctx.lineTo(width - padR, hy);
    ctx.stroke();
    ctx.restore();
  }
}

export const PatternChartModal: React.FC<Props> = ({
  pattern,
  onClose,
  backtestSampleCount = 0,
  backtestWinRateNote,
}) => {
  const [stockData, setStockData] = useState<StockSeriesData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ChartViewMode>('CANDLE');
  const [rangeKey, setRangeKey] = useState<TimeRangeKey>('1Y');
  const [fullscreen, setFullscreen] = useState(false);
  const [overlays, setOverlays] = useState<OverlayToggleState>(DEFAULT_OVERLAYS);
  const [maVisibility, setMaVisibility] = useState({
    ema20: true,
    ema50: true,
    ema200: true,
    sma50: false,
  });
  const [zoomBars, setZoomBars] = useState<number>(220);
  const [panOffset, setPanOffset] = useState<number>(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showScoreDetails, setShowScoreDetails] = useState(true);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiExplanation, setAiExplanation] = useState<PatternAiExplanation | null>(null);

  const primaryCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const secondaryCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startPan: number }>({
    active: false,
    startX: 0,
    startPan: 0,
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetch(`/api/patterns/stock/${encodeURIComponent(pattern.symbol)}`)
      .then(async (r) => {
        const j = await readJsonSafe<StockSeriesData & { error?: string }>(r, 'Market Data Unavailable');
        if (!r.ok) {
          throw new Error(j.error || 'Market Data Unavailable');
        }
        return j as StockSeriesData;
      })
      .then((data) => {
        if (!active) return;
        setStockData(data);
        const total = data.candles.length;
        setZoomBars(Math.min(total, Math.max(120, pattern.patternDurationBars + 60)));
        setPanOffset(0);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Market Data Unavailable');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [pattern.symbol, pattern.patternDurationBars]);

  const handleApplyRange = (rk: TimeRangeKey) => {
    setRangeKey(rk);
    setPanOffset(0);
    const total = stockData?.candles.length ?? 250;
    const map: Record<TimeRangeKey, number> = {
      '3M': 65,
      '6M': 130,
      '1Y': 252,
      '2Y': 504,
      '3Y': total,
    };
    setZoomBars(Math.min(total, map[rk]));
  };

  const { sliceStart, sliceEnd } = useMemo(() => {
    const total = stockData?.candles.length ?? 0;
    if (total === 0) return { sliceStart: 0, sliceEnd: 0 };
    const end = Math.max(10, total - 1 - panOffset);
    const start = Math.max(0, end - zoomBars + 1);
    return { sliceStart: start, sliceEnd: end };
  }, [stockData?.candles.length, zoomBars, panOffset]);

  const renderCanvases = useCallback(() => {
    if (!stockData || stockData.candles.length === 0) return;
    const isDark = document.documentElement.classList.contains('dark');
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    const paintOne = (canvas: HTMLCanvasElement | null, mode: 'CANDLE' | 'CLOSE') => {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 50 || rect.height < 50) return;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      drawChartFrame(
        ctx,
        rect.width,
        rect.height,
        stockData.candles,
        stockData.series,
        pattern,
        mode,
        overlays,
        maVisibility,
        sliceStart,
        sliceEnd,
        hoverIdx,
        isDark,
        1
      );
      ctx.restore();
    };

    if (viewMode === 'SIDE_BY_SIDE') {
      paintOne(primaryCanvasRef.current, 'CANDLE');
      paintOne(secondaryCanvasRef.current, 'CLOSE');
    } else {
      paintOne(primaryCanvasRef.current, viewMode);
    }
  }, [stockData, pattern, viewMode, overlays, maVisibility, sliceStart, sliceEnd, hoverIdx]);

  useEffect(() => {
    renderCanvases();
    const onResize = () => renderCanvases();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [renderCanvases]);

  const handleExport4kPng = () => {
    if (!stockData || stockData.candles.length === 0) return;
    const offscreen = document.createElement('canvas');
    offscreen.width = 3840;
    offscreen.height = 2160;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return;
    const isDark = document.documentElement.classList.contains('dark');
    drawChartFrame(
      ctx,
      3840,
      2160,
      stockData.candles,
      stockData.series,
      pattern,
      viewMode === 'CLOSE' ? 'CLOSE' : 'CANDLE',
      overlays,
      maVisibility,
      sliceStart,
      sliceEnd,
      null,
      isDark,
      2.65
    );
    offscreen.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${pattern.symbol}-${pattern.patternFamily}-4K-chart.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }, 'image/png');
  };

  const handleRequestAiExplanation = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const resp = await fetch('/api/patterns/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pattern,
          historicalSampleCount: backtestSampleCount,
          historicalWinRateNote: backtestWinRateNote,
        }),
      });
      const json = await readJsonSafe<PatternAiExplanation & { error?: string }>(
        resp,
        `AI service returned HTTP ${resp.status}`
      );
      if (!resp.ok) {
        throw new Error(json.error || `AI service returned HTTP ${resp.status}`);
      }
      setAiExplanation(json);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate AI explanation.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleMouseMoveCanvas = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!stockData || stockData.candles.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const visibleCount = Math.max(1, sliceEnd - sliceStart + 1);
      const barsMoved = Math.round((dx / Math.max(100, rect.width - 160)) * visibleCount);
      const maxPan = Math.max(0, stockData.candles.length - zoomBars);
      setPanOffset(Math.max(0, Math.min(maxPan, dragRef.current.startPan + barsMoved)));
      return;
    }
    const relX = e.clientX - rect.left - 74;
    const plotW = Math.max(50, rect.width - 74 - 88);
    if (relX < 0 || relX > plotW) {
      setHoverIdx(null);
      return;
    }
    const visibleCount = sliceEnd - sliceStart + 1;
    const idx = sliceStart + Math.min(visibleCount - 1, Math.max(0, Math.floor((relX / plotW) * visibleCount)));
    setHoverIdx(idx);
  };

  const hoveredCandle =
    stockData && hoverIdx !== null && stockData.candles[hoverIdx]
      ? stockData.candles[hoverIdx]
      : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0d0a12]/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${pattern.symbol} Interactive Technical Pattern Chart`}
    >
      <div
        className={`e6-slab w-full flex flex-col overflow-hidden ${
          fullscreen ? 'h-[98vh] max-w-[99vw]' : 'max-h-[94vh] max-w-[1440px]'
        }`}
      >
        {/* Top Modal Header */}
        <div className="px-4 py-3 border-b e6-divider flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono font-bold text-base text-[var(--e6-ink)]">{pattern.symbol}</span>
            <span className="text-xs text-[var(--e6-muted)]">{pattern.companyName}</span>
            <span
              className={`px-2 py-0.5 rounded-[6px] text-[11px] font-semibold ${
                pattern.bias === 'BULLISH'
                  ? 'bg-emerald-500/15 text-[var(--si-pos)] border border-emerald-500/30'
                  : 'bg-red-500/15 text-[var(--si-neg)] border border-red-500/30'
              }`}
            >
              {pattern.patternLabel}
            </span>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-[6px] border e6-divider text-[var(--e6-ink-2)]">
              Quality {pattern.qualityScore.toFixed(1)}/100 · {pattern.scoreBreakdown.classification}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExport4kPng}
              disabled={!stockData}
              className="min-h-[34px] px-3 text-xs font-semibold e6-key flex items-center gap-1.5 disabled:opacity-50"
            >
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export 4K PNG</span>
            </button>
            <button
              type="button"
              onClick={() => setFullscreen((f) => !f)}
              className="min-h-[34px] min-w-[34px] flex items-center justify-center e6-key-quiet"
              aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            >
              {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[34px] min-w-[34px] flex items-center justify-center e6-key-quiet"
              aria-label="Close chart modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Body Scrollable */}
        <div className="flex-1 overflow-y-auto thin-scroll p-4 space-y-4">
          {/* Controls Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b e6-divider text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['CANDLE', 'CLOSE', 'SIDE_BY_SIDE'] as ChartViewMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setViewMode(m)}
                  className={`px-2.5 py-1.5 rounded-[8px] font-medium cursor-pointer ${
                    viewMode === m ? 'e6-key' : 'e6-key-quiet'
                  }`}
                >
                  {m === 'CANDLE'
                    ? 'Candlestick'
                    : m === 'CLOSE'
                    ? 'Closing Line'
                    : 'Side-by-Side'}
                </button>
              ))}
              <span className="mx-1 text-[var(--e6-muted)]">|</span>
              {(['3M', '6M', '1Y', '2Y', '3Y'] as TimeRangeKey[]).map((rk) => (
                <button
                  key={rk}
                  type="button"
                  onClick={() => handleApplyRange(rk)}
                  className={`px-2 py-1 rounded-[6px] font-mono text-[11px] cursor-pointer ${
                    rangeKey === rk ? 'e6-key' : 'e6-key-quiet'
                  }`}
                >
                  {rk}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoomBars((z) => Math.max(40, Math.round(z * 0.75)))}
                className="px-2 py-1 e6-key-quiet flex items-center gap-1"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setZoomBars((z) => Math.min(stockData?.candles.length ?? 750, Math.round(z * 1.3)))
                }
                className="px-2 py-1 e6-key-quiet flex items-center gap-1"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleApplyRange('1Y')}
                className="px-2 py-1 e6-key-quiet flex items-center gap-1"
                title="Reset Pan & Zoom"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              {(['ema20', 'ema50', 'ema200', 'sma50'] as const).map((ma) => (
                <label
                  key={ma}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] border e6-divider cursor-pointer select-none font-mono text-[11px]"
                >
                  <input
                    type="checkbox"
                    checked={maVisibility[ma]}
                    onChange={(e) =>
                      setMaVisibility((prev) => ({ ...prev, [ma]: e.target.checked }))
                    }
                  />
                  {ma.toUpperCase()}
                </label>
              ))}
            </div>
          </div>

          {/* Interactive Crosshair Telemetry Strip */}
          <div className="e6-pocket px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            {hoveredCandle ? (
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-bold text-[var(--e6-ink)]">{hoveredCandle.date}</span>
                <span>O ₹{hoveredCandle.open.toFixed(2)}</span>
                <span>H ₹{hoveredCandle.high.toFixed(2)}</span>
                <span>L ₹{hoveredCandle.low.toFixed(2)}</span>
                <span className="font-bold">C ₹{hoveredCandle.close.toFixed(2)}</span>
                <span>Vol {hoveredCandle.volume.toLocaleString('en-IN')}</span>
                {hoverIdx !== null && stockData?.series.rsi14[hoverIdx] !== null && (
                  <span>RSI {stockData!.series.rsi14[hoverIdx]!.toFixed(1)}</span>
                )}
              </div>
            ) : (
              <span className="text-[var(--e6-muted)]">
                Drag horizontally to pan · Hover candles for historical OHLCV + RSI/MACD · Overlays rendered strictly at real coordinates
              </span>
            )}
            <span className="text-[var(--e6-muted)]">
              {stockData?.corporateActionNotes.length
                ? `Adjusted: ${stockData.corporateActionNotes[0]}`
                : 'Corporate-action adjusted daily series'}
            </span>
          </div>

          {/* Canvas Render Container */}
          {loading ? (
            <div className="h-[460px] flex items-center justify-center e6-pocket text-xs text-[var(--e6-muted)]">
              Loading 3-year adjusted OHLCV history & indicators for {pattern.symbol}...
            </div>
          ) : error ? (
            <div className="h-[220px] flex items-center justify-center e6-card e6-card-rose text-xs text-[var(--si-neg)]">
              {error}
            </div>
          ) : (
            <div
              className={`grid gap-3 ${
                viewMode === 'SIDE_BY_SIDE' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
              }`}
            >
              <canvas
                ref={primaryCanvasRef}
                onMouseDown={(e) => {
                  dragRef.current = { active: true, startX: e.clientX, startPan: panOffset };
                }}
                onMouseUp={() => {
                  dragRef.current.active = false;
                }}
                onMouseLeave={() => {
                  dragRef.current.active = false;
                  setHoverIdx(null);
                }}
                onMouseMove={handleMouseMoveCanvas}
                className="w-full h-[500px] rounded-[12px] border e6-divider cursor-crosshair"
              />
              {viewMode === 'SIDE_BY_SIDE' && (
                <canvas
                  ref={secondaryCanvasRef}
                  onMouseMove={handleMouseMoveCanvas}
                  onMouseLeave={() => setHoverIdx(null)}
                  className="w-full h-[500px] rounded-[12px] border e6-divider cursor-crosshair"
                />
              )}
            </div>
          )}

          {/* Individual Pattern Overlay Toggles */}
          <div className="e6-pocket p-3 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--e6-muted)]">
              Pattern Overlays (Individual Toggles)
            </div>
            <div className="flex flex-wrap gap-2 text-[11px]">
              {(pattern.doubleTop
                ? ([
                    ['p1Marker', 'P1 Peak'],
                    ['p2Marker', 'P2 Peak'],
                    ['valleyMarker', 'Valley'],
                    ['mOverlay', 'M-Shape'],
                    ['resistanceZone', 'Resistance Zone'],
                    ['neckline', 'Neckline(s)'],
                    ['breakdownTrigger', 'Trigger'],
                    ['confirmationCandle', 'Confirm Candle'],
                    ['targetLine', 'Target'],
                    ['invalidationLine', 'Invalidation'],
                    ['durationSpan', 'Duration'],
                  ] as const)
                : ([
                    ['leftRim', 'Left Rim'],
                    ['cupBottom', 'Cup Bottom'],
                    ['rightRim', 'Right Rim'],
                    ['quadraticCurve', 'Quadratic U-Curve'],
                    ['cupDepth', 'Cup Depth'],
                    ['resistanceZone', 'Resistance'],
                    ['handleTrendlines', 'Handle Box'],
                    ['breakdownTrigger', 'Breakout Trigger'],
                    ['confirmationCandle', 'Confirm Candle'],
                    ['targetLine', 'Target'],
                    ['invalidationLine', 'Invalidation'],
                  ] as const)
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[7px] border e6-divider cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={overlays[key]}
                    onChange={(e) =>
                      setOverlays((prev) => ({ ...prev, [key]: e.target.checked }))
                    }
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Expandable Score Breakdown & Technical Evidence Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="e6-card p-4 space-y-3">
              <button
                type="button"
                onClick={() => setShowScoreDetails((s) => !s)}
                className="w-full flex items-center justify-between text-left cursor-pointer"
              >
                <div>
                  <h3 className="font-display font-bold text-sm text-[var(--e6-ink)]">
                    Quality Score Breakdown ({pattern.qualityScore.toFixed(1)}/100)
                  </h3>
                  <p className="text-[11px] text-[var(--e6-muted)]">
                    Evidence coverage: {pattern.scoreBreakdown.evidenceCoveragePct}% · Quality score measures structure, NOT statistical probability
                  </p>
                </div>
                {showScoreDetails ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>

              {showScoreDetails && (
                <div className="space-y-2 pt-1">
                  {pattern.scoreBreakdown.components.map((c) => (
                    <div key={c.key} className="text-xs space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[var(--e6-ink)]">
                          {c.label} {!c.available && <span className="text-[10px] text-[var(--e6-muted)]">(Pending)</span>}
                        </span>
                        <span className="font-mono font-semibold tabular-nums">
                          {c.score}/{c.maxScore}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-[color-mix(in_srgb,var(--e6-ink)_10%,transparent)] overflow-hidden">
                        <div
                          className="h-full bg-[var(--e6-accent)]"
                          style={{ width: `${Math.min(100, (c.score / c.maxScore) * 100)}%` }}
                        />
                      </div>
                      <div className="text-[10px] text-[var(--e6-muted)]">{c.reason}</div>
                    </div>
                  ))}
                  {pattern.scoreBreakdown.unavailableMeasurements.length > 0 && (
                    <div className="text-[11px] text-[var(--e6-muted)] pt-1 border-t e6-divider">
                      Pending stage measurements: {pattern.scoreBreakdown.unavailableMeasurements.join(', ')}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Key Levels + Indicator Snapshot */}
            <div className="e6-card p-4 space-y-3">
              <h3 className="font-display font-bold text-sm text-[var(--e6-ink)]">
                Deterministic Key Levels & 40-Indicator Snapshot
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono">
                <div className="e6-pocket p-2">
                  <div className="text-[10px] text-[var(--e6-muted)]">Trigger Price</div>
                  <div className="font-bold">₹{pattern.triggerPrice.toFixed(2)}</div>
                </div>
                <div className="e6-pocket p-2">
                  <div className="text-[10px] text-[var(--e6-muted)]">Theoretical Target</div>
                  <div className="font-bold">
                    {pattern.theoreticalTarget !== null ? `₹${pattern.theoreticalTarget.toFixed(2)}` : 'N/A'}
                  </div>
                </div>
                <div className="e6-pocket p-2">
                  <div className="text-[10px] text-[var(--e6-muted)]">Invalidation</div>
                  <div className="font-bold">₹{pattern.invalidationPrice.toFixed(2)}</div>
                </div>
                <div className="e6-pocket p-2">
                  <div className="text-[10px] text-[var(--e6-muted)]">RSI(14) / ADX(14)</div>
                  <div className="font-bold">
                    {pattern.indicators.rsi14?.toFixed(1) ?? 'NA'} / {pattern.indicators.adx14?.toFixed(1) ?? 'NA'}
                  </div>
                </div>
                <div className="e6-pocket p-2">
                  <div className="text-[10px] text-[var(--e6-muted)]">RelVol / CMF20</div>
                  <div className="font-bold">
                    {pattern.indicators.relativeVolume?.toFixed(2) ?? 'NA'}x / {pattern.indicators.cmf20?.toFixed(2) ?? 'NA'}
                  </div>
                </div>
                <div className="e6-pocket p-2">
                  <div className="text-[10px] text-[var(--e6-muted)]">RS vs NIFTY 500</div>
                  <div className="font-bold">
                    {pattern.indicators.rsVsNifty500Pct !== null
                      ? `${pattern.indicators.rsVsNifty500Pct >= 0 ? '+' : ''}${pattern.indicators.rsVsNifty500Pct.toFixed(1)}%`
                      : 'NA'}
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-[var(--e6-muted)] leading-relaxed">
                Opportunity Rating: <strong className="text-[var(--e6-ink)]">{pattern.opportunityScore.toFixed(1)}/100</strong> · {pattern.ranking.explanationSummary}
              </div>
            </div>
          </div>

          {/* On-Demand 15-Point Gemini AI Explanation */}
          <div className="e6-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display font-bold text-sm text-[var(--e6-ink)] flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[var(--e6-accent)]" />
                  <span>On-Demand 15-Point Pattern Explanation</span>
                </h3>
                <p className="text-[11px] text-[var(--e6-muted)]">
                  Grounded strictly in the calculated deterministic coordinates, indicators, and historical backtest sample count above.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRequestAiExplanation}
                disabled={aiLoading}
                className="min-h-[36px] px-3.5 text-xs font-semibold e6-key disabled:opacity-60 flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{aiLoading ? 'Generating Explanation...' : aiExplanation ? 'Regenerate Explanation' : 'Explain This Pattern'}</span>
              </button>
            </div>

            {aiError && (
              <div className="p-3 e6-card e6-card-rose text-xs text-[var(--si-neg)]">
                AI Explanation unavailable: {aiError}
              </div>
            )}

            {aiExplanation && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                {aiExplanation.sections.map((sec) => (
                  <div key={sec.number} className="e6-pocket p-3 space-y-1 text-xs">
                    <div className="font-semibold text-[var(--e6-ink)]">
                      {sec.number}. {sec.question}
                    </div>
                    <p className="text-[var(--e6-ink-2)] leading-relaxed">{sec.answer}</p>
                  </div>
                ))}
                <div className="md:col-span-2 text-[11px] text-[var(--e6-muted)] italic">
                  {aiExplanation.disclaimer}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
