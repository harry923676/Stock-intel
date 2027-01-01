import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { GoogleGenAI } from '@google/genai';
import { getScreenerCache } from './screenerService.ts';
import { getTop1000Universe, isSymbolInTop1000 } from './top1000Universe.ts';
import { evaluatePatternLiveAlignment } from '../../src/lib/directionAlignment.ts';
import {
  fetchNifty500Constituents,
  getAdjustedHistoricalCandles,
  getCurrentScanJobStatus,
  loadPersistedAlerts,
  loadPersistedScanSnapshot,
  requestCancelCurrentScan,
  runNifty500FullScan,
  savePersistedAlerts,
  startPatternEodScheduler,
} from './patternDataService.ts';
import { computeFullIndicators } from '../../src/lib/patternIndicators.ts';
import { runWalkForwardBacktest } from '../../src/lib/patternBacktest.ts';
import {
  DEFAULT_PATTERN_SCANNER_CONFIG,
  type BacktestSummary,
  type DetectedPatternRecord,
  type PatternAiExplanation,
  type PatternScannerConfig,
  type StockMarketDataRecord,
} from '../../src/types/patterns.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const configSchema = z.object({
  pivotLeftBars: z.number().int().min(2).max(15).default(5),
  pivotRightBars: z.number().int().min(2).max(15).default(5),
  minSwingPct: z.number().min(1).max(15).default(3.0),
  atrPeriod: z.number().int().min(5).max(30).default(14),
  minAtrMultiple: z.number().min(0.5).max(5).default(1.5),
  enginePivotMaxSessionDiff: z.number().int().min(1).max(15).default(5),
  engineLevelTolerancePct: z.number().min(0.3).max(5).default(1.5),
  requireDualVerificationDefault: z.boolean().default(true),

  dtMinPriorUptrendPct: z.number().min(5).max(60).default(15),
  dtPriorUptrendMinBars: z.number().int().min(10).max(60).default(20),
  dtPriorUptrendMaxBars: z.number().int().min(40).max(250).default(120),
  dtMaxPeakDiffPct: z.number().min(0.5).max(6).default(3.0),
  dtMinSeparationBars: z.number().int().min(5).max(50).default(10),
  dtMaxSeparationBars: z.number().int().min(40).max(300).default(150),
  dtMinCorrectionPct: z.number().min(3).max(25).default(5.0),
  dtMaxCorrectionPct: z.number().min(15).max(60).default(35.0),
  dtBreakdownBufferPct: z.number().min(0.1).max(3).default(0.5),
  dtInvalidationBufferPct: z.number().min(0.1).max(3).default(0.5),
  dtFailureMonitorBars: z.number().int().min(3).max(40).default(15),
  dtVolumeConfirmMultiplier: z.number().min(1.0).max(4.0).default(1.5),

  cupMinDepthPct: z.number().min(4).max(25).default(8.0),
  cupMaxDepthPct: z.number().min(20).max(70).default(50.0),
  cupMinDurationBars: z.number().int().min(15).max(120).default(30),
  cupMaxDurationBars: z.number().int().min(120).max(700).default(500),
  cupMinRSquared: z.number().min(0.4).max(0.95).default(0.7),
  cupBottomZonePct: z.number().min(8).max(30).default(15.0),
  cupMinBottomDwellPct: z.number().min(5).max(35).default(10.0),
  cupMaxRimDiffPct: z.number().min(1).max(10).default(5.0),
  cupBreakoutBufferPct: z.number().min(0.1).max(3).default(0.5),
  cupFailureBufferPct: z.number().min(0.1).max(3).default(0.5),
  cupFailureMonitorBars: z.number().int().min(3).max(40).default(15),
  cupVolumeConfirmMultiplier: z.number().min(1.0).max(4.0).default(1.5),

  handleMinBars: z.number().int().min(3).max(15).default(5),
  handleMaxBars: z.number().int().min(10).max(60).default(30),
  handleMinDepthPct: z.number().min(1).max(10).default(3.0),
  handleMaxDepthPct: z.number().min(5).max(25).default(15.0),
});

let screenerMapSnapshot: Map<string, import('../../src/lib/screenerEngine.ts').ScreenerStock> | undefined;
let latestBacktestCache: BacktestSummary | null = null;

async function ensureScreenerMap(): Promise<
  Map<string, import('../../src/lib/screenerEngine.ts').ScreenerStock> | undefined
> {
  try {
    const cache = await getScreenerCache(false);
    if (cache.status.ready) {
      screenerMapSnapshot = cache.byKey;
      return cache.byKey;
    }
  } catch {
    // Non-fatal; scanner still runs without delivery% enrichment
  }
  return screenerMapSnapshot;
}

// Start the 4:00 PM IST NSE trading-day background EOD scheduler safely
startPatternEodScheduler(() => screenerMapSnapshot);

export const patternRouter = express.Router();

patternRouter.get('/latest', async (_req: Request, res: Response) => {
  try {
    const cached = loadPersistedScanSnapshot();
    const job = getCurrentScanJobStatus();
    const alerts = loadPersistedAlerts();
    const channels = {
      telegramConfigured: Boolean(
        (process.env.TELEGRAM_BOT_TOKEN || process.env.BMP_TELEGRAM_BOT_TOKEN) &&
          (process.env.TELEGRAM_CHAT_ID || process.env.BMP_TELEGRAM_CHAT_ID)
      ),
      emailConfigured: Boolean(
        process.env.PATTERN_EMAIL_WEBHOOK_URL ||
          process.env.EMAIL_WEBHOOK_URL ||
          process.env.BMP_EMAIL_WEBHOOK_URL
      ),
    };

    const [top1000, scrCache] = await Promise.all([
      getTop1000Universe(false),
      getScreenerCache(false).catch(() => null),
    ]);
    const filteredAlerts = alerts.filter((a) => isSymbolInTop1000(a.symbol, top1000));

    if (cached) {
      const filteredPatterns = cached.patterns
        .filter((p) => isSymbolInTop1000(p.symbol, top1000))
        .map((p) => {
          const scr = scrCache?.byKey.get(p.symbol.toUpperCase());
          const latestPrice = scr && scr.close > 0 ? scr.close : p.latestPrice;
          const dayChangePct = scr && scr.close > 0 ? scr.changePct : p.dayChangePct;
          const liveTrendState: 'Uptrend' | 'Downtrend' | 'Sideways' | 'Unavailable' =
            p.latestPrice > 0 && p.indicators?.sma50
              ? latestPrice >= p.indicators.sma50
                ? 'Uptrend'
                : 'Downtrend'
              : 'Unavailable';
          const align = evaluatePatternLiveAlignment(
            p.bias,
            dayChangePct,
            latestPrice > 0,
            liveTrendState
          );
          return {
            ...p,
            latestPrice,
            dayChangePct,
            liveTrendState,
            liveAlignmentStatus: align.status,
            liveAlignmentNote: align.note,
          };
        });
      res.json({
        ready: true,
        summary: cached.summary,
        patterns: filteredPatterns,
        job,
        alerts: filteredAlerts,
        channels,
      });
      return;
    }

    // If no scan has been persisted yet, return constituent count & kick off background warm-up if idle
    let constituentMeta: { total: number; updatedAt: string | null; source: string } = {
      total: 0,
      updatedAt: null,
      source: 'Pending fetch',
    };
    try {
      const c = await fetchNifty500Constituents(false);
      constituentMeta = {
        total: c.constituents.length,
        updatedAt: c.updatedAt,
        source: c.source,
      };
    } catch {
      // Ignore transient constituent error on status check
    }

    res.json({
      ready: false,
      summary: null,
      patterns: [],
      constituentMeta,
      job,
      alerts: filteredAlerts,
      channels,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to load pattern scanner state.',
    });
  }
});

patternRouter.post('/scan', async (req: Request, res: Response) => {
  try {
    const parsedCfg = req.body?.config
      ? configSchema.safeParse(req.body.config)
      : { success: true as const, data: DEFAULT_PATTERN_SCANNER_CONFIG };

    if (!parsedCfg.success) {
      res.status(400).json({ error: 'Invalid scanner configuration parameters.' });
      return;
    }

    const forceRefresh = Boolean(req.body?.forceRefresh);
    const wait = Boolean(req.body?.wait);
    const screenerMap = await ensureScreenerMap();

    const scanPromise = runNifty500FullScan({
      config: parsedCfg.data as PatternScannerConfig,
      forceRefreshCandles: forceRefresh,
      screenerBySymbol: screenerMap,
    });

    if (wait) {
      const payload = await scanPromise;
      res.json({
        started: true,
        completed: true,
        job: getCurrentScanJobStatus(),
        summary: payload.summary,
        patterns: payload.patterns,
        alerts: loadPersistedAlerts(),
      });
      return;
    }

    void scanPromise.catch((err) => {
      console.error('[/api/patterns/scan] background scan error:', err);
    });

    // Give job initializer a moment so status reflects running total
    await new Promise((r) => setTimeout(r, 120));
    res.json({
      started: true,
      completed: false,
      job: getCurrentScanJobStatus(),
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to start NIFTY 500 scan.',
    });
  }
});

patternRouter.get('/scan/status', (_req: Request, res: Response) => {
  res.json({ job: getCurrentScanJobStatus() });
});

patternRouter.post('/scan/cancel', (_req: Request, res: Response) => {
  const job = requestCancelCurrentScan();
  res.json({ cancelled: true, job });
});

patternRouter.get('/stock/:symbol', async (req: Request, res: Response) => {
  try {
    const rawSym = String(req.params.symbol ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9&._-]{1,32}$/.test(rawSym)) {
      res.status(400).json({ error: 'Invalid stock symbol.' });
      return;
    }
    const top1000 = await getTop1000Universe(false);
    if (!isSymbolInTop1000(rawSym, top1000)) {
      res.status(400).json({
        error: `${rawSym} is outside the Top 1000 Nifty / NSE universe. Pattern analysis is restricted strictly to the Top 1000 companies.`,
      });
      return;
    }

    const [hist, nifty50, nifty500] = await Promise.all([
      getAdjustedHistoricalCandles(rawSym, { range: '3y' }),
      getAdjustedHistoricalCandles('NIFTY50', { range: '3y', isIndexYahoo: '^NSEI' }),
      getAdjustedHistoricalCandles('NIFTY500', { range: '3y', isIndexYahoo: '^CRSLDX' }),
    ]);

    if (!hist || hist.candles.length === 0) {
      res.status(404).json({ error: 'Market Data Unavailable' });
      return;
    }

    const indPack = computeFullIndicators(hist.candles, {
      nifty50Candles: nifty50?.candles,
      nifty500Candles: nifty500?.candles,
    });

    const latestSnap = loadPersistedScanSnapshot();
    const matchedPatterns =
      latestSnap?.patterns.filter((p) => p.symbol.toUpperCase() === rawSym) ?? [];

    res.json({
      symbol: rawSym,
      yahooSymbol: hist.yahooSymbol,
      candles: hist.candles,
      corporateActionNotes: hist.corporateActionNotes,
      series: {
        ema9: indPack.ema9,
        ema20: indPack.ema20,
        ema50: indPack.ema50,
        ema200: indPack.ema200,
        sma50: indPack.sma50,
        sma200: indPack.sma200,
        rsi14: indPack.rsi14,
        macd: indPack.macd,
        macdSignal: indPack.macdSignal,
        macdHistogram: indPack.macdHistogram,
      },
      indicators: indPack.suite,
      patterns: matchedPatterns,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Market Data Unavailable',
    });
  }
});

const explainSchema = z.object({
  pattern: z.record(z.string(), z.unknown()),
  historicalSampleCount: z.number().int().min(0).optional(),
  historicalWinRateNote: z.string().max(240).optional(),
});

const FIFTEEN_QUESTIONS = [
  'Which pattern has been identified?',
  'Why does it qualify as this pattern?',
  'When did the formation begin?',
  'When was the pattern first detectable?',
  'What are the important price levels?',
  'How strong is the pattern?',
  'What technical evidence supports the formation?',
  'What evidence contradicts the formation?',
  'Is volume supporting the pattern?',
  'What price confirms the breakout or breakdown?',
  'What price invalidates the formation?',
  'What is the conditional theoretical target?',
  'What risks could cause the pattern to fail?',
  'Has a similar historical pattern been observed?',
  'What should the user monitor in the next trading sessions?',
];

patternRouter.post('/explain', async (req: Request, res: Response) => {
  const parsed = explainSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid pattern payload for AI explanation.' });
    return;
  }

  const pat = parsed.data.pattern as unknown as DetectedPatternRecord;
  const top1000 = await getTop1000Universe(false);
  if (!isSymbolInTop1000(pat.symbol, top1000)) {
    res.status(400).json({
      error: `${pat.symbol} is outside the Top 1000 Nifty / NSE universe. Pattern explanation is restricted strictly to the Top 1000 companies.`,
    });
    return;
  }
  const histNote =
    parsed.data.historicalSampleCount !== undefined && parsed.data.historicalSampleCount >= 50
      ? parsed.data.historicalWinRateNote || `${parsed.data.historicalSampleCount} comparable historical occurrences analyzed.`
      : 'Insufficient historical evidence is available (< 50 comparable out-of-sample observations).';

  const compactMetrics = {
    symbol: pat.symbol,
    companyName: pat.companyName,
    sector: pat.sector,
    patternLabel: pat.patternLabel,
    stage: pat.stage,
    verificationStatus: pat.verificationStatus,
    dualEngineSessionDelta: pat.dualEngineSessionDelta,
    latestPrice: pat.latestPrice,
    triggerPrice: pat.triggerPrice,
    distanceToTriggerPct: pat.distanceToTriggerPct,
    theoreticalTarget: pat.theoreticalTarget,
    potentialMovePct: pat.potentialMovePct,
    invalidationPrice: pat.invalidationPrice,
    patternDurationBars: pat.patternDurationBars,
    firstDetectedAt: pat.firstDetectedAt,
    detectionDate: pat.detectionDate,
    confirmedAt: pat.confirmedAt,
    qualityScore: pat.qualityScore,
    qualityClass: pat.scoreBreakdown?.classification,
    scoreBreakdown: pat.scoreBreakdown?.components?.map((c) => `${c.label}: ${c.score}/${c.maxScore} (${c.reason})`),
    unavailableMeasurements: pat.scoreBreakdown?.unavailableMeasurements,
    doubleTop: pat.doubleTop,
    cup: pat.cup
      ? {
          leftRimDate: pat.cup.leftRimDate,
          leftRimPrice: pat.cup.leftRimPrice,
          cupBottomDate: pat.cup.cupBottomDate,
          cupBottomPrice: pat.cup.cupBottomPrice,
          rightRimDate: pat.cup.rightRimDate,
          rightRimPrice: pat.cup.rightRimPrice,
          cupDepthPct: pat.cup.cupDepthPct,
          cupRecoveryPct: pat.cup.cupRecoveryPct,
          rimDiffPct: pat.cup.rimDiffPct,
          rSquared: pat.cup.roundedness?.rSquared,
          vShapeRSquared: pat.cup.roundedness?.vShapeRSquared,
          bottomDwellPct: pat.cup.roundedness?.bottomDwellPct,
          volumeDryUpAtBottom: pat.cup.volumeDryUpAtBottom,
          volumeAccumulationOnRecovery: pat.cup.volumeAccumulationOnRecovery,
          handle: pat.cup.handle,
        }
      : null,
    indicators: pat.indicators,
    historicalEvidence: histNote,
  };

  const systemInstruction = `You are a senior quantitative Indian equity technical analyst explaining mathematically detected NIFTY 500 chart patterns for StockIntel AI.
STRICT RULES:
1. Use ONLY the deterministic JSON metrics supplied in the prompt. NEVER invent prices, dates, indicator numbers, targets, or statistical probabilities.
2. Notice that Quality Score (e.g. 85/100) measures structural geometry and technical confluence, NEVER a probability of profit.
3. For question 14 ("Has a similar historical pattern been observed?"), quote the provided historicalEvidence field verbatim and if insufficient (< 50 comparable occurrences), explicitly state that insufficient historical evidence is available.
4. Answer ALL 15 numbered questions clearly, concisely, and professionally in valid JSON matching:
{ "sections": [ { "number": 1, "question": "...", "answer": "..." }, ... ] }`;

  try {
    const ai = getAiClient();
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemInstruction,
      input: `Questions to answer (1 to 15):\n${FIFTEEN_QUESTIONS.map((q, i) => `${i + 1}. ${q}`).join('\n')}\n\nDeterministic Market Data JSON:\n${JSON.stringify(compactMetrics)}`,
      store: false,
    });

    const rawText = interaction.output_text?.trim() || '';
    const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const jsonCandidate = fenced ? fenced[1].trim() : rawText;

    let sections: PatternAiExplanation['sections'] = [];
    try {
      const parsedJson = JSON.parse(jsonCandidate) as {
        sections?: Array<{ number?: number; question?: string; answer?: string }>;
      };
      if (Array.isArray(parsedJson.sections) && parsedJson.sections.length > 0) {
        sections = FIFTEEN_QUESTIONS.map((q, i) => {
          const hit = parsedJson.sections!.find((s) => s.number === i + 1) ?? parsedJson.sections![i];
          return {
            number: i + 1,
            question: q,
            answer: hit?.answer?.trim() || 'No comment provided for this point.',
          };
        });
      }
    } catch {
      // Fallback: extract numbered blocks if returned as markdown
      sections = FIFTEEN_QUESTIONS.map((q, i) => ({
        number: i + 1,
        question: q,
        answer: i === 0 ? rawText.slice(0, 1800) : 'See integrated explanation summary above.',
      }));
    }

    const explanation: PatternAiExplanation = {
      symbol: pat.symbol,
      patternId: pat.id,
      generatedAt: new Date().toISOString(),
      model: 'gemini-helium',
      sections,
      disclaimer:
        'Educational quantitative summary derived strictly from deterministic OHLCV calculations. Quality scores are structural ratings, not statistical win probabilities.',
    };

    res.json(explanation);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gemini explanation service failed.';
    const status = message.includes('429') || message.toLowerCase().includes('quota') ? 429 : 502;
    res.status(status).json({ error: message });
  }
});

patternRouter.post('/backtest', async (req: Request, res: Response) => {
  try {
    const parsedCfg = req.body?.config
      ? configSchema.safeParse(req.body.config)
      : { success: true as const, data: DEFAULT_PATTERN_SCANNER_CONFIG };
    const config = (parsedCfg.success ? parsedCfg.data : DEFAULT_PATTERN_SCANNER_CONFIG) as PatternScannerConfig;
    const slippageBps =
      typeof req.body?.slippageBps === 'number' && req.body.slippageBps >= 0 && req.body.slippageBps <= 200
        ? req.body.slippageBps
        : 15;
    const maxSymbols =
      typeof req.body?.maxSymbols === 'number' && req.body.maxSymbols >= 10 && req.body.maxSymbols <= 1000
        ? req.body.maxSymbols
        : 60;

    if (!req.body?.force && latestBacktestCache && req.body?.useCached) {
      res.json(latestBacktestCache);
      return;
    }

    const [cPack, top1000] = await Promise.all([
      fetchNifty500Constituents(false),
      getTop1000Universe(false),
    ]);
    const snap = loadPersistedScanSnapshot();
    const detectedSymbols = Array.from(
      new Set((snap?.patterns ?? []).map((p) => p.symbol).filter((sym) => isSymbolInTop1000(sym, top1000)))
    );
    // Test a balanced mix of currently active symbols plus Top 1000 NSE constituents
    const orderedSymbols = Array.from(
      new Set([...detectedSymbols, ...cPack.constituents.map((c) => c.symbol)])
    ).slice(0, maxSymbols);

    const [nifty50, nifty500] = await Promise.all([
      getAdjustedHistoricalCandles('NIFTY50', { range: '5y', isIndexYahoo: '^NSEI' }),
      getAdjustedHistoricalCandles('NIFTY500', { range: '5y', isIndexYahoo: '^CRSLDX' }),
    ]);

    const records: StockMarketDataRecord[] = [];
    const CONCURRENCY = 6;
    let idx = 0;
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (idx < orderedSymbols.length) {
          const sym = orderedSymbols[idx++];
          const c = cPack.constituents.find((x) => x.symbol === sym);
          if (!c) continue;
          const hist = await getAdjustedHistoricalCandles(sym, { range: '5y' });
          if (!hist || hist.candles.length < 160) continue;
          const last = hist.candles[hist.candles.length - 1];
          const prev = hist.candles[hist.candles.length - 2] ?? last;
          records.push({
            symbol: c.symbol,
            companyName: c.companyName,
            sector: c.sector,
            industry: c.industry,
            isin: c.isin,
            marketCapCr: null,
            deliveryQty: null,
            deliveryPct: null,
            latestPrice: last.close,
            prevClose: prev.close,
            dayChangePct: prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : 0,
            tradeDate: last.date,
            source: 'yahoo-adjusted',
            corporateActionNotes: hist.corporateActionNotes,
            candles: hist.candles,
          });
        }
      })
    );

    const summary = runWalkForwardBacktest(records, config, {
      nifty50Candles: nifty50?.candles,
      nifty500Candles: nifty500?.candles ?? nifty50?.candles,
      slippageAndCostBps: slippageBps,
      stepBars: 7,
      maxSymbols,
    });
    latestBacktestCache = summary;
    res.json(summary);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Backtest execution failed.',
    });
  }
});

patternRouter.get('/alerts', async (_req: Request, res: Response) => {
  const top1000 = await getTop1000Universe(false);
  res.json({ alerts: loadPersistedAlerts().filter((a) => isSymbolInTop1000(a.symbol, top1000)) });
});

patternRouter.post('/alerts/ack', async (req: Request, res: Response) => {
  const id = typeof req.body?.id === 'string' ? req.body.id : '';
  const read = typeof req.body?.read === 'boolean' ? req.body.read : undefined;
  const dismissed = typeof req.body?.dismissed === 'boolean' ? req.body.dismissed : undefined;
  const top1000 = await getTop1000Universe(false);
  const alerts = loadPersistedAlerts()
    .filter((a) => isSymbolInTop1000(a.symbol, top1000))
    .map((a) =>
      id === 'ALL' || a.id === id
        ? {
            ...a,
            ...(read !== undefined ? { read } : {}),
            ...(dismissed !== undefined ? { dismissed } : {}),
          }
        : a
    );
  savePersistedAlerts(alerts);
  res.json({ alerts });
});

patternRouter.post('/scheduler/run', async (req: Request, res: Response) => {
  const configuredSecret =
    process.env.PATTERN_SCHEDULER_SECRET || process.env.BMP_SCHEDULER_SECRET;
  const authHeader = String(req.headers['x-scheduler-secret'] ?? '');
  if (configuredSecret && authHeader !== configuredSecret && req.body?.manualTrigger !== true) {
    res.status(401).json({ error: 'Unauthorized scheduler trigger.' });
    return;
  }
  try {
    const screenerMap = await ensureScreenerMap();
    const payload = await runNifty500FullScan({
      forceRefreshCandles: true,
      screenerBySymbol: screenerMap,
    });
    res.json({
      ok: true,
      scannedAt: payload.summary.scannedAt,
      totalConstituents: payload.summary.totalConstituents,
      patternsDetected: payload.patterns.length,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Scheduled scan failed.',
    });
  }
});
