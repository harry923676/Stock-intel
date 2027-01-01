import { useCallback, useEffect, useState } from 'react';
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
  const aiLabel =
    result.aiGroundedStatus === 'CONFIRMED'
      ? 'AI Verified'
      : result.aiGroundedStatus === 'MIXED'
        ? 'AI Mixed'
        : result.aiGroundedStatus === 'CONTRADICTED'
          ? 'AI Flagged'
          : 'AI Offline';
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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(event.deepVerification ?? null);
  }, [event.symbol, event.headline, event.deepVerification]);

  const runCheck = useCallback(
    async (force = false) => {
      setLoading(true);
      setError(null);
      try {
        const resp = await fetch('/api/news/deep-verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: event.symbol,
            companyName: event.companyName,
            headline: event.headline,
            publishedAt: event.publishedAt,
            force,
          }),
        });
        const json = await readJsonSafe<{
          result?: DeepVerificationResult;
          error?: string;
        }>(resp, 'Unable to complete extensive source verification.');
        if (!resp.ok || !json.result) {
          throw new Error(json.error || 'Unable to complete extensive source verification.');
        }
        setData(json.result);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Verification request failed.');
      } finally {
        setLoading(false);
      }
    },
    [event.symbol, event.companyName, event.headline, event.publishedAt]
  );

  // Auto-run 3-layer verification for confirmed picks when not yet cached
  useEffect(() => {
    if (event.priceConfirmation === 'CONFIRMED' && !data && !loading && !error) {
      void runCheck(false);
    }
  }, [event.priceConfirmation, data, loading, error, runCheck]);

  const formatCheckedIst = (iso: string) => {
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(iso)) + ' IST';
    } catch {
      return iso;
    }
  };

  return (
    <div className="mt-4 e6-card p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-bold text-[var(--e6-ink)] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--e6-accent)] shrink-0" aria-hidden="true" />
            <span>Extensive 3-Layer News &amp; Source Audit</span>
          </h3>
          <p className="text-[11px] font-mono text-[var(--e6-muted)] mt-0.5">
            Multi-source RSS · Official NSE filings · Gemini Google Search grounded check
            {data?.checkedAt ? ` · Checked ${formatCheckedIst(data.checkedAt)}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void runCheck(true)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--e6-edge)] text-[var(--e6-ink)] hover:border-[var(--e6-inlay)] disabled:opacity-60 cursor-pointer no-print"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{loading ? 'Auditing…' : 'Re-Verify Sources'}</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-[var(--si-warn-soft)] text-xs text-[var(--si-warn)]">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="py-5 text-center text-xs text-[var(--e6-muted)] flex items-center justify-center gap-2">
          <RefreshCw className="w-4 h-4 animate-spin text-[var(--e6-accent)]" aria-hidden="true" />
          <span>Cross-checking official NSE filings, independent news outlets, and grounded web search…</span>
        </div>
      ) : data ? (
        <div className="space-y-4">
          {/* Layer counts strip */}
          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div className="p-3 rounded-lg bg-[var(--e6-pocket)]">
              <span className="block text-[10px] text-[var(--e6-muted)]">Official NSE Filings</span>
              <span className="font-mono text-base font-bold tabular-nums text-[var(--e6-ink)]">
                {data.officialFilingsCount}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-[var(--e6-pocket)]">
              <span className="block text-[10px] text-[var(--e6-muted)]">Independent News</span>
              <span className="font-mono text-base font-bold tabular-nums text-[var(--e6-ink)]">
                {data.independentNewsCount}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-[var(--e6-pocket)]">
              <span className="block text-[10px] text-[var(--e6-muted)]">AI Grounded Check</span>
              <span
                className={`font-mono text-xs sm:text-sm font-bold ${
                  data.aiGroundedStatus === 'CONFIRMED'
                    ? 'text-[var(--si-pos)]'
                    : data.aiGroundedStatus === 'CONTRADICTED'
                      ? 'text-[var(--si-neg)]'
                      : data.aiGroundedStatus === 'MIXED'
                        ? 'text-[var(--si-warn)]'
                        : 'text-[var(--e6-muted)]'
                }`}
              >
                {data.aiGroundedStatus}
              </span>
            </div>
          </div>

          {/* Grounded AI Summary */}
          <div className="p-3.5 rounded-lg border border-[var(--e6-edge)] text-xs space-y-2">
            <p className="font-semibold text-[var(--e6-ink)] flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-[var(--e6-accent)] shrink-0" aria-hidden="true" />
              <span>Grounded Verification Summary</span>
            </p>
            <p className="text-[var(--e6-ink-2)] leading-relaxed">{data.aiSummary}</p>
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
                {data.aiCitations.map((cit, idx) => (
                  <a
                    key={idx}
                    href={cit.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-[var(--e6-accent)] hover:underline"
                  >
                    <span className="max-w-[200px] truncate">{cit.title}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Official NSE Filings + Independent News Side-by-Side */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <h4 className="font-semibold text-[var(--e6-ink)] flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[var(--si-pos)] shrink-0" aria-hidden="true" />
                <span>Official NSE Filings ({data.filings.length})</span>
              </h4>
              {data.filings.length === 0 ? (
                <p className="text-[var(--e6-muted)] italic">
                  No recent exchange filings returned by NSE for {event.symbol}.
                </p>
              ) : (
                <ul className="divide-y divide-[color-mix(in_srgb,var(--e6-ink)_8%,transparent)] border border-[var(--e6-edge)] rounded-lg overflow-hidden">
                  {data.filings.map((f, idx) => (
                    <li key={idx} className="p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--e6-ink)] truncate">{f.category}</span>
                        <span className="font-mono text-[10px] text-[var(--e6-muted)] shrink-0">{f.filedAt}</span>
                      </div>
                      <p className="text-[11px] text-[var(--e6-ink-2)] line-clamp-2">{f.summary}</p>
                      {f.attachmentUrl && (
                        <a
                          href={f.attachmentUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 text-[10px] font-mono text-[var(--e6-accent)] hover:underline"
                        >
                          <span>Open NSE PDF Filing</span>
                          <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                        </a>
                      )}
                    </li>
                  ))}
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
                  {data.newsSources.map((n, idx) => (
                    <li key={idx} className="p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] font-semibold text-[var(--e6-accent)] truncate">
                          {n.sourceName}
                        </span>
                        <span className="font-mono text-[10px] text-[var(--e6-muted)] shrink-0">
                          {n.publishedAt.slice(0, 10)}
                        </span>
                      </div>
                      <a
                        href={n.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="text-[11px] font-medium text-[var(--e6-ink)] hover:underline line-clamp-2 inline-flex items-start gap-1"
                      >
                        <span>{n.title}</span>
                        <ExternalLink className="w-3 h-3 shrink-0 mt-0.5 text-[var(--e6-muted)]" aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : (
        <p className="text-xs text-[var(--e6-muted)]">
          Click <strong>Re-Verify Sources</strong> to cross-check this catalyst across official NSE filings, independent news publications, and Google Search grounding.
        </p>
      )}
    </div>
  );
}
