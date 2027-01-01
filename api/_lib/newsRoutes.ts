import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { getScreenerCache } from './screenerService.ts';
import { getTop1000Universe, isSymbolInTop1000 } from './top1000Universe.ts';
import { fetchYahooChartRaw } from './marketRoutes.ts';
import { resolveQuotesAndTrends } from './directionGateService.ts';
import {
  getCachedDeepVerification,
  runDeepVerificationForPick,
  scheduleAutoDeepVerification,
} from './deepVerifyService.ts';
import {
  alignExpectedPctBand,
  evaluatePriceTrendAlignment,
} from '../../src/lib/directionAlignment.ts';
import {
  buildCatalystHistoryRecord,
  compareCatalystByIssuedAt,
  computeCatalystHistoryStats,
  evaluateCatalystOutcome,
  mergeCatalystHistoryRecords,
  upgradePendingRecordWindow,
  type CatalystHistoryRecord,
  type OhlcDailyBar,
} from '../../src/lib/catalystHistoryEngine.ts';
import { resolveEventSeverityWindow } from '../../src/lib/quantEngine.ts';
import type { ScreenerStock } from '../../src/lib/screenerEngine.ts';
import type {
  ForecastHorizon,
  ImpactDirection,
  NewsIntelligenceEvent,
  SourceReference,
  VerificationStatus,
} from '../../src/types/market.ts';
import {
  getWritableCacheDir,
  isServerlessRuntime,
  resolveReadableCacheFile,
} from './cachePaths.ts';

const NEWS_CACHE_DIR = getWritableCacheDir('news');
const NEWS_CACHE_FILE = path.join(NEWS_CACHE_DIR, 'live-catalysts.json');
const HISTORY_LEDGER_FILE = path.join(NEWS_CACHE_DIR, 'catalyst-history.json');
const MAX_HISTORY_RECORDS = 1000;
const CACHE_TTL_MS = 5 * 60 * 1000;

interface CachedLiveCatalysts {
  updatedAt: string;
  events: NewsIntelligenceEvent[];
  sources: Array<{ url: string; title?: string }>;
  feedSource: 'live-rss';
}

let memoryCache: CachedLiveCatalysts | null = null;
let inflightFetch: Promise<CachedLiveCatalysts> | null = null;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/\]\]>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeSafeUrl(url: unknown): string | null {
  if (typeof url !== 'string' || !url.trim()) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function readDiskCache(): CachedLiveCatalysts | null {
  try {
    const readable = resolveReadableCacheFile('news', 'live-catalysts.json');
    if (!fs.existsSync(readable)) return null;
    const raw = JSON.parse(fs.readFileSync(readable, 'utf8')) as CachedLiveCatalysts;
    if (!raw || !Array.isArray(raw.events) || typeof raw.updatedAt !== 'string') return null;
    return raw;
  } catch {
    return null;
  }
}

function writeDiskCache(payload: CachedLiveCatalysts): void {
  try {
    fs.mkdirSync(NEWS_CACHE_DIR, { recursive: true });
    fs.writeFileSync(NEWS_CACHE_FILE, JSON.stringify(payload), 'utf8');
  } catch {
    // Non-fatal in read-only runtimes
  }
}

function isFresh(cache: CachedLiveCatalysts | null): boolean {
  if (!cache || cache.events.length === 0) return false;
  const age = Date.now() - Date.parse(cache.updatedAt);
  return Number.isFinite(age) && age >= 0 && age < CACHE_TTL_MS;
}

interface RawRssItem {
  title: string;
  link: string;
  pubDate: string;
  sourceName: string;
  description: string;
}

const RSS_FEEDS = [
  'https://news.google.com/rss/search?q=(NSE+OR+BSE)+(%22order+win%22+OR+%22secures%22+OR+%22bags%22+OR+%22contract%22+OR+%22approval%22+OR+%22dividend%22+OR+%22buyback%22)+when:3d&hl=en-IN&gl=IN&ceid=IN:en',
  'https://news.google.com/rss/search?q=(NSE+OR+BSE)+(SEBI+OR+USFDA+OR+penalty+OR+%22tax+demand%22+OR+downgrade+OR+loss+OR+resigns+OR+notice)+when:3d&hl=en-IN&gl=IN&ceid=IN:en',
  'https://news.google.com/rss/search?q=(India+stock+OR+shares)+(upgrade+OR+downgrade+OR+earnings+OR+results+OR+acquisition+OR+merger)+when:2d&hl=en-IN&gl=IN&ceid=IN:en',
  'https://economictimes.indiatimes.com/markets/stocks/news/rssfeeds/2146842.cms',
];

function parseRssXml(xml: string, fallbackSource: string): RawRssItem[] {
  const items: RawRssItem[] = [];
  const matches = xml.matchAll(/<item>([\s\S]*?)<\/item>/g);
  for (const m of matches) {
    const block = m[1];
    const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/) ?? [])[1] ?? '';
    const rawLink = (block.match(/<link>([\s\S]*?)<\/link>/) ?? [])[1] ?? '';
    const rawPub = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) ?? [])[1] ?? '';
    const rawSource = (block.match(/<source[^>]*>([\s\S]*?)<\/source>/) ?? [])[1] ?? '';
    const rawDesc = (block.match(/<description>([\s\S]*?)<\/description>/) ?? [])[1] ?? '';

    let title = decodeHtmlEntities(rawTitle);
    let sourceName = decodeHtmlEntities(rawSource) || fallbackSource;
    const link = sanitizeSafeUrl(decodeHtmlEntities(rawLink));
    if (!title || !link) continue;

    // Google News appends " - Publisher Name" at the end of title
    const dashIdx = title.lastIndexOf(' - ');
    if (dashIdx > 20 && !rawSource) {
      sourceName = title.slice(dashIdx + 3).trim();
      title = title.slice(0, dashIdx).trim();
    } else if (dashIdx > 20 && sourceName && title.endsWith(` - ${sourceName}`)) {
      title = title.slice(0, dashIdx).trim();
    }

    const decodedDesc = decodeHtmlEntities(decodeHtmlEntities(rawDesc))
      .replace(/<[^>]*>/g, ' ')
      .replace(/<[^>]*$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const cleanDesc =
      decodedDesc &&
      decodedDesc.toLowerCase() !== title.toLowerCase() &&
      decodedDesc.toLowerCase() !== sourceName.toLowerCase() &&
      !decodedDesc.startsWith(`${title.slice(0, 28)}`)
        ? decodedDesc.slice(0, 320)
        : '';
    const description = cleanDesc.replace(new RegExp(`\\s*${sourceName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i'), '').trim();
    items.push({ title, link, pubDate: rawPub.trim(), sourceName, description });
  }
  return items;
}

const NOISE_PATTERNS = [
  /share price today/i,
  /stock market highlights/i,
  /do you own any/i,
  /flashing (rsi|white marubozu|macd|bollinger)/i,
  /multibaggers? that gave/i,
  /stocks to buy (in|for) 202[67]/i,
  /sensex ends|nifty above|nifty below|markets live/i,
  /why did .* bonds/i,
  /closing bell|opening bell|morning call/i,
  /trading view|scanx\.trade/i,
];

const IGNORE_TICKERS = new Set([
  'NSE', 'BSE', 'NIFTY', 'SENSEX', 'BANKNIFTY', 'INDIA', 'BANK', 'LIMITED', 'LTD',
  'CORP', 'POWER', 'GROUP', 'GREEN', 'GLOBAL', 'TECH', 'SOLAR', 'AUTO', 'METAL',
  'OIL', 'GAS', 'GOLD', 'STAR', 'FIRST', 'BEST', 'NEW', 'ONE', 'ALL', 'TOP', 'IT',
  'AI', 'EV', 'IPO', 'FNO', 'FO', 'US', 'UK', 'UAE', 'PSU', 'CEO', 'CFO', 'MD',
  'RBI', 'SEBI', 'GST', 'USFDA', 'EBITDA', 'PAT', 'EPS', 'Q1', 'Q2', 'Q3', 'Q4',
  'FY25', 'FY26', 'FY27', 'PCBA', 'MW', 'GW', 'EPC', 'INR', 'USD', 'CR', 'CRS',
]);

// High-recognition company name aliases -> canonical NSE symbol
const NAME_ALIASES: Array<[RegExp, string, string]> = [
  [/\bhindustan aeronautics\b|\bHAL\b/i, 'HAL', 'Defence & Aerospace'],
  [/\bbharat heavy electricals\b|\bBHEL\b/i, 'BHEL', 'Capital Goods'],
  [/\bbharat electronics\b|\bBEL\b/i, 'BEL', 'Defence & Aerospace'],
  [/\blarsen\s*&\s*toubro\b|\bL&T\b/i, 'LT', 'Infrastructure'],
  [/\btata consultancy\b|\bTCS\b/i, 'TCS', 'IT Services'],
  [/\binfosys\b|\bINFY\b/i, 'INFY', 'IT Services'],
  [/\breliance industries\b|\bReliance\b/i, 'RELIANCE', 'Energy & Telecom'],
  [/\bhdfc bank\b|\bHDFCBANK\b/i, 'HDFCBANK', 'Banking'],
  [/\bicici bank\b|\bICICIBANK\b/i, 'ICICIBANK', 'Banking'],
  [/\bstate bank of india\b|\bSBI\b/i, 'SBIN', 'Banking'],
  [/\baxis bank\b/i, 'AXISBANK', 'Banking'],
  [/\bkotak mahindra\b|\bKotak Bank\b/i, 'KOTAKBANK', 'Banking'],
  [/\bsun pharma\b|\bSUNPHARMA\b/i, 'SUNPHARMA', 'Pharma'],
  [/\bdr\.?\s*reddy/i, 'DRREDDY', 'Pharma'],
  [/\bcipla\b/i, 'CIPLA', 'Pharma'],
  [/\blupin\b/i, 'LUPIN', 'Pharma'],
  [/\binterglobe aviation\b|\bIndiGo\b/i, 'INDIGO', 'Aviation'],
  [/\bntpc\b/i, 'NTPC', 'Power'],
  [/\bpower grid\b|\bPOWERGRID\b/i, 'POWERGRID', 'Power'],
  [/\btata power\b/i, 'TATAPOWER', 'Power'],
  [/\badani ports\b/i, 'ADANIPORTS', 'Ports & Logistics'],
  [/\badani power\b/i, 'ADANIPOWER', 'Power'],
  [/\badani green\b/i, 'ADANIGREEN', 'Renewables'],
  [/\badani enterprises\b/i, 'ADANIENT', 'Diversified'],
  [/\bmaruti suzuki\b|\bMaruti\b/i, 'MARUTI', 'Auto'],
  [/\bmahindra\s*&\s*mahindra\b|\bM&M\b/i, 'M&M', 'Auto'],
  [/\bbajaj finance\b/i, 'BAJFINANCE', 'NBFC'],
  [/\bbajaj auto\b/i, 'BAJAJ-AUTO', 'Auto'],
  [/\bwipro\b/i, 'WIPRO', 'IT Services'],
  [/\bhcl tech/i, 'HCLTECH', 'IT Services'],
  [/\btech mahindra\b/i, 'TECHM', 'IT Services'],
  [/\btata steel\b/i, 'TATASTEEL', 'Metals'],
  [/\bjsw steel\b/i, 'JSWSTEEL', 'Metals'],
  [/\bhindalco\b/i, 'HINDALCO', 'Metals'],
  [/\bultratech\b/i, 'ULTRACEMCO', 'Cement'],
  [/\basian paints\b/i, 'ASIANPAINT', 'Paints'],
  [/\bhindustan unilever\b|\bHUL\b/i, 'HINDUNILVR', 'FMCG'],
  [/\bITC\b/, 'ITC', 'FMCG'],
  [/\bbharti airtel\b|\bAirtel\b/i, 'BHARTIARTL', 'Telecom'],
  [/\bsuzlon\b/i, 'SUZLON', 'Renewables'],
  [/\bmazagon dock\b/i, 'MAZDOCK', 'Defence & Aerospace'],
  [/\birctc\b/i, 'IRCTC', 'Railways'],
  [/\bireda\b/i, 'IREDA', 'Renewables'],
  [/\brvnl\b/i, 'RVNL', 'Railways'],
  [/\birfc\b/i, 'IRFC', 'Railways'],
  [/\bpfc\b/i, 'PFC', 'Power Finance'],
  [/\bhfcl\b/i, 'HFCL', 'Telecom'],
  [/\bpaytm\b/i, 'PAYTM', 'Fintech'],
  [/\bnykaa\b/i, 'NYKAA', 'Consumer Tech'],
  [/\bangel one\b/i, 'ANGELONE', 'Capital Markets'],
  [/\bbse\s+(?:ltd|limited|shares|stock)\b|\bBSE\b(?=\s+(?:vs|stock|shares))/i, 'BSE', 'Capital Markets'],
  [/\bmotilal oswal\b/i, 'MOTILALOFS', 'Capital Markets'],
  [/\bvedanta\b/i, 'VEDL', 'Metals'],
  [/\bcoal india\b/i, 'COALINDIA', 'Mining'],
  [/\bongc\b/i, 'ONGC', 'Oil & Gas'],
  [/\bbpcl\b/i, 'BPCL', 'Oil & Gas'],
  [/\bpetronet\b/i, 'PETRONET', 'Oil & Gas'],
  [/\bsterlite tech/i, 'STLTECH', 'Telecom'],
  [/\baurobindo pharma\b/i, 'AUROPHARMA', 'Pharma'],
  [/\bzydus\b/i, 'ZYDUSLIFE', 'Pharma'],
  [/\bdivi'?s lab/i, 'DIVISLAB', 'Pharma'],
  [/\bglenmark\b/i, 'GLENMARK', 'Pharma'],
  [/\bgodrej consumer\b/i, 'GODREJCP', 'FMCG'],
  [/\btitan\s+(?:company|ltd|limited|shares|stock|jewel|watch|tanishq|q[1-4])\b/i, 'TITAN', 'Consumer'],
  [/\btrent\b/i, 'TRENT', 'Retail'],
  [/\bdmart\b|\bavenue supermarts\b/i, 'DMART', 'Retail'],
  [/\binfo edge\b/i, 'NAUKRI', 'Internet'],
  [/\bpersistent\b/i, 'PERSISTENT', 'IT Services'],
  [/\bcoforge\b/i, 'COFORGE', 'IT Services'],
  [/\bdixon\b/i, 'DIXON', 'Electronics'],
  [/\bcg power\b/i, 'CGPOWER', 'Capital Goods'],
  [/\bsiemens\b/i, 'SIEMENS', 'Capital Goods'],
  [/\babb india\b/i, 'ABB', 'Capital Goods'],
  [/\bcummins\b/i, 'CUMMINSIND', 'Capital Goods'],
  [/\bjio financial\b/i, 'JIOFIN', 'NBFC'],
  [/\bcupid\b/i, 'CUPID', 'Healthcare'],
];

const POSITIVE_RE =
  /\b(order win|order worth|secures|bags|wins|awarded|contract win|raises|upgrade[sd]?|outperform|buy rating|record profit|profit jumps|revenue surges|approves|approval|usfda nod|clearance|buyback|bonus issue|dividend|join nse f&o|f&o segment|acquires|stake hike|boost|expansion|launches)\b/i;
const NEGATIVE_RE =
  /\b(penalty|penalis|fine[sd]?|sebi order|sebi notice|sebi bans?|show cause|tax demand|gst demand|usfda warning|form 483|import alert|observation|downgrade[sd]?|underperform|sell rating|net loss|loss widens|profit drops|profit falls|slumps|plunges|fraud|default|insolvency|resigns|steps down|recall|suspend[sd]?|probe|raid|crackdown|warning letter|bearish)\b/i;

function classifyPolarity(title: string): { direction: ImpactDirection; category: string } {
  const isRoutineGovernance =
    /\b(reconstitut(es?|ion)\s+board|board\s+reconstitution|reschedules?\s+board|trading\s+window|record\s+date\s+for\s+agm|intimation\s+of\s+investor)\b/i.test(title);
  const isRegulatoryRelief =
    /\b(dropped|quashed|dismissed|withdrawn|waived|closed|relief|sets?\s+aside|favourable\s+order|no\s+penalty)\b/i.test(title);
  const pos = POSITIVE_RE.test(title);
  const neg = NEGATIVE_RE.test(title);
  let category = 'Corporate Disclosure';
  if (/order|contract|tender|award/i.test(title)) category = 'Order Win';
  else if (/sebi|usfda|tax|gst|penalty|fine|notice|form 483|regulatory|probe/i.test(title)) category = 'Regulatory';
  else if (/upgrade|downgrade|target price|raises earnings|rating/i.test(title)) category = 'Broker Action';
  else if (/earning|result|profit|revenue|loss/i.test(title)) category = 'Earnings';
  else if (/acqui|merger|stake|deal/i.test(title)) category = 'M&A';
  else if (/dividend|buyback|bonus|split|f&o/i.test(title)) category = 'Corporate Action';

  if (isRoutineGovernance && !neg) return { direction: 'Neutral', category };
  if (isRegulatoryRelief && category === 'Regulatory' && !/\b(penalty imposed|fine imposed|confirms demand)\b/i.test(title)) {
    return { direction: 'Positive', category };
  }
  if (pos && !neg) return { direction: 'Positive', category };
  if (neg && !pos) return { direction: 'Negative', category };
  if (pos && neg) return { direction: 'Mixed', category };
  return { direction: 'Neutral', category };
}

function matchStockInHeadline(
  title: string,
  byKey: Map<string, ScreenerStock> | undefined
): { symbol: string; companyName: string; sector: string; bseCode: string; marketCapCr: number } | null {
  // 1) Explicit NSE:SYMBOL or BSE:SYMBOL tag
  const explicitMatch = title.match(/\b(?:NSE|BSE):([A-Z0-9&-]{2,15})\b/);
  if (explicitMatch && !IGNORE_TICKERS.has(explicitMatch[1])) {
    const sym = explicitMatch[1];
    const meta = byKey?.get(sym);
    if (meta) {
      return {
        symbol: meta.symbol,
        companyName: meta.name,
        sector: meta.segment === 'SME' ? 'SME' : 'Indian Equities',
        bseCode: meta.bseCode || '—',
        marketCapCr: 0,
      };
    }
  }

  // 2) Curated high-precision alias list
  for (const [re, sym, sector] of NAME_ALIASES) {
    if (re.test(title)) {
      const meta = byKey?.get(sym);
      return {
        symbol: meta?.symbol ?? sym,
        companyName: meta?.name ?? sym,
        sector,
        bseCode: meta?.bseCode || '—',
        marketCapCr: 0,
      };
    }
  }

  // 3) Match uppercase ticker token against official NSE/BSE screener cache (liquid symbols only)
  if (byKey) {
    const tokens = title.match(/\b[A-Z]{3,12}\b/g) ?? [];
    for (const tok of tokens) {
      if (IGNORE_TICKERS.has(tok)) continue;
      const meta = byKey.get(tok);
      if (meta && meta.turnoverCr >= 2) {
        return {
          symbol: meta.symbol,
          companyName: meta.name,
          sector: 'Indian Equities',
          bseCode: meta.bseCode || '—',
          marketCapCr: 0,
        };
      }
    }
  }

  return null;
}

function buildEventFromRss(
  item: RawRssItem,
  match: { symbol: string; companyName: string; sector: string; bseCode: string; marketCapCr: number },
  idx: number,
  nowIso: string
): NewsIntelligenceEvent {
  const { direction, category } = classifyPolarity(item.title);
  const parsedDate = Date.parse(item.pubDate);
  const publishedAt = Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString() : nowIso;

  const isTier1 = /nseindia|bseindia|sebi\.gov|rbi\.org|pib\.gov/i.test(item.link);
  const isTier2 = /economictimes|business-standard|livemint|moneycontrol|cnbctv18|reuters|ndtvprofit|kotakneo|financialexpress|thehindubusinessline/i.test(
    `${item.link} ${item.sourceName}`
  );
  const verificationStatus: VerificationStatus = isTier1
    ? 'Officially confirmed'
    : isTier2
      ? 'Independently verified'
      : 'Partially verified';

  const baseScore = verificationStatus === 'Officially confirmed' ? 62 : isTier2 ? 52 : 38;
  const impactScore =
    direction === 'Positive' ? baseScore : direction === 'Negative' ? -baseScore : 0;

  let expectedPctLow: number | null = null;
  let expectedPctHigh: number | null = null;
  if (direction === 'Positive') {
    expectedPctLow = 1.0;
    expectedPctHigh = isTier1 ? 4.5 : 3.0;
  } else if (direction === 'Negative') {
    expectedPctLow = isTier1 ? -4.5 : -3.0;
    expectedPctHigh = -1.0;
  }
  const severityWin = resolveEventSeverityWindow(expectedPctLow, expectedPctHigh);
  const horizon: ForecastHorizon = severityWin.horizon;

  const src: SourceReference = {
    id: `rss-src-${match.symbol}-${idx}`,
    name: item.sourceName,
    tier: isTier1 ? 1 : isTier2 ? 2 : 3,
    title: item.title,
    publishedAt,
    documentDate: publishedAt.slice(0, 10),
    url: item.link,
    verifiedClaim: item.description || item.title,
    lastCheckedAt: nowIso,
    isOfficialConfirmation: isTier1,
  };

  return {
    id: `live-${match.symbol.toLowerCase()}-${publishedAt.slice(0, 10)}-${idx}`,
    publishedAt,
    firstDisclosureAt: publishedAt,
    lastUpdatedAt: nowIso,
    symbol: match.symbol,
    bseCode: match.bseCode,
    companyName: match.companyName,
    sector: match.sector,
    industry: category,
    marketCapCategory: 'Large Cap',
    marketCapCr: match.marketCapCr,
    currentPrice: 0,
    dayChangePct: 0,
    quoteSource: 'none',
    week52High: 0,
    week52Low: 0,
    headline: item.title,
    summary: item.description || item.title,
    category,
    verificationStatus,
    requiresOfficialApproval: false,
    hasOfficialConfirmation: isTier1,
    hasUnresolvedContradiction: false,
    dataStale: false,
    missingVerificationItems: [],
    impactDirection: direction,
    rawNewsDirection: direction,
    priceConfirmation: 'UNAVAILABLE',
    confirmationNote: 'Awaiting live/EOD exchange quote to verify price reaction.',
    isLiveCatalyst: true,
    dataAvailabilityNote:
      'Live financial news feed matched to official NSE/BSE symbol cache. Exchange CMP, OHLCV chart, and technical indicators load live; conflicting news-vs-price reactions are automatically flagged.',
    impactScore,
    volatilityAdjustedSeverity: isTier1 ? 'Elevated' : 'Normal',
    expectedPctLow,
    expectedPctHigh,
    expectedPriceLow: null,
    expectedPriceHigh: null,
    realizedPctSinceAnnouncement: 0,
    remainingEstimatedPctLow: expectedPctLow,
    remainingEstimatedPctHigh: expectedPctHigh,
    forecastStartPrice: 0,
    expectedImpactDateStart: direction === 'Neutral' ? null : publishedAt,
    expectedImpactDateEnd: null,
    peakImpactWindow: direction === 'Neutral' ? null : horizon,
    nextCatalystDate: 'Next exchange filing / quarterly update',
    forecastReviewDate: nowIso,
    horizon,
    upProbability: null,
    downProbability: null,
    neutralProbability: null,
    confidence: isTier1 ? 'High' : isTier2 ? 'Moderate' : 'Low',
    technicalOutlook: 'Neutral',
    fundamentalOutlook: 'Stable',
    pricedInStatus: direction === 'Neutral' ? 'Insufficient evidence' : 'Partially anticipated',
    pricedInExplanation:
      'Checked dynamically against live exchange price action. Headlines whose sentiment disagrees with today’s price move are flagged as Priced-In / Conflict.',
    causeEffectChain: [
      `${item.sourceName}: ${item.title}`,
      `Classified raw news direction as ${direction} (${category}).`,
      'Live price-confirmation gate verifies whether the stock actually moves with or against this news.',
    ],
    financialImpactNotes: [],
    businessModel: `${match.companyName} (${match.sector}) — NSE/BSE listed Indian equity.`,
    valuationLabel: 'Fairly valued',
    valuationMethodology: 'Live valuation multiples are not auto-estimated for breaking headlines.',
    ratios: {
      pe: 0,
      forwardPe: null,
      pb: 0,
      evEbitda: 0,
      roe: 0,
      roce: 0,
      debtToEquity: 0,
      interestCoverage: 0,
      currentRatio: 0,
      dividendYield: 0,
    },
    annualFinancials: [],
    quarterlyFinancials: [],
    shareholding: {
      promoter: 0,
      promoterPledge: 0,
      fii: 0,
      dii: 0,
      mutualFunds: 0,
      public: 0,
      fiiChangeQoQ: 0,
      diiChangeQoQ: 0,
    },
    peers: [],
    technicals: {
      ema9: 0,
      ema20: 0,
      ema50: 0,
      ema200: 0,
      sma20: 0,
      sma50: 0,
      sma200: 0,
      rsi14: 50,
      macd: 0,
      macdSignal: 0,
      adx14: 0,
      supertrend: 'Bullish',
      atr14: 0,
      bollingerUpper: 0,
      bollingerLower: 0,
      vwap: 0,
      deliveryPct: 0,
      relativeVolume: 1,
      immediateSupport: 0,
      majorSupport: 0,
      immediateResistance: 0,
      majorResistance: 0,
      pcr: 1,
      oiBuildup: 'Neutral',
      impliedVolatilityPct: 0,
      classification: 'Neutral',
      summary: 'Live Yahoo Finance technical indicators load automatically when you open this stock.',
    },
    priceHistory: [],
    historicalAnalogs: [],
    historicalStats: null,
    scenarios: null,
    invalidationConditions: [
      'Stock closes opposite to the headline sentiment.',
      'Company files a clarification or retraction on NSE/BSE.',
    ],
    risks: [
      { category: 'Market', detail: 'Headline may already be priced in prior to publication.' },
    ],
    alternativeExplanations: [
      'Broader index or sector rotation may temporarily override company-specific news.',
    ],
    relatedEntities: [
      {
        symbol: match.symbol,
        name: match.companyName,
        relationship: 'Directly affected',
        confirmed: isTier1,
        expectedDirection: direction,
        rationale: `Matched from live news report (${item.sourceName}).`,
      },
    ],
    evidenceScores: {
      sourceReliability: isTier1 ? 92 : isTier2 ? 78 : 60,
      verificationQuality: isTier1 ? 90 : isTier2 ? 74 : 56,
      financialDataCompleteness: 45,
      fundamentalStrength: 50,
      technicalStrength: 50,
      historicalAdequacy: 30,
      modelReliability: 62,
      forecastUncertainty: isTier1 ? 42 : 55,
    },
    sources: [src],
    verificationTimeline: [
      { time: publishedAt, event: item.title, status: verificationStatus },
      { time: nowIso, event: `Ingested from live ${item.sourceName} feed`, status: 'Cited' },
    ],
    predictionHistory: [],
  };
}

async function discoverLiveCatalysts(): Promise<CachedLiveCatalysts> {
  const serverless = isServerlessRuntime();
  const screenerCapMs = serverless ? 2200 : 8000;
  const rssTimeoutMs = serverless ? 4500 : 9000;

  const [screenerCache, universe, ...feedTexts] = await Promise.all([
    Promise.race([
      getScreenerCache(false).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), screenerCapMs)),
    ]),
    getTop1000Universe(false),
    ...RSS_FEEDS.map(async (url) => {
      try {
        const resp = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (StockIntelAI Live Catalyst Feed)' },
          signal: AbortSignal.timeout(rssTimeoutMs),
        });
        if (!resp.ok) return { url, xml: '' };
        return { url, xml: await resp.text() };
      } catch {
        return { url, xml: '' };
      }
    }),
  ]);

  const byKey = screenerCache?.byKey;
  const nowIso = new Date().toISOString();
  const rawItems: RawRssItem[] = [];
  for (const f of feedTexts) {
    if (!f.xml) continue;
    const fallback = f.url.includes('economictimes') ? 'The Economic Times' : 'Financial News';
    rawItems.push(...parseRssXml(f.xml, fallback));
  }

  // Deduplicate by symbol (keep strongest/newest directional item per symbol first)
  const seenHeadlines = new Set<string>();
  const bySymbol = new Map<string, NewsIntelligenceEvent>();
  const citations: Array<{ url: string; title?: string }> = [];

  let idx = 0;
  for (const item of rawItems) {
    if (NOISE_PATTERNS.some((re) => re.test(item.title))) continue;
    const hKey = item.title.toLowerCase().slice(0, 52);
    if (seenHeadlines.has(hKey)) continue;
    seenHeadlines.add(hKey);

    const match = matchStockInHeadline(item.title, byKey);
    if (!match) continue;
    // STRICT: hard-exclude any stock outside the Top 1000 Nifty / NSE universe
    if (!isSymbolInTop1000(match.symbol, universe)) continue;

    const ev = buildEventFromRss(item, match, idx++, nowIso);
    const prev = bySymbol.get(match.symbol);
    // Prefer directional (Positive/Negative) over Neutral, and newer over older
    const evRank = ev.rawNewsDirection === 'Positive' || ev.rawNewsDirection === 'Negative' ? 2 : 1;
    const prevRank =
      prev && (prev.rawNewsDirection === 'Positive' || prev.rawNewsDirection === 'Negative') ? 2 : 0;
    if (!prev || evRank > prevRank || (evRank === prevRank && Date.parse(ev.publishedAt) > Date.parse(prev.publishedAt))) {
      bySymbol.set(match.symbol, ev);
    }
    if (citations.length < 25) {
      citations.push({ url: item.link, title: item.sourceName });
    }
  }

  const events = Array.from(bySymbol.values())
    .sort((a, b) => {
      const aDir = a.rawNewsDirection === 'Positive' || a.rawNewsDirection === 'Negative' ? 1 : 0;
      const bDir = b.rawNewsDirection === 'Positive' || b.rawNewsDirection === 'Negative' ? 1 : 0;
      if (bDir !== aDir) return bDir - aDir;
      return Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
    })
    .slice(0, 18);

  const alignedEvents = await applyServerDirectionAlignment(events);

  const payload: CachedLiveCatalysts = {
    updatedAt: nowIso,
    events: alignedEvents,
    sources: citations,
    feedSource: 'live-rss',
  };
  if (alignedEvents.length > 0) {
    memoryCache = payload;
    writeDiskCache(payload);
  }
  return payload;
}

async function applyServerDirectionAlignment(
  rawEvents: NewsIntelligenceEvent[]
): Promise<NewsIntelligenceEvent[]> {
  if (rawEvents.length === 0) return [];
  const qtMap = await resolveQuotesAndTrends(
    rawEvents.map((e) => e.symbol),
    { preferLiveQuote: true }
  );

  const aligned = rawEvents.map((ev) => {
    const sym = ev.symbol.toUpperCase();
    const rawDir: ImpactDirection = ev.rawNewsDirection ?? ev.impactDirection;
    const qt = qtMap.get(sym);
    const hasQuote = Boolean(qt && qt.hasQuote && qt.price > 0);
    const check = evaluatePriceTrendAlignment({
      rawDirection: rawDir,
      dayChangePct: hasQuote ? qt!.dayChangePct : 0,
      hasQuote,
      trendState: qt?.trend.trendState ?? 'Unavailable',
      trendSlope5dPct: qt?.trend.slope5dPct ?? null,
      thresholdPct: 0.25,
    });

    const isTier1 = ev.verificationStatus === 'Officially confirmed';
    const band = alignExpectedPctBand(check.effectiveDirection, 1.0, isTier1 ? 4.5 : 3.0);
    const severityWin = resolveEventSeverityWindow(band.low, band.high);
    const price = hasQuote ? qt!.price : 0;
    const expectedPriceLow =
      price > 0 && band.low !== null ? Math.round(price * (1 + band.low / 100) * 100) / 100 : null;
    const expectedPriceHigh =
      price > 0 && band.high !== null ? Math.round(price * (1 + band.high / 100) * 100) / 100 : null;
    const baseScore = isTier1 ? 62 : ev.verificationStatus === 'Independently verified' ? 52 : 38;
    const impactScore =
      check.effectiveDirection === 'Positive'
        ? baseScore
        : check.effectiveDirection === 'Negative'
          ? -baseScore
          : 0;

    return {
      ...ev,
      currentPrice: price,
      dayChangePct: hasQuote ? qt!.dayChangePct : 0,
      quoteSource: hasQuote ? qt!.quoteSource : 'none',
      quoteProvider: hasQuote ? qt!.quoteProvider : undefined,
      quoteDate: hasQuote ? qt!.tradeDate : undefined,
      quoteExchange: hasQuote ? qt!.quoteExchange : undefined,
      quotePrevClose: hasQuote ? qt!.prevClose : undefined,
      quoteOpen: hasQuote ? qt!.open : undefined,
      quoteHigh: hasQuote ? qt!.high : undefined,
      quoteLow: hasQuote ? qt!.low : undefined,
      rawNewsDirection: rawDir,
      impactDirection: check.effectiveDirection,
      impactScore,
      expectedPctLow: band.low,
      expectedPctHigh: band.high,
      expectedPriceLow,
      expectedPriceHigh,
      horizon: severityWin.horizon,
      peakImpactWindow: check.effectiveDirection === 'Neutral' ? null : severityWin.horizon,
      priceConfirmation: check.priceConfirmation,
      alignmentStatus: check.alignmentStatus,
      directionOverridden: check.directionOverridden,
      trendState: qt?.trend.trendState ?? 'Unavailable',
      trendSlope5dPct: qt?.trend.slope5dPct ?? null,
      trendEma20: qt?.trend.ema20 ?? null,
      confirmationNote: check.confirmationNote,
      pricedInStatus: check.pricedInOverride ?? ev.pricedInStatus,
      pricedInExplanation: check.confirmationNote,
      technicalOutlook:
        qt?.trend.trendState === 'Uptrend'
          ? 'Bullish'
          : qt?.trend.trendState === 'Downtrend'
            ? 'Bearish'
            : 'Neutral',
      deepVerification: getCachedDeepVerification(ev),
    } as NewsIntelligenceEvent;
  });

  // Trigger bounded background 3-layer verification for confirmed Top 1,000 picks
  scheduleAutoDeepVerification(aligned);

  // Sort strictly confirmed & aligned directional catalysts first, then newest
  return aligned.sort((a, b) => {
    const aConf = a.priceConfirmation === 'CONFIRMED' ? 2 : a.priceConfirmation === 'CONFLICT' ? 1 : 0;
    const bConf = b.priceConfirmation === 'CONFIRMED' ? 2 : b.priceConfirmation === 'CONFLICT' ? 1 : 0;
    if (bConf !== aConf) return bConf - aConf;
    return Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
  });
}

export const newsRouter = express.Router();

newsRouter.get('/live-catalysts', async (req: Request, res: Response) => {
  const forceRefresh = req.query.refresh === '1';
  const universe = await getTop1000Universe(false).catch(() => null);
  const filterToTop1000 = (list: NewsIntelligenceEvent[]) =>
    universe ? list.filter((e) => isSymbolInTop1000(e.symbol, universe)) : list;

  if (!forceRefresh) {
    if (isFresh(memoryCache)) {
      const aligned = await applyServerDirectionAlignment(filterToTop1000(memoryCache!.events));
      res.json({
        ...memoryCache,
        events: aligned,
        cached: true,
        universeLimit: universe?.totalCount ?? 1000,
      });
      return;
    }
    const disk = readDiskCache();
    if (isFresh(disk)) {
      const aligned = await applyServerDirectionAlignment(filterToTop1000(disk!.events));
      memoryCache = { ...disk!, events: aligned };
      res.json({
        ...memoryCache,
        events: aligned,
        cached: true,
        universeLimit: universe?.totalCount ?? 1000,
      });
      return;
    }
  }

  try {
    if (!inflightFetch) {
      inflightFetch = discoverLiveCatalysts().finally(() => {
        inflightFetch = null;
      });
    }
    const result = await inflightFetch;
    const filteredEvents = filterToTop1000(result.events);
    if (filteredEvents.length === 0) {
      const stale = memoryCache ?? readDiskCache();
      if (stale && stale.events.length > 0) {
        const aligned = await applyServerDirectionAlignment(filterToTop1000(stale.events));
        res.json({
          ...stale,
          events: aligned,
          cached: true,
          stale: true,
          universeLimit: universe?.totalCount ?? 1000,
        });
        return;
      }
    }
    res.json({
      ...result,
      events: filteredEvents,
      cached: false,
      universeLimit: universe?.totalCount ?? 1000,
    });
  } catch (err) {
    const stale = memoryCache ?? readDiskCache();
    if (stale && stale.events.length > 0) {
      const aligned = await applyServerDirectionAlignment(filterToTop1000(stale.events));
      res.json({
        ...stale,
        events: aligned,
        cached: true,
        stale: true,
        error: err instanceof Error ? err.message : 'Live refresh failed.',
      });
      return;
    }
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch live corporate catalysts.',
      events: [],
      sources: [],
    });
  }
});

// ---------------------------------------------------------------------------
// Immutable Catalyst Prediction History Ledger & Intraday Outcome Verifier
// ---------------------------------------------------------------------------

interface StoredHistoryLedger {
  updatedAt: string;
  records: CatalystHistoryRecord[];
}

function readHistoryLedger(): StoredHistoryLedger {
  try {
    const readable = resolveReadableCacheFile('news', 'catalyst-history.json');
    if (!fs.existsSync(readable)) {
      return { updatedAt: new Date().toISOString(), records: [] };
    }
    const raw = JSON.parse(fs.readFileSync(readable, 'utf8')) as Partial<StoredHistoryLedger>;
    const records = Array.isArray(raw.records) ? raw.records : [];
    return {
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
      records,
    };
  } catch {
    return { updatedAt: new Date().toISOString(), records: [] };
  }
}

function writeHistoryLedger(records: CatalystHistoryRecord[]): StoredHistoryLedger {
  const sorted = [...records]
    .sort((a, b) => compareCatalystByIssuedAt(a, b, 'desc'))
    .slice(0, MAX_HISTORY_RECORDS);
  const payload: StoredHistoryLedger = {
    updatedAt: new Date().toISOString(),
    records: sorted,
  };
  try {
    fs.mkdirSync(NEWS_CACHE_DIR, { recursive: true });
    fs.writeFileSync(HISTORY_LEDGER_FILE, JSON.stringify(payload), 'utf8');
  } catch {
    // Non-fatal on read-only filesystems
  }
  return payload;
}

function parseYahooDailyBars(payload: unknown): OhlcDailyBar[] {
  const p = payload as {
    chart?: {
      result?: Array<{
        timestamp?: number[];
        indicators?: {
          quote?: Array<{
            open?: Array<number | null>;
            high?: Array<number | null>;
            low?: Array<number | null>;
            close?: Array<number | null>;
          }>;
        };
      }>;
    };
  };
  const res = p?.chart?.result?.[0];
  const timestamps = res?.timestamp;
  const quote = res?.indicators?.quote?.[0];
  if (!Array.isArray(timestamps) || !quote) return [];

  const byDate = new Map<string, OhlcDailyBar>();
  for (let i = 0; i < timestamps.length; i += 1) {
    const ts = timestamps[i];
    const open = quote.open?.[i];
    const high = quote.high?.[i];
    const low = quote.low?.[i];
    const close = quote.close?.[i];
    if (
      typeof ts !== 'number' ||
      typeof open !== 'number' ||
      typeof high !== 'number' ||
      typeof low !== 'number' ||
      typeof close !== 'number'
    ) {
      continue;
    }
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(ts * 1000));
    const y = parts.find((x) => x.type === 'year')?.value ?? '1970';
    const m = parts.find((x) => x.type === 'month')?.value ?? '01';
    const d = parts.find((x) => x.type === 'day')?.value ?? '01';
    const dateKey = `${y}-${m}-${d}`;
    byDate.set(dateKey, { date: dateKey, open, high, low, close });
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchDailyOhlcForSymbol(symbol: string): Promise<OhlcDailyBar[]> {
  const safeSym = symbol.toUpperCase().replace(/[^A-Z0-9&.-]/g, '');
  if (!safeSym) return [];
  for (const suffix of ['.NS', '.BO']) {
    try {
      const raw = await fetchYahooChartRaw(`${safeSym}${suffix}`, '3mo', '1d');
      const bars = parseYahooDailyBars(raw);
      if (bars.length > 0) return bars;
    } catch {
      // Try next exchange suffix
    }
  }
  return [];
}

newsRouter.get('/history', async (_req: Request, res: Response) => {
  const [rawLedger, universe] = await Promise.all([
    Promise.resolve(readHistoryLedger()),
    getTop1000Universe(false).catch(() => null),
  ]);
  let upgradedCount = 0;
  const migrated = rawLedger.records.map((r) => {
    const resUp = upgradePendingRecordWindow(r);
    if (resUp.upgraded) upgradedCount += 1;
    return resUp.record;
  });
  const ledger = upgradedCount > 0 ? writeHistoryLedger(migrated) : rawLedger;
  const filtered = universe
    ? ledger.records.filter((r) => isSymbolInTop1000(r.symbol, universe))
    : ledger.records;
  res.json({
    updatedAt: ledger.updatedAt,
    upgradedCount,
    records: filtered,
    stats: computeCatalystHistoryStats(filtered),
    universeLimit: universe?.totalCount ?? 1000,
  });
});

newsRouter.post('/history/record', async (req: Request, res: Response) => {
  const body = req.body as { events?: unknown };
  if (!body || !Array.isArray(body.events)) {
    res.status(400).json({ error: 'Request body must include an events array.' });
    return;
  }

  const universe = await getTop1000Universe(false);
  const ledger = readHistoryLedger();
  const existingIds = new Set(ledger.records.map((r) => r.id));
  const nowIso = new Date().toISOString();
  const addedRecords: CatalystHistoryRecord[] = [];

  // Always re-verify incoming events against live server quote + trend before saving
  const rawObjects = body.events
    .slice(0, 60)
    .filter((ev): ev is NewsIntelligenceEvent => Boolean(ev && typeof ev === 'object' && 'symbol' in ev));
  const verifiedIncoming = await applyServerDirectionAlignment(rawObjects);

  for (const ev of verifiedIncoming) {
    // Severity-tiered 5..28 NSE trading sessions resolved automatically from expected move %
    const candidate = buildCatalystHistoryRecord(ev, nowIso);
    if (!candidate) continue;
    // STRICT: hard-exclude any stock outside the Top 1000 Nifty / NSE universe
    if (!isSymbolInTop1000(candidate.symbol, universe)) continue;
    // Immutable: never overwrite an already recorded prediction
    if (existingIds.has(candidate.id)) continue;
    existingIds.add(candidate.id);
    addedRecords.push(candidate);
  }

  let upgradedCount = 0;
  const cleanExisting = ledger.records
    .filter((r) => isSymbolInTop1000(r.symbol, universe))
    .map((r) => {
      const resUp = upgradePendingRecordWindow(r);
      if (resUp.upgraded) upgradedCount += 1;
      return resUp.record;
    });

  const saved =
    addedRecords.length > 0 || upgradedCount > 0 || cleanExisting.length !== ledger.records.length
      ? writeHistoryLedger([...addedRecords, ...cleanExisting])
      : ledger;

  res.json({
    added: addedRecords.length,
    upgradedCount,
    total: saved.records.length,
    updatedAt: saved.updatedAt,
    records: saved.records,
    stats: computeCatalystHistoryStats(saved.records),
  });
});

function sanitizeClientHistoryRecords(raw: unknown): CatalystHistoryRecord[] {
  if (!Array.isArray(raw)) return [];
  const valid: CatalystHistoryRecord[] = [];
  for (const item of raw.slice(0, 200)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Partial<CatalystHistoryRecord>;
    if (
      typeof r.id !== 'string' ||
      !r.id ||
      typeof r.symbol !== 'string' ||
      !r.symbol ||
      typeof r.issuedAt !== 'string' ||
      typeof r.entryPrice !== 'number' ||
      !Number.isFinite(r.entryPrice) ||
      r.entryPrice <= 0
    ) {
      continue;
    }
    if (r.direction !== 'Positive' && r.direction !== 'Negative') continue;
    valid.push(r as CatalystHistoryRecord);
  }
  return valid;
}

function shouldRecheckEvaluatedMiss(rec: CatalystHistoryRecord): boolean {
  if (rec.status !== 'Evaluated' || rec.outcome === 'Target Hit') return false;
  if (!rec.recordedAt || !rec.issuedDate) return false;
  // Re-evaluate records previously impacted when recordedAt IST date exceeded issuedDate
  const recordedIst = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(rec.recordedAt));
  return recordedIst > rec.issuedDate;
}

async function runHistoryVerificationPass(options?: {
  clientRecords?: CatalystHistoryRecord[];
  forceRecheck?: boolean;
}): Promise<{
  checked: number;
  newlyEvaluated: number;
  upgradedCount: number;
  updatedAt: string;
  records: CatalystHistoryRecord[];
  stats: ReturnType<typeof computeCatalystHistoryStats>;
}> {
  const universe = await getTop1000Universe(false);
  const rawLedger = readHistoryLedger();
  const baseRecords = mergeCatalystHistoryRecords(
    rawLedger.records,
    options?.clientRecords ?? []
  );

  let upgradedCount = 0;
  const normalizedRecords = baseRecords
    .filter((r) => isSymbolInTop1000(r.symbol, universe))
    .map((r) => {
      const resUp = upgradePendingRecordWindow(r);
      if (resUp.upgraded) upgradedCount += 1;
      return resUp.record;
    });

  const needsCheck = (rec: CatalystHistoryRecord) =>
    rec.status === 'Pending' ||
    (options?.forceRecheck && rec.outcome !== 'Target Hit') ||
    shouldRecheckEvaluatedMiss(rec);

  const allTargetSymbols = Array.from(
    new Set(normalizedRecords.filter(needsCheck).map((r) => r.symbol.toUpperCase()))
  );
  const symbolsToFetch = isServerlessRuntime()
    ? allTargetSymbols.slice(0, 24)
    : allTargetSymbols;

  const barsBySymbol = new Map<string, OhlcDailyBar[]>();
  const batchSize = 6;
  for (let i = 0; i < symbolsToFetch.length; i += batchSize) {
    const chunk = symbolsToFetch.slice(i, i + batchSize);
    const fetched = await Promise.all(
      chunk.map(async (sym) => [sym, await fetchDailyOhlcForSymbol(sym)] as const)
    );
    for (const [sym, bars] of fetched) {
      barsBySymbol.set(sym, bars);
    }
  }

  const nowIso = new Date().toISOString();
  let checked = 0;
  let newlyEvaluated = 0;

  const updatedRecords = normalizedRecords.map((rec) => {
    if (!needsCheck(rec)) return rec;
    checked += 1;
    const bars = barsBySymbol.get(rec.symbol.toUpperCase()) ?? [];
    if (bars.length === 0) return rec;
    const wasPending = rec.status !== 'Evaluated';
    const next = evaluateCatalystOutcome(rec, bars, nowIso, {
      forceRecheck: !wasPending,
    });
    if (
      (wasPending && next.status === 'Evaluated') ||
      (!wasPending && next.outcome === 'Target Hit' && rec.outcome !== 'Target Hit')
    ) {
      newlyEvaluated += 1;
    }
    return next;
  });

  const mergedChanged = updatedRecords.length !== rawLedger.records.length;
  const saved =
    checked > 0 || upgradedCount > 0 || mergedChanged
      ? writeHistoryLedger(updatedRecords)
      : rawLedger;

  return {
    checked,
    newlyEvaluated,
    upgradedCount,
    updatedAt: saved.updatedAt,
    records: saved.records,
    stats: computeCatalystHistoryStats(saved.records),
  };
}

let inflightVerify: Promise<Awaited<ReturnType<typeof runHistoryVerificationPass>>> | null = null;

newsRouter.post('/history/verify', async (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as { records?: unknown; forceRecheck?: boolean };
    const clientRecords = sanitizeClientHistoryRecords(body.records);
    const forceRecheck = Boolean(body.forceRecheck);

    if (clientRecords.length > 0 || forceRecheck) {
      const result = await runHistoryVerificationPass({ clientRecords, forceRecheck });
      res.json(result);
      return;
    }

    if (!inflightVerify) {
      inflightVerify = runHistoryVerificationPass().finally(() => {
        inflightVerify = null;
      });
    }

    const result = await inflightVerify;
    res.json(result);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to verify catalyst outcomes.',
    });
  }
});

// ---------------------------------------------------------------------------
// Extensive 3-Layer Verification Endpoint (RSS + Official NSE Filings + AI)
// ---------------------------------------------------------------------------
newsRouter.post('/deep-verify', async (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as {
      symbol?: string;
      bseCode?: string;
      companyName?: string;
      headline?: string;
      publishedAt?: string;
      force?: boolean;
      stage?: 'fast' | 'ai' | 'full';
      filings?: Array<Record<string, unknown>>;
      newsSources?: Array<Record<string, unknown>>;
      events?: Array<{
        symbol?: string;
        bseCode?: string;
        companyName?: string;
        headline?: string;
        publishedAt?: string;
      }>;
    };

    const rawStage = body.stage;
    const stage: 'fast' | 'ai' | 'full' =
      rawStage === 'fast' || rawStage === 'ai' ? rawStage : 'full';

    if (Array.isArray(body.events)) {
      const targets = body.events
        .filter((e) => e && typeof e.symbol === 'string' && typeof e.headline === 'string')
        .map((e) => ({
          symbol: String(e.symbol).toUpperCase().replace(/\.(NS|BO)$/, '').trim(),
          bseCode: typeof e.bseCode === 'string' ? e.bseCode.trim() : undefined,
          companyName: String(e.companyName || e.symbol),
          headline: String(e.headline),
          publishedAt: String(e.publishedAt || new Date().toISOString()),
        }))
        .filter((e) => /^[A-Z0-9&-]{1,24}$/.test(e.symbol))
        .slice(0, 6);

      const results = await Promise.all(
        targets.map((e) =>
          runDeepVerificationForPick(e, { force: Boolean(body.force), stage })
        )
      );
      res.json({ count: results.length, results });
      return;
    }

    const symbol = String(body.symbol ?? '').trim().toUpperCase().replace(/\.(NS|BO)$/, '');
    const headline = String(body.headline ?? '').trim();
    if (!symbol || !headline) {
      res.status(400).json({ error: 'Provide symbol and headline to run deep verification.' });
      return;
    }
    if (!/^[A-Z0-9&-]{1,24}$/.test(symbol)) {
      res.status(400).json({ error: 'Invalid stock symbol format.' });
      return;
    }

    const result = await runDeepVerificationForPick(
      {
        symbol,
        bseCode: typeof body.bseCode === 'string' ? body.bseCode.trim() : undefined,
        companyName: String(body.companyName || symbol),
        headline,
        publishedAt: String(body.publishedAt || new Date().toISOString()),
        filings: Array.isArray(body.filings)
          ? (body.filings.slice(0, 10) as unknown as Parameters<typeof runDeepVerificationForPick>[0]['filings'])
          : undefined,
        newsSources: Array.isArray(body.newsSources)
          ? (body.newsSources.slice(0, 12) as unknown as Parameters<typeof runDeepVerificationForPick>[0]['newsSources'])
          : undefined,
      },
      { force: Boolean(body.force), stage }
    );
    res.json({ result });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Deep source verification failed.',
    });
  }
});
