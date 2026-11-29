// Run from worker/:  npm test   (or: node --test 'test/*.test.js')
// No Cloudflare, no network, no real key. Upstream is a fake fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAllowedOrigins, isOriginAllowed, validateSuggestBody, readBodyCapped,
  buildAnthropicPayload, shapeAnthropicResponse, MAX_PROMPT_BYTES, MODEL, MAX_TOKENS,
} from '../src/lib.js';
import { handle } from '../src/handler.js';

const FAKE_KEY = 'PLACEHOLDER-not-a-real-key';
const ENV = { ANTHROPIC_API_KEY: FAKE_KEY, ALLOWED_ORIGINS: 'http://localhost:*,https://wx-demo.vercel.app' };
const RULES = parseAllowedOrigins(ENV.ALLOWED_ORIGINS);

const req = (body, { origin = 'http://localhost:5173', method = 'POST', path = '/suggest', headers = {} } = {}) =>
  new Request(`https://worker.test${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}), ...headers },
    body: method === 'POST' || method === 'PUT' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });

const okUpstream = (over = {}) => async () => new Response(JSON.stringify({
  model: 'claude-haiku-5-5',
  stop_reason: 'end_turn',
  content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: 'Bring an umbrella.' }],
  usage: { input_tokens: 120, output_tokens: 30 },
  ...over,
}), { status: 200, headers: { 'content-type': 'application/json' } });

// Capture console.log so we can assert nothing sensitive is logged.
function captureLogs() {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  return { lines, restore: () => { console.log = orig; } };
}

/* ---------- origin allowlist ---------- */
test('isOriginAllowed: localhost any port, exact vercel origin', () => {
  assert.ok(isOriginAllowed('http://localhost:5173', RULES));
  assert.ok(isOriginAllowed('http://localhost:8080', RULES));
  assert.ok(isOriginAllowed('http://localhost', RULES));
  assert.ok(isOriginAllowed('https://wx-demo.vercel.app', RULES));
});

test('isOriginAllowed: rejects lookalikes, wrong scheme, null, missing, paths', () => {
  for (const o of [
    'https://localhost:5173',            // wrong scheme
    'https://wx-demo.vercel.app.evil.com',
    'https://evil-wx-demo.vercel.app',
    'http://wx-demo.vercel.app',         // http, rule is https
    'https://wx-demo.vercel.app/path',
    'null', '', undefined, null, 'not a url',
  ]) assert.equal(isOriginAllowed(o, RULES), false, String(o));
});

test('parseAllowedOrigins: default when unset, drops malformed entries', () => {
  const d = parseAllowedOrigins(undefined);
  assert.ok(isOriginAllowed('http://127.0.0.1:3000', d));
  assert.ok(isOriginAllowed('https://weather-prd-prototype.vercel.app', d));
  assert.ok(isOriginAllowed('https://aleyu0.github.io', d));
  assert.equal(isOriginAllowed('https://evil.github.io', d), false);
  assert.equal(parseAllowedOrigins('ftp://x.com, https://ok.com/path, *, https://good.com').length, 1);
});

/* ---------- body validation ---------- */
test('validateSuggestBody: accepts system+user, ignores extra fields', () => {
  const v = validateSuggestBody({ system: 's', user: 'u', model: 'claude-opus-5-5', max_tokens: 99999 });
  assert.deepEqual(v, { ok: true, system: 's', user: 'u' });
});

test('validateSuggestBody: rejects missing, non-string, empty, arrays', () => {
  for (const b of [null, [], 'x', {}, { system: 's' }, { user: 'u' }, { system: 1, user: 'u' },
    { system: 's', user: ['u'] }, { system: '  ', user: 'u' }]) {
    assert.equal(validateSuggestBody(b).ok, false, JSON.stringify(b));
  }
});

test('validateSuggestBody: 12 KB combined limit (UTF-8 bytes)', () => {
  const half = 'a'.repeat(MAX_PROMPT_BYTES / 2);
  assert.equal(validateSuggestBody({ system: half, user: half }).ok, true);
  assert.equal(validateSuggestBody({ system: half, user: half + 'a' }).ok, false);
  // multi-byte chars count as bytes, not characters: 4100 × "é" (2 bytes) = 8200 bytes
  assert.equal(validateSuggestBody({ system: 'é'.repeat(4100), user: 'a'.repeat(4100) }).ok, false);
});

test('readBodyCapped: stops at the cap even without Content-Length', async () => {
  const big = new ReadableStream({ start(c) { for (let i = 0; i < 40; i++) c.enqueue(new Uint8Array(1024)); c.close(); } });
  const r = new Request('https://w.test/suggest', { method: 'POST', body: big, duplex: 'half' });
  assert.equal(await readBodyCapped(r, 16 * 1024), null);
});

/* ---------- payload + response shaping ---------- */
test('buildAnthropicPayload pins model/limits and never sends temperature', () => {
  const p = buildAnthropicPayload('sys', 'usr');
  assert.equal(p.model, MODEL);
  assert.equal(p.model, 'claude-haiku-5-5');
  assert.equal(p.max_tokens, MAX_TOKENS);
  assert.equal(p.max_tokens, 700);
  assert.equal('temperature' in p, false);
  assert.deepEqual(p.thinking, { type: 'disabled' });
  assert.deepEqual(p.output_config, { effort: 'low' });
  assert.deepEqual(p.messages, [{ role: 'user', content: 'usr' }]);
});

test('shapeAnthropicResponse: text blocks only, refusal and empty are errors', () => {
  const ok = shapeAnthropicResponse({ model: 'm', stop_reason: 'end_turn', content: [{ type: 'thinking' }, { type: 'text', text: 'Hi' }], usage: { input_tokens: 1, output_tokens: 2 } }, 5);
  assert.deepEqual(ok.value, { text: 'Hi', model: 'm', usage: { input_tokens: 1, output_tokens: 2 }, latencyMs: 5, stopReason: 'end_turn' });
  assert.equal(shapeAnthropicResponse({ stop_reason: 'refusal', content: [] }, 1).ok, false);
  assert.equal(shapeAnthropicResponse({ stop_reason: 'max_tokens', content: [{ type: 'thinking' }] }, 1).ok, false);
  assert.equal(shapeAnthropicResponse(null, 1).ok, false);
});

/* ---------- full handler ---------- */
test('POST /suggest success: contract shape + CORS + pinned upstream request', async () => {
  let sent;
  const fetch = async (url, init) => { sent = { url, init }; return okUpstream()(); };
  const res = await handle(req({ system: 'S', user: 'U', model: 'claude-opus-5-5', temperature: 0, max_tokens: 99999 }), ENV, { fetch });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  const body = await res.json();
  assert.equal(body.text, 'Bring an umbrella.');
  assert.equal(body.model, 'claude-haiku-5-5');
  assert.deepEqual(body.usage, { input_tokens: 120, output_tokens: 30 });
  assert.equal(typeof body.latencyMs, 'number');

  assert.equal(sent.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(sent.init.headers['anthropic-version'], '2023-06-01');
  const up = JSON.parse(sent.init.body);
  assert.equal(up.model, 'claude-haiku-5-5');       // client's model ignored
  assert.equal(up.max_tokens, 700);                 // client's max_tokens ignored
  assert.equal('temperature' in up, false);         // client's temperature ignored
});

test('disallowed or missing Origin → 403 with no CORS headers, upstream never called', async () => {
  let called = false;
  const fetch = async () => { called = true; return okUpstream()(); };
  for (const origin of ['https://evil.example', null, 'null']) {
    const res = await handle(req({ system: 'S', user: 'U' }, { origin }), ENV, { fetch });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'forbidden' });
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  }
  assert.equal(called, false);
});

test('OPTIONS preflight: 204 + CORS for allowed, 403 for others', async () => {
  const ok = await handle(req(null, { method: 'OPTIONS' }), ENV);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-methods'), 'POST, OPTIONS');
  const bad = await handle(req(null, { method: 'OPTIONS', origin: 'https://evil.example' }), ENV);
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
});

test('other routes and methods → 404', async () => {
  assert.equal((await handle(req({}, { path: '/' }), ENV)).status, 404);
  assert.equal((await handle(req({}, { path: '/v1/messages' }), ENV)).status, 404);
  assert.equal((await handle(req(null, { method: 'GET' }), ENV)).status, 404);
});

test('oversized / malformed bodies → 400 bad_request, upstream never called', async () => {
  let called = false;
  const fetch = async () => { called = true; return okUpstream()(); };
  const big = 'x'.repeat(MAX_PROMPT_BYTES);
  for (const body of [{ system: big, user: 'y' }, '{not json', { system: 'S' }, { system: 'S', user: 42 }]) {
    const res = await handle(req(body), ENV, { fetch });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'bad_request' });
  }
  // declared Content-Length over the raw cap is rejected before reading
  const res = await handle(req({ system: 'S', user: 'U' }, { headers: { 'content-length': '999999' } }), ENV, { fetch });
  assert.equal(res.status, 400);
  assert.equal(called, false);
});

test('timeout → 504 { error: "timeout" }', async () => {
  const hang = (_u, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  const res = await handle(req({ system: 'S', user: 'U' }), ENV, { fetch: hang, timeoutMs: 20 });
  assert.equal(res.status, 504);
  assert.deepEqual(await res.json(), { error: 'timeout' });
});

test('upstream errors never leak the upstream body; 429 → 503, 401 → 502', async () => {
  const leaky = (status) => async () => new Response(JSON.stringify({ error: { message: `secret detail ${FAKE_KEY}` } }), { status });
  for (const [up, want] of [[429, 503], [529, 503], [401, 502], [500, 502]]) {
    const res = await handle(req({ system: 'S', user: 'U' }), ENV, { fetch: leaky(up) });
    assert.equal(res.status, want);
    const text = await res.text();
    assert.equal(text, JSON.stringify({ error: 'upstream_error' }));
  }
  const thrown = await handle(req({ system: 'S', user: 'U' }), ENV, { fetch: async () => { throw new Error('ECONNRESET'); } });
  assert.equal(thrown.status, 502);
  const refusal = await handle(req({ system: 'S', user: 'U' }), ENV, { fetch: okUpstream({ stop_reason: 'refusal', content: [] }) });
  assert.equal(refusal.status, 502);
});

test('missing secret → 500 upstream_error, no upstream call', async () => {
  let called = false;
  const res = await handle(req({ system: 'S', user: 'U' }), { ALLOWED_ORIGINS: ENV.ALLOWED_ORIGINS }, { fetch: async () => { called = true; } });
  assert.equal(res.status, 500);
  assert.equal(called, false);
});

test('the key, prompts and headers never appear in responses or logs', async () => {
  const cap = captureLogs();
  const bodies = [];
  try {
    const cases = [
      [req({ system: 'SYSTEM-PROMPT-MARKER', user: 'USER-PROMPT-MARKER' }), okUpstream()],
      [req({ system: 'SYSTEM-PROMPT-MARKER', user: 'USER-PROMPT-MARKER' }), async () => new Response(`bad ${FAKE_KEY}`, { status: 500 })],
      [req({ system: 'SYSTEM-PROMPT-MARKER', user: 'USER-PROMPT-MARKER' }, { origin: 'https://evil.example' }), okUpstream()],
    ];
    for (const [r, fetch] of cases) bodies.push(await (await handle(r, ENV, { fetch })).text());
  } finally {
    cap.restore();
  }
  const everything = bodies.join('\n') + '\n' + cap.lines.join('\n');
  for (const secret of [FAKE_KEY, 'SYSTEM-PROMPT-MARKER', 'USER-PROMPT-MARKER', 'x-api-key', 'evil.example']) {
    assert.ok(!everything.includes(secret), `leaked: ${secret}`);
  }
  assert.ok(cap.lines.length >= 3, 'still logs metadata');
});
