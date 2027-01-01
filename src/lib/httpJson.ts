/**
 * Safely parses an HTTP Response expected to carry JSON without throwing cryptic
 * `JSON.parse: unexpected character at line 1 column 1` errors when a proxy, CDN,
 * or serverless function returns HTML, plain text, or an empty error body.
 */
export async function readJsonSafe<T = Record<string, unknown>>(
  resp: Response,
  fallbackError?: string
): Promise<T> {
  const text = await resp.text();
  const trimmed = text.trim();
  const contentType = (resp.headers.get('content-type') || '').toLowerCase();

  if (!trimmed) {
    if (!resp.ok) {
      throw new Error(fallbackError || `Server returned empty response (HTTP ${resp.status}).`);
    }
    return {} as T;
  }

  const looksLikeJson =
    trimmed.startsWith('{') ||
    trimmed.startsWith('[') ||
    contentType.includes('application/json') ||
    contentType.includes('+json');

  if (!looksLikeJson) {
    const isHtml = /^<!doctype|^<html/i.test(trimmed);
    const snippet = isHtml ? '' : trimmed.replace(/\s+/g, ' ').slice(0, 140);
    throw new Error(
      fallbackError ||
        (resp.status >= 500
          ? `Server returned an unexpected response (HTTP ${resp.status}). Please retry in a moment.`
          : snippet
            ? `Unexpected non-JSON response (HTTP ${resp.status}): ${snippet}`
            : `Unexpected non-JSON response (HTTP ${resp.status}).`)
    );
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(
      fallbackError ||
        `Malformed JSON returned by server (HTTP ${resp.status}). Please retry in a moment.`
    );
  }
}

/**
 * Best-effort variant for non-critical background fetches or optional error payload inspection:
 * never throws on HTML/plain-text error pages, returning `null` instead.
 */
export async function tryReadJsonSafe<T = Record<string, unknown>>(
  resp: Response
): Promise<T | null> {
  try {
    return await readJsonSafe<T>(resp);
  } catch {
    return null;
  }
}
