import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Minus,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  XCircle,
} from 'lucide-react';
import type { ImpactDirection, VerificationStatus } from '../../types/market';

export function DirectionLabel({ direction, compact = false }: { direction: ImpactDirection; compact?: boolean }) {
  if (direction === 'Positive') {
    return (
      <span className="inline-flex items-center gap-1 text-[var(--si-pos)] font-medium whitespace-nowrap">
        <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{compact ? 'Pos' : 'Positive'}</span>
      </span>
    );
  }
  if (direction === 'Negative') {
    return (
      <span className="inline-flex items-center gap-1 text-[var(--si-neg)] font-medium whitespace-nowrap">
        <ArrowDownRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{compact ? 'Neg' : 'Negative'}</span>
      </span>
    );
  }
  if (direction === 'Mixed') {
    return (
      <span className="inline-flex items-center gap-1 text-[var(--si-warn)] font-medium whitespace-nowrap">
        <Shuffle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Mixed</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[var(--e6-muted)] font-medium whitespace-nowrap">
      <Minus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>Neutral</span>
    </span>
  );
}

export function VerificationLabel({ status }: { status: VerificationStatus }) {
  const isConfirmed = status === 'Officially confirmed';
  const isVerified = status === 'Independently verified' || status === 'Already disclosed';
  const isBlocked = status === 'Unverified rumour' || status === 'False or retracted' || status === 'Disputed';

  if (isConfirmed) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--si-pos)] whitespace-nowrap">
        <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }
  if (isVerified) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--e6-accent)] whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }
  if (isBlocked) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--si-neg)] whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--si-warn)] whitespace-nowrap">
      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{status}</span>
    </span>
  );
}

/**
 * Safe lightweight Markdown renderer for AI research output (bold, bullets, line breaks).
 * Uses React JSX elements only — never dangerouslySetInnerHTML.
 */
export function SafeMarkdown({ text }: { text: string }) {
  const lines = text.split('\n');

  const renderInline = (line: string, keyPrefix: string) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={`${keyPrefix}-${idx}`} className="font-semibold text-[var(--e6-ink)]">
            {part.slice(2, -2)}
          </strong>
        );
      }
      return <span key={`${keyPrefix}-${idx}`}>{part}</span>;
    });
  };

  return (
    <div className="space-y-2 text-sm leading-relaxed text-[var(--e6-ink-2)]">
      {lines.map((raw, i) => {
        const line = raw.trim();
        if (!line) return <div key={i} className="h-1" />;
        if (line.startsWith('### ') || line.startsWith('## ')) {
          const clean = line.replace(/^#{2,3}\s+/, '');
          return (
            <h4 key={i} className="font-display text-sm font-semibold text-[var(--e6-ink)] pt-1">
              {clean.replace(/\*\*/g, '')}
            </h4>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[var(--e6-faint)]" aria-hidden="true" />
              <span>{renderInline(line.slice(2), `b-${i}`)}</span>
            </div>
          );
        }
        if (/^\d+\.\s/.test(line)) {
          return (
            <div key={i} className="pl-1">
              {renderInline(line, `n-${i}`)}
            </div>
          );
        }
        return <p key={i}>{renderInline(line, `p-${i}`)}</p>;
      })}
    </div>
  );
}

export function ComplianceBanner() {
  return (
    <div className="e6-pocket flex items-start gap-2.5 px-4 py-3 text-xs leading-relaxed text-[var(--e6-muted)]">
      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[var(--si-warn)]" aria-hidden="true" />
      <p>
        <strong className="font-semibold text-[var(--e6-ink)]">Research &amp; Compliance Notice:</strong>{' '}
        Market prices, financials, and historical analogs are displayed in <strong>Demonstration Mode</strong> (not live exchange feeds).
        All forecasts are probabilistic estimates, never guaranteed returns or personalised investment advice. Verify material filings on NSE/BSE before acting.
      </p>
    </div>
  );
}
