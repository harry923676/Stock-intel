import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  ExternalLink,
  Loader2,
  Network,
  SearchCheck,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BMP_PROBABILITY_NOTICE,
  EVENT_CATEGORY_LABELS,
  formatCr,
  formatExactPct,
  formatInr,
} from '../../lib/bmpCore';
import type {
  BmpAiResearchReport,
  BmpCandidate,
  BmpImmutablePrediction,
  BmpScannerSettings,
  BmpTechnicalSnapshot,
} from '../../types/bmp';
import { BMP_MODEL_VERSION, BMP_RULE_VERSION } from '../../lib/bmpCore';
import { readJsonSafe } from '../../lib/httpJson';

interface BmpInvestigationPanelProps {
  candidate: BmpCandidate | null;
  settings: BmpScannerSettings;
  isWatched: boolean;
  onToggleWatchlist: (symbol: string) => void;
  onSaveImmutablePrediction: (pred: BmpImmutablePrediction) => Promise<void>;
  onClose: () => void;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function BmpInvestigationPanel({
  candidate,
  settings,
  isWatched,
  onToggleWatchlist,
  onSaveImmutablePrediction,
  onClose,
}: BmpInvestigationPanelProps) {
  const [techLoading, setTechLoading] = useState(false);
  const [technical, setTechnical] = useState<BmpTechnicalSnapshot | null>(null);
  const [techError, setTechError] = useState<string | null>(null);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiReport, setAiReport] = useState<BmpAiResearchReport | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [logStatus, setLogStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!candidate) return;
    let cancelled = false;
    setTechnical(null);
    setTechError(null);
    setAiReport(null);
    setAiError(null);
    setLogStatus(null);
    setTechLoading(true);

    fetch('/api/bmp/analyze-stock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: candidate.symbol,
        exchange: candidate.exchange === 'BSE' ? 'BSE' : 'NSE',
      }),
    })
      .then(async (r) => {
        const data = await readJsonSafe<{ technical?: BmpTechnicalSnapshot; error?: string }>(r);
        if (!r.ok) {
          throw new Error(data.error || `HTTP ${r.status}`);
        }
        return data;
      })
      .then((data: { technical?: BmpTechnicalSnapshot }) => {
        if (!cancelled && data.technical) {
          setTechnical(data.technical);
        }
      })
      .catch((err) => {
        if (!cancelled) setTechError(err instanceof Error ? err.message : 'Unable to load candles.');
      })
      .finally(() => {
        if (!cancelled) setTechLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [candidate]);

  if (!candidate) return null;

  const runAiCatalystCheck = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const resp = await fetch('/api/bmp/ai-catalyst', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: candidate.symbol,
          companyName: candidate.companyName,
          currentPrice: candidate.currentPrice,
          currentMovementPct: candidate.currentMovementPct,
          turnoverCr: candidate.turnoverCr,
          tradeDate: candidate.tradeDate,
        }),
      });
      const data = await readJsonSafe<BmpAiResearchReport & { error?: string }>(
        resp,
        'AI catalyst verification failed.'
      );
      if (!resp.ok) throw new Error(data.error || 'AI catalyst verification failed.');
      setAiReport(data);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to verify catalyst.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleFreezePrediction = async () => {
    const dir = aiReport?.detectedEvents.find((e) => e.confirmed && e.genuinelyNew)?.direction;
    const mappedDir =
      dir === 'Positive'
        ? 'UP'
        : dir === 'Negative'
        ? 'DOWN'
        : candidate.predictedDirection;
    const pred: BmpImmutablePrediction = {
      predictionId: `pred_${candidate.symbol}_${candidate.tradeDate}_${Date.now()}`,
      scanId: candidate.id,
      symbol: candidate.symbol,
      companyName: candidate.companyName,
      isin: candidate.isin,
      exchange: candidate.exchange,
      mode: settings.mode,
      target: candidate.target,
      predictionTimestamp: new Date().toISOString(),
      informationCutoff: `${settings.preMarketCutoffIst} IST`,
      targetSession: candidate.tradeDate,
      previousAdjustedClose: candidate.adjustedPrevClose,
      predictedDirection: mappedDir,
      eventCategory: aiReport?.detectedEvents[0]?.category ?? candidate.eventCategory ?? null,
      eventId: null,
      eventTitle: aiReport?.detectedEvents[0]?.title ?? candidate.eventTitle ?? null,
      researchScore: candidate.researchScore,
      probPlus10Pct: candidate.probPlus10Pct,
      probMinus10Pct: candidate.probMinus10Pct,
      estimatedReturnRange: candidate.expectedMoveRange,
      expectedEpsImpactPct: candidate.expectedEpsImpactPct,
      sourceReferences: (
        aiReport?.sources ??
        candidate.sourceLinks.map((l) => ({ title: l.title, url: l.url }))
      ).map((s) => ({
        title: s.title || s.url,
        url: s.url,
        tier: 2,
      })),
      modelVersion: BMP_MODEL_VERSION,
      ruleVersion: BMP_RULE_VERSION,
      eligibilityStatus: candidate.liquidityStatus === 'FAIL' ? 'WITHHELD' : 'WATCH',
      rejectionReasons: candidate.rejectionReasons,
      settingsSnapshot: settings,
      dataKind: candidate.dataKind === 'SYNTHETIC_DEMO' ? 'MANUAL' : candidate.dataKind,
    };
    await onSaveImmutablePrediction(pred);
    setLogStatus('Recorded immutably to Historical Predictions ledger.');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Investigation panel for ${candidate.symbol}`}
    >
      <div className="w-full max-w-4xl h-full overflow-y-auto thin-scroll e6-slab p-4 sm:p-6 space-y-5 border-l e6-divider">
        {/* Top Bar */}
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b e6-divider">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-xl font-bold font-mono text-[var(--e6-ink)]">{candidate.symbol}</h2>
              <span className="px-2 py-0.5 text-[10px] font-mono rounded-[5px] e6-well text-[var(--e6-muted)]">
                {candidate.exchange} · {candidate.segment}
              </span>
              {candidate.isFoEligible && (
                <span className="px-2 py-0.5 text-[10px] font-mono rounded-[5px] e6-card-indigo text-[var(--si-violet)]">
                  F&amp;O
                </span>
              )}
              <span className="px-2 py-0.5 text-[10px] font-mono rounded-[5px] e6-well text-[var(--e6-ink)]">
                {candidate.confirmationStatus.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase())}
              </span>
            </div>
            <p className="text-xs text-[var(--e6-muted)] mt-1">
              {candidate.companyName} {candidate.isin ? `· ISIN ${candidate.isin}` : ''} · Trade Date {candidate.tradeDate}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleWatchlist(candidate.symbol)}
              className="e6-key-quiet px-2.5 py-1.5 text-xs font-medium flex items-center gap-1.5"
            >
              <Bookmark className="w-3.5 h-3.5" fill={isWatched ? 'currentColor' : 'none'} />
              {isWatched ? 'Saved' : 'Watch'}
            </button>
            <button
              type="button"
              onClick={handleFreezePrediction}
              className="e6-key-quiet px-2.5 py-1.5 text-xs font-medium"
            >
              Log Immutable Record
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close investigation panel"
              className="e6-key px-2 py-1.5"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {logStatus && (
          <div className="e6-card-sage p-2.5 text-xs text-[var(--si-pos)] font-medium">{logStatus}</div>
        )}

        {/* Section A: Executive Summary */}
        <section className="e6-card p-4 space-y-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-[var(--e6-ink)]">
            A. Executive Summary
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="e6-pocket p-2.5">
              <div className="text-[var(--e6-muted)]">Latest / Prev Close</div>
              <div className="font-mono font-semibold text-[var(--e6-ink)] mt-0.5 tabular-nums">
                {formatInr(candidate.currentPrice)} / {formatInr(candidate.prevClose)}
              </div>
            </div>
            <div className="e6-pocket p-2.5">
              <div className="text-[var(--e6-muted)]">Current Move</div>
              <div
                className={`font-mono font-semibold mt-0.5 tabular-nums ${
                  candidate.currentMovementPct >= 0 ? 'text-[var(--si-pos)]' : 'text-[var(--si-neg)]'
                }`}
              >
                {formatExactPct(candidate.currentMovementPct)}
              </div>
            </div>
            <div className="e6-pocket p-2.5">
              <div className="text-[var(--e6-muted)]">Room to +10% / −10%</div>
              <div className="font-mono font-semibold text-[var(--e6-ink)] mt-0.5 tabular-nums">
                {formatExactPct(candidate.remainingToPlus10Pct)} / {formatExactPct(candidate.remainingToMinus10Pct)}
              </div>
            </div>
            <div className="e6-pocket p-2.5">
              <div className="text-[var(--e6-muted)]">Turnover / Delivery</div>
              <div className="font-mono font-semibold text-[var(--e6-ink)] mt-0.5 tabular-nums">
                {formatCr(candidate.turnoverCr)} · {candidate.deliveryPct !== null ? `${candidate.deliveryPct.toFixed(1)}%` : 'N/A'}
              </div>
            </div>
          </div>
          <div className="e6-well p-3 text-xs text-[var(--e6-ink)]">
            <strong>
              {candidate.probabilityMethod === 'ML_CALIBRATED_LOGISTIC'
                ? 'ML-calibrated (3Y walk-forward intraday touch).'
                : candidate.probabilityMethod === 'HEURISTIC_VOL_TECH_CATALYST'
                  ? 'Heuristic estimate — not yet ML-calibrated.'
                  : `${BMP_PROBABILITY_NOTICE}.`}
            </strong>{' '}
            {candidate.explanationSummary}
          </div>
        </section>

        {/* Likelihood & Score Breakdown */}
        <section className="e6-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold uppercase tracking-wide text-[var(--e6-ink)]">
                Probability &amp; Score Breakdown ({candidate.horizonSessions ?? 10}-Session Horizon)
              </h3>
              <p className="text-[11px] text-[var(--e6-muted)]">
                {candidate.probabilityMethod === 'ML_CALIBRATED_LOGISTIC'
                  ? 'Walk-forward Platt-calibrated logistic probability of an intraday ±10% high/low touch from current close, layered with verified disclosure checks.'
                  : 'Heuristic close-target estimate from real volatility, technical confluence, volume/delivery, and matched corporate disclosures.'}
              </p>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-[10px]">
              <span
                className={`px-2 py-0.5 rounded-[5px] font-bold ${
                  candidate.confidenceTier === 'HIGH'
                    ? 'e6-card-sage text-[var(--si-pos)]'
                    : candidate.confidenceTier === 'MEDIUM'
                    ? 'e6-card-indigo text-[var(--si-violet)]'
                    : 'e6-well text-[var(--e6-muted)]'
                }`}
              >
                {candidate.confidenceTier ?? 'LOW'} CONFIDENCE
              </span>
              <span className="px-2 py-0.5 rounded-[5px] e6-well text-[var(--e6-ink)]">
                {candidate.priorityBand}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="e6-pocket p-3 space-y-1.5">
              <div className="text-[10px] font-mono text-[var(--e6-muted)] uppercase">Research Score &amp; Setup</div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-mono font-bold text-[var(--e6-ink)] tabular-nums">
                  {candidate.researchScore}
                </span>
                <span className="text-xs font-mono text-[var(--e6-muted)]">/ 100</span>
              </div>
              <div className="text-[11px] font-medium text-[var(--e6-ink)]">
                {candidate.setupLabel || candidate.predictedDirection}
              </div>
              <div className="text-[10px] font-mono text-[var(--e6-muted)]">
                Range: {candidate.expectedMoveRange}
              </div>
            </div>

            <div className="e6-pocket p-3 space-y-2 sm:col-span-2">
              <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="font-bold text-[var(--si-pos)]">
                  +10% Close Est.: {candidate.probPlus10Pct !== null ? `${candidate.probPlus10Pct.toFixed(1)}%` : 'N/A'}
                </span>
                <span className="font-bold text-[var(--si-neg)]">
                  −10% Close Est.: {candidate.probMinus10Pct !== null ? `${candidate.probMinus10Pct.toFixed(1)}%` : 'N/A'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="h-2.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden flex justify-end">
                  <div
                    className="h-full rounded-full bg-[var(--si-pos)]"
                    style={{ width: `${Math.min(100, Math.max(0, candidate.probPlus10Pct ?? 0))}%` }}
                  />
                </div>
                <div className="h-2.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--si-neg)]"
                    style={{ width: `${Math.min(100, Math.max(0, candidate.probMinus10Pct ?? 0))}%` }}
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 pt-1 text-[10px] font-mono">
                {[
                  ['RSI(14)', candidate.rsi14 != null ? candidate.rsi14.toFixed(1) : '—'],
                  ['ATR%', candidate.atrPct != null ? `${candidate.atrPct.toFixed(2)}%` : '—'],
                  ['RelVol', candidate.relativeVolume != null ? `${candidate.relativeVolume.toFixed(2)}×` : '—'],
                  ['BB Width', candidate.bbWidthPct != null ? `${candidate.bbWidthPct.toFixed(1)}%` : '—'],
                  ['OBV', candidate.obvTrend || '—'],
                  ['Daily Vol', candidate.dailyVolatilityPct != null ? `${candidate.dailyVolatilityPct.toFixed(2)}%` : '—'],
                ].map(([label, val]) => (
                  <div key={label} className="e6-well px-2 py-1 rounded-[5px]">
                    <div className="text-[9px] text-[var(--e6-muted)]">{label}</div>
                    <div className="font-semibold text-[var(--e6-ink)] truncate tabular-nums">{val}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {candidate.probabilityBasis && candidate.probabilityBasis.length > 0 && (
            <div className="e6-pocket p-3 space-y-1.5 text-xs">
              <div className="text-[11px] font-mono font-semibold text-[var(--e6-ink)]">
                Exact Calculation Factors
              </div>
              <ul className="space-y-1 text-[var(--e6-muted)]">
                {candidate.probabilityBasis.map((line, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="font-mono text-[var(--si-violet)]">•</span>
                    <span className="text-[var(--e6-ink)]">{line}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {candidate.eventTitle && (
            <div className="e6-card-sage p-3 space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[var(--e6-ink)]">Matched Catalyst: {candidate.eventTitle}</span>
                {candidate.eventCategory && (
                  <span className="font-mono text-[10px] text-[var(--si-pos)]">
                    {EVENT_CATEGORY_LABELS[candidate.eventCategory]}
                  </span>
                )}
              </div>
              {candidate.sourceLinks.filter((l) => isSafeHttpUrl(l.url)).length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {candidate.sourceLinks
                    .filter((l) => isSafeHttpUrl(l.url))
                    .map((l) => (
                      <a
                        key={l.url}
                        href={l.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--si-violet)] hover:underline"
                      >
                        <ExternalLink className="w-3 h-3" />
                        {l.title || new URL(l.url).hostname}
                      </a>
                    ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Live Grounded Gemini Catalyst Verification (Sections B, C, E, I) */}
        <section className="e6-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold uppercase tracking-wide text-[var(--e6-ink)]">
                B–C. Verified Catalyst, Filing Check &amp; Counterarguments
              </h3>
              <p className="text-[11px] text-[var(--e6-muted)]">
                On-demand server-side Gemini + Google Search grounding prioritizing Level 1 NSE/BSE/SEBI and Level 2 financial publications.
              </p>
            </div>
            <button
              type="button"
              disabled={aiLoading}
              onClick={runAiCatalystCheck}
              className="e6-key px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
            >
              {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <SearchCheck className="w-3.5 h-3.5" />}
              {aiLoading ? 'Verifying filings…' : 'Run Gemini Filing Check'}
            </button>
          </div>

          {aiError && <div className="e6-card-rose p-3 text-xs text-[var(--si-neg)]">{aiError}</div>}

          {!aiReport && !aiLoading && !aiError && (
            <div className="e6-pocket p-3 text-xs text-[var(--e6-muted)]">
              No catalyst attached from EOD archive alone. Click <strong>Run Gemini Filing Check</strong> to search real-time verified corporate announcements and citations for {candidate.symbol}.
            </div>
          )}

          {aiReport && (
            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-2 py-0.5 rounded-[5px] font-mono font-semibold ${
                    aiReport.dataStatus === 'VERIFIED_GROUNDED'
                      ? 'e6-card-sage text-[var(--si-pos)]'
                      : 'e6-card-amber text-[var(--si-warn)]'
                  }`}
                >
                  {aiReport.dataStatus === 'VERIFIED_GROUNDED' ? 'GROUNDED WITH CITATIONS' : 'INSUFFICIENT / UNVERIFIED'}
                </span>
                <span className="text-[var(--e6-muted)] font-mono">
                  Horizon: {aiReport.expectedHorizon} · Advance Eligible: {aiReport.stillEligibleAdvanceAlert ? 'Yes' : 'No'}
                </span>
              </div>
              <p className="e6-pocket p-3 text-[var(--e6-ink)] leading-relaxed">{aiReport.summarySimpleEnglish}</p>

              {aiReport.detectedEvents.length > 0 && (
                <div className="space-y-2">
                  {aiReport.detectedEvents.map((ev, i) => (
                    <div key={`${ev.title}_${i}`} className="e6-pocket p-3 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--e6-ink)]">{ev.title}</span>
                        <span className="font-mono text-[10px] text-[var(--e6-muted)]">
                          {EVENT_CATEGORY_LABELS[ev.category]} · {ev.direction} · {ev.publishedDate}
                        </span>
                      </div>
                      <p className="text-[var(--e6-muted)]">
                        <strong>Materiality:</strong> {ev.financialMateriality}
                      </p>
                      <p className="text-[var(--e6-muted)]">
                        <strong>Risks:</strong> {ev.risks} · <strong>Confirmed:</strong> {ev.confirmed ? 'Yes' : 'No'} · <strong>New:</strong> {ev.genuinelyNew ? 'Yes' : 'No'}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="e6-pocket p-2.5">
                  <div className="font-semibold text-[var(--si-pos)] mb-1 flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" /> Verified Facts
                  </div>
                  {aiReport.verifiedFacts.length === 0 ? (
                    <p className="text-[var(--e6-muted)]">None verified.</p>
                  ) : (
                    <ul className="space-y-1 text-[var(--e6-ink)]">
                      {aiReport.verifiedFacts.map((f, i) => <li key={i}>• {f}</li>)}
                    </ul>
                  )}
                </div>
                <div className="e6-pocket p-2.5">
                  <div className="font-semibold text-[var(--si-neg)] mb-1 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> Counterarguments &amp; Invalidation
                  </div>
                  {[...aiReport.strongestCounterarguments, ...aiReport.invalidationConditions].length === 0 ? (
                    <p className="text-[var(--e6-muted)]">Not reported.</p>
                  ) : (
                    <ul className="space-y-1 text-[var(--e6-ink)]">
                      {aiReport.strongestCounterarguments.map((f, i) => <li key={`c${i}`}>• {f}</li>)}
                      {aiReport.invalidationConditions.map((f, i) => <li key={`i${i}`}>• Invalidation: {f}</li>)}
                    </ul>
                  )}
                </div>
                <div className="e6-pocket p-2.5">
                  <div className="font-semibold text-[var(--si-violet)] mb-1">Calculated / Model Estimates / Assumptions</div>
                  <ul className="space-y-1 text-[var(--e6-muted)]">
                    {aiReport.calculatedValues.map((v, i) => <li key={`cv${i}`}>Calc: {v}</li>)}
                    {aiReport.modelEstimates.map((v, i) => <li key={`me${i}`}>Est: {v}</li>)}
                    {aiReport.analystAssumptions.map((v, i) => <li key={`aa${i}`}>Assump: {v}</li>)}
                    {aiReport.calculatedValues.length + aiReport.modelEstimates.length + aiReport.analystAssumptions.length === 0 && (
                      <li>No quantitative estimates returned.</li>
                    )}
                  </ul>
                </div>
                <div className="e6-pocket p-2.5">
                  <div className="font-semibold text-[var(--si-warn)] mb-1">Unverified &amp; Missing Info</div>
                  <ul className="space-y-1 text-[var(--e6-muted)]">
                    {aiReport.unverifiedInformation.map((v, i) => <li key={`u${i}`}>Unverified: {v}</li>)}
                    {aiReport.missingInformation.map((v, i) => <li key={`m${i}`}>Missing: {v}</li>)}
                    {aiReport.unverifiedInformation.length + aiReport.missingInformation.length === 0 && (
                      <li>No additional gaps flagged.</li>
                    )}
                  </ul>
                </div>
              </div>

              {aiReport.sources.length > 0 && (
                <div className="e6-well p-2.5 space-y-1">
                  <div className="font-semibold text-[var(--e6-ink)]">Citations</div>
                  <div className="flex flex-wrap gap-2">
                    {aiReport.sources.map((s) => (
                      <a
                        key={s.url}
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--si-violet)] hover:underline"
                      >
                        <ExternalLink className="w-3 h-3" />
                        {s.title || new URL(s.url).hostname}
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Section D: Technical Snapshot & Chart */}
        <section className="e6-card p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-[var(--e6-ink)]">
              D. Technical Structure &amp; Confirmation ({technical?.candleCount ?? 0} candles)
            </h3>
            {technical && (
              <span className="font-mono text-xs text-[var(--e6-muted)]">
                Bull Tech: {technical.technicalScoreBullish}/10 · Bear Tech: {technical.technicalScoreBearish}/10
              </span>
            )}
          </div>

          {techLoading && (
            <div className="e6-pocket p-6 flex items-center justify-center gap-2 text-xs text-[var(--e6-muted)]">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading daily OHLCV candles from Yahoo Finance…
            </div>
          )}
          {techError && <div className="e6-card-rose p-3 text-xs text-[var(--si-neg)]">{techError}</div>}

          {technical && technical.candles.length > 0 && (
            <>
              <div className="h-56 w-full e6-pocket p-2">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={technical.candles}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.18)" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} minTickGap={24} />
                    <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10 }} width={58} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--e6-slab)',
                        borderColor: 'rgba(128,128,128,0.28)',
                        fontSize: 11,
                      }}
                    />
                    {technical.support !== null && (
                      <ReferenceLine y={technical.support} stroke="var(--si-pos)" strokeDasharray="4 4" />
                    )}
                    {technical.resistance !== null && (
                      <ReferenceLine y={technical.resistance} stroke="var(--si-neg)" strokeDasharray="4 4" />
                    )}
                    <Line type="monotone" dataKey="close" name="Close" stroke="var(--e6-ink)" strokeWidth={1.8} dot={false} />
                    <Line type="monotone" dataKey="ema20" name="EMA 20" stroke="var(--si-violet)" strokeWidth={1.2} dot={false} />
                    <Line type="monotone" dataKey="ema50" name="EMA 50" stroke="var(--si-warn)" strokeWidth={1.2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-xs">
                {[
                  ['RSI (14)', technical.rsi14?.toFixed(1) ?? 'N/A'],
                  ['ADX (14)', technical.adx14?.toFixed(1) ?? 'N/A'],
                  ['ATR %', technical.atrPct !== null ? `${technical.atrPct.toFixed(2)}%` : 'N/A'],
                  ['BB Width', technical.bbWidthPct !== null ? `${technical.bbWidthPct.toFixed(1)}%` : 'N/A'],
                  ['Rel. Vol', technical.relativeVolume !== null ? `${technical.relativeVolume.toFixed(2)}×` : 'N/A'],
                  ['OBV Trend', technical.obvTrend],
                  ['RS vs NIFTY', technical.rsVsNiftyPct !== null ? formatExactPct(technical.rsVsNiftyPct) : 'N/A'],
                  ['Hist Vol', technical.historicalVolatilityPct !== null ? `${technical.historicalVolatilityPct.toFixed(1)}%` : 'N/A'],
                  ['EMA 20', technical.ema20 !== null ? formatInr(technical.ema20) : 'N/A'],
                  ['EMA 50', technical.ema50 !== null ? formatInr(technical.ema50) : 'N/A'],
                  ['Support 20D', technical.support !== null ? formatInr(technical.support) : 'N/A'],
                  ['Resist 20D', technical.resistance !== null ? formatInr(technical.resistance) : 'N/A'],
                ].map(([k, v]) => (
                  <div key={k} className="e6-pocket p-2">
                    <div className="text-[10px] text-[var(--e6-muted)]">{k}</div>
                    <div className="font-mono font-semibold text-[var(--e6-ink)] mt-0.5 tabular-nums">{v}</div>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div className="e6-pocket p-2.5">
                  <div className="font-semibold text-[var(--si-pos)] mb-1">Bullish Setups</div>
                  {technical.bullishSetups.length === 0 ? (
                    <span className="text-[var(--e6-muted)]">None triggered.</span>
                  ) : (
                    <ul className="space-y-0.5 text-[var(--e6-ink)]">
                      {technical.bullishSetups.map((s) => <li key={s}>• {s}</li>)}
                    </ul>
                  )}
                </div>
                <div className="e6-pocket p-2.5">
                  <div className="font-semibold text-[var(--si-neg)] mb-1">Bearish Setups</div>
                  {technical.bearishSetups.length === 0 ? (
                    <span className="text-[var(--e6-muted)]">None triggered.</span>
                  ) : (
                    <ul className="space-y-0.5 text-[var(--e6-ink)]">
                      {technical.bearishSetups.map((s) => <li key={s}>• {s}</li>)}
                    </ul>
                  )}
                </div>
              </div>
            </>
          )}
        </section>

        {/* Sections E, F, G, H: Historical, Contagion, Execution, Score Audit */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <section className="e6-card p-3.5 space-y-1.5">
            <h4 className="font-semibold uppercase text-[var(--e6-ink)]">E. Historical Comparison</h4>
            <p className="text-[var(--e6-muted)]">
              Insufficient historical evidence. Import labeled event history in <strong>Data Source Health</strong> to compute Wilson 95% hit-rate intervals and return percentiles.
            </p>
          </section>
          <section className="e6-card p-3.5 space-y-1.5">
            <h4 className="font-semibold uppercase text-[var(--e6-ink)] flex items-center gap-1.5">
              <Network className="w-3.5 h-3.5 text-[var(--si-violet)]" /> F. Related Company / Contagion Graph
            </h4>
            <p className="text-[var(--e6-muted)]">
              No verified subsidiary, lender, customer, or ownership contagion links attached yet. Requires authorized relationship disclosures or filing extraction.
            </p>
          </section>
          <section className="e6-card p-3.5 space-y-1.5">
            <h4 className="font-semibold uppercase text-[var(--e6-ink)]">G. Risk &amp; Execution Feasibility</h4>
            <p className="text-[var(--e6-ink)]">Liquidity Status: <strong className="font-mono">{candidate.liquidityStatus}</strong></p>
            <p className="text-[var(--e6-ink)]">Price Band: <strong className="font-mono">{candidate.priceBandPct !== null ? `${candidate.priceBandPct}%` : 'Unavailable (needs exchange band master)'}</strong></p>
            <p className="text-[var(--e6-muted)]">Risk Level: {candidate.riskLevel}</p>
          </section>
          <section className="e6-card p-3.5 space-y-1.5">
            <h4 className="font-semibold uppercase text-[var(--e6-ink)]">H–I. Score &amp; Missing Data Audit</h4>
            <p className="text-[var(--e6-ink)]">Research Score: <strong className="font-mono">{candidate.researchScore}/100</strong> ({candidate.priorityBand})</p>
            {candidate.missingDataFields.length > 0 && (
              <p className="text-[var(--e6-muted)]">Missing: {candidate.missingDataFields.join(', ')}</p>
            )}
            {candidate.rejectionReasons.length > 0 && (
              <ul className="space-y-0.5 text-[var(--si-warn)]">
                {candidate.rejectionReasons.slice(0, 4).map((r, i) => <li key={i}>• {r}</li>)}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
