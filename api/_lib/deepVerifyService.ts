import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import {
  buildDeepVerifyKey,
  deduplicateIndependentOutlets,
} from '../../src/lib/fiiDiiParser.ts';
import type {
  DeepVerificationAiCitation,
  DeepVerificationFiling,
  DeepVerificationNewsSource,
  DeepVerificationResult,
  NewsIntelligenceEvent,
} from '../../src/types/market.ts';
import { getWritableCacheDir, resolveReadableCacheFile } from './cachePaths.ts';

const CACHE_DIR = getWritableCacheDir('news');
const DEEP_VERIFY_FILE = path.join(CACHE_DIR, 'deep-verify.json');
const DEEP_VERIFY_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 120;

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json, application/rss+xml, text/xml;q=0.9, */*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const memCache = new Map<string, DeepVerificationResult>();
const inflightMap = new Map<string, Promise<DeepVerificationResult>>();
let diskLoaded = false;

function loadDiskCache(): void {
  if (diskLoaded) return;
  diskLoaded = true;
  try {
    const readable = resolveReadableCacheFile('news', 'deep-verify.json');
    if (!fs.existsSync(readable)) return;
    const raw = JSON.parse(fs.readFileSync(readable, 'utf8')) as Record<
      string,
      DeepVerificationResult
    >;
    if (!raw || typeof raw !== 'object') return;
    for (const [k, v] of Object.entries(raw)) {
      if (v && typeof v === 'object' && v.checkedAt) {
        memCache.set(k, v);
      }
    }
  } catch {
    // Ignore corrupt disk cache
  }
}

function saveDiskCache(): void {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const entries = Array.from(memCache.entries())
      .sort((a, b) => Date.parse(b[1].checkedAt) - Date.parse(a[1].checkedAt))
      .slice(0, MAX_CACHE_ENTRIES);
    memCache.clear();
    const obj: Record<string, DeepVerificationResult> = {};
    for (const [k, v] of entries) {
      memCache.set(k, v);
      obj[k] = v;
    }
    fs.writeFileSync(DEEP_VERIFY_FILE, JSON.stringify(obj), 'utf8');
  } catch {
    // Non-fatal
  }
}

function isEntryFresh(entry: DeepVerificationResult | undefined): boolean {
  if (!entry) return false;
  const age = Date.now() - Date.parse(entry.checkedAt);
  return Number.isFinite(age) && age >= 0 && age < DEEP_VERIFY_TTL_MS;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function extractTag(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? decodeXmlEntities(m[1]) : '';
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Layer 1: Multi-source financial news RSS cross-check scoped to the specific stock.
 */
async function fetchMultiSourceRss(
  symbol: string,
  companyName: string
): Promise<DeepVerificationNewsSource[]> {
  const cleanCo = companyName.replace(/\b(Limited|Ltd\.?|India|Pvt\.?)\b/gi, '').trim();
  const q = encodeURIComponent(
    cleanCo && cleanCo.length >= 3
      ? `"${cleanCo}" OR "NSE:${symbol}" stock`
      : `"NSE:${symbol}" OR "${symbol}" share`
  );
  const url = `https://news.google.com/rss/search?q=${q}&hl=en-IN&gl=IN&ceid=IN:en`;
  try {
    const resp = await fetch(url, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(7_000),
    });
    if (!resp.ok) return [];
    const xml = await resp.text();
    const items = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];
    const parsed: DeepVerificationNewsSource[] = [];
    for (const block of items.slice(0, 14)) {
      const rawTitle = extractTag(block, 'title');
      const link = extractTag(block, 'link');
      const pubDate = extractTag(block, 'pubDate');
      const sourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i);
      const sourceName = sourceMatch
        ? decodeXmlEntities(sourceMatch[1])
        : 'Financial News';
      if (!rawTitle || !isSafeHttpUrl(link)) continue;
      const title = rawTitle.replace(/\s+-\s+[^-]{2,40}$/, '').trim();
      const ts = Date.parse(pubDate);
      const publishedAt = Number.isFinite(ts) ? new Date(ts).toISOString() : new Date().toISOString();
      parsed.push({ title, sourceName, url: link, publishedAt });
    }
    return deduplicateIndependentOutlets(parsed).slice(0, 8);
  } catch {
    return [];
  }
}

/**
 * Layer 2: Official NSE Corporate Announcements (exchange filings + attachment PDF links).
 */
async function fetchOfficialNseFilings(symbol: string): Promise<DeepVerificationFiling[]> {
  const safeSym = encodeURIComponent(symbol.toUpperCase());
  const url = `https://www.nseindia.com/api/corporate-announcements?index=equities&symbol=${safeSym}`;
  try {
    const resp = await fetch(url, {
      headers: {
        ...BROWSER_HEADERS,
        Referer: 'https://www.nseindia.com/companies-listing/corporate-filings-announcements',
      },
      signal: AbortSignal.timeout(7_000),
    });
    if (!resp.ok) return [];
    const json = (await resp.json()) as unknown;
    if (!Array.isArray(json)) return [];
    const out: DeepVerificationFiling[] = [];
    for (const row of json.slice(0, 8)) {
      if (!row || typeof row !== 'object') continue;
      const obj = row as Record<string, unknown>;
      const desc = String(obj.desc ?? '').trim();
      const details = String(obj.attchmntText ?? '').trim();
      const dt = String(obj.an_dt ?? '').trim();
      const rawAtt = String(obj.attchmntFile ?? '').trim();
      const attachmentUrl =
        rawAtt && isSafeHttpUrl(rawAtt)
          ? rawAtt
          : rawAtt && rawAtt.startsWith('/')
            ? `https://www.nseindia.com${rawAtt}`
            : null;
      if (!desc && !details) continue;
      out.push({
        exchange: 'NSE',
        category: desc || 'Corporate Announcement',
        summary: (details || desc).slice(0, 260),
        filedAt: dt || 'Recent',
        attachmentUrl,
      });
    }
    return out.slice(0, 5);
  } catch {
    return [];
  }
}

/**
 * Layer 3: Gemini AI + Google Search Grounded Verification (`gemini-helium`).
 */
async function runGeminiGroundedAudit(input: {
  symbol: string;
  companyName: string;
  headline: string;
  filings: DeepVerificationFiling[];
  newsSources: DeepVerificationNewsSource[];
}): Promise<{
  status: 'CONFIRMED' | 'MIXED' | 'CONTRADICTED' | 'UNAVAILABLE';
  summary: string;
  contradictions: string[];
  citations: DeepVerificationAiCitation[];
}> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      status: 'UNAVAILABLE',
      summary: 'AI grounded audit skipped (GEMINI_API_KEY not configured on server).',
      contradictions: [],
      citations: [],
    };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const filingsContext =
      input.filings.length > 0
        ? input.filings
            .slice(0, 3)
            .map((f) => `[${f.filedAt}] ${f.category}: ${f.summary}`)
            .join('\n')
        : 'No recent NSE filings retrieved directly.';

    const newsContext =
      input.newsSources.length > 0
        ? input.newsSources
            .slice(0, 4)
            .map((n) => `${n.sourceName}: ${n.title}`)
            .join('\n')
        : 'No additional RSS headlines retrieved.';

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'You are a strict Indian equity research fact-checker. Use Google Search to independently verify the claimed news catalyst against official NSE/BSE filings and credible Indian financial publications. Never invent facts, dates, or URLs. Return ONLY a JSON object: {"status":"CONFIRMED"|"MIXED"|"CONTRADICTED","summary":"1-2 crisp plain sentences summarizing what independent sources confirm","contradictions":["any retraction, denial, outdated date, or conflicting detail"]}.',
      input: `Verify this stock catalyst:\nStock: ${input.symbol} (${input.companyName})\nClaimed Headline: ${input.headline}\n\nRecent NSE Filings:\n${filingsContext}\n\nAdditional News Sources:\n${newsContext}`,
      tools: [{ type: 'google_search' }],
      store: false,
    });

    const rawText = interaction.output_text?.trim() ?? '';
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    let parsed: { status?: string; summary?: string; contradictions?: unknown } = {};
    if (jsonMatch) {
      try {
        parsed = JSON.parse(jsonMatch[0]) as typeof parsed;
      } catch {
        parsed = {};
      }
    }

    const rawStatus = String(parsed.status ?? '').toUpperCase();
    const status: 'CONFIRMED' | 'MIXED' | 'CONTRADICTED' =
      rawStatus === 'CONTRADICTED'
        ? 'CONTRADICTED'
        : rawStatus === 'MIXED'
          ? 'MIXED'
          : 'CONFIRMED';

    const citations: DeepVerificationAiCitation[] = [];
    const seenUrls = new Set<string>();
    const outputs = (interaction as { outputs?: Array<Record<string, unknown>> }).outputs ?? [];
    for (const out of outputs) {
      const annotations = out?.annotations;
      if (!Array.isArray(annotations)) continue;
      for (const ann of annotations) {
        const a = ann as Record<string, unknown>;
        const url = typeof a.url === 'string' ? a.url : '';
        if (!url || !isSafeHttpUrl(url) || seenUrls.has(url)) continue;
        seenUrls.add(url);
        citations.push({
          title: typeof a.title === 'string' && a.title.trim() ? a.title.trim() : new URL(url).hostname,
          url,
        });
      }
    }

    return {
      status,
      summary:
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim().slice(0, 420)
          : rawText.slice(0, 320) || 'Grounded verification completed.',
      contradictions: Array.isArray(parsed.contradictions)
        ? parsed.contradictions.map((c) => String(c).trim()).filter(Boolean).slice(0, 4)
        : [],
      citations: citations.slice(0, 6),
    };
  } catch (err) {
    return {
      status: 'UNAVAILABLE',
      summary: `AI grounded check unavailable (${err instanceof Error ? err.message.slice(0, 80) : 'request failed'}).`,
      contradictions: [],
      citations: [],
    };
  }
}

export function getCachedDeepVerification(
  event: Pick<NewsIntelligenceEvent, 'symbol' | 'publishedAt' | 'headline'>
): DeepVerificationResult | undefined {
  loadDiskCache();
  const key = buildDeepVerifyKey(event.symbol, event.publishedAt, event.headline);
  return memCache.get(key);
}

/**
 * Runs the full 3-layer deep verification pipeline for a single confirmed stock catalyst.
 */
export async function runDeepVerificationForPick(
  input: {
    symbol: string;
    companyName: string;
    headline: string;
    publishedAt: string;
  },
  options?: { force?: boolean }
): Promise<DeepVerificationResult> {
  loadDiskCache();
  const key = buildDeepVerifyKey(input.symbol, input.publishedAt, input.headline);

  if (!options?.force) {
    const existing = memCache.get(key);
    if (isEntryFresh(existing)) return existing!;
  }

  const inflight = inflightMap.get(key);
  if (inflight) return inflight;

  const task = (async () => {
    const [newsSources, filings] = await Promise.all([
      fetchMultiSourceRss(input.symbol, input.companyName),
      fetchOfficialNseFilings(input.symbol),
    ]);

    const aiAudit = await runGeminiGroundedAudit({
      symbol: input.symbol,
      companyName: input.companyName,
      headline: input.headline,
      filings,
      newsSources,
    });

    const overallStatus: DeepVerificationResult['overallStatus'] =
      aiAudit.status === 'CONTRADICTED'
        ? 'CONTRADICTED'
        : filings.length > 0 && (newsSources.length >= 2 || aiAudit.status === 'CONFIRMED')
          ? 'VERIFIED_STRONG'
          : newsSources.length >= 2 || aiAudit.status === 'CONFIRMED' || filings.length > 0
            ? 'VERIFIED_PARTIAL'
            : 'SINGLE_SOURCE';

    const result: DeepVerificationResult = {
      key,
      symbol: input.symbol.toUpperCase(),
      checkedAt: new Date().toISOString(),
      overallStatus,
      officialFilingsCount: filings.length,
      independentNewsCount: newsSources.length,
      aiGroundedStatus: aiAudit.status,
      aiSummary: aiAudit.summary,
      contradictions: aiAudit.contradictions,
      filings,
      newsSources,
      aiCitations: aiAudit.citations,
    };

    memCache.set(key, result);
    saveDiskCache();
    return result;
  })().finally(() => {
    inflightMap.delete(key);
  });

  inflightMap.set(key, task);
  return task;
}

/**
 * Triggers bounded background 3-layer verification for confirmed Top 1,000 picks
 * that don't yet have a fresh cached audit. Never blocks the HTTP response.
 */
export function scheduleAutoDeepVerification(events: NewsIntelligenceEvent[]): void {
  loadDiskCache();
  const pending = events
    .filter((ev) => ev.priceConfirmation === 'CONFIRMED')
    .filter((ev) => !isEntryFresh(getCachedDeepVerification(ev)))
    .slice(0, 6);

  if (pending.length === 0) return;

  void (async () => {
    const CONCURRENCY = 2;
    let i = 0;
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, pending.length) }, async () => {
        while (i < pending.length) {
          const ev = pending[i++];
          await runDeepVerificationForPick({
            symbol: ev.symbol,
            companyName: ev.companyName,
            headline: ev.headline,
            publishedAt: ev.publishedAt,
          }).catch(() => null);
        }
      })
    );
  })();
}
