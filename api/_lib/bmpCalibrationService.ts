import fs from 'node:fs';
import path from 'node:path';
import {
  toCalibrationSummary,
  trainWalkForwardCalibration,
  type CalibratorCandle,
} from '../../src/lib/bmpCalibrator.ts';
import type { BmpCalibrationArtifact, BmpCalibrationSummary } from '../../src/types/bmp.ts';
import { getWritableCacheDir, resolveReadableCacheFile } from './cachePaths.ts';

const BMP_CACHE_DIR = getWritableCacheDir('bmp');
const MODEL_FILE = path.join(BMP_CACHE_DIR, 'calibrated-model.json');
const PATTERN_CANDLES_DIR = path.dirname(resolveReadableCacheFile('pattern-scanner', 'candles', '_'));

let activeArtifact: BmpCalibrationArtifact | null = null;
let loadAttempted = false;

function ensureDir(): void {
  try {
    fs.mkdirSync(BMP_CACHE_DIR, { recursive: true });
  } catch {
    // Non-fatal in read-only runtimes
  }
}

export function getActiveCalibration(): BmpCalibrationArtifact | null {
  if (!loadAttempted) {
    loadAttempted = true;
    try {
      const readable = resolveReadableCacheFile('bmp', 'calibrated-model.json');
      if (fs.existsSync(readable)) {
        const raw = fs.readFileSync(readable, 'utf8');
        const parsed = JSON.parse(raw) as BmpCalibrationArtifact;
        if (parsed && parsed.version && parsed.horizons && Object.keys(parsed.horizons).length > 0) {
          activeArtifact = parsed;
        }
      }
    } catch (err) {
      console.warn('[bmpCalibration] Failed to load cached model:', err instanceof Error ? err.message : err);
    }
  }
  return activeArtifact;
}

export function getCalibrationSummary(): BmpCalibrationSummary | null {
  const art = getActiveCalibration();
  return art ? toCalibrationSummary(art) : null;
}

function loadCached3YearSeries(maxSymbols = 500): Array<{ symbol: string; candles: CalibratorCandle[] }> {
  if (!fs.existsSync(PATTERN_CANDLES_DIR)) return [];
  const files = fs
    .readdirSync(PATTERN_CANDLES_DIR)
    .filter((f) => f.endsWith('_3_.json') || f.endsWith('_5_.json'));

  // Prefer 5Y over 3Y when both exist, else 3Y
  const bySymbol = new Map<string, string>();
  for (const file of files) {
    const sym = file.replace(/_(3|5)_\.json$/, '').toUpperCase();
    const prev = bySymbol.get(sym);
    if (!prev || (file.endsWith('_5_.json') && prev.endsWith('_3_.json'))) {
      bySymbol.set(sym, file);
    }
  }

  const out: Array<{ symbol: string; candles: CalibratorCandle[] }> = [];
  for (const [symbol, file] of bySymbol.entries()) {
    if (out.length >= maxSymbols) break;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(PATTERN_CANDLES_DIR, file), 'utf8')) as {
        candles?: Array<{
          date?: string;
          open?: number;
          high?: number;
          low?: number;
          close?: number;
          volume?: number;
        }>;
      };
      const candles: CalibratorCandle[] = [];
      for (const c of parsed.candles ?? []) {
        if (
          typeof c.date === 'string' &&
          typeof c.open === 'number' &&
          typeof c.high === 'number' &&
          typeof c.low === 'number' &&
          typeof c.close === 'number' &&
          c.close > 0
        ) {
          candles.push({
            date: c.date,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            volume: typeof c.volume === 'number' && Number.isFinite(c.volume) ? c.volume : 0,
          });
        }
      }
      if (candles.length >= 250) {
        out.push({ symbol, candles: candles.slice(-760) });
      }
    } catch {
      // Skip corrupt cache file
    }
  }
  return out;
}

export function trainAndPersistCalibration(options?: {
  targetPct?: number;
  horizons?: number[];
  step?: number;
  maxSymbols?: number;
}): BmpCalibrationArtifact {
  const series = loadCached3YearSeries(options?.maxSymbols ?? 500);
  if (series.length < 20) {
    throw new Error(
      `Only ${series.length} cached 3Y stock histories found in ${PATTERN_CANDLES_DIR}. Run a NIFTY 500 scan in AI Chart Pattern Scanner first to populate history.`
    );
  }

  const artifact = trainWalkForwardCalibration(series, {
    targetPct: options?.targetPct ?? 10,
    horizons: options?.horizons ?? [5, 10, 18, 28],
    step: options?.step ?? 2,
  });

  ensureDir();
  try {
    fs.writeFileSync(MODEL_FILE, JSON.stringify(artifact), 'utf8');
  } catch (err) {
    console.warn('[bmpCalibration] Unable to persist model file:', err instanceof Error ? err.message : err);
  }

  activeArtifact = artifact;
  loadAttempted = true;
  return artifact;
}
