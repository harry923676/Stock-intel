import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import {
  buildMarketSessionResponseMeta,
  getMarketSessionSnapshot,
} from '../../src/lib/marketHours.ts';
import type { MarketIndex } from '../../src/types/market.ts';
import {
  buildEquityTokenMap,
  chunkExchangeTokens,
  classifySmartApiFailure,
  formatRemainingDuration,
  isPublicIpAddress,
  isSessionActive,
  isSmartApiAuthError,
  mapRawIndicesToMarketIndices,
  maskRelayHost,
  maskSecret,
  normalizeSmartApiQuote,
  parseAndValidateRelayUrl,
  parseTotpInput,
  SMARTAPI_INDICES,
  SMARTAPI_SESSION_TTL_MS,
  type NormalizedSmartApiQuote,
  type ScripMasterEntry,
  type SmartApiDiagnosticCode,
  type SmartApiRawQuote,
} from '../../src/lib/smartApiEngine.ts';

import { formatExpiryDdMmmYyyy, type LiveOptionOverlayItem, type OptionType } from '../../src/lib/optionChainEngine.ts';

// Strictly hardcoded Angel One official endpoints (default direct targets).
const ANGEL_BASE = 'https://apiconnect.angelone.in';
const ANGEL_LOGIN_PATH = '/rest/auth/angelbroking/user/v1/loginByPassword';
const ANGEL_REFRESH_PATH = '/rest/auth/angelbroking/jwt/v1/generateTokens';
const ANGEL_QUOTE_PATH = '/rest/secure/angelbroking/market/v1/quote/';
const ANGEL_OPTION_GREEK_PATH = '/rest/secure/angelbroking/marketData/v1/optionGreek';
const ANGEL_SCRIP_MASTER_PATH = '/OpenAPI_File/files/OpenAPIScripMaster.json';
const ANGEL_SCRIP_MASTER_URL = `https://margincalculator.angelbroking.com${ANGEL_SCRIP_MASTER_PATH}`;

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const FIREBASE_CONFIG = (() => {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firebase-applet-config.json'),
  ];
  for (const configPath of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      if (parsed.projectId) {
        return {
          projectId: parsed.projectId,
          firestoreDatabaseId: parsed.firestoreDatabaseId || '(default)',
        };
      }
    } catch {
      // Try next candidate
    }
  }
  return {
    projectId: process.env.FIREBASE_PROJECT_ID || 'united-thinker-7c43l',
    firestoreDatabaseId:
      process.env.FIREBASE_DATABASE_ID || 'ai-studio-stockintelai-7360ba37-eafc-43bc-ab65-8f8237bd5ba2',
  };
})();

async function readUpstreamJsonSafe<T>(resp: globalThis.Response): Promise<T | null> {
  try {
    const text = (await resp.text()).trim();
    if (!text) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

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
  relayUrl?: string;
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
  const resp = await fetch(GOOGLE_CERTS_URL, { signal: AbortSignal.timeout(4000) });
  if (!resp.ok) throw new Error('Unable to fetch Firebase verification certificates.');
  const certs = await readUpstreamJsonSafe<Record<string, string>>(resp);
  if (!certs) throw new Error('Invalid Firebase verification certificates response.');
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
      signal: AbortSignal.timeout(3500),
    });
    if (resp.status === 404) return null;
    if (!resp.ok) {
      console.warn(`[smartapi] Vault load failed with HTTP ${resp.status}`);
      return null;
    }
    const doc = await readUpstreamJsonSafe<{
      fields?: Record<string, { stringValue?: string; integerValue?: string; doubleValue?: number }>;
    }>(resp);
    const f = doc?.fields;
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
      signal: AbortSignal.timeout(3500),
    });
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
      signal: AbortSignal.timeout(3500),
    });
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
  const envRelay = process.env.SMARTAPI_RELAY_URL?.trim();
  if (apiKey && clientCode && mpin) {
    return { apiKey, clientCode, mpin, ...(envRelay ? { relayUrl: envRelay } : {}) };
  }
  return null;
}

interface ResolvedAngelEndpoints {
  isRelay: boolean;
  relaySource: 'user' | 'env' | 'direct';
  baseUrl: string;
  targetHost: string;
  loginUrl: string;
  refreshUrl: string;
  quoteUrl: string;
  optionGreekUrl: string;
  scripMasterUrls: string[];
}

async function resolveEffectiveAngelEndpoints(
  userRelayUrl?: string
): Promise<
  | { ok: true; endpoints: ResolvedAngelEndpoints }
  | { ok: false; error: string; hint: string; targetHost: string; relaySource: 'user' | 'env' | 'direct' }
> {
  const trimmedUser = userRelayUrl?.trim() || '';
  const trimmedEnv = process.env.SMARTAPI_RELAY_URL?.trim() || '';
  const relaySource: 'user' | 'env' | 'direct' = trimmedUser ? 'user' : trimmedEnv ? 'env' : 'direct';
  const rawCandidate = trimmedUser || trimmedEnv;

  if (!rawCandidate) {
    return {
      ok: true,
      endpoints: {
        isRelay: false,
        relaySource: 'direct',
        baseUrl: '',
        targetHost: 'apiconnect.angelone.in',
        loginUrl: `${ANGEL_BASE}${ANGEL_LOGIN_PATH}`,
        refreshUrl: `${ANGEL_BASE}${ANGEL_REFRESH_PATH}`,
        quoteUrl: `${ANGEL_BASE}${ANGEL_QUOTE_PATH}`,
        optionGreekUrl: `${ANGEL_BASE}${ANGEL_OPTION_GREEK_PATH}`,
        scripMasterUrls: [ANGEL_SCRIP_MASTER_URL],
      },
    };
  }

  const parsed = parseAndValidateRelayUrl(rawCandidate);
  if (!parsed.ok) {
    return {
      ok: false,
      error: parsed.error,
      hint: 'Provide a public https:// base URL for your Angel One relay without local IPs or credentials.',
      targetHost: 'invalid-relay',
      relaySource,
    };
  }

  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');
  const isLiteralIp = /^\d+\.\d+\.\d+\.\d+$/.test(bareHost) || bareHost.includes(':');
  if (!isLiteralIp) {
    try {
      const resolved = await dns.lookup(bareHost, { all: true, verbatim: true });
      if (!resolved || resolved.length === 0 || resolved.some((r) => !isPublicIpAddress(r.address))) {
        return {
          ok: false,
          error: `Relay host ${bareHost} resolved to a non-public or disallowed address.`,
          hint: 'Point your relay domain to a public internet IPv4/IPv6 server.',
          targetHost: bareHost,
          relaySource,
        };
      }
    } catch {
      return {
        ok: false,
        error: `DNS lookup failed for relay host ${bareHost}.`,
        hint: 'Check that your relay domain name resolves cleanly on the public internet.',
        targetHost: bareHost,
        relaySource,
      };
    }
  }

  const base = parsed.normalizedUrl;
  const targetHost = maskRelayHost(base) || parsed.hostname;
  return {
    ok: true,
    endpoints: {
      isRelay: true,
      relaySource,
      baseUrl: base,
      targetHost,
      loginUrl: `${base}${ANGEL_LOGIN_PATH}`,
      refreshUrl: `${base}${ANGEL_REFRESH_PATH}`,
      quoteUrl: `${base}${ANGEL_QUOTE_PATH}`,
      optionGreekUrl: `${base}${ANGEL_OPTION_GREEK_PATH}`,
      scripMasterUrls: [`${base}${ANGEL_SCRIP_MASTER_PATH}`, `${base}/scrip-master`, ANGEL_SCRIP_MASTER_URL],
    },
  };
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
): Promise<
  | { ok: true; session: StoredSession; latencyMs: number; targetHost: string; relaySource: 'user' | 'env' | 'direct' }
  | {
      ok: false;
      httpStatus: number;
      diagnosticCode: SmartApiDiagnosticCode;
      error: string;
      hint: string;
      latencyMs: number;
      targetHost: string;
      relaySource: 'user' | 'env' | 'direct';
    }
> {
  const epRes = await resolveEffectiveAngelEndpoints(creds.relayUrl);
  if (!epRes.ok) {
    return {
      ok: false,
      httpStatus: 400,
      diagnosticCode: 'invalid_relay',
      error: epRes.error,
      hint: epRes.hint,
      latencyMs: 0,
      targetHost: epRes.targetHost,
      relaySource: epRes.relaySource,
    };
  }

  const ep = epRes.endpoints;
  const started = Date.now();
  try {
    const resp = await fetch(ep.loginUrl, {
      method: 'POST',
      headers: angelHeaders(creds.apiKey),
      body: JSON.stringify({
        clientcode: creds.clientCode,
        password: creds.mpin,
        totp,
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5500),
    });
    const latencyMs = Math.max(1, Date.now() - started);
    const bodyText = await resp.text();

    let json: {
      status?: boolean;
      message?: string;
      errorcode?: string;
      data?: { jwtToken?: string; refreshToken?: string; feedToken?: string };
    } | null = null;
    try {
      json = JSON.parse(bodyText);
    } catch {
      json = null;
    }

    if (!json || resp.status === 403) {
      const diag = classifySmartApiFailure({
        httpStatus: resp.status,
        bodyText,
        isRelay: ep.isRelay,
        targetHost: ep.targetHost,
      });
      return {
        ok: false,
        httpStatus: 502,
        diagnosticCode: diag.code,
        error: diag.message,
        hint: diag.hint,
        latencyMs,
        targetHost: ep.targetHost,
        relaySource: ep.relaySource,
      };
    }

    if (!resp.ok || !json.status || !json.data?.jwtToken) {
      const diag = classifySmartApiFailure({
        httpStatus: resp.status,
        apiMessage: json.message || 'Angel One rejected the login details or TOTP code.',
        isRelay: ep.isRelay,
        targetHost: ep.targetHost,
      });
      return {
        ok: false,
        httpStatus: 401,
        diagnosticCode: diag.code,
        error: diag.message,
        hint: diag.hint,
        latencyMs,
        targetHost: ep.targetHost,
        relaySource: ep.relaySource,
      };
    }

    return {
      ok: true,
      session: {
        jwtToken: json.data.jwtToken,
        refreshToken: json.data.refreshToken ?? '',
        feedToken: json.data.feedToken ?? '',
      },
      latencyMs,
      targetHost: ep.targetHost,
      relaySource: ep.relaySource,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - started);
    const diag = classifySmartApiFailure({
      err,
      isRelay: ep.isRelay,
      targetHost: ep.targetHost,
    });
    return {
      ok: false,
      httpStatus: diag.code === 'timeout' ? 504 : 502,
      diagnosticCode: diag.code,
      error: diag.message,
      hint: diag.hint,
      latencyMs,
      targetHost: ep.targetHost,
      relaySource: ep.relaySource,
    };
  }
}

async function angelRefreshSession(
  creds: StoredCreds,
  refreshToken: string
): Promise<StoredSession | null> {
  if (!refreshToken) return null;
  const epRes = await resolveEffectiveAngelEndpoints(creds.relayUrl);
  if (!epRes.ok) return null;
  try {
    const resp = await fetch(epRes.endpoints.refreshUrl, {
      method: 'POST',
      headers: angelHeaders(creds.apiKey),
      body: JSON.stringify({ refreshToken }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5500),
    });
    const json = await readUpstreamJsonSafe<{
      status?: boolean;
      data?: { jwtToken?: string; refreshToken?: string; feedToken?: string };
    }>(resp);
    if (!resp.ok || !json?.status || !json.data?.jwtToken) return null;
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

  const epRes = await resolveEffectiveAngelEndpoints(entry.creds.relayUrl);
  if (!epRes.ok) {
    return { ok: false, requiresTotp: false, error: epRes.error };
  }
  const quoteUrl = epRes.endpoints.quoteUrl;

  const doCall = async (jwt: string) => {
    const resp = await fetch(quoteUrl, {
      method: 'POST',
      headers: angelHeaders(entry.creds.apiKey, jwt),
      body: JSON.stringify({ mode: 'FULL', exchangeTokens }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5500),
    });
    const bodyText = await resp.text();
    let json: {
      status?: boolean;
      message?: string;
      errorcode?: string;
      data?: { fetched?: SmartApiRawQuote[]; unfetched?: unknown[] };
    } | null = null;
    try {
      json = bodyText.trim() ? JSON.parse(bodyText) : null;
    } catch {
      json = null;
    }
    return { resp, bodyText, json };
  };

  try {
    let { resp, bodyText, json } = await doCall(entry.session.jwtToken);

    if ((!resp.ok || !json?.status) && json && isSmartApiAuthError(json.errorcode, json.message)) {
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
        ({ resp, bodyText, json } = await doCall(refreshed.jwtToken));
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

    if (!json) {
      const diag = classifySmartApiFailure({
        httpStatus: resp.status,
        bodyText,
        isRelay: epRes.endpoints.isRelay,
        targetHost: epRes.endpoints.targetHost,
      });
      return { ok: false, requiresTotp: false, error: diag.message };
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
  } catch (err) {
    const diag = classifySmartApiFailure({
      err,
      isRelay: epRes.endpoints.isRelay,
      targetHost: epRes.endpoints.targetHost,
    });
    return { ok: false, requiresTotp: false, error: diag.message };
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

async function getScripCaches(userRelayUrl?: string) {
  if (scripCache && Date.now() < scripCache.expiresAt) return scripCache;
  if (scripInFlight) return scripInFlight;

  const p = (async () => {
    const epRes = await resolveEffectiveAngelEndpoints(userRelayUrl);
    const urls = epRes.ok ? epRes.endpoints.scripMasterUrls : [ANGEL_SCRIP_MASTER_URL];
    let entries: Array<ScripMasterEntry & { expiry?: string; strike?: string }> | null = null;

    for (const url of urls) {
      try {
        const resp = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(9000) });
        if (!resp.ok) continue;
        const parsed = await readUpstreamJsonSafe<Array<ScripMasterEntry & { expiry?: string; strike?: string }>>(resp);
        if (Array.isArray(parsed) && parsed.length > 100) {
          entries = parsed;
          break;
        }
      } catch {
        // Try next URL candidate
      }
    }

    if (!entries) {
      throw new Error('Unable to download Angel One Scrip Master.');
    }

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

async function getScripTokenMap(userRelayUrl?: string) {
  const caches = await getScripCaches(userRelayUrl);
  return caches.map;
}

const connectSchema = z.object({
  totp: z.string().trim().min(6).max(8),
  apiKey: z.string().trim().min(4).max(120).optional(),
  clientCode: z.string().trim().min(3).max(40).optional(),
  mpin: z.string().trim().min(4).max(40).optional(),
  relayUrl: z.string().trim().max(256).optional(),
});

const testConnectionSchema = z.object({
  relayUrl: z.string().trim().max(256).optional(),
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

  const userRelayUrl = entry?.creds.relayUrl?.trim() || '';
  const envRelayUrl = process.env.SMARTAPI_RELAY_URL?.trim() || '';
  const effectiveRelay = userRelayUrl || envRelayUrl;
  const relaySource: 'user' | 'env' | 'none' = userRelayUrl
    ? 'user'
    : envRelayUrl
    ? 'env'
    : 'none';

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
    relayConfigured: Boolean(effectiveRelay),
    relaySource,
    relayHostMasked: maskRelayHost(effectiveRelay),
    userRelayUrl,
    envRelayConfigured: Boolean(envRelayUrl),
    envRelayHostMasked: maskRelayHost(envRelayUrl),
  });
});

smartApiRouter.post('/test-connection', async (req: AuthedRequest, res: Response) => {
  const user = req.firebaseUser!;
  const parsed = testConnectionSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Relay URL must be 256 characters or fewer.' });
    return;
  }

  const { entry } = await resolveVault(user);
  // If client explicitly supplied relayUrl in the test payload (even empty string to test direct/env),
  // use that; otherwise test the saved user vault relay (falling back to SMARTAPI_RELAY_URL / direct).
  const candidateRelay =
    parsed.data.relayUrl !== undefined ? parsed.data.relayUrl : entry?.creds.relayUrl;

  const epRes = await resolveEffectiveAngelEndpoints(candidateRelay);
  if (!epRes.ok) {
    res.json({
      ok: false,
      reachable: false,
      diagnosticCode: 'invalid_relay',
      message: epRes.error,
      hint: epRes.hint,
      latencyMs: 0,
      targetHost: epRes.targetHost,
      relaySource: epRes.relaySource,
      scripMaster: { reachable: false, latencyMs: 0, error: 'Skipped due to invalid relay URL.' },
      checkedAt: new Date().toISOString(),
    });
    return;
  }

  const ep = epRes.endpoints;

  const probeAuth = async () => {
    const started = Date.now();
    try {
      const resp = await fetch(ep.loginUrl, {
        method: 'POST',
        headers: angelHeaders('diagnostic-probe'),
        body: JSON.stringify({}),
        redirect: 'manual',
        signal: AbortSignal.timeout(4500),
      });
      const latencyMs = Math.max(1, Date.now() - started);
      const bodyText = await resp.text();
      let isJson = false;
      try {
        JSON.parse(bodyText);
        isJson = true;
      } catch {
        isJson = false;
      }

      if (resp.status !== 403 && isJson) {
        return {
          reachable: true,
          diagnosticCode: 'ok' as SmartApiDiagnosticCode,
          message: ep.isRelay
            ? `Relay ${ep.targetHost} reached Angel One login gateway cleanly.`
            : 'Angel One SmartAPI login gateway is reachable.',
          hint: 'Gateway responded with valid SmartAPI JSON. Enter your 6-digit TOTP to connect.',
          latencyMs,
        };
      }

      const diag = classifySmartApiFailure({
        httpStatus: resp.status,
        bodyText,
        isRelay: ep.isRelay,
        targetHost: ep.targetHost,
      });
      return {
        reachable: false,
        diagnosticCode: diag.code,
        message: diag.message,
        hint: diag.hint,
        latencyMs,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - started);
      const diag = classifySmartApiFailure({
        err,
        isRelay: ep.isRelay,
        targetHost: ep.targetHost,
      });
      return {
        reachable: false,
        diagnosticCode: diag.code,
        message: diag.message,
        hint: diag.hint,
        latencyMs,
      };
    }
  };

  const probeScripMaster = async () => {
    const targetUrl = ep.scripMasterUrls[0];
    const started = Date.now();
    try {
      const resp = await fetch(targetUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(4500),
      });
      const latencyMs = Math.max(1, Date.now() - started);
      try {
        await resp.body?.cancel();
      } catch {
        // Ignore stream cancellation noise
      }
      if (resp.ok) {
        return { reachable: true, status: resp.status, latencyMs };
      }
      return {
        reachable: false,
        status: resp.status,
        latencyMs,
        error: `HTTP ${resp.status}`,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - started);
      const diag = classifySmartApiFailure({
        err,
        isRelay: ep.isRelay,
        targetHost: ep.isRelay ? ep.targetHost : 'margincalculator.angelbroking.com',
      });
      return {
        reachable: false,
        latencyMs,
        error: diag.code === 'timeout' ? 'Timed out' : diag.code.toUpperCase(),
      };
    }
  };

  const [authProbe, scripProbe] = await Promise.all([probeAuth(), probeScripMaster()]);
  res.json({
    ok: authProbe.reachable,
    reachable: authProbe.reachable,
    diagnosticCode: authProbe.diagnosticCode,
    message: authProbe.message,
    hint: authProbe.hint,
    latencyMs: authProbe.latencyMs,
    targetHost: ep.targetHost,
    relaySource: ep.relaySource,
    scripMaster: scripProbe,
    checkedAt: new Date().toISOString(),
  });
});

smartApiRouter.post('/connect', async (req: AuthedRequest, res: Response) => {
  try {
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

    if (parsed.data.relayUrl !== undefined) {
      const relayCheck = parseAndValidateRelayUrl(parsed.data.relayUrl);
      if (!relayCheck.ok) {
        res.status(400).json({
          error: relayCheck.error,
          diagnosticCode: 'invalid_relay',
          hint: 'Use a public https:// base URL or leave Relay URL blank.',
          latencyMs: 0,
        });
        return;
      }
    }

    const { entry: existing } = await resolveVault(user);
    const providedFull =
      parsed.data.apiKey && parsed.data.clientCode && parsed.data.mpin
        ? {
            apiKey: parsed.data.apiKey.trim(),
            clientCode: parsed.data.clientCode.trim().toUpperCase(),
            mpin: parsed.data.mpin.trim(),
            ...(parsed.data.relayUrl ? { relayUrl: parsed.data.relayUrl.trim() } : {}),
          }
        : null;

    const baseCreds = providedFull ?? existing?.creds ?? getEnvCreds();
    if (!baseCreds) {
      res.status(400).json({
        error: 'Please enter your API Key, Client Code, and MPIN once to save them securely.',
      });
      return;
    }

    const creds: StoredCreds = {
      ...baseCreds,
      ...(parsed.data.relayUrl !== undefined
        ? { relayUrl: parsed.data.relayUrl.trim() || undefined }
        : {}),
    };

    const loginResult = await angelLogin(creds, totp);
    if (!loginResult.ok) {
      res.status(loginResult.httpStatus).json({
        error: loginResult.error,
        diagnosticCode: loginResult.diagnosticCode,
        hint: loginResult.hint,
        latencyMs: loginResult.latencyMs,
        targetHost: loginResult.targetHost,
        relaySource: loginResult.relaySource,
      });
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

    const envRelay = process.env.SMARTAPI_RELAY_URL?.trim() || '';
    const effectiveRelay = creds.relayUrl || envRelay;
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
      latencyMs: loginResult.latencyMs,
      targetHost: loginResult.targetHost,
      relayConfigured: Boolean(effectiveRelay),
      relayHostMasked: maskRelayHost(effectiveRelay),
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to connect to Angel One SmartAPI.',
      diagnosticCode: 'http_error',
      hint: 'Retry or run Test Connection to verify network reachability.',
    });
  }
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

const closingSmartIndicesCache = new Map<
  string,
  { sessionDate: string; indices: MarketIndex[]; updatedAt: string }
>();
const closingSmartQuotesCache = new Map<
  string,
  { sessionDate: string; quotes: Record<string, NormalizedSmartApiQuote>; updatedAt: string }
>();

smartApiRouter.get('/indices', async (req: AuthedRequest, res: Response) => {
  const user = req.firebaseUser!;
  const session = getMarketSessionSnapshot();
  if (!session.isMarketHours) {
    const cached = closingSmartIndicesCache.get(user.uid);
    if (cached && cached.sessionDate === session.lastTradingDateIso) {
      res.json({
        indices: cached.indices,
        updatedAt: cached.updatedAt,
        source: 'angelone-smartapi',
        marketSession: buildMarketSessionResponseMeta(session, true),
      });
      return;
    }
  }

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
  if (!session.isMarketHours && indices.length > 0) {
    closingSmartIndicesCache.set(user.uid, {
      sessionDate: session.lastTradingDateIso,
      indices,
      updatedAt,
    });
  }
  res.json({
    indices,
    updatedAt,
    source: 'angelone-smartapi',
    marketSession: buildMarketSessionResponseMeta(session, !session.isMarketHours),
  });
});

smartApiRouter.post('/quotes', async (req: AuthedRequest, res: Response) => {
  const user = req.firebaseUser!;
  const parsed = liveQuotesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide between 1 and 50 valid symbols.' });
    return;
  }

  const session = getMarketSessionSnapshot();
  const reqUpper = Array.from(new Set(parsed.data.symbols.map((s) => s.toUpperCase())));
  let cachedBucket = closingSmartQuotesCache.get(user.uid);
  if (!cachedBucket || cachedBucket.sessionDate !== session.lastTradingDateIso) {
    cachedBucket = { sessionDate: session.lastTradingDateIso, quotes: {}, updatedAt: '' };
  }

  let symbolsToFetch = reqUpper;
  const cachedHits: Record<string, NormalizedSmartApiQuote> = {};
  if (!session.isMarketHours) {
    symbolsToFetch = [];
    for (const sym of reqUpper) {
      if (cachedBucket.quotes[sym]) {
        cachedHits[sym] = cachedBucket.quotes[sym];
      } else {
        symbolsToFetch.push(sym);
      }
    }
    if (symbolsToFetch.length === 0) {
      res.json({
        quotes: cachedHits,
        updatedAt: cachedBucket.updatedAt || new Date().toISOString(),
        source: 'angelone-smartapi',
        marketSession: buildMarketSessionResponseMeta(session, true),
      });
      return;
    }
  }

  const { entry } = await resolveVault(user);
  if (!entry) {
    res.status(401).json({ requiresTotp: true, error: 'Angel One SmartAPI is not connected.' });
    return;
  }

  try {
    const tokenMap = await getScripTokenMap(entry.creds.relayUrl);
    const exchangeTokens: Record<string, string[]> = {};
    const tokenToReqSymbols = new Map<string, string[]>();

    for (const upper of symbolsToFetch) {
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
      res.json({
        quotes: cachedHits,
        updatedAt: new Date().toISOString(),
        source: 'angelone-smartapi',
        marketSession: buildMarketSessionResponseMeta(session, !session.isMarketHours),
      });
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

    const updatedAt = new Date().toISOString();
    const quotes: Record<string, NormalizedSmartApiQuote> = { ...cachedHits };
    for (const raw of result.fetched) {
      const norm = normalizeSmartApiQuote(raw);
      if (!norm) continue;
      const reqSymbols = tokenToReqSymbols.get(`${norm.exchange}:${norm.symbolToken}`) ?? [];
      for (const sym of reqSymbols) {
        quotes[sym] = norm;
        if (!session.isMarketHours) {
          cachedBucket.quotes[sym] = norm;
        }
      }
    }
    if (!session.isMarketHours) {
      cachedBucket.updatedAt = updatedAt;
      closingSmartQuotesCache.set(user.uid, cachedBucket);
    }

    res.json({
      quotes,
      updatedAt,
      source: 'angelone-smartapi',
      marketSession: buildMarketSessionResponseMeta(session, !session.isMarketHours),
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch live Angel One quotes right now.',
    });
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

  const epRes = await resolveEffectiveAngelEndpoints(entry.creds.relayUrl);
  if (!epRes.ok) {
    res.status(400).json({ error: epRes.error });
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
    const greekResp = await fetch(epRes.endpoints.optionGreekUrl, {
      method: 'POST',
      headers: angelHeaders(entry.creds.apiKey, entry.session.jwtToken),
      body: JSON.stringify({ name: symbol, expirydate: expiryDdMmmYyyy }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5500),
    });
    if (greekResp.ok) {
      const greekJson = await readUpstreamJsonSafe<{
        status?: boolean;
        data?: AngelGreekRow[];
      }>(greekResp);
      if (greekJson?.status && Array.isArray(greekJson.data)) {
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

    // 2) Live NFO contract quotes (up to 148 nearest strikes around spot, chunked in 50-token batches) + live spot quote
    const caches = await getScripCaches(entry.creds.relayUrl);
    const contracts = caches.nfoMap.get(`${symbol}::${expiryDdMmmYyyy}`) ?? [];
    const targetSpot = parsed.data.spotPrice ?? 0;
    const sortedContracts =
      targetSpot > 0
        ? [...contracts].sort((a, b) => Math.abs(a.strike - targetSpot) - Math.abs(b.strike - targetSpot))
        : contracts;
    const selectedNfo = sortedContracts.slice(0, 148);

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

    const tokenBatches = chunkExchangeTokens(exchangeTokens, 50);
    if (tokenBatches.length > 0) {
      const batchResults = await Promise.all(
        tokenBatches.map((batch) => fetchAngelQuotesWithRetry(user, entry, batch))
      );
      for (const qRes of batchResults) {
        if (!qRes.ok) continue;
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
