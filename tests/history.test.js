// Run:  node --test 'tests/*.test.js'     (or: node tests/history.test.js)
// Persistent AI cache, generation history, per-run checks. In-memory localStorage stub, no network.

const test = require('node:test');
const assert = require('node:assert/strict');

class MemoryStorage {
  constructor() { this.m = new Map(); this.quota = Infinity; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { if (String(v).length > this.quota) throw new Error('QuotaExceededError'); this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  clear() { this.m.clear(); this.quota = Infinity; }
}
globalThis.localStorage = new MemoryStorage();

const H = require('../lib/history.js');
test.beforeEach(() => globalThis.localStorage.clear());

const aiResult = (over = {}) => ({
  promptVersion: 'v1', source: 'ai', reason: null, headline: 'Bring sunscreen for volleyball.',
  tiles: [{ type: 'sun', detail: 'UV 10 during Beach volleyball', source: 'rule' }],
  needs_clarification: null, usage: { input_tokens: 2000, output_tokens: 200 }, latencyMs: 900, stopReason: 'end_turn', raw: '{}',
  ...over,
});
const input = (over = {}) => ({
  events: [{ id: 'e1', title: 'Beach volleyball', setting: 'outdoor', past: false }],
  safetyTiles: [{ type: 'sun', detail: 'UV 10 during Beach volleyball' }],
  ...over,
});

/* ---------- cache ---------- */
test('cache: exact input hits, any change misses', () => {
  const key = H.cacheKey('v1', '{"a":1}');
  assert.equal(H.cacheGet(key), null);
  H.cacheSet(key, aiResult());
  assert.equal(H.cacheGet(key).result.headline, 'Bring sunscreen for volleyball.');
  assert.ok(H.cacheGet(key).at);
  assert.equal(H.cacheGet(H.cacheKey('v1', '{"a":2}')), null);
  assert.equal(H.cacheGet(H.cacheKey('v2', '{"a":1}')), null, 'new prompt version never reuses old answers');
});

test('cache: same key replaces (regenerate), survives a "reload" (new read)', () => {
  const key = H.cacheKey('v1', 'x');
  H.cacheSet(key, aiResult({ headline: 'first' }));
  H.cacheSet(key, aiResult({ headline: 'second' }));
  assert.equal(H.cacheSize(), 1);
  assert.equal(JSON.parse(localStorage.getItem('bp.aicache.v1'))[0].result.headline, 'second');
});

test('cache: bounded LRU; reading an entry keeps it fresh', () => {
  for (let i = 0; i < H.CACHE_MAX; i++) H.cacheSet(H.cacheKey('v1', `k${i}`), aiResult());
  H.cacheGet(H.cacheKey('v1', 'k0'));                   // touch the oldest
  H.cacheSet(H.cacheKey('v1', 'new'), aiResult());      // evicts k1, not k0
  assert.equal(H.cacheSize(), H.CACHE_MAX);
  assert.ok(H.cacheGet(H.cacheKey('v1', 'k0')));
  assert.equal(H.cacheGet(H.cacheKey('v1', 'k1')), null);
});

test('cache + history: corrupt storage returns defaults without throwing', () => {
  localStorage.setItem('bp.aicache.v1', '{broken');
  localStorage.setItem('bp.history.v1', '"not a list"');
  assert.doesNotThrow(() => {
    assert.equal(H.cacheGet(H.cacheKey('v1', 'x')), null);
    assert.equal(H.cacheSize(), 0);
    assert.deepEqual(H.getHistory(), []);
  });
});

test('quota exceeded: keeps the newest half instead of failing', () => {
  for (let i = 0; i < 10; i++) H.recordRun({ input: input(), result: aiResult({ headline: `run ${i}` }) });
  localStorage.quota = JSON.stringify(H.getHistory()).length; // next write won't fit as-is
  H.recordRun({ input: input(), result: aiResult({ headline: 'newest' }) });
  const runs = H.getHistory();
  assert.ok(runs.length < 11 && runs.length > 0);
  assert.equal(runs[runs.length - 1].result.headline, 'newest');
});

/* ---------- history ---------- */
test('recordRun stores input, output, trigger, scenario, checks and cost; bounded', () => {
  const r = H.recordRun({ input: input(), result: aiResult(), trigger: 'regenerate', scenarioId: 'beach-heat', scenarioLabel: 'Beach day' });
  assert.ok(r.id && r.at);
  assert.equal(r.trigger, 'regenerate');
  assert.equal(r.scenarioLabel, 'Beach day');
  assert.deepEqual(r.input, input());
  assert.ok(Array.isArray(r.checks) && r.checks.length === 5);
  assert.equal(r.costUSD, (2000 * 0.10 + 200 * 0.50) / 1e6);
  for (let i = 0; i < H.HISTORY_MAX + 5; i++) H.recordRun({ input: input(), result: aiResult() });
  assert.equal(H.getHistory().length, H.HISTORY_MAX);
  H.clearHistory();
  assert.deepEqual(H.getHistory(), []);
});

/* ---------- checks ---------- */
const status = (checks, id) => checks.find((c) => c.id === id).status;

test('checks: good AI run passes', () => {
  const c = H.evaluateRun(input(), aiResult());
  assert.equal(status(c, 'ai_output'), 'pass');
  assert.equal(status(c, 'safety_kept'), 'pass');
  assert.equal(status(c, 'clarify_unknown'), 'n/a');
  assert.equal(status(c, 'limits'), 'pass');
  assert.equal(status(c, 'preset_types'), 'pass');
});

test('checks: fallback fails ai_output with the reason; missing safety tile fails', () => {
  const c = H.evaluateRun(input(), aiResult({ source: 'fallback', reason: 'timeout', tiles: [] }));
  assert.equal(status(c, 'ai_output'), 'fail');
  assert.equal(c.find((x) => x.id === 'ai_output').detail, 'timeout');
  assert.equal(status(c, 'safety_kept'), 'fail');
});

test('checks: safety tile cut only by the 3-tile cap is a warning', () => {
  const four = input({ safetyTiles: ['alert', 'sun', 'heat', 'wind'].map((type) => ({ type, detail: type })) });
  const tiles = ['alert', 'sun', 'heat'].map((type) => ({ type, detail: type, source: 'rule' }));
  assert.equal(status(H.evaluateRun(four, aiResult({ tiles })), 'safety_kept'), 'warn');
});

test('checks: unknown events need a clarification question (AI runs only)', () => {
  const unk = input({ events: [{ id: 'e9', title: 'Party', setting: 'unknown', past: false }] });
  assert.equal(status(H.evaluateRun(unk, aiResult()), 'clarify_unknown'), 'fail');
  assert.equal(status(H.evaluateRun(unk, aiResult({ needs_clarification: { eventId: 'e9', question: 'Indoors?' } })), 'clarify_unknown'), 'pass');
  assert.equal(status(H.evaluateRun(unk, aiResult({ source: 'fallback', reason: 'x' })), 'clarify_unknown'), 'n/a');
});

test('checks: length limits and preset types', () => {
  const c = H.evaluateRun(input(), aiResult({ headline: 'h'.repeat(91), tiles: [{ type: 'pollen', detail: 'd'.repeat(61), source: 'ai' }] }));
  assert.equal(status(c, 'limits'), 'fail');
  assert.equal(status(c, 'preset_types'), 'fail');
});

test('cost estimate: null without usage', () => {
  assert.equal(H.estimateCostUSD(null), null);
  assert.equal(H.estimateCostUSD({ input_tokens: 1e6, output_tokens: 1e6 }), 0.60);
});

test('evaluateRun: an alert shown as the banner counts as a kept safety tile', () => {
  const inp = input({ alerts: [{ type: 'Heat Advisory' }], safetyTiles: [{ type: 'alert', detail: 'a' }, { type: 'sun', detail: 's' }] });
  const tiles = [{ type: 'sun', detail: 's', source: 'rule' }];
  assert.equal(status(H.evaluateRun(inp, aiResult({ tiles, alertBanner: true })), 'safety_kept'), 'pass');
});
