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
import { fetchNseJson } from './nseLiveClient.ts';

const CACHE_DIR = getWritableCacheDir('news');
const DEEP_VERIFY_FILE = path.join(CACHE_DIR, 'deep-verify.json');
const DEEP_VERIFY_TTL_MS = 30 * 60 * 1000;
const EVIDENCE_TTL_MS = 10 * 60 * 1000;
const SEARCH_TOOL_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 160;

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json, application/rss+xml, text/xml;q=0.9, */*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'over', 'under',
  'after', 'before', 'about', 'amid', 'says', 'said', 'will', 'have', 'has',
  'its', 'their', 'new', 'news', 'stock', 'stocks', 'share', 'shares', 'ltd',
  'limited', 'india', 'indian', 'company', 'nse', 'bse', 'today', 'live',
  'update', 'updates', 'report', 'reports', 'quarter', 'fiscal', 'year', 'crore',
  'lakh', 'million', 'billion', 'percent', 'rise', 'rises', 'fall', 'falls',
  'gain', 'gains', 'jump', 'jumps', 'high', 'low', 'market', 'markets', 'equity',
]);

const VERDICT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    status: {
      type: 'string',
      enum: ['CONFIRMED', 'MIXED', 'CONTRADICTED'],
      description:
        'CONFIRMED if official filings or multiple credible outlets corroborate the catalyst; MIXED if sources partially support or mention uncertainty/stale context; CONTRADICTED if filings or credible outlets deny, retract, or contradict the headline.',
    },
    summary: {
      type: 'string',
      description:
        '1-2 crisp, plain-language sentences summarizing what the live official filings and independent news outlets show.',
    },
    contradictions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Any denial, retraction, mismatching figure/date, or conflicting report.',
    },
    citedIndices: {
      type: 'array',
      items: { type: 'integer' },
      description:
        '0-based indices referencing the numbered [S#] source items that most directly back this verdict.',
    },
  },
  required: ['status', 'summary', 'contradictions'],
};

const memCache = new Map<string, DeepVerificationResult>();
const inflightMap = new Map<string, Promise<DeepVerificationResult>>();
let diskLoaded = false;
let googleSearchBlockedUntil = 0;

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
      .filter(([, v]) => v.aiGroundedStatus !== 'UNAVAILABLE' && !v.aiStagePending)
      .sort((a, b) => Date.parse(b[1].checkedAt) - Date.parse(a[1].checkedAt))
      .slice(0, MAX_CACHE_ENTRIES);
    const obj: Record<string, DeepVerificationResult> = {};
    for (const [k, v] of entries) {
      obj[k] = v;
    }
    fs.writeFileSync(DEEP_VERIFY_FILE, JSON.stringify(obj), 'utf8');
  } catch {
    // Non-fatal
  }
}

function isFullyVerifiedFresh(entry: DeepVerificationResult | undefined): boolean {
  if (!entry) return false;
  if (entry.aiStagePending) return false;
  if (entry.aiGroundedStatus === 'UNAVAILABLE') return false;
  const age = Date.now() - Date.parse(entry.checkedAt);
  return Number.isFinite(age) && age >= 0 && age < DEEP_VERIFY_TTL_MS;
}

function isEvidenceFresh(entry: DeepVerificationResult | undefined): boolean {
  if (!entry) return false;
  if (entry.filings.length === 0 && entry.newsSources.length === 0) return false;
  const age = Date.now() - Date.parse(entry.checkedAt);
  return Number.isFinite(age) && age >= 0 && age < EVIDENCE_TTL_MS;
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

function cleanCompanyName(raw: string): string {
  return raw
    .replace(/\b(Limited|Ltd\.?|Private|Pvt\.?|India|Holdings?|Industries?|Enterprises?|Corporation|Corp\.?)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractKeywords(text: string, exclude: Set<string>): string[] {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t) && !exclude.has(t));
  return Array.from(new Set(tokens)).slice(0, 14);
}

function scoreRelevance(
  candidateText: string,
  headlineKeywords: string[],
  symbol: string,
  recencyIso?: string
): { matchLevel: 'direct' | 'related'; matchScore: number } {
  const lower = candidateText.toLowerCase();
  let matched = 0;
  for (const kw of headlineKeywords) {
    if (lower.includes(kw)) matched += 1;
  }
  const keywordRatio = headlineKeywords.length > 0 ? matched / Math.min(headlineKeywords.length, 5) : 0;
  let score = Math.round(Math.min(1, keywordRatio) * 70);
  if (lower.includes(symbol.toLowerCase())) score += 12;

  if (recencyIso) {
    const ts = Date.parse(recencyIso);
    if (Number.isFinite(ts)) {
      const ageDays = Math.max(0, (Date.now() - ts) / (24 * 60 * 60 * 1000));
      if (ageDays <= 3) score += 18;
      else if (ageDays <= 10) score += 12;
      else if (ageDays <= 30) score += 6;
    }
  }

  const clamped = Math.max(0, Math.min(100, score));
  const matchLevel: 'direct' | 'related' = matched >= 2 || clamped >= 45 ? 'direct' : 'related';
  return { matchLevel, matchScore: clamped };
}

function rankFilings(
  filings: DeepVerificationFiling[],
  headlineKeywords: string[],
  symbol: string
): DeepVerificationFiling[] {
  return filings
    .map((f) => {
      const { matchLevel, matchScore } = scoreRelevance(
        `${f.category} ${f.summary}`,
        headlineKeywords,
        symbol,
        f.filedAt
      );
      return { ...f, matchLevel, matchScore };
    })
    .sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0))
    .slice(0, 8);
}

function rankNews(
  news: DeepVerificationNewsSource[],
  headlineKeywords: string[],
  symbol: string
): DeepVerificationNewsSource[] {
  return news
    .map((n) => {
      const { matchLevel, matchScore } = scoreRelevance(
        n.title,
        headlineKeywords,
        symbol,
        n.publishedAt
      );
      return { ...n, matchLevel, matchScore };
    })
    .sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0))
    .slice(0, 10);
}

function parseNseFilingRows(json: unknown): DeepVerificationFiling[] {
  if (!Array.isArray(json)) return [];
  const out: DeepVerificationFiling[] = [];
  for (const row of json.slice(0, 16)) {
    if (!row || typeof row !== 'object') continue;
    const obj = row as Record<string, unknown>;
    const desc = String(obj.desc ?? '').trim();
    const details = String(obj.attchmntText ?? '').trim();
    const dt = String(obj.an_dt ?? '').trim();
    const rawAtt = String(obj.attchmntFile ?? '').trim();
    let attachmentUrl: string | null = null;
    if (rawAtt) {
      if (rawAtt.startsWith('/')) {
        attachmentUrl = `https://www.nseindia.com${rawAtt}`;
      } else if (isSafeHttpUrl(rawAtt)) {
        attachmentUrl = rawAtt;
      }
    }
    if (!desc && !details) continue;
    out.push({
      exchange: 'NSE',
      category: desc || 'Corporate Announcement',
      summary: (details || desc).slice(0, 280),
      filedAt: dt || 'Recent',
      attachmentUrl,
    });
  }
  return out;
}

/**
 * Layer 1A: Official NSE Corporate Announcements via cookie-warmed HTTP/2 session first.
 */
async function fetchOfficialNseFilings(symbol: string): Promise<DeepVerificationFiling[]> {
  const cleanSym = symbol.toUpperCase().replace(/\.(NS|BO)$/, '').trim();
  if (!/^[A-Z0-9&-]{1,24}$/.test(cleanSym)) return [];
  const apiPath = `/api/corporate-announcements?index=equities&symbol=${encodeURIComponent(cleanSym)}`;

  try {
    const data = await fetchNseJson(apiPath, 6_500);
    const parsed = parseNseFilingRows(data);
    if (parsed.length > 0) return parsed;
  } catch {
    // Fall through to direct fetch
  }

  try {
    const resp = await fetch(`https://www.nseindia.com${apiPath}`, {
      headers: {
        ...BROWSER_HEADERS,
        Referer: 'https://www.nseindia.com/companies-listing/corporate-filings-announcements',
      },
      signal: AbortSignal.timeout(6_500),
    });
    if (!resp.ok) return [];
    const json = (await resp.json()) as unknown;
    return parseNseFilingRows(json);
  } catch {
    return [];
  }
}

/**
 * Layer 1B: Official BSE Corporate Announcements when a numeric BSE scrip code is available.
 */
async function fetchOfficialBseFilings(bseCode?: string): Promise<DeepVerificationFiling[]> {
  const code = (bseCode ?? '').trim();
  if (!/^\d{4,8}$/.test(code)) return [];

  const today = new Date();
  const from = new Date(today.getTime() - 90 * 24 * 60 * 60 * 1000);
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;

  const url =
    `https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w?pageno=1&strCat=-1&strPrevDate=${fmt(from)}&strScrip=${encodeURIComponent(code)}&strSearch=P&strToDate=${fmt(today)}&strType=C&subcategory=-1`;

  try {
    const resp = await fetch(url, {
      headers: {
        ...BROWSER_HEADERS,
        Origin: 'https://www.bseindia.com',
        Referer: 'https://www.bseindia.com/',
      },
      signal: AbortSignal.timeout(6_500),
    });
    if (!resp.ok) return [];
    const json = (await resp.json()) as { Table?: Array<Record<string, unknown>> };
    const rows = Array.isArray(json?.Table) ? json.Table : [];
    const out: DeepVerificationFiling[] = [];
    for (const row of rows.slice(0, 12)) {
      const cat = String(row.CATEGORYNAME ?? row.SUBCATNAME ?? '').trim();
      const summary = String(row.HEADLINE ?? row.NEWSSUB ?? '').trim();
      const dt = String(row.NEWS_DT ?? row.DT_TM ?? '').trim();
      const att = String(row.ATTACHMENTNAME ?? '').trim();
      if (!summary && !cat) continue;
      const attachmentUrl = att
        ? `https://www.bseindia.com/xml-data/corpfiling/AttachLive/${encodeURIComponent(att)}`
        : null;
      out.push({
        exchange: 'BSE',
        category: cat || 'Corporate Announcement',
        summary: (summary || cat).slice(0, 280),
        filedAt: dt ? dt.slice(0, 16) : 'Recent',
        attachmentUrl,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchRssQuery(query: string, limit: number): Promise<DeepVerificationNewsSource[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-IN&gl=IN&ceid=IN:en`;
  try {
    const resp = await fetch(url, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(6_500),
    });
    if (!resp.ok) return [];
    const xml = await resp.text();
    const items = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];
    const parsed: DeepVerificationNewsSource[] = [];
    for (const block of items.slice(0, limit)) {
      const rawTitle = extractTag(block, 'title');
      const link = extractTag(block, 'link');
      const pubDate = extractTag(block, 'pubDate');
      const sourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i);
      const sourceName = sourceMatch ? decodeXmlEntities(sourceMatch[1]) : 'Financial News';
      if (!rawTitle || !isSafeHttpUrl(link)) continue;
      const title = rawTitle.replace(/\s+-\s+[^-]{2,45}$/, '').trim();
      const ts = Date.parse(pubDate);
      const publishedAt = Number.isFinite(ts)
        ? new Date(ts).toISOString()
        : new Date().toISOString();
      parsed.push({ title, sourceName, url: link, publishedAt });
    }
    return parsed;
  } catch {
    return [];
  }
}

/**
 * Layer 2: Dual-query multi-source Google News RSS (headline-targeted + company-wide).
 */
async function fetchMultiSourceRss(
  symbol: string,
  companyName: string,
  headlineKeywords: string[]
): Promise<DeepVerificationNewsSource[]> {
  const cleanCo = cleanCompanyName(companyName);
  const anchor = cleanCo && cleanCo.length >= 3 ? cleanCo : symbol;
  const topKeywords = headlineKeywords.slice(0, 3).join(' ');

  const targetedQuery = topKeywords
    ? `"${anchor}" (${topKeywords}) stock OR share OR filing`
    : `"${anchor}" OR "NSE:${symbol}" stock`;
  const broadQuery =
    cleanCo && cleanCo.length >= 3
      ? `"${cleanCo}" OR "NSE:${symbol}" (results OR order OR board OR SEBI OR filing OR share)`
      : `"NSE:${symbol}" OR "${symbol}" share`;

  const [targeted, broad] = await Promise.all([
    fetchRssQuery(targetedQuery, 12),
    fetchRssQuery(broadQuery, 12),
  ]);

  return deduplicateIndependentOutlets([...targeted, ...broad]);
}

function extractGroundedCitations(interaction: unknown): DeepVerificationAiCitation[] {
  const citations: DeepVerificationAiCitation[] = [];
  const seen = new Set<string>();
  const pushCit = (rawUrl: unknown, rawTitle: unknown) => {
    const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!url || !isSafeHttpUrl(url) || seen.has(url)) return;
    seen.add(url);
    let title = typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle.trim() : '';
    if (!title) {
      try {
        title = new URL(url).hostname;
      } catch {
        title = 'Source';
      }
    }
    citations.push({ title: title.slice(0, 80), url });
  };

  const steps = Array.isArray((interaction as { steps?: unknown[] })?.steps)
    ? ((interaction as { steps: Array<Record<string, unknown>> }).steps)
    : [];
  for (const step of steps) {
    if (step?.type !== 'model_output') continue;
    const content = Array.isArray(step.content)
      ? (step.content as Array<Record<string, unknown>>)
      : [];
    for (const block of content) {
      if (block?.type !== 'text') continue;
      const annotations = Array.isArray(block.annotations)
        ? (block.annotations as Array<Record<string, unknown>>)
        : [];
      for (const ann of annotations) {
        if (ann?.type === 'url_citation') {
          pushCit(ann.url, ann.title);
        }
      }
    }
  }

  // Fallback for alternative envelope shapes
  const outputs = (interaction as { outputs?: Array<Record<string, unknown>> })?.outputs ?? [];
  for (const out of outputs) {
    const annotations = out?.annotations;
    if (!Array.isArray(annotations)) continue;
    for (const ann of annotations) {
      const a = ann as Record<string, unknown>;
      pushCit(a?.url, a?.title);
    }
  }

  return citations.slice(0, 8);
}

interface IndexedEvidenceItem {
  index: number;
  label: string;
  title: string;
  url: string | null;
}

function buildIndexedEvidence(
  filings: DeepVerificationFiling[],
  newsSources: DeepVerificationNewsSource[]
): IndexedEvidenceItem[] {
  const items: IndexedEvidenceItem[] = [];
  for (const f of filings.slice(0, 6)) {
    items.push({
      index: items.length,
      label: `[${f.exchange} Filing · ${f.filedAt}] ${f.category}: ${f.summary}`,
      title: `${f.exchange}: ${f.category}`,
      url: f.attachmentUrl && isSafeHttpUrl(f.attachmentUrl) ? f.attachmentUrl : null,
    });
  }
  for (const n of newsSources.slice(0, 8)) {
    items.push({
      index: items.length,
      label: `[News · ${n.sourceName} · ${n.publishedAt.slice(0, 10)}] ${n.title}`,
      title: `${n.sourceName}: ${n.title.slice(0, 56)}`,
      url: isSafeHttpUrl(n.url) ? n.url : null,
    });
  }
  return items;
}

function parseVerdictJson(rawText: string): {
  status: 'CONFIRMED' | 'MIXED' | 'CONTRADICTED' | null;
  summary: string;
  contradictions: string[];
  citedIndices: number[];
} {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const jsonMatch = candidate.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return { status: null, summary: trimmed.slice(0, 320), contradictions: [], citedIndices: [] };
  }
  try {
    const parsed = JSON.parse(jsonMatch[0]) as {
      status?: unknown;
      summary?: unknown;
      contradictions?: unknown;
      citedIndices?: unknown;
    };
    const rawStatus = String(parsed.status ?? '').toUpperCase().trim();
    const status =
      rawStatus === 'CONFIRMED' || rawStatus === 'MIXED' || rawStatus === 'CONTRADICTED'
        ? (rawStatus as 'CONFIRMED' | 'MIXED' | 'CONTRADICTED')
        : null;
    const summary =
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim().slice(0, 440)
        : '';
    const contradictions = Array.isArray(parsed.contradictions)
      ? parsed.contradictions.map((c) => String(c).trim()).filter(Boolean).slice(0, 5)
      : [];
    const citedIndices = Array.isArray(parsed.citedIndices)
      ? parsed.citedIndices.map((i) => Number(i)).filter((n) => Number.isInteger(n) && n >= 0)
      : [];
    return { status, summary, contradictions, citedIndices };
  } catch {
    return { status: null, summary: trimmed.slice(0, 320), contradictions: [], citedIndices: [] };
  }
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return msg.includes('429') || msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('resource_exhausted');
}

/**
 * Layer 3: AI Verification Pipeline.
 * 1. Tries native Google Search grounding (`gemini-helium` + `google_search`) when not in 429 cooldown.
 * 2. If `google_search` returns a quota `429` (common on free-tier keys), automatically falls back
 *    to fast live-evidence cross-checking via `gemini-3.5-flash-lite` (then `gemini-helium` minimal),
 *    strictly auditing the freshly retrieved official NSE/BSE filings and independent news items.
 * Never invents URLs or defaults to CONFIRMED on failure.
 */
async function runAiVerificationAudit(
  input: {
    symbol: string;
    companyName: string;
    headline: string;
    filings: DeepVerificationFiling[];
    newsSources: DeepVerificationNewsSource[];
  },
  options?: { probeSearchTool?: boolean }
): Promise<{
  status: 'CONFIRMED' | 'MIXED' | 'CONTRADICTED' | 'UNAVAILABLE';
  mode: 'google_search' | 'live_evidence' | 'none';
  summary: string;
  contradictions: string[];
  citations: DeepVerificationAiCitation[];
}> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      status: 'UNAVAILABLE',
      mode: 'none',
      summary: 'AI verification is currently unavailable because no server API key is configured.',
      contradictions: [],
      citations: [],
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const evidence = buildIndexedEvidence(input.filings, input.newsSources);
  const evidenceBlock =
    evidence.length > 0
      ? evidence.map((e) => `[S${e.index}] ${e.label}`).join('\n')
      : 'No official NSE/BSE filings or RSS headlines were retrieved for this stock.';

  // Step 3A: Try native Google Search grounding if not in cooldown (or explicitly re-probing)
  const shouldTryGoogleSearch =
    Boolean(options?.probeSearchTool) || Date.now() >= googleSearchBlockedUntil;

  if (shouldTryGoogleSearch) {
    try {
      const interaction = await ai.interactions.create(
        {
          model: 'gemini-helium',
          system_instruction:
            'You are a strict Indian equity research fact-checker. Use Google Search to independently verify the claimed stock catalyst against official NSE/BSE filings and credible Indian financial publications. Never invent facts, dates, or URLs. Return ONLY a JSON object: {"status":"CONFIRMED"|"MIXED"|"CONTRADICTED","summary":"1-2 crisp plain sentences summarizing what independent sources confirm or dispute","contradictions":["any retraction, denial, outdated date, or conflicting detail"]}.',
          input: `Verify this stock catalyst:\nStock: ${input.symbol} (${input.companyName})\nClaimed Headline: ${input.headline}\n\nRetrieved Live Sources:\n${evidenceBlock}`,
          tools: [{ type: 'google_search' }],
          store: false,
        },
        {
          timeout_ms: 14_000,
          retries: { strategy: 'none' },
        }
      );

      googleSearchBlockedUntil = 0;
      const verdict = parseVerdictJson(interaction.output_text ?? '');
      const citations = extractGroundedCitations(interaction);
      if (verdict.status) {
        return {
          status: verdict.status,
          mode: 'google_search',
          summary: verdict.summary || 'Google Search grounded verification completed.',
          contradictions: verdict.contradictions,
          citations,
        };
      }
    } catch (err) {
      if (isQuotaError(err)) {
        googleSearchBlockedUntil = Date.now() + SEARCH_TOOL_COOLDOWN_MS;
      }
      // Fall through cleanly to Step 3B live-evidence cross-check
    }
  }

  // Step 3B: Fast live-evidence AI cross-check (works reliably without paid google_search tool)
  if (evidence.length === 0) {
    return {
      status: 'UNAVAILABLE',
      mode: 'none',
      summary:
        'No live NSE/BSE filings or independent news articles were returned to cross-check this headline right now.',
      contradictions: [],
      citations: [],
    };
  }

  const systemPrompt =
    'You are a strict Indian equity research fact-checker. Verify the claimed stock catalyst strictly against the provided live retrieved official NSE/BSE filings and independent news headlines labeled [S0], [S1], etc. Do NOT claim you browsed the live web beyond these retrieved sources. Be accurate: return CONFIRMED only if one or more official filings or credible outlets corroborate the event/company catalyst; MIXED if sources only relate generally to the company without directly confirming the specific claim; CONTRADICTED if any retrieved source denies, retracts, or contradicts the headline. Return valid JSON matching the schema and list the exact [S#] indices you relied on in citedIndices.';

  const userPrompt = `Stock: ${input.symbol} (${input.companyName})\nClaimed Headline: ${input.headline}\n\nLive Retrieved Sources:\n${evidenceBlock}`;

  const fallbackModels: Array<{
    model: string;
    generationConfig?: { thinking_level: 'minimal' };
  }> = [
    { model: 'gemini-3.5-flash-lite' },
    { model: 'gemini-helium', generationConfig: { thinking_level: 'minimal' } },
  ];

  let lastErr = '';
  for (const cfg of fallbackModels) {
    try {
      const interaction = await ai.interactions.create(
        {
          model: cfg.model,
          system_instruction: systemPrompt,
          input: userPrompt,
          ...(cfg.generationConfig ? { generation_config: cfg.generationConfig } : {}),
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: VERDICT_JSON_SCHEMA,
          },
          store: false,
        },
        {
          timeout_ms: 12_000,
          retries: { strategy: 'none' },
        }
      );

      const verdict = parseVerdictJson(interaction.output_text ?? '');
      if (!verdict.status) {
        lastErr = 'Unstructured AI response.';
        continue;
      }

      // Build citations strictly from real retrieved URLs referenced by the model
      const citations: DeepVerificationAiCitation[] = [];
      const seenUrls = new Set<string>();
      const indicesToUse =
        verdict.citedIndices.length > 0
          ? verdict.citedIndices
          : evidence.slice(0, 4).map((e) => e.index);

      for (const idx of indicesToUse) {
        const item = evidence[idx];
        if (!item?.url || seenUrls.has(item.url)) continue;
        seenUrls.add(item.url);
        citations.push({ title: item.title, url: item.url });
      }

      return {
        status: verdict.status,
        mode: 'live_evidence',
        summary: verdict.summary || 'Cross-checked against live retrieved official filings and news.',
        contradictions: verdict.contradictions,
        citations: citations.slice(0, 6),
      };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'request failed';
    }
  }

  return {
    status: 'UNAVAILABLE',
    mode: 'none',
    summary: lastErr.includes('429')
      ? 'AI cross-check hit a temporary quota limit. Live filings and news above remain available — click Retry AI Check shortly.'
      : `AI cross-check temporarily unavailable (${lastErr.slice(0, 100)}).`,
    contradictions: [],
    citations: [],
  };
}

function computeOverallStatus(
  filings: DeepVerificationFiling[],
  newsSources: DeepVerificationNewsSource[],
  aiStatus: DeepVerificationResult['aiGroundedStatus']
): DeepVerificationResult['overallStatus'] {
  if (aiStatus === 'CONTRADICTED') return 'CONTRADICTED';
  const directFilings = filings.filter((f) => f.matchLevel === 'direct').length;
  const directNews = newsSources.filter((n) => n.matchLevel === 'direct').length;

  if (
    (filings.length > 0 && (directNews >= 1 || newsSources.length >= 2 || aiStatus === 'CONFIRMED')) ||
    (directFilings >= 1 && aiStatus === 'CONFIRMED')
  ) {
    return 'VERIFIED_STRONG';
  }
  if (newsSources.length >= 2 || aiStatus === 'CONFIRMED' || filings.length > 0) {
    return 'VERIFIED_PARTIAL';
  }
  return 'SINGLE_SOURCE';
}

export function getCachedDeepVerification(
  event: Pick<NewsIntelligenceEvent, 'symbol' | 'publishedAt' | 'headline'>
): DeepVerificationResult | undefined {
  loadDiskCache();
  const key = buildDeepVerifyKey(event.symbol, event.publishedAt, event.headline);
  return memCache.get(key);
}

/**
 * Runs the enhanced 2-stage deep verification pipeline for ANY listed NSE or BSE stock.
 * - `stage: "fast"` returns official NSE+BSE filings & relevance-ranked multi-RSS immediately (~0.5-1.2s).
 * - `stage: "ai"` runs only the AI verification stage using Stage 1 context (fetches if missing).
 * - `stage: "full"` runs both stages (default, backward-compatible).
 */
export async function runDeepVerificationForPick(
  input: {
    symbol: string;
    companyName: string;
    headline: string;
    publishedAt: string;
    bseCode?: string;
    filings?: DeepVerificationFiling[];
    newsSources?: DeepVerificationNewsSource[];
  },
  options?: { force?: boolean; stage?: 'fast' | 'ai' | 'full' }
): Promise<DeepVerificationResult> {
  loadDiskCache();
  const stage = options?.stage ?? 'full';
  const cleanSym = input.symbol.toUpperCase().replace(/\.(NS|BO)$/, '').trim();
  const key = buildDeepVerifyKey(cleanSym, input.publishedAt, input.headline);

  if (!options?.force) {
    const existing = memCache.get(key);
    if (isFullyVerifiedFresh(existing)) {
      return { ...existing!, aiStagePending: false };
    }
    if (stage === 'fast' && isEvidenceFresh(existing)) {
      return {
        ...existing!,
        aiStagePending: existing!.aiGroundedStatus === 'UNAVAILABLE',
      };
    }
  }

  const flightKey = `${stage}:${key}`;
  const inflight = inflightMap.get(flightKey);
  if (inflight) return inflight;

  const task = (async () => {
    const excludeTokens = new Set<string>([
      cleanSym.toLowerCase(),
      ...cleanCompanyName(input.companyName).toLowerCase().split(/\s+/).filter((t) => t.length >= 3),
    ]);
    const headlineKeywords = extractKeywords(input.headline, excludeTokens);

    let filings: DeepVerificationFiling[] = Array.isArray(input.filings) ? input.filings : [];
    let newsSources: DeepVerificationNewsSource[] = Array.isArray(input.newsSources)
      ? input.newsSources
      : [];

    const needsEvidenceFetch =
      stage === 'fast' ||
      stage === 'full' ||
      (filings.length === 0 && newsSources.length === 0);

    if (needsEvidenceFetch) {
      const [nseFilings, bseFilings, rssNews] = await Promise.all([
        fetchOfficialNseFilings(cleanSym),
        fetchOfficialBseFilings(input.bseCode),
        fetchMultiSourceRss(cleanSym, input.companyName, headlineKeywords),
      ]);
      filings = rankFilings([...nseFilings, ...bseFilings], headlineKeywords, cleanSym);
      newsSources = rankNews(rssNews, headlineKeywords, cleanSym);
    }

    const directMatchesCount =
      filings.filter((f) => f.matchLevel === 'direct').length +
      newsSources.filter((n) => n.matchLevel === 'direct').length;

    if (stage === 'fast') {
      const partial: DeepVerificationResult = {
        key,
        symbol: cleanSym,
        checkedAt: new Date().toISOString(),
        overallStatus: computeOverallStatus(filings, newsSources, 'UNAVAILABLE'),
        officialFilingsCount: filings.length,
        independentNewsCount: newsSources.length,
        directMatchesCount,
        aiGroundedStatus: 'UNAVAILABLE',
        aiVerificationMode: 'none',
        aiStagePending: true,
        aiSummary: 'Official filings and news loaded. Running AI source verification…',
        contradictions: [],
        filings,
        newsSources,
        aiCitations: [],
      };
      memCache.set(key, partial);
      return partial;
    }

    const aiAudit = await runAiVerificationAudit(
      {
        symbol: cleanSym,
        companyName: input.companyName,
        headline: input.headline,
        filings,
        newsSources,
      },
      { probeSearchTool: Boolean(options?.force) }
    );

    const result: DeepVerificationResult = {
      key,
      symbol: cleanSym,
      checkedAt: new Date().toISOString(),
      overallStatus: computeOverallStatus(filings, newsSources, aiAudit.status),
      officialFilingsCount: filings.length,
      independentNewsCount: newsSources.length,
      directMatchesCount,
      aiGroundedStatus: aiAudit.status,
      aiVerificationMode: aiAudit.mode,
      aiStagePending: false,
      aiSummary: aiAudit.summary,
      contradictions: aiAudit.contradictions,
      filings,
      newsSources,
      aiCitations: aiAudit.citations,
    };

    memCache.set(key, result);
    if (aiAudit.status !== 'UNAVAILABLE') {
      saveDiskCache();
    }
    return result;
  })().finally(() => {
    inflightMap.delete(flightKey);
  });

  inflightMap.set(flightKey, task);
  return task;
}

/**
 * Triggers bounded background 3-layer verification for confirmed picks lacking a fresh complete audit.
 */
export function scheduleAutoDeepVerification(events: NewsIntelligenceEvent[]): void {
  loadDiskCache();
  const pending = events
    .filter((ev) => ev.priceConfirmation === 'CONFIRMED')
    .filter((ev) => !isFullyVerifiedFresh(getCachedDeepVerification(ev)))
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
            bseCode: /^\d{4,8}$/.test(ev.bseCode || '') ? ev.bseCode : undefined,
            companyName: ev.companyName,
            headline: ev.headline,
            publishedAt: ev.publishedAt,
          }).catch(() => null);
        }
      })
    );
  })();
}
