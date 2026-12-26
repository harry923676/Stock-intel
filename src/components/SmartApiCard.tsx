import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { GoogleLogo } from './AuthButton';

export interface SmartApiStatus {
  hasCredentials: boolean;
  source: 'vault' | 'env' | 'none';
  connected: boolean;
  requiresTotp: boolean;
  clientCodeMasked: string;
  apiKeyMasked: string;
  connectedAtMs: number;
  expiresAtMs: number;
  remainingText: string;
  usingEphemeralKey?: boolean;
  needsReentryAfterRestart?: boolean;
  relayConfigured?: boolean;
  relaySource?: 'user' | 'env' | 'none';
  relayHostMasked?: string;
  userRelayUrl?: string;
  envRelayConfigured?: boolean;
  envRelayHostMasked?: string;
}

interface ConnectionDiagnostic {
  reachable: boolean;
  diagnosticCode: string;
  message: string;
  hint?: string;
  latencyMs: number;
  targetHost: string;
  relaySource?: 'user' | 'env' | 'direct';
  scripMaster?: {
    reachable: boolean;
    status?: number;
    latencyMs: number;
    error?: string;
  };
  checkedAt?: string;
}

interface SmartApiCardProps {
  status: SmartApiStatus | null;
  loading: boolean;
  onRefreshStatus: () => Promise<void>;
  onConnected: () => Promise<void>;
}

export function SmartApiCard({
  status,
  loading,
  onRefreshStatus,
  onConnected,
}: SmartApiCardProps) {
  const { user, signingIn, signInWithGoogle } = useAuth();
  const [editingCreds, setEditingCreds] = useState(false);
  const [editingRelay, setEditingRelay] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [clientCode, setClientCode] = useState('');
  const [mpin, setMpin] = useState('');
  const [relayUrl, setRelayUrl] = useState('');
  const [totp, setTotp] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [diagnostic, setDiagnostic] = useState<ConnectionDiagnostic | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const showFullForm = !status?.hasCredentials || editingCreds;

  // Sync saved vault relay URL into the edit input when status loads (without clobbering active typing)
  useEffect(() => {
    if (!editingCreds && !editingRelay && status?.userRelayUrl !== undefined) {
      setRelayUrl(status.userRelayUrl);
    }
  }, [status?.userRelayUrl, editingCreds, editingRelay]);

  const getBearerHeaders = async (): Promise<Record<string, string>> => {
    if (!user) throw new Error('Please sign in with Google first.');
    const token = await user.getIdToken();
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  };

  const handleTestConnection = async () => {
    setActionError(null);
    setActionNotice(null);
    setTesting(true);
    try {
      const headers = await getBearerHeaders();
      const bodyPayload: Record<string, string> = {};
      if (showFullForm || editingRelay) {
        bodyPayload.relayUrl = relayUrl.trim();
      }
      const resp = await fetch('/api/smartapi/test-connection', {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
      });
      const json = (await resp.json()) as ConnectionDiagnostic & { error?: string };
      if (!resp.ok) {
        setActionError(json.error || 'Connection probe failed.');
        return;
      }
      setDiagnostic(json);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to run connection test.');
    } finally {
      setTesting(false);
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionNotice(null);

    const digits = totp.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(digits)) {
      setActionError('Enter the 6-digit TOTP code from your authenticator app.');
      return;
    }

    const body: Record<string, string> = { totp: digits };
    if (showFullForm) {
      if (!apiKey.trim() || !clientCode.trim() || !mpin.trim()) {
        setActionError('Enter your Angel One API Key, Client Code, and MPIN.');
        return;
      }
      body.apiKey = apiKey.trim();
      body.clientCode = clientCode.trim().toUpperCase();
      body.mpin = mpin.trim();
      body.relayUrl = relayUrl.trim();
    } else if (editingRelay) {
      body.relayUrl = relayUrl.trim();
    }

    setSubmitting(true);
    try {
      const headers = await getBearerHeaders();
      const resp = await fetch('/api/smartapi/connect', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      const json = (await resp.json()) as {
        error?: string;
        persisted?: boolean;
        diagnosticCode?: string;
        hint?: string;
        latencyMs?: number;
        targetHost?: string;
        relaySource?: 'user' | 'env' | 'direct';
      };

      if (!resp.ok) {
        const msg = json.error || 'Could not connect to Angel One SmartAPI.';
        setActionError(msg);
        if (json.diagnosticCode || json.latencyMs !== undefined) {
          setDiagnostic({
            reachable: false,
            diagnosticCode: json.diagnosticCode || 'http_error',
            message: msg,
            hint: json.hint,
            latencyMs: json.latencyMs ?? 0,
            targetHost: json.targetHost || 'apiconnect.angelone.in',
            relaySource: json.relaySource,
            checkedAt: new Date().toISOString(),
          });
        }
        return;
      }

      // Wipe sensitive inputs from React state immediately after saving to server vault.
      setApiKey('');
      setClientCode('');
      setMpin('');
      setTotp('');
      setEditingCreds(false);
      setEditingRelay(false);
      setDiagnostic(
        json.latencyMs
          ? {
              reachable: true,
              diagnosticCode: 'ok',
              message: `Authenticated via ${json.targetHost || 'apiconnect.angelone.in'}.`,
              latencyMs: json.latencyMs,
              targetHost: json.targetHost || 'apiconnect.angelone.in',
              checkedAt: new Date().toISOString(),
            }
          : null
      );
      setActionNotice(
        'Connected to Angel One SmartAPI for 24 hours. Live quotes are now active.'
      );
      await onConnected();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Connection failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDisconnect = async () => {
    setActionError(null);
    setActionNotice(null);
    setSubmitting(true);
    try {
      const headers = await getBearerHeaders();
      await fetch('/api/smartapi/disconnect', { method: 'POST', headers });
      setActionNotice('Session ended. Your encrypted credentials stay saved for tomorrow’s TOTP.');
      await onRefreshStatus();
    } catch {
      setActionError('Could not disconnect session.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteCredentials = async () => {
    setActionError(null);
    setActionNotice(null);
    setDiagnostic(null);
    setSubmitting(true);
    try {
      const headers = await getBearerHeaders();
      await fetch('/api/smartapi/credentials', { method: 'DELETE', headers });
      setEditingCreds(false);
      setEditingRelay(false);
      setRelayUrl('');
      setActionNotice('Saved SmartAPI credentials removed from your account vault.');
      await onRefreshStatus();
    } catch {
      setActionError('Could not remove saved credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-[#3B82F6]/12 text-[#3B82F6] flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                Angel One SmartAPI (Live Quotes)
              </h2>
              {status?.connected ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-[#22C55E]">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Connected · {status.remainingText} left
                </span>
              ) : status?.hasCredentials ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-[#F59E0B]">
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  Daily TOTP required
                </span>
              ) : null}
            </div>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8] mt-0.5">
              Store your API credentials once encrypted on the server, optionally route via an HTTPS relay, and unlock live NSE/BSE prices with a 6-digit TOTP every 24h.
            </p>
          </div>
        </div>
      </div>

      {!user ? (
        <div className="p-4 rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-slate-600 dark:text-[#94A3B8]">
            Sign in with Google first so your encrypted SmartAPI vault is locked strictly to your account.
          </p>
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            disabled={signingIn}
            className="min-h-[38px] px-3.5 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-white shrink-0 whitespace-nowrap cursor-pointer"
          >
            <span className="p-0.5 rounded bg-white">
              <GoogleLogo className="w-3.5 h-3.5" />
            </span>
            <span>Sign in with Google</span>
          </button>
        </div>
      ) : loading ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-[#94A3B8] py-2">
          <Loader2 className="w-4 h-4 animate-spin text-[#3B82F6]" aria-hidden="true" />
          <span>Checking SmartAPI session status...</span>
        </div>
      ) : status?.connected && !editingCreds ? (
        <div className="space-y-3">
          <div className="p-3.5 rounded-lg border border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5 font-mono text-slate-800 dark:text-slate-200">
              <p>
                Client: <strong>{status.clientCodeMasked}</strong> · API Key:{' '}
                <strong>{status.apiKeyMasked}</strong>
                {status.relayConfigured && status.relayHostMasked
                  ? ` · Relay: ${status.relayHostMasked}`
                  : ''}
              </p>
              <p className="font-sans text-slate-600 dark:text-[#94A3B8]">
                24-hour TOTP session active ({status.remainingText} remaining). Live NIFTY 50, SENSEX, BANKNIFTY, NIFTY IT, INDIA VIX, and Watchlist quotes refresh automatically.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleTestConnection()}
                disabled={testing || submitting}
                className="min-h-[36px] px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#253249] bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
              >
                {testing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{testing ? 'Testing...' : 'Test Connection'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDisconnect()}
                disabled={submitting}
                className="min-h-[36px] px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#253249] bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>End Session</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRelayUrl(status.userRelayUrl ?? '');
                  setEditingCreds(true);
                }}
                className="min-h-[36px] px-3 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#253249] text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
              >
                Update Keys
              </button>
            </div>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void handleConnect(e)} className="space-y-3" autoComplete="off">
          {status?.needsReentryAfterRestart && (
            <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-50 dark:bg-[#F59E0B]/10 text-xs text-amber-800 dark:text-amber-300">
              Server restarted without a fixed <span className="font-mono">SMARTAPI_VAULT_SECRET</span>. Please re-enter your credentials once, and consider setting <span className="font-mono">SMARTAPI_VAULT_SECRET</span> in Secrets / Env Vars so they persist across restarts.
            </div>
          )}

          {!showFullForm && status?.hasCredentials && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-[#253249] text-xs">
              <div className="font-mono text-slate-700 dark:text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>
                  Saved: Client <strong>{status.clientCodeMasked}</strong> · Key{' '}
                  <strong>{status.apiKeyMasked}</strong>
                  {status.source === 'env' ? ' (server env)' : ' (encrypted vault)'}
                </span>
                {status.relayConfigured && status.relayHostMasked && (
                  <span className="text-sky-700 dark:text-[#38BDF8]">
                    · Relay: {status.relayHostMasked} ({status.relaySource === 'env' ? 'server env' : 'vault'})
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setRelayUrl(status.userRelayUrl ?? '');
                    setEditingRelay((v) => !v);
                  }}
                  className="font-medium text-sky-600 dark:text-[#38BDF8] hover:underline whitespace-nowrap cursor-pointer"
                >
                  {editingRelay ? 'Hide Relay' : status.relayConfigured ? 'Edit Relay' : 'Add Relay URL'}
                </button>
                {status.source !== 'env' && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setRelayUrl(status.userRelayUrl ?? '');
                        setEditingCreds(true);
                      }}
                      className="font-medium text-[#3B82F6] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Update Keys
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCredentials()}
                      disabled={submitting}
                      className="inline-flex items-center gap-1 font-medium text-red-600 dark:text-[#EF4444] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      Remove
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {showFullForm && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label
                  htmlFor="smartapi-client"
                  className="block text-[11px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1"
                >
                  Client Code
                </label>
                <input
                  id="smartapi-client"
                  type="text"
                  value={clientCode}
                  onChange={(e) => setClientCode(e.target.value.toUpperCase())}
                  placeholder="e.g. A123456"
                  autoComplete="off"
                  className="w-full min-h-[40px] px-3 text-xs font-mono uppercase rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
                />
              </div>
              <div>
                <label
                  htmlFor="smartapi-apikey"
                  className="block text-[11px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1"
                >
                  SmartAPI Key
                </label>
                <input
                  id="smartapi-apikey"
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Market Data API Key"
                  autoComplete="new-password"
                  className="w-full min-h-[40px] px-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
                />
              </div>
              <div>
                <label
                  htmlFor="smartapi-mpin"
                  className="block text-[11px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1"
                >
                  MPIN / Password
                </label>
                <input
                  id="smartapi-mpin"
                  type="password"
                  inputMode="numeric"
                  value={mpin}
                  onChange={(e) => setMpin(e.target.value)}
                  placeholder="4-digit MPIN"
                  autoComplete="new-password"
                  className="w-full min-h-[40px] px-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
                />
              </div>
            </div>
          )}

          {(showFullForm || editingRelay) && (
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="smartapi-relay"
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-[#94A3B8]"
                >
                  <Globe className="w-3 h-3 text-slate-400" aria-hidden="true" />
                  <span>Custom Angel One Relay URL (Optional)</span>
                </label>
                {status?.envRelayConfigured && status.envRelayHostMasked && (
                  <span className="text-[11px] font-mono text-sky-600 dark:text-[#38BDF8]">
                    Server fallback: {status.envRelayHostMasked}
                  </span>
                )}
              </div>
              <input
                id="smartapi-relay"
                type="url"
                value={relayUrl}
                onChange={(e) => setRelayUrl(e.target.value)}
                placeholder="https://your-indian-relay.example.com (leave blank for server default / direct)"
                autoComplete="off"
                className="w-full min-h-[40px] px-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
              />
              <p className="mt-1 text-[11px] text-slate-500 dark:text-[#94A3B8]">
                HTTPS proxy base URL forwarding <span className="font-mono">/rest/...</span> paths to Angel One when hosting on cloud IPs outside India. Or set <span className="font-mono">SMARTAPI_RELAY_URL</span> in server secrets.
              </p>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
            <div className="sm:w-52">
              <label
                htmlFor="smartapi-totp"
                className="block text-[11px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1"
              >
                6-Digit TOTP (once every 24h)
              </label>
              <input
                id="smartapi-totp"
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={totp}
                onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                autoComplete="one-time-code"
                className="w-full min-h-[42px] px-3 text-sm font-mono tracking-[0.25em] rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-[#F8FAFC]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={submitting || testing}
                className="min-h-[42px] px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-white disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{showFullForm ? 'Save & Connect (24h)' : 'Connect with TOTP (24h)'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleTestConnection()}
                disabled={testing || submitting}
                className="min-h-[42px] px-3.5 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-50 dark:bg-[#0B1120] text-slate-700 dark:text-slate-200 hover:border-[#3B82F6] disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {testing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6]" aria-hidden="true" />
                ) : (
                  <Activity className="w-3.5 h-3.5 text-[#3B82F6]" aria-hidden="true" />
                )}
                <span>{testing ? 'Testing...' : 'Test Connection'}</span>
              </button>

              {editingCreds && status?.hasCredentials && (
                <button
                  type="button"
                  onClick={() => setEditingCreds(false)}
                  className="min-h-[42px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#253249] text-slate-600 dark:text-slate-300 whitespace-nowrap cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>

          <p className="inline-flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-[#94A3B8]">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Credentials and relay URL are encrypted on the server with AES-256-GCM before storage. Live NSE India fallback remains active whenever SmartAPI is disconnected.
              {status?.usingEphemeralKey
                ? ' Tip: set SMARTAPI_VAULT_SECRET in Secrets / Env Vars so saved credentials stay unlocked across restarts.'
                : ''}
            </span>
          </p>
        </form>
      )}

      {diagnostic && (
        <div
          aria-live="polite"
          className={`p-3.5 rounded-lg border text-xs space-y-2 ${
            diagnostic.reachable
              ? 'border-emerald-500/35 bg-emerald-50/70 dark:bg-emerald-500/10'
              : 'border-red-500/35 bg-red-50/70 dark:bg-[#EF4444]/10'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {diagnostic.reachable ? (
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] dark:text-[#22C55E] shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-[#DC2626] dark:text-[#EF4444] shrink-0" aria-hidden="true" />
              )}
              <span
                className={`font-semibold ${
                  diagnostic.reachable
                    ? 'text-emerald-800 dark:text-[#22C55E]'
                    : 'text-red-800 dark:text-[#EF4444]'
                }`}
              >
                {diagnostic.message}
              </span>
            </div>

            <div className="flex items-center gap-3 font-mono tabular-nums text-[11px] text-slate-600 dark:text-[#94A3B8] shrink-0">
              <span>Host: {diagnostic.targetHost}</span>
              <span>
                Latency:{' '}
                <strong className="text-slate-900 dark:text-[#F8FAFC]">
                  {diagnostic.latencyMs.toLocaleString('en-IN')} ms
                </strong>
              </span>
            </div>
          </div>

          {diagnostic.hint && (
            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              {diagnostic.hint}
            </p>
          )}

          {diagnostic.scripMaster && (
            <div className="pt-1.5 border-t border-slate-200/70 dark:border-[#253249] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-[#94A3B8]">
              <span>
                Scrip Master:{' '}
                <strong
                  className={
                    diagnostic.scripMaster.reachable
                      ? 'text-[#16A34A] dark:text-[#22C55E]'
                      : 'text-[#D97706] dark:text-[#F59E0B]'
                  }
                >
                  {diagnostic.scripMaster.reachable
                    ? 'Reachable'
                    : diagnostic.scripMaster.error || 'Unavailable'}
                </strong>
              </span>
              <span>{diagnostic.scripMaster.latencyMs.toLocaleString('en-IN')} ms</span>
            </div>
          )}
        </div>
      )}

      {actionError && !diagnostic && (
        <div className="p-3 rounded-lg border border-red-500/40 bg-red-50 dark:bg-[#EF4444]/10 text-xs text-red-700 dark:text-[#EF4444]">
          {actionError}
        </div>
      )}
      {actionNotice && (
        <div className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 text-xs text-emerald-700 dark:text-[#22C55E]">
          {actionNotice}
        </div>
      )}
    </div>
  );
}
