import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import {
  buildEquityTokenMap,
  formatRemainingDuration,
  isSessionActive,
  isSmartApiAuthError,
  mapRawIndicesToMarketIndices,
  maskSecret,
  normalizeSmartApiQuote,
  parseTotpInput,
  SMARTAPI_INDICES,
  SMARTAPI_SESSION_TTL_MS,
  type NormalizedSmartApiQuote,
  type ScripMasterEntry,
  type SmartApiRawQuote,
} from '../src/lib/smartApiEngine.ts';

import { formatExpiryDdMmmYyyy, type LiveOptionOverlayItem, type OptionType } from '../src/lib/optionChainEngine.ts';

// Strictly hardcoded Angel One official endpoints (prevents SSRF).
const ANGEL_BASE = 'https://apiconnect.angelone.in';
const ANGEL_LOGIN_URL = `${ANGEL_BASE}/rest/auth/angelbroking/user/v1/loginByPassword`;
const ANGEL_REFRESH_URL = `${ANGEL_BASE}/rest/auth/angelbroking/jwt/v1/generateTokens`;
const ANGEL_QUOTE_URL = `${ANGEL_BASE}/rest/secure/angelbroking/market/v1/quote/`;
const ANGEL_OPTION_GREEK_URL = `${ANGEL_BASE}/rest/secure/angelbroking/marketData/v1/optionGreek`;
const ANGEL_SCRIP_MASTER_URL =
  'https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const FIREBASE_CONFIG = (() => {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as {
      projectId: string;
      firestoreDatabaseId: string;
    };
  } catch {
    return { projectId: '', firestoreDatabaseId: '(default)' };
  }
})();

// Derive AES-256-GCM key from SMARTAPI_VAULT_SECRET or ephemeral per-process key.
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getVaultKey(): { key: Buffer; usingEphemeralKey: boolean } {
  const envSecret = process.env.SMARTAPI_VAULT_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return {
      key: crypto.scryptSync(envSecret, 'stockintel-angelone-vault-v1', 32),
      usingEphemeralKey: false,
    };
  }
  return {
    key: crypto.scryptSync(EPHEMERAL_FALLBACK_SECRET, 'stockintel-angelone-ephemeral', 32),
    usingEphemeralKey: true,
  };
}

function encryptEnvelope(payload: object): string {
  const { key } = getVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, ciphertext]).toString('base64');
}

function decryptEnvelope<T>(encoded: string): T | null {
  try {
    const raw = Buffer.from(encoded, 'base64');
    if (raw.length < 29) return null;
    const iv = raw.subarray(0, 12);
    const authTag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const { key } = getVaultKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(plaintext) as T;
  } catch {
    return null;
  }
}

interface StoredCreds {
  apiKey: string;
  clientCode: string;
  mpin: string;
}

interface StoredSession {
  jwtToken: string;
  refreshToken: string;
  feedToken: string;
}

interface VaultRecord {
  ownerId: string;
  broker: 'angelone';
  credsCiphertext: string;
  sessionCiphertext?: string;
  clientCodeMasked: string;
  apiKeyMasked: string;
  connectedAtMs: number;
  expiresAtMs: number;
  updatedAtMs: number;
}

interface MemoryVaultEntry {
  creds: StoredCreds;
  session: StoredSession | null;
  clientCodeMasked: string;
  apiKeyMasked: string;
  connectedAtMs: number;
  expiresAtMs: number;
}

const memoryVault = new Map<string, MemoryVaultEntry>();

// Cache Google's public x509 certs for Firebase ID token verification.
let googleCertsCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (googleCertsCache && Date.now() < googleCertsCache.expiresAt) {
    return googleCertsCache.certs;
  }
  const resp = await fetch(GOOGLE_CERTS_URL, { signal: AbortSignal.timeout(8000) });
  if (!resp.ok) throw new Error('Unable to fetch Firebase verification certificates.');
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') ?? '';
  const match = cc.match(/max-age=(\d+)/);
  const maxAgeMs = match ? Number(match[1]) * 1000 : 3600_000;
  googleCertsCache = { certs, expiresAt: Date.now() + Math.min(maxAgeMs, 6 * 3600_000) };
  return certs;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  idToken: string;
}

async function verifyFirebaseBearer(req: Request): Promise<VerifiedFirebaseUser | null> {
  const authHeader = req.headers.authorization ?? '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const certs = await getGooglePublicCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const validSig = verifier.verify(cert, Buffer.from(parts[2], 'base64url'));
    if (!validSig) return null;

    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      email?: string;
      email_verified?: boolean;
      exp?: number;
      iat?: number;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (!FIREBASE_CONFIG.projectId) return null;
    if (payload.aud !== FIREBASE_CONFIG.projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_CONFIG.projectId}`) return null;
    if (!payload.sub || payload.sub.length > 128) return null;
    if (!payload.email_verified || !payload.email) return null;
    if (!payload.exp || payload.exp <= nowSec) return null;
    if (!payload.iat || payload.iat > nowSec + 60) return null;

    return { uid: payload.sub, email: payload.email, idToken: token };
  } catch {
    return null;
  }
}

interface AuthedRequest extends Request {
  firebaseUser?: VerifiedFirebaseUser;
}

async function requireFirebaseAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const user = await verifyFirebaseBearer(req);
  if (!user) {
    res.status(401).json({ error: 'Please sign in with Google to access SmartAPI settings.' });
    return;
  }
  req.firebaseUser = user;
  next();
}

function getFirestoreDocUrl(uid: string): string {
  const dbId = encodeURIComponent(FIREBASE_CONFIG.firestoreDatabaseId || '(default)');
  const proj = encodeURIComponent(FIREBASE_CONFIG.projectId);
  return `https://firestore.googleapis.com/v1/projects/${proj}/databases/${dbId}/documents/users/${encodeURIComponent(uid)}/brokerSecrets/angelone`;
}

async function loadVaultFromFirestore(user: VerifiedFirebaseUser): Promise<VaultRecord | null> {
  if (!FIREBASE_CONFIG.projectId) return null;
  try {
    const resp = await fetch(getFirestoreDocUrl(user.uid), {
      headers: { Authorization: `Bearer ${user.idToken}` },
      signal: AbortSignal.timeout(7000),
    });
    if (resp.status === 404) return null;
    if (!resp.ok) {
      console.warn(`[smartapi] Vault load failed with HTTP ${resp.status}`);
      return null;
    }
    const doc = (await resp.json()) as {
      fields?: Record<string, { stringValue?: string; integerValue?: string; doubleValue?: number }>;
    };
    const f = doc.fields;
    if (!f?.credsCiphertext?.stringValue) return null;
    return {
      ownerId: f.ownerId?.stringValue ?? user.uid,
      broker: 'angelone',
      credsCiphertext: f.credsCiphertext.stringValue,
      sessionCiphertext: f.sessionCiphertext?.stringValue || undefined,
      clientCodeMasked: f.clientCodeMasked?.stringValue ?? '',
      apiKeyMasked: f.apiKeyMasked?.stringValue ?? '',
      connectedAtMs: Number(f.connectedAtMs?.integerValue ?? f.connectedAtMs?.doubleValue ?? 0),
      expiresAtMs: Number(f.expiresAtMs?.integerValue ?? f.expiresAtMs?.doubleValue ?? 0),
      updatedAtMs: Number(f.updatedAtMs?.integerValue ?? f.updatedAtMs?.doubleValue ?? 0),
    };
  } catch {
    return null;
  }
}

async function saveVaultToFirestore(
  user: VerifiedFirebaseUser,
  record: VaultRecord
): Promise<boolean> {
  if (!FIREBASE_CONFIG.projectId) return false;
  try {
    const fields: Record<string, unknown> = {
      ownerId: { stringValue: record.ownerId },
      broker: { stringValue: 'angelone' },
      credsCiphertext: { stringValue: record.credsCiphertext },
      clientCodeMasked: { stringValue: record.clientCodeMasked },
      apiKeyMasked: { stringValue: record.apiKeyMasked },
      connectedAtMs: { integerValue: String(Math.round(record.connectedAtMs)) },
      expiresAtMs: { integerValue: String(Math.round(record.expiresAtMs)) },
      updatedAtMs: { integerValue: String(Math.round(record.updatedAtMs)) },
    };
    if (record.sessionCiphertext) {
      fields.sessionCiphertext = { stringValue: record.sessionCiphertext };
    }
    const resp = await fetch(getFirestoreDocUrl(user.uid), {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${user.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields }),
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) {
      console.warn(`[smartapi] Vault save failed with HTTP ${resp.status}`);
    }
    if (!resp.ok) {
      console.warn(`[smartapi] Vault save failed with HTTP ${resp.status}`);
    }
    return resp.ok;
  } catch {
    return false;
  }
}

async function deleteVaultFromFirestore(user: VerifiedFirebaseUser): Promise<boolean> {
  if (!FIREBASE_CONFIG.projectId) return false;
  try {
    const resp = await fetch(getFirestoreDocUrl(user.uid), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${user.idToken}` },
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok && resp.status !== 404) {
      console.warn(`[smartapi] Vault delete failed with HTTP ${resp.status}`);
    }
    if (!resp.ok && resp.status !== 404) {
      console.warn(`[smartapi] Vault delete failed with HTTP ${resp.status}`);
    }
    return resp.ok || resp.status === 404;
  } catch {
    return false;
  }
}

function getEnvCreds(): StoredCreds | null {
  const apiKey = process.env.SMARTAPI_API_KEY?.trim();
  const clientCode = process.env.SMARTAPI_CLIENT_CODE?.trim();
  const mpin = process.env.SMARTAPI_MPIN?.trim();
  if (apiKey && clientCode && mpin) return { apiKey, clientCode, mpin };
  return null;
}

async function resolveVault(user: VerifiedFirebaseUser): Promise<{
  entry: MemoryVaultEntry | null;
  source: 'vault' | 'env' | 'none';
  needsReentryAfterRestart: boolean;
}> {
  const mem = memoryVault.get(user.uid);
  if (mem) {
    return { entry: mem, source: getEnvCreds() && mem.creds.apiKey === getEnvCreds()?.apiKey ? 'env' : 'vault', needsReentryAfterRestart: false };
  }

  const remote = await loadVaultFromFirestore(user);
  if (remote) {
    const creds = decryptEnvelope<StoredCreds>(remote.credsCiphertext);
    if (!creds) {
      // Encrypted with an earlier ephemeral key before server restart.
      const envCreds = getEnvCreds();
      if (envCreds) {
        return {
          entry: {
            creds: envCreds,
            session: null,
            clientCodeMasked: maskSecret(envCreds.clientCode),
            apiKeyMasked: maskSecret(envCreds.apiKey),
            connectedAtMs: 0,
            expiresAtMs: 0,
          },
          source: 'env',
          needsReentryAfterRestart: false,
        };
      }
      return { entry: null, source: 'none', needsReentryAfterRestart: true };
    }
    const session = remote.sessionCiphertext
      ? decryptEnvelope<StoredSession>(remote.sessionCiphertext)
      : null;
    const loaded: MemoryVaultEntry = {
      creds,
      session,
      clientCodeMasked: remote.clientCodeMasked || maskSecret(creds.clientCode),
      apiKeyMasked: remote.apiKeyMasked || maskSecret(creds.apiKey),
      connectedAtMs: remote.connectedAtMs,
      expiresAtMs: remote.expiresAtMs,
    };
    memoryVault.set(user.uid, loaded);
    return { entry: loaded, source: 'vault', needsReentryAfterRestart: false };
  }

  const envCreds = getEnvCreds();
  if (envCreds) {
    return {
      entry: {
        creds: envCreds,
        session: null,
        clientCodeMasked: maskSecret(envCreds.clientCode),
        apiKeyMasked: maskSecret(envCreds.apiKey),
        connectedAtMs: 0,
        expiresAtMs: 0,
      },
      source: 'env',
      needsReentryAfterRestart: false,
    };
  }

  return { entry: null, source: 'none', needsReentryAfterRestart: false };
}

function angelHeaders(apiKey: string, jwtToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-UserType': 'USER',
    'X-SourceID': 'WEB',
    'X-ClientLocalIP': '127.0.0.1',
    'X-ClientPublicIP': '106.193.147.98',
    'X-MACAddress': '00:00:00:00:00:00',
    'X-PrivateKey': apiKey,
  };
  if (jwtToken) {
    headers.Authorization = `Bearer ${jwtToken}`;
  }
  return headers;
}

async function angelLogin(
  creds: StoredCreds,
  totp: string
): Promise<{ ok: true; session: StoredSession } | { ok: false; error: string }> {
  try {
    const resp = await fetch(ANGEL_LOGIN_URL, {
      method: 'POST',
      headers: angelHeaders(creds.apiKey),
      body: JSON.stringify({
        clientcode: creds.clientCode,
        password: creds.mpin,
        totp,
      }),
      signal: AbortSignal.timeout(12000),
    });
    const json = (await resp.json()) as {
      status?: boolean;
      message?: string;
      errorcode?: string;
      data?: { jwtToken?: string; refreshToken?: string; feedToken?: string };
    };
    if (!resp.ok || !json.status || !json.data?.jwtToken) {
      return {
        ok: false,
        error: json.message || 'Angel One rejected the login details or TOTP code.',
      };
    }
    return {
      ok: true,
      session: {
        jwtToken: json.data.jwtToken,
        refreshToken: json.data.refreshToken ?? '',
        feedToken: json.data.feedToken ?? '',
      },
    };
  } catch {
    return { ok: false, error: 'Could not reach Angel One SmartAPI server. Please retry.' };
  }
}

async function angelRefreshSession(
  creds: StoredCreds,
  refreshToken: string
): Promise<StoredSession | null> {
  if (!refreshToken) return null;
  try {
    const resp = await fetch(ANGEL_REFRESH_URL, {
      method: 'POST',
      headers: angelHeaders(creds.apiKey),
      body: JSON.stringify({ refreshToken }),
      signal: AbortSignal.timeout(10000),
    });
    const json = (await resp.json()) as {
      status?: boolean;
      data?: { jwtToken?: string; refreshToken?: string; feedToken?: string };
    };
    if (!resp.ok || !json.status || !json.data?.jwtToken) return null;
    return {
      jwtToken: json.data.jwtToken,
      refreshToken: json.data.refreshToken ?? refreshToken,
      feedToken: json.data.feedToken ?? '',
    };
  } catch {
    return null;
  }
}

async function fetchAngelQuotesWithRetry(
  user: VerifiedFirebaseUser,
  entry: MemoryVaultEntry,
  exchangeTokens: Record<string, string[]>
): Promise<
  | { ok: true; fetched: SmartApiRawQuote[]; unfetchedCount: number }
  | { ok: false; requiresTotp: boolean; error: string }
> {
  if (!entry.session?.jwtToken || !isSessionActive(entry.expiresAtMs)) {
    return {
      ok: false,
      requiresTotp: true,
      error: 'Daily TOTP session expired. Reconnect with your 6-digit TOTP.',
    };
  }

  const doCall = async (jwt: string) => {
    const resp = await fetch(ANGEL_QUOTE_URL, {
      method: 'POST',
      headers: angelHeaders(entry.creds.apiKey, jwt),
      body: JSON.stringify({ mode: 'FULL', exchangeTokens }),
      signal: AbortSignal.timeout(12000),
    });
    const json = (await resp.json()) as {
      status?: boolean;
      message?: string;
      errorcode?: string;
      data?: { fetched?: SmartApiRawQuote[]; unfetched?: unknown[] };
    };
    return { resp, json };
  };

  try {
    let { resp, json } = await doCall(entry.session.jwtToken);

    if ((!resp.ok || !json.status) && isSmartApiAuthError(json.errorcode, json.message)) {
      const refreshed = await angelRefreshSession(entry.creds, entry.session.refreshToken);
      if (refreshed) {
        entry.session = refreshed;
        memoryVault.set(user.uid, entry);
        void saveVaultToFirestore(user, {
          ownerId: user.uid,
          broker: 'angelone',
          credsCiphertext: encryptEnvelope(entry.creds),
          sessionCiphertext: encryptEnvelope(refreshed),
          clientCodeMasked: entry.clientCodeMasked,
          apiKeyMasked: entry.apiKeyMasked,
          connectedAtMs: entry.connectedAtMs,
          expiresAtMs: entry.expiresAtMs,
          updatedAtMs: Date.now(),
        });
        ({ resp, json } = await doCall(refreshed.jwtToken));
      } else {
        entry.session = null;
        entry.expiresAtMs = 0;
        memoryVault.set(user.uid, entry);
        return {
          ok: false,
          requiresTotp: true,
          error: 'Angel One session expired. Enter a fresh 6-digit TOTP to reconnect.',
        };
      }
    }

    if (!resp.ok || !json.status) {
      return {
        ok: false,
        requiresTotp: isSmartApiAuthError(json.errorcode, json.message),
        error: json.message || 'Angel One quote request failed.',
      };
    }

    return {
      ok: true,
      fetched: json.data?.fetched ?? [],
      unfetchedCount: json.data?.unfetched?.length ?? 0,
    };
  } catch {
    return { ok: false, requiresTotp: false, error: 'Failed to reach Angel One quote API.' };
  }
}

// Cache OpenAPIScripMaster equity & NFO option maps for 12 hours.
interface NfoContractEntry {
  token: string;
  tradingSymbol: string;
  strike: number;
  optionType: OptionType;
}

let scripCache: {
  map: Map<string, { exchange: 'NSE' | 'BSE'; token: string; tradingSymbol: string }>;
  nfoMap: Map<string, NfoContractEntry[]>;
  expiresAt: number;
} | null = null;
let scripInFlight: Promise<{
  map: Map<string, { exchange: 'NSE' | 'BSE'; token: string; tradingSymbol: string }>;
  nfoMap: Map<string, NfoContractEntry[]>;
}> | null = null;

function buildNfoOptionMap(entries: Array<ScripMasterEntry & { expiry?: string; strike?: string }>): Map<string, NfoContractEntry[]> {
  const nfoMap = new Map<string, NfoContractEntry[]>();
  for (const e of entries) {
    if (e.exch_seg !== 'NFO' || !e.token || !e.symbol || !e.name) continue;
    if (e.instrumenttype !== 'OPTSTK' && e.instrumenttype !== 'OPTIDX') continue;
    const optType: OptionType | null = e.symbol.endsWith('CE')
      ? 'CE'
      : e.symbol.endsWith('PE')
      ? 'PE'
      : null;
    if (!optType) continue;
    const rawStrike = Number(e.strike ?? 0);
    // Angel One ScripMaster stores option strikes multiplied by 100
    const strike = Number.isFinite(rawStrike) && rawStrike > 0 ? Math.round((rawStrike / 100) * 100) / 100 : 0;
    const exp = String(e.expiry ?? '').trim().toUpperCase();
    if (!exp || strike <= 0) continue;
    const key = `${e.name.trim().toUpperCase()}::${exp}`;
    const list = nfoMap.get(key) ?? [];
    list.push({ token: String(e.token), tradingSymbol: e.symbol, strike, optionType: optType });
    nfoMap.set(key, list);
  }
  return nfoMap;
}

async function getScripCaches() {
  if (scripCache && Date.now() < scripCache.expiresAt) return scripCache;
  if (scripInFlight) return scripInFlight;

  const p = (async () => {
    const resp = await fetch(ANGEL_SCRIP_MASTER_URL, { signal: AbortSignal.timeout(20000) });
    if (!resp.ok) throw new Error('Unable to download Angel One scrip master.');
    const entries = (await resp.json()) as Array<ScripMasterEntry & { expiry?: string; strike?: string }>;
    const map = buildEquityTokenMap(entries);
    const nfoMap = buildNfoOptionMap(entries);
    const next = { map, nfoMap, expiresAt: Date.now() + 12 * 3600_000 };
    scripCache = next;
    return next;
  })();

  scripInFlight = p;
  try {
    return await p;
  } finally {
    if (scripInFlight === p) scripInFlight = null;
  }
}

async function getScripTokenMap() {
  const caches = await getScripCaches();
  return caches.map;
}

const connectSchema = z.object({
  totp: z.string().trim().min(6).max(8),
  apiKey: z.string().trim().min(4).max(120).optional(),
  clientCode: z.string().trim().min(3).max(40).optional(),
  mpin: z.string().trim().min(4).max(40).optional(),
});

const liveQuotesSchema = z.object({
  symbols: z.array(z.string().trim().min(1).max(32)).min(1).max(50),
});

export const smartApiRouter = express.Router();
smartApiRouter.use(requireFirebaseAuth);

smartApiRouter.get('/status', async (req: AuthedRequest, res: Response) => {
  const user = req.firebaseUser!;
  const { entry, source, needsReentryAfterRestart } = await resolveVault(user);
  const { usingEphemeralKey } = getVaultKey();

  const connected = Boolean(entry?.session?.jwtToken && isSessionActive(entry.expiresAtMs));
  res.json({
    hasCredentials: Boolean(entry),
    source,
    connected,
    requiresTotp: !connected,
    clientCodeMasked: entry?.clientCodeMasked ?? '',
    apiKeyMasked: entry?.apiKeyMasked ?? '',
    connectedAtMs: entry?.connectedAtMs ?? 0,
    expiresAtMs: entry?.expiresAtMs ?? 0,
    remainingText: connected && entry ? formatRemainingDuration(entry.expiresAtMs) : 'Expired',
    usingEphemeralKey,
    needsReentryAfterRestart,
  });
});

smartApiRouter.post('/connect', async (req: AuthedRequest, res: Response) => {
  const user = req.firebaseUser!;
  const parsed = connectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid 6-digit TOTP and SmartAPI details.' });
    return;
  }

  const totp = parseTotpInput(parsed.data.totp);
  if (!totp) {
    res.status(400).json({ error: 'TOTP must be exactly 6 numeric digits.' });
    return;
  }

  const { entry: existing } = await resolveVault(user);
  const providedFull =
    parsed.data.apiKey && parsed.data.clientCode && parsed.data.mpin
      ? {
          apiKey: parsed.data.apiKey.trim(),
          clientCode: parsed.data.clientCode.trim().toUpperCase(),
          mpin: parsed.data.mpin.trim(),
        }
      : null;

  const creds = providedFull ?? existing?.creds ?? getEnvCreds();
  if (!creds) {
    res.status(400).json({
      error: 'Please enter your API Key, Client Code, and MPIN once to save them securely.',
    });
    return;
  }

  const loginResult = await angelLogin(creds, totp);
  if (!loginResult.ok) {
    res.status(401).json({ error: loginResult.error });
    return;
  }

  const now = Date.now();
  const expiresAtMs = now + SMARTAPI_SESSION_TTL_MS;
  const clientCodeMasked = maskSecret(creds.clientCode);
  const apiKeyMasked = maskSecret(creds.apiKey);

  const nextEntry: MemoryVaultEntry = {
    creds,
    session: loginResult.session,
    clientCodeMasked,
    apiKeyMasked,
    connectedAtMs: now,
    expiresAtMs,
  };
  memoryVault.set(user.uid, nextEntry);

  const persisted = await saveVaultToFirestore(user, {
    ownerId: user.uid,
    broker: 'angelone',
    credsCiphertext: encryptEnvelope(creds),
    sessionCiphertext: encryptEnvelope(loginResult.session),
    clientCodeMasked,
    apiKeyMasked,
    connectedAtMs: now,
    expiresAtMs,
    updatedAtMs: now,
  });

  const { usingEphemeralKey } = getVaultKey();
  res.json({
    connected: true,
    hasCredentials: true,
    persisted,
    usingEphemeralKey,
    clientCodeMasked,
    apiKeyMasked,
    connectedAtMs: now,
    expiresAtMs,
    remainingText: formatRemainingDuration(expiresAtMs, now),
  });
});

smartApiRouter.post('/disconnect', async (req: AuthedRequest, res: Response) => {
  const user = req.firebaseUser!;
  const { entry } = await resolveVault(user);
  if (!entry) {
    res.json({ disconnected: true, hasCredentials: false });
    return;
  }

  entry.session = null;
  entry.expiresAtMs = 0;
  memoryVault.set(user.uid, entry);

  const now = Date.now();
  await saveVaultToFirestore(user, {
    ownerId: user.uid,
    broker: 'angelone',
    credsCiphertext: encryptEnvelope(entry.creds),
    clientCodeMasked: entry.clientCodeMasked,
    apiKeyMasked: entry.apiKeyMasked,
    connectedAtMs: entry.connectedAtMs,
    expiresAtMs: 0,
    updatedAtMs: now,
  });

  res.json({ disconnected: true, hasCredentials: true });
});

smartApiRouter.delete('/credentials', async (req: AuthedRequest, res: Response) => {
  const user = req.firebaseUser!;
  memoryVault.delete(user.uid);
  await deleteVaultFromFirestore(user);
  res.json({ deleted: true, hasCredentials: false, connected: false });
});

smartApiRouter.get('/indices', async (req: AuthedRequest, res: Response) => {
  const user = req.firebaseUser!;
  const { entry } = await resolveVault(user);
  if (!entry) {
    res.status(401).json({ requiresTotp: true, error: 'Angel One SmartAPI is not connected.' });
    return;
  }

  const exchangeTokens: Record<string, string[]> = { NSE: [], BSE: [] };
  for (const idx of SMARTAPI_INDICES) {
    exchangeTokens[idx.exchange].push(idx.token);
  }

  const result = await fetchAngelQuotesWithRetry(user, entry, exchangeTokens);
  if (!result.ok) {
    res.status(result.requiresTotp ? 401 : 502).json({
      requiresTotp: result.requiresTotp,
      error: result.error,
    });
    return;
  }

  const updatedAt = new Date().toISOString();
  const indices = mapRawIndicesToMarketIndices(result.fetched, updatedAt);
  res.json({ indices, updatedAt, source: 'angelone-smartapi' });
});

smartApiRouter.post('/quotes', async (req: AuthedRequest, res: Response) => {
  const user = req.firebaseUser!;
  const parsed = liveQuotesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide between 1 and 50 valid symbols.' });
    return;
  }

  const { entry } = await resolveVault(user);
  if (!entry) {
    res.status(401).json({ requiresTotp: true, error: 'Angel One SmartAPI is not connected.' });
    return;
  }

  try {
    const tokenMap = await getScripTokenMap();
    const exchangeTokens: Record<string, string[]> = {};
    const tokenToReqSymbols = new Map<string, string[]>();

    for (const rawSym of parsed.data.symbols) {
      const upper = rawSym.toUpperCase();
      const hit = tokenMap.get(upper);
      if (!hit) continue;
      if (!exchangeTokens[hit.exchange]) exchangeTokens[hit.exchange] = [];
      if (!exchangeTokens[hit.exchange].includes(hit.token)) {
        exchangeTokens[hit.exchange].push(hit.token);
      }
      const key = `${hit.exchange}:${hit.token}`;
      const list = tokenToReqSymbols.get(key) ?? [];
      list.push(upper);
      tokenToReqSymbols.set(key, list);
    }

    if (Object.keys(exchangeTokens).length === 0) {
      res.json({ quotes: {}, updatedAt: new Date().toISOString(), source: 'angelone-smartapi' });
      return;
    }

    const result = await fetchAngelQuotesWithRetry(user, entry, exchangeTokens);
    if (!result.ok) {
      res.status(result.requiresTotp ? 401 : 502).json({
        requiresTotp: result.requiresTotp,
        error: result.error,
      });
      return;
    }

    const quotes: Record<string, NormalizedSmartApiQuote> = {};
    for (const raw of result.fetched) {
      const norm = normalizeSmartApiQuote(raw);
      if (!norm) continue;
      const reqSymbols = tokenToReqSymbols.get(`${norm.exchange}:${norm.symbolToken}`) ?? [];
      for (const sym of reqSymbols) {
        quotes[sym] = norm;
      }
    }

    res.json({
      quotes,
      updatedAt: new Date().toISOString(),
      source: 'angelone-smartapi',
    });
  } catch {
    res.status(502).json({ error: 'Unable to fetch live Angel One quotes right now.' });
  }
});

const liveOptionChainSchema = z.object({
  symbol: z.string().trim().min(1).max(24),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  spotPrice: z.number().positive().optional(),
});

interface AngelGreekRow {
  name?: string;
  expiry?: string;
  strikePrice?: string | number;
  optionType?: string;
  delta?: string | number;
  gamma?: string | number;
  theta?: string | number;
  vega?: string | number;
  impliedVolatility?: string | number;
  tradeVolume?: string | number;
}

smartApiRouter.post('/option-chain', async (req: AuthedRequest, res: Response) => {
  const user = req.firebaseUser!;
  const parsed = liveOptionChainSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid F&O symbol and expiry date (YYYY-MM-DD).' });
    return;
  }

  const { entry } = await resolveVault(user);
  if (!entry || !entry.session?.jwtToken || !isSessionActive(entry.expiresAtMs)) {
    res.status(401).json({ requiresTotp: true, error: 'Angel One SmartAPI session is not active.' });
    return;
  }

  const symbol = parsed.data.symbol.toUpperCase();
  const expiryDdMmmYyyy = formatExpiryDdMmmYyyy(parsed.data.expiryDate);

  try {
    const overlayMap = new Map<string, LiveOptionOverlayItem>();
    let greeksCount = 0;
    let quotesCount = 0;
    let liveSpotPrice: number | undefined;

    // 1) Official Angel One Option Greeks endpoint
    const greekResp = await fetch(ANGEL_OPTION_GREEK_URL, {
      method: 'POST',
      headers: angelHeaders(entry.creds.apiKey, entry.session.jwtToken),
      body: JSON.stringify({ name: symbol, expirydate: expiryDdMmmYyyy }),
      signal: AbortSignal.timeout(12000),
    });
    if (greekResp.ok) {
      const greekJson = (await greekResp.json()) as {
        status?: boolean;
        data?: AngelGreekRow[];
      };
      if (greekJson.status && Array.isArray(greekJson.data)) {
        for (const g of greekJson.data) {
          const strike = Math.round(Number(g.strikePrice ?? 0) * 100) / 100;
          const optType = String(g.optionType ?? '').toUpperCase();
          if (strike <= 0 || (optType !== 'CE' && optType !== 'PE')) continue;
          const key = `${strike}:${optType}`;
          const prev = overlayMap.get(key) ?? { strike, optionType: optType as OptionType };
          const iv = Number(g.impliedVolatility);
          const delta = Number(g.delta);
          const gamma = Number(g.gamma);
          const theta = Number(g.theta);
          const vega = Number(g.vega);
          const vol = Number(g.tradeVolume);
          if (Number.isFinite(iv) && iv > 0) prev.ivPct = iv;
          if (Number.isFinite(delta)) prev.delta = delta;
          if (Number.isFinite(gamma)) prev.gamma = gamma;
          if (Number.isFinite(theta)) prev.theta = theta;
          if (Number.isFinite(vega)) prev.vega = vega;
          if (Number.isFinite(vol) && vol > 0) prev.volume = Math.round(vol);
          overlayMap.set(key, prev);
          greeksCount++;
        }
      }
    }

    // 2) Live NFO contract quotes (up to 48 nearest strikes around spot) + live spot quote
    const caches = await getScripCaches();
    const contracts = caches.nfoMap.get(`${symbol}::${expiryDdMmmYyyy}`) ?? [];
    const targetSpot = parsed.data.spotPrice ?? 0;
    const sortedContracts =
      targetSpot > 0
        ? [...contracts].sort((a, b) => Math.abs(a.strike - targetSpot) - Math.abs(b.strike - targetSpot))
        : contracts;
    const selectedNfo = sortedContracts.slice(0, 48);

    const exchangeTokens: Record<string, string[]> = {};
    const nfoByToken = new Map<string, NfoContractEntry>();
    if (selectedNfo.length > 0) {
      exchangeTokens.NFO = selectedNfo.map((c) => c.token);
      for (const c of selectedNfo) nfoByToken.set(c.token, c);
    }

    // Also include underlying spot token if index or cash equity
    const idxSpec = SMARTAPI_INDICES.find((i) => i.symbol.replace(/\s+/g, '') === symbol || i.symbol === symbol);
    let spotTokenKey: string | null = null;
    if (idxSpec) {
      exchangeTokens[idxSpec.exchange] = [...(exchangeTokens[idxSpec.exchange] ?? []), idxSpec.token];
      spotTokenKey = `${idxSpec.exchange}:${idxSpec.token}`;
    } else {
      const eq = caches.map.get(symbol);
      if (eq) {
        exchangeTokens[eq.exchange] = [...(exchangeTokens[eq.exchange] ?? []), eq.token];
        spotTokenKey = `${eq.exchange}:${eq.token}`;
      }
    }

    if (Object.keys(exchangeTokens).length > 0) {
      const qRes = await fetchAngelQuotesWithRetry(user, entry, exchangeTokens);
      if (qRes.ok) {
        for (const raw of qRes.fetched) {
          const rawRec = raw as SmartApiRawQuote & {
            depth?: { buy?: Array<{ price?: number }>; sell?: Array<{ price?: number }> };
          };
          const ex = String(rawRec.exchange ?? '').toUpperCase();
          const token = String(rawRec.symbolToken ?? '').trim();
          const ltp = Number(rawRec.ltp ?? 0);
          if (spotTokenKey && `${ex}:${token}` === spotTokenKey && Number.isFinite(ltp) && ltp > 0) {
            liveSpotPrice = Math.round(ltp * 100) / 100;
            continue;
          }
          const meta = nfoByToken.get(token);
          if (!meta || !Number.isFinite(ltp) || ltp <= 0) continue;
          const key = `${meta.strike}:${meta.optionType}`;
          const prev = overlayMap.get(key) ?? {
            strike: meta.strike,
            optionType: meta.optionType,
            tradingSymbol: meta.tradingSymbol,
          };
          prev.ltp = Math.round(ltp * 100) / 100;
          prev.tradingSymbol = meta.tradingSymbol;
          if (Number.isFinite(Number(rawRec.open)) && Number(rawRec.open) > 0) prev.open = Number(rawRec.open);
          if (Number.isFinite(Number(rawRec.high)) && Number(rawRec.high) > 0) prev.high = Number(rawRec.high);
          if (Number.isFinite(Number(rawRec.low)) && Number(rawRec.low) > 0) prev.low = Number(rawRec.low);
          if (Number.isFinite(Number(rawRec.close)) && Number(rawRec.close) > 0) prev.prevClose = Number(rawRec.close);
          if (Number.isFinite(Number(rawRec.opnInterest)) && Number(rawRec.opnInterest) >= 0) {
            prev.oi = Math.round(Number(rawRec.opnInterest));
          }
          if (Number.isFinite(Number(rawRec.tradeVolume)) && Number(rawRec.tradeVolume) >= 0) {
            prev.volume = Math.round(Number(rawRec.tradeVolume));
          }
          const bid = Number(rawRec.depth?.buy?.[0]?.price ?? 0);
          const ask = Number(rawRec.depth?.sell?.[0]?.price ?? 0);
          if (Number.isFinite(bid) && bid > 0) prev.bidPrice = bid;
          if (Number.isFinite(ask) && ask > 0) prev.askPrice = ask;
          overlayMap.set(key, prev);
          quotesCount++;
        }
      }
    }

    const overlay = Array.from(overlayMap.values());
    res.json({
      symbol,
      expiryDate: parsed.data.expiryDate,
      liveSpotPrice,
      greeksCount,
      quotesCount,
      overlay,
      updatedAt: new Date().toISOString(),
      source: overlay.length > 0 ? 'angelone-smartapi' : 'none',
      note:
        overlay.length === 0
          ? 'Angel One live option quotes & Greeks are unavailable outside market hours; showing official NSE F&O EOD chain.'
          : undefined,
    });
  } catch {
    res.status(502).json({ error: 'Unable to reach Angel One live option chain API right now.' });
  }
});
