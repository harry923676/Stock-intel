import test from 'node:test';
import assert from 'node:assert/strict';
import { readJsonSafe, tryReadJsonSafe } from './httpJson.ts';

test('readJsonSafe parses valid JSON objects and arrays cleanly', async () => {
  const resp = new Response(JSON.stringify({ ok: true, count: 4 }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  const parsed = await readJsonSafe<{ ok: boolean; count: number }>(resp);
  assert.deepEqual(parsed, { ok: true, count: 4 });
});

test('readJsonSafe throws readable error on HTML fallback instead of JSON.parse error', async () => {
  const html = '<!doctype html><html><body>504 Gateway Timeout</body></html>';
  const resp = new Response(html, {
    status: 504,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
  await assert.rejects(
    () => readJsonSafe(resp),
    (err: Error) => !/JSON\.parse|Unexpected token/i.test(err.message) && /504/.test(err.message)
  );
});

test('readJsonSafe throws readable error on Vercel plain-text error body', async () => {
  const resp = new Response('A server error has occurred\nFUNCTION_INVOCATION_TIMEOUT', {
    status: 500,
    headers: { 'Content-Type': 'text/plain' },
  });
  await assert.rejects(
    () => readJsonSafe(resp),
    (err: Error) => !/JSON\.parse|Unexpected token/i.test(err.message) && /500/.test(err.message)
  );
});

test('tryReadJsonSafe returns null cleanly on non-JSON responses', async () => {
  const resp = new Response('<html>oops</html>', {
    status: 502,
    headers: { 'Content-Type': 'text/html' },
  });
  const out = await tryReadJsonSafe(resp);
  assert.equal(out, null);
});
