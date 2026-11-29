// Pure helpers for the be-prepared-suggest Worker: no I/O, no secrets, no Cloudflare APIs.
// Everything here is unit-tested in Node (worker/test/worker.test.js).

/* ---------- pinned upstream settings (the client cannot change these) ---------- */
export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_VERSION = '2023-06-01';
export const MODEL = 'claude-haiku-5-5';
export const MAX_TOKENS = 700;
// NOTE: no `temperature`. Claude Haiku 5.5 returns a 400 for any temperature other than 1.
// Thinking is on by default on this model and counts toward max_tokens. Measured live
// (2026-11-29): with effort "low" alone, every call used all 700 tokens and the JSON was cut off.
// So thinking is disabled (accepted on Haiku 5.5 at effort low/medium/high); the whole
// 700-token budget goes to the short JSON answer.
export const EFFORT = 'low';
export const THINKING = Object.freeze({ type: 'disabled' });
export const UPSTREAM_TIMEOUT_MS = 15_000;

/* ---------- request limits ---------- */
export const MAX_PROMPT_BYTES = 12 * 1024;   // system + user, UTF-8 bytes
export const MAX_RAW_BODY_BYTES = 16 * 1024; // whole JSON body (prompt + JSON overhead)

export const DEFAULT_ALLOWED_ORIGINS =
  'http://localhost:*,http://127.0.0.1:*,https://weather-prd-prototype.vercel.app,https://aleyu0.github.io';

/* ---------- CORS / origin allowlist ---------- */

/**
 * Parse ALLOWED_ORIGINS ("a,b,c"). Each entry is an exact origin (https://x.vercel.app)
 * or a scheme+host with a port wildcard (http://localhost:*). Paths and other wildcards
 * are not supported and the entry is dropped.
 */
export function parseAllowedOrigins(value) {
  const raw = typeof value === 'string' && value.trim() ? value : DEFAULT_ALLOWED_ORIGINS;
  const rules = [];
  for (const part of raw.split(',')) {
    const entry = part.trim();
    if (!entry) continue;
    const anyPort = entry.endsWith(':*');
    try {
      const u = new URL(anyPort ? entry.slice(0, -2) : entry);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      if (u.pathname !== '/' || u.search || u.hash || u.username) continue;
      rules.push(anyPort
        ? { protocol: u.protocol, hostname: u.hostname, anyPort: true }
        : { origin: u.origin });
    } catch (_) { /* skip malformed entry */ }
  }
  return rules;
}

/**
 * True only if `origin` is a well-formed http(s) origin that matches a rule.
 * Missing Origin, "null" (file:// pages, sandboxed iframes) and anything with a path → false.
 */
export function isOriginAllowed(origin, rules) {
  if (typeof origin !== 'string' || !origin || origin === 'null') return false;
  let u;
  try { u = new URL(origin); } catch (_) { return false; }
  if (u.origin !== origin) return false; // must be exactly scheme://host[:port]
  return rules.some((r) => (r.anyPort
    ? r.protocol === u.protocol && r.hostname === u.hostname
    : r.origin === u.origin));
}

export function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/* ---------- request validation ---------- */

const utf8Bytes = (s) => new TextEncoder().encode(s).length;

/**
 * Validate an already-parsed JSON body. Only `system` and `user` are read;
 * every other field the client sends is ignored.
 * @returns {{ ok: true, system: string, user: string } | { ok: false }}
 */
export function validateSuggestBody(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return { ok: false };
  const { system, user } = body;
  if (typeof system !== 'string' || typeof user !== 'string') return { ok: false };
  if (!system.trim() || !user.trim()) return { ok: false };
  if (utf8Bytes(system) + utf8Bytes(user) > MAX_PROMPT_BYTES) return { ok: false };
  return { ok: true, system, user };
}

/**
 * Read a request body as text, giving up once it exceeds maxBytes.
 * Doesn't trust Content-Length alone (it can be absent with chunked encoding).
 * @returns {Promise<string|null>} text, or null if too large or unreadable
 */
export async function readBodyCapped(request, maxBytes = MAX_RAW_BODY_BYTES) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } catch (_) {
    return null;
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return new TextDecoder().decode(buf);
}

/* ---------- upstream request / response shaping ---------- */

/** The ONLY body this Worker ever sends upstream. */
export function buildAnthropicPayload(system, user) {
  return {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    thinking: THINKING,
    output_config: { effort: EFFORT },
    system,
    messages: [{ role: 'user', content: user }],
  };
}

/**
 * Turn an Anthropic Messages response into our contract.
 * Reads content blocks by type (thinking blocks may come first; they're dropped).
 * @returns {{ ok: true, value: object } | { ok: false, reason: string }}
 */
export function shapeAnthropicResponse(data, latencyMs) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.content)) {
    return { ok: false, reason: 'malformed_response' };
  }
  if (data.stop_reason === 'refusal') return { ok: false, reason: 'refusal' };
  const text = data.content
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('');
  if (!text.trim()) return { ok: false, reason: data.stop_reason === 'max_tokens' ? 'max_tokens_no_text' : 'empty_text' };
  const usage = data.usage || {};
  return {
    ok: true,
    value: {
      text,
      model: typeof data.model === 'string' ? data.model : MODEL,
      usage: {
        input_tokens: Number.isFinite(usage.input_tokens) ? usage.input_tokens : 0,
        output_tokens: Number.isFinite(usage.output_tokens) ? usage.output_tokens : 0,
      },
      latencyMs,
      stopReason: data.stop_reason ?? null, // "max_tokens" = text was cut off
    },
  };
}
