import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { calculateEMA, calculateSMA } from '../lib/quantEngine';
import type { PriceCandle } from '../types/market';

interface PriceChartProps {
  candles: PriceCandle[];
  showSMA?: boolean;
  showEMA?: boolean;
  supportLevel?: number;
  resistanceLevel?: number;
}

export function PriceChart({
  candles,
  showSMA = true,
  showEMA = true,
  supportLevel,
  resistanceLevel,
}: PriceChartProps) {
  const closes = candles.map((c) => c.close);
  const sma20 = calculateSMA(closes, 20);
  const ema9 = calculateEMA(closes, 9);

  const data = candles.map((c, idx) => ({
    ...c,
    sma20: sma20[idx],
    ema9: ema9[idx],
    range: [c.low, c.high] as [number, number],
  }));

  const eventCandle = data.find((d) => d.eventLabel);
  const minVal = Math.min(...candles.map((c) => c.low), supportLevel ?? Infinity);
  const maxVal = Math.max(...candles.map((c) => c.high), resistanceLevel ?? -Infinity);
  const pad = (maxVal - minVal) * 0.08 || 10;

  return (
    <div className="space-y-4">
      <div className="h-[260px] sm:h-[320px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="priceFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.28} />
                <stop offset="95%" stopColor="#3B82F6" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
            <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#94A3B8' }} minTickGap={26} />
            <YAxis
              domain={[Number((minVal - pad).toFixed(1)), Number((maxVal + pad).toFixed(1))]}
              tick={{ fontSize: 11, fill: '#94A3B8' }}
              width={62}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: '#111827',
                borderColor: '#253249',
                borderRadius: '10px',
                fontSize: '12px',
                color: '#F8FAFC',
              }}
              formatter={(value, name) => {
                if (name === 'close') return [`₹${Number(value).toFixed(2)}`, 'Close'];
                if (name === 'ema9') return [value ? `₹${Number(value).toFixed(2)}` : '—', 'EMA 9'];
                if (name === 'sma20') return [value ? `₹${Number(value).toFixed(2)}` : '—', 'SMA 20'];
                return [String(value), String(name)];
              }}
            />
            {supportLevel && (
              <ReferenceLine
                y={supportLevel}
                stroke="#22C55E"
                strokeDasharray="4 4"
                label={{ value: `Sup ₹${supportLevel}`, position: 'insideBottomLeft', fill: '#22C55E', fontSize: 10 }}
              />
            )}
            {resistanceLevel && (
              <ReferenceLine
                y={resistanceLevel}
                stroke="#EF4444"
                strokeDasharray="4 4"
                label={{ value: `Res ₹${resistanceLevel}`, position: 'insideTopLeft', fill: '#EF4444', fontSize: 10 }}
              />
            )}
            <Area type="monotone" dataKey="close" stroke="#3B82F6" strokeWidth={2} fill="url(#priceFill)" />
            {showEMA && <Line type="monotone" dataKey="ema9" stroke="#8B5CF6" strokeWidth={1.5} dot={false} />}
            {showSMA && <Line type="monotone" dataKey="sma20" stroke="#F59E0B" strokeWidth={1.5} strokeDasharray="4 2" dot={false} />}
            {eventCandle && (
              <ReferenceDot
                x={eventCandle.date}
                y={eventCandle.close}
                r={5}
                fill="#F59E0B"
                stroke="#0B1120"
                strokeWidth={2}
                label={{ value: eventCandle.eventLabel, position: 'top', fill: '#F59E0B', fontSize: 10 }}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* Volume Pane */}
      <div className="h-[88px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
            <XAxis dataKey="date" hide />
            <YAxis tick={{ fontSize: 10, fill: '#94A3B8' }} width={62} tickFormatter={(v) => `${(v / 1000000).toFixed(1)}M`} />
            <Tooltip
              contentStyle={{
                backgroundColor: '#111827',
                borderColor: '#253249',
                borderRadius: '8px',
                fontSize: '12px',
                color: '#F8FAFC',
              }}
              formatter={(v) => [`${(Number(v) / 1000000).toFixed(2)}M`, 'Volume']}
            />
            <Bar dataKey="volume" fill="#3B82F6" opacity={0.45} radius={[2, 2, 0, 0]} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
