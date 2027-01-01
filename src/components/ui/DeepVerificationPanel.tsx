import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Globe,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { readJsonSafe } from '../../lib/httpJson';
import type { DeepVerificationResult, NewsIntelligenceEvent } from '../../types/market';

function normalizeBseCode(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return /^\d{4,8}$/.test(trimmed) ? trimmed : undefined;
}

function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return trimmed;
  return null;
}

function formatDateShort(raw: string): string {
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) {
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }).format(new Date(parsed));
    } catch {
      return raw;
    }
  }
  return raw;
}

function formatCheckedIst(iso: string): string {
  try {
    return (
      new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(iso)) + ' IST'
    );
  } catch {
    return iso;
  }
}

export function DeepVerifyCompactLine({
  result,
  priceConfirmed,
}: {
  result?: DeepVerificationResult;
  priceConfirmed: boolean;
}) {
  if (!priceConfirmed) return null;
  if (!result) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[var(--e6-muted)] whitespace-nowrap">
        <ShieldCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span>Deep check queued…</span>
      </span>
    );
  }
  const hasContra = result.overallStatus === 'CONTRADICTED' || result.contradictions.length > 0;
  const aiLabel = result.aiStagePending
    ? 'AI checking…'
    : result.aiGroundedStatus === 'CONFIRMED'
      ? 'AI Verified'
      : result.aiGroundedStatus === 'MIXED'
        ? 'AI Mixed'
        : result.aiGroundedStatus === 'CONTRADICTED'
          ? 'AI Flagged'
          : 'AI Unavailable';
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[10px] font-mono whitespace-nowrap ${
        hasContra
          ? 'text-[var(--si-warn)]'
          : result.overallStatus === 'VERIFIED_STRONG'
            ? 'text-[var(--si-pos)]'
            : 'text-[var(--e6-muted)]'
      }`}
    >
      {hasContra ? (
        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
      ) : result.aiStagePending ? (
        <RefreshCw className="w-3 h-3 shrink-0 animate-spin" aria-hidden="true" />
      ) : (
        <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
      )}
      <span>
        {result.officialFilingsCount} Filing{result.officialFilingsCount === 1 ? '' : 's'} ·{' '}
        {result.independentNewsCount} News · {aiLabel}
      </span>
    </span>
  );
}

export function DeepVerificationPanel({ event }: { event: NewsIntelligenceEvent }) {
  const [data, setData] = useState<DeepVerificationResult | null>(event.deepVerification ?? null);
  const [fastLoading, setFastLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const reqIdRef = useRef(0);
  const attemptedKeyRef = useRef<string | null>(null);
  const eventKey = `${event.symbol}::${event.headline}`;
  const bseCode = normalizeBseCode(event.bseCode);

  useEffect(() => {
    reqIdRef.current += 1;
    setFastLoading(false);
    setAiLoading(false);
    setError(null);
    setAiError(null);
    setData(event.deepVerification ?? null);
    attemptedKeyRef.current = null;
  }, [eventKey, event.deepVerification]);

  const runAiStage = useCallback(
    async (
      baseData: DeepVerificationResult,
      options?: { force?: boolean; reqId?: number }
    ) => {
      const reqId = options?.reqId ?? ++reqIdRef.current;
      const force = options?.force ?? false;
      setAiLoading(true);
      setAiError(null);

      try {
        const resp = await fetch('/api/news/deep-verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: event.symbol,
            bseCode,
            companyName: event.companyName,
            headline: event.headline,
            publishedAt: event.publishedAt,
            force,
            stage: 'ai',
            filings: baseData.filings,
            newsSources: baseData.newsSources,
          }),
        });
        const json = await readJsonSafe<{
          result?: DeepVerificationResult;
          error?: string;
        }>(resp, 'Unable to complete AI source verification.');

        if (reqId !== reqIdRef.current) return;

        if (!resp.ok || !json.result) {
          throw new Error(json.error || 'Unable to complete AI source verification.');
        }

        const merged: DeepVerificationResult = {
          ...baseData,
          ...json.result,
          filings:
            json.result.filings && json.result.filings.length > 0
              ? json.result.filings
              : baseData.filings,
          newsSources:
            json.result.newsSources && json.result.newsSources.length > 0
              ? json.result.newsSources
              : baseData.newsSources,
          officialFilingsCount:
            json.result.filings && json.result.filings.length > 0
              ? json.result.officialFilingsCount
              : baseData.officialFilingsCount,
          independentNewsCount:
            json.result.newsSources && json.result.newsSources.length > 0
              ? json.result.independentNewsCount
              : baseData.independentNewsCount,
          directMatchesCount:
            typeof json.result.directMatchesCount === 'number'
              ? json.result.directMatchesCount
              : baseData.directMatchesCount,
          aiStagePending: false,
        };
        setData(merged);
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        const msg = err instanceof Error ? err.message : 'AI source verification failed.';
        setAiError(msg);
        setData((prev) =>
          prev
            ? {
                ...prev,
                aiStagePending: false,
                aiGroundedStatus: 'UNAVAILABLE',
                aiVerificationMode: 'none',
                aiSummary: prev.aiSummary || msg,
              }
            : baseData
        );
      } finally {
        if (reqId === reqIdRef.current) {
          setAiLoading(false);
        }
      }
    },
    [event.symbol, bseCode, event.companyName, event.headline, event.publishedAt]
  );

  const runProgressiveAudit = useCallback(
    async (force = false) => {
      const reqId = ++reqIdRef.current;
      setFastLoading(true);
      setAiLoading(false);
      setError(null);
      setAiError(null);

      try {
        const resp = await fetch('/api/news/deep-verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: event.symbol,
            bseCode,
            companyName: event.companyName,
            headline: event.headline,
            publishedAt: event.publishedAt,
            force,
            stage: 'fast',
          }),
        });
        const json = await readJsonSafe<{
          result?: DeepVerificationResult;
          error?: string;
        }>(resp, 'Unable to fetch official filings and news sources.');

        if (reqId !== reqIdRef.current) return;

        if (!resp.ok || !json.result) {
          throw new Error(json.error || 'Unable to fetch official filings and news sources.');
        }

        const fastResult = json.result;
        const needsAi =
          force ||
          Boolean(fastResult.aiStagePending) ||
          fastResult.aiGroundedStatus === 'UNAVAILABLE';

        setData(needsAi ? { ...fastResult, aiStagePending: true } : fastResult);
        setFastLoading(false);

        if (needsAi) {
          await runAiStage(fastResult, { force, reqId });
        }
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        setFastLoading(false);
        setAiLoading(false);
        setError(err instanceof Error ? err.message : 'Verification request failed.');
      }
    },
    [event.symbol, bseCode, event.companyName, event.headline, event.publishedAt, runAiStage]
  );

  // Auto-run progressive 2-stage audit once per stock when complete AI check is missing
  useEffect(() => {
    if (attemptedKeyRef.current === eventKey) return;
    const isComplete =
      Boolean(data) &&
      !data?.aiStagePending &&
      data?.aiGroundedStatus !== 'UNAVAILABLE';
    if (isComplete) {
      attemptedKeyRef.current = eventKey;
      return;
    }

    attemptedKeyRef.current = eventKey;
    if (data && (data.filings.length > 0 || data.newsSources.length > 0)) {
      void runAiStage(data, { force: false });
    } else {
      void runProgressiveAudit(false);
    }
  }, [eventKey, data, runProgressiveAudit, runAiStage]);

  const isBusy = fastLoading || aiLoading;
  const directFilingsCount = data
    ? data.filings.filter((f) => f.matchLevel === 'direct').length
    : 0;
  const directNewsCount = data
    ? data.newsSources.filter((n) => n.matchLevel === 'direct').length
    : 0;
  const canRetryAiOnly =
    Boolean(data) &&
    !isBusy &&
    (Boolean(aiError) || data?.aiGroundedStatus === 'UNAVAILABLE');
  const hasExchangeFilings = data
    ? {
        nse: data.filings.some((f) => f.exchange === 'NSE'),
        bse: data.filings.some((f) => f.exchange === 'BSE'),
      }
    : { nse: false, bse: false };
  const filingExchangeNote = hasExchangeFilings.nse && hasExchangeFilings.bse
    ? 'NSE & BSE'
    : hasExchangeFilings.bse
      ? 'BSE'
      : 'NSE/BSE';

  const aiStatusColor = aiLoading || data?.aiStagePending
    ? 'text-[var(--e6-accent)]'
    : data?.aiGroundedStatus === 'CONFIRMED'
      ? 'text-[var(--si-pos)]'
      : data?.aiGroundedStatus === 'CONTRADICTED'
        ? 'text-[var(--si-neg)]'
        : data?.aiGroundedStatus === 'MIXED'
          ? 'text-[var(--si-warn)]'
          : 'text-[var(--e6-muted)]';

  const aiModeLabel =
    data?.aiVerificationMode === 'google_search'
      ? 'Google Search grounded'
      : data?.aiVerificationMode === 'live_evidence'
        ? 'AI cross-check · Live filings & news'
        : null;

  return (
    <div className="mt-4 e6-card p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-bold text-[var(--e6-ink)] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--e6-accent)] shrink-0" aria-hidden="true" />
            <span>Extensive 3-Layer News &amp; Source Audit</span>
          </h3>
          <p className="text-[11px] font-mono text-[var(--e6-muted)] mt-0.5">
            Official NSE/BSE filings · Dual-query news RSS · AI source verification
            {data?.checkedAt ? ` · Checked ${formatCheckedIst(data.checkedAt)}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2 no-print">
          {canRetryAiOnly && data && (
            <button
              type="button"
              onClick={() => void runAiStage(data, { force: true })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--e6-accent)] text-[var(--e6-accent)] hover:bg-[var(--e6-pocket)] cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retry AI Check</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void runProgressiveAudit(true)}
            disabled={isBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--e6-edge)] text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>
              {fastLoading ? 'Loading Sources…' : aiLoading ? 'AI Checking…' : 'Re-Verify Sources'}
            </span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-[var(--si-warn-soft)] text-xs text-[var(--si-warn)]">
          {error}
        </div>
      )}

      {fastLoading && !data ? (
        <div className="py-5 text-center text-xs text-[var(--e6-muted)] flex items-center justify-center gap-2">
          <RefreshCw className="w-4 h-4 animate-spin text-[var(--e6-accent)]" aria-hidden="true" />
          <span>Fetching official NSE/BSE filings and cross-checking independent news outlets…</span>
        </div>
      ) : data ? (
        <div className="space-y-4">
          {/* Layer counts strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="p-3 rounded-lg bg-[var(--e6-pocket)]">
              <span className="block text-[10px] text-[var(--e6-muted)]">
                Official Filings ({filingExchangeNote})
              </span>
              <div className="mt-0.5 flex items-baseline gap-2">
                <span className="font-mono text-base font-bold tabular-nums text-[var(--e6-ink)]">
                  {data.officialFilingsCount}
                </span>
                {directFilingsCount > 0 && (
                  <span className="font-mono text-[10px] text-[var(--si-pos)]">
                    {directFilingsCount} direct match{directFilingsCount === 1 ? '' : 'es'}
                  </span>
                )}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--e6-pocket)]">
              <span className="block text-[10px] text-[var(--e6-muted)]">Independent News</span>
              <div className="mt-0.5 flex items-baseline gap-2">
                <span className="font-mono text-base font-bold tabular-nums text-[var(--e6-ink)]">
                  {data.independentNewsCount}
                </span>
                {directNewsCount > 0 && (
                  <span className="font-mono text-[10px] text-[var(--si-pos)]">
                    {directNewsCount} direct match{directNewsCount === 1 ? '' : 'es'}
                  </span>
                )}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--e6-pocket)]">
              <span className="block text-[10px] text-[var(--e6-muted)]">AI Source Check</span>
              <div className="mt-0.5 flex items-center gap-1.5">
                {(aiLoading || data.aiStagePending) && (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--e6-accent)] shrink-0" aria-hidden="true" />
                )}
                <span className={`font-mono text-xs sm:text-sm font-bold ${aiStatusColor}`}>
                  {aiLoading || data.aiStagePending ? 'Checking…' : data.aiGroundedStatus}
                </span>
              </div>
              {!(aiLoading || data.aiStagePending) && aiModeLabel && (
                <span className="block font-mono text-[10px] text-[var(--e6-muted)] mt-0.5">
                  {aiModeLabel}
                </span>
              )}
            </div>
          </div>

          {/* Grounded AI Summary */}
          <div className="p-3.5 rounded-lg border border-[var(--e6-edge)] text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-[var(--e6-ink)] flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[var(--e6-accent)] shrink-0" aria-hidden="true" />
                <span>AI Verification Summary</span>
              </p>
              {typeof data.directMatchesCount === 'number' && data.directMatchesCount > 0 && (
                <span className="font-mono text-[10px] text-[var(--e6-muted)]">
                  {data.directMatchesCount} direct evidence match
                  {data.directMatchesCount === 1 ? '' : 'es'} ranked
                </span>
              )}
            </div>

            {aiLoading || data.aiStagePending ? (
              <p className="text-[var(--e6-muted)] leading-relaxed">
                Filings and news are loaded above. Cross-checking evidence with AI now…
              </p>
            ) : (
              <p className="text-[var(--e6-ink-2)] leading-relaxed">
                {aiError && data.aiGroundedStatus === 'UNAVAILABLE' ? aiError : data.aiSummary}
              </p>
            )}

            {data.contradictions.length > 0 && (
              <div className="pt-1 space-y-1 text-[var(--si-warn)]">
                <p className="font-semibold">Flagged discrepancies:</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {data.contradictions.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
            {data.aiCitations.length > 0 && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1">
                {data.aiCitations.map((cit, idx) => {
                  const href = safeHref(cit.url);
                  if (!href) return null;
                  return (
                    <a
                      key={idx}
                      href={href}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 text-[11px] font-mono text-[var(--e6-accent)] hover:underline"
                    >
                      <span className="max-w-[240px] truncate">{cit.title}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                    </a>
                  );
                })}
              </div>
            )}
          </div>

          {/* Official NSE/BSE Filings + Independent News Side-by-Side */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <h4 className="font-semibold text-[var(--e6-ink)] flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[var(--si-pos)] shrink-0" aria-hidden="true" />
                <span>Official Filings ({data.filings.length})</span>
              </h4>
              {data.filings.length === 0 ? (
                <p className="text-[var(--e6-muted)] italic">
                  No recent exchange filings returned for {event.symbol}.
                </p>
              ) : (
                <ul className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_8%,transparent)] border border-[var(--e6-edge)] rounded-lg overflow-hidden">
                  {data.filings.map((f, idx) => {
                    const href = safeHref(f.attachmentUrl);
                    const matchLabel =
                      f.matchLevel === 'direct'
                        ? 'Direct match'
                        : f.matchLevel === 'related'
                          ? 'Related'
                          : null;
                    return (
                      <li key={idx} className="p-2.5 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-semibold text-[var(--e6-ink)] block truncate">
                              {f.category}
                            </span>
                            <span className="font-mono text-[10px] text-[var(--e6-muted)]">
                              {f.exchange}
                              {matchLabel && (
                                <>
                                  {' · '}
                                  <span
                                    className={
                                      f.matchLevel === 'direct'
                                        ? 'text-[var(--si-pos)] font-semibold'
                                        : 'text-[var(--e6-muted)]'
                                    }
                                  >
                                    {matchLabel}
                                  </span>
                                </>
                              )}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-[var(--e6-muted)] shrink-0">
                            {formatDateShort(f.filedAt)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--e6-ink-2)] line-clamp-2">{f.summary}</p>
                        {href && (
                          <a
                            href={href}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 text-[10px] font-mono text-[var(--e6-accent)] hover:underline"
                          >
                            <span>Open {f.exchange} PDF Filing</span>
                            <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                          </a>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="space-y-2">
              <h4 className="font-semibold text-[var(--e6-ink)] flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[var(--e6-accent)] shrink-0" aria-hidden="true" />
                <span>Independent News Sources ({data.newsSources.length})</span>
              </h4>
              {data.newsSources.length === 0 ? (
                <p className="text-[var(--e6-muted)] italic">
                  No additional independent headlines returned right now.
                </p>
              ) : (
                <ul className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_8%,transparent)] border border-[var(--e6-edge)] rounded-lg overflow-hidden">
                  {data.newsSources.map((n, idx) => {
                    const href = safeHref(n.url);
                    const matchLabel =
                      n.matchLevel === 'direct'
                        ? 'Direct match'
                        : n.matchLevel === 'related'
                          ? 'Related'
                          : null;
                    return (
                      <li key={idx} className="p-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] text-[var(--e6-muted)] truncate">
                            <span className="font-semibold text-[var(--e6-accent)]">
                              {n.sourceName}
                            </span>
                            {matchLabel && (
                              <>
                                {' · '}
                                <span
                                  className={
                                    n.matchLevel === 'direct'
                                      ? 'text-[var(--si-pos)] font-semibold'
                                      : 'text-[var(--e6-muted)]'
                                  }
                                >
                                  {matchLabel}
                                </span>
                              </>
                            )}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--e6-muted)] shrink-0">
                            {formatDateShort(n.publishedAt)}
                          </span>
                        </div>
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="text-[11px] font-medium text-[var(--e6-ink)] hover:underline line-clamp-2 inline-flex items-start gap-1"
                          >
                            <span>{n.title}</span>
                            <ExternalLink
                              className="w-3 h-3 shrink-0 mt-0.5 text-[var(--e6-muted)]"
                              aria-hidden="true"
                            />
                          </a>
                        ) : (
                          <p className="text-[11px] font-medium text-[var(--e6-ink)] line-clamp-2">
                            {n.title}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : (
        <p className="text-xs text-[var(--e6-muted)]">
          Click <strong>Re-Verify Sources</strong> to cross-check this catalyst across official NSE/BSE filings, independent news publications, and AI verification.
        </p>
      )}
    </div>
  );
}
