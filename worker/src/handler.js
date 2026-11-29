// Request flow for POST /suggest. Kept separate from index.js so Node tests can inject
// a fake fetch and a short timeout. Never logs or returns: the API key, request headers,
// request/prompt bodies, or upstream error bodies.

import {
  ANTHROPIC_URL, ANTHROPIC_VERSION, UPSTREAM_TIMEOUT_MS,
  parseAllowedOrigins, isOriginAllowed, corsHeaders,
  readBodyCapped, validateSuggestBody, buildAnthropicPayload, shapeAnthropicResponse,
} from './lib.js';

const ROUTE = '/suggest';

function json(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extraHeaders },
  });
}

/** Metadata-only structured log line. */
function log(fields) {
  console.log(JSON.stringify({ worker: 'be-prepared-suggest', ...fields }));
}

/**
 * @param {Request} request
 * @param {{ ANTHROPIC_API_KEY?: string, ALLOWED_ORIGINS?: string }} env
 * @param {{ fetch?: typeof fetch, timeoutMs?: number }} [deps]  test seams
 */
export async function handle(request, env, deps = {}) {
  const doFetch = deps.fetch || fetch;
  const timeoutMs = deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS;

  // 1. Route: exactly one path. Everything else is 404 (no CORS headers).
  const url = new URL(request.url);
  if (url.pathname !== ROUTE) return json(404, { error: 'not_found' });

  // 2. Origin allowlist. Unknown, missing or "null" Origin → 403 with NO CORS headers.
  const origin = request.headers.get('origin');
  if (!isOriginAllowed(origin, parseAllowedOrigins(env.ALLOWED_ORIGINS))) {
    log({ status: 403, error: 'forbidden' });
    return json(403, { error: 'forbidden' });
  }
  const cors = corsHeaders(origin);

  // 3. CORS preflight.
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  // 4. Only POST on the one route.
  if (request.method !== 'POST') return json(404, { error: 'not_found' }, cors);

  // 5. Body: size-capped read, JSON, { system, user } only, ≤ 12 KB combined.
  const raw = await readBodyCapped(request);
  let parsed = null;
  if (raw !== null) { try { parsed = JSON.parse(raw); } catch (_) { parsed = null; } }
  const v = validateSuggestBody(parsed);
  if (!v.ok) {
    log({ status: 400, error: 'bad_request' });
    return json(400, { error: 'bad_request' }, cors);
  }

  if (!env.ANTHROPIC_API_KEY) {
    log({ status: 500, error: 'upstream_error', reason: 'missing_secret' });
    return json(500, { error: 'upstream_error' }, cors);
  }

  // 6. Upstream call with a hard timeout.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  let upstream;
  let data;
  try {
    upstream = await doFetch(ANTHROPIC_URL, {
      method: 'POST',
      headers: {
        'x-api-key': env.ANTHROPIC_API_KEY,
        'anthropic-version': ANTHROPIC_VERSION,
        'content-type': 'application/json',
      },
      body: JSON.stringify(buildAnthropicPayload(v.system, v.user)),
      signal: controller.signal,
    });
    if (upstream.ok) data = await upstream.json();
    else await upstream.body?.cancel?.(); // discard the upstream error body unread
  } catch (err) {
    const timedOut = controller.signal.aborted || (err && err.name === 'AbortError');
    log({ status: timedOut ? 504 : 502, error: timedOut ? 'timeout' : 'upstream_error', latencyMs: Date.now() - started });
    return json(timedOut ? 504 : 502, { error: timedOut ? 'timeout' : 'upstream_error' }, cors);
  } finally {
    clearTimeout(timer);
  }
  const latencyMs = Date.now() - started;

  if (!upstream.ok) {
    // 429 / 529 (rate limited / overloaded) → 503 so the client can retry; other failures → 502.
    const status = upstream.status === 429 || upstream.status === 529 ? 503 : 502;
    log({ status, error: 'upstream_error', upstreamStatus: upstream.status, latencyMs });
    return json(status, { error: 'upstream_error' }, cors);
  }

  const shaped = shapeAnthropicResponse(data, latencyMs);
  if (!shaped.ok) {
    log({ status: 502, error: 'upstream_error', reason: shaped.reason, latencyMs });
    return json(502, { error: 'upstream_error' }, cors);
  }

  log({ status: 200, latencyMs, ...shaped.value.usage, stopReason: shaped.value.stopReason });
  return json(200, shaped.value, cors);
}
