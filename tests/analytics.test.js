// Run:  node --test 'tests/*.test.js'
// Product analytics: the log (cap, never throws) and the metric math (dedupe per user per day,
// late check-in attribution, coverage, North Star drivers, p95, ops), plus eval metadata on runs.

const test = require('node:test');
const assert = require('node:assert/strict');

class MemoryStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
globalThis.localStorage = new MemoryStorage();

const A = require('../lib/analytics.js');
const H = require('../lib/history.js');
const { SAFETY_RULES_VERSION } = require('../lib/rules.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test.beforeEach(() => localStorage.clear());

const ev = (type, userId, localDate, extra = {}, over = {}) => ({ type, userId, localDate, at: `${localDate}T12:00:00.000Z`, extra, ...over });
const day = (u, d, { reply, calendar = false, override = false } = {}) => [
  ev('weather_open', u, d), ev('card_impression', u, d), ev('card_impression', u, d),
  ev('advice_view', u, d, {}, { usedCalendar: calendar }),
  ...(reply ? [ev('checkin_shown', u, d), ev('checkin_reply', u, d, { answer: reply, forDate: d })] : []),
  ...(override ? [ev('override', u, d, { choice: 'too_warm' })] : []),
];

/* ---------- log ---------- */
test('track: fills at/localDate/userId, rejects unknown types, caps the log', () => {
  const e = A.track({ type: 'weather_open', scenarioId: 'x' });
  assert.equal(e.type, 'weather_open');
  assert.match(e.localDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(e.userId, A.analyticsUserId());
  assert.equal(A.track({ type: 'nope' }), null);
  const many = Array.from({ length: A.ANALYTICS_MAX + 10 }, () => ev('card_impression', 'u', '2026-11-29'));
  localStorage.setItem(A.ANALYTICS_KEYS.log, JSON.stringify(many));
  A.track({ type: 'weather_open' });
  assert.equal(A.getAnalytics().length, A.ANALYTICS_MAX);
  assert.equal(A.getAnalytics().slice(-1)[0].type, 'weather_open', 'oldest dropped, newest kept');
});

test('log reads never throw: corrupt JSON, wrong shape, blocked storage', () => {
  localStorage.setItem(A.ANALYTICS_KEYS.log, '{oops');
  assert.deepEqual(A.getAnalytics(), []);
  localStorage.setItem(A.ANALYTICS_KEYS.log, JSON.stringify([null, 5, { type: 'advice_view' }, ev('advice_view', 'u', '2026-11-29')]));
  assert.equal(A.getAnalytics().length, 1);
  const saved = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
  try { assert.deepEqual(A.getAnalytics(), []); assert.doesNotThrow(() => A.track({ type: 'weather_open' })); assert.doesNotThrow(() => A.clearAnalytics()); }
  finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: saved }); }
});

test('trackOnce: one event per type + day + key', () => {
  assert.ok(A.trackOnce({ type: 'advice_view' }, 'k'));
  assert.equal(A.trackOnce({ type: 'advice_view' }, 'k'), null);
  assert.ok(A.trackOnce({ type: 'advice_view' }, 'other'));
  assert.equal(A.getAnalytics().length, 2);
});

/* ---------- metric math ---------- */
test('dedupe: each user counts once per step per day, however many events', () => {
  const D = '2026-11-29';
  const events = [...day('u1', D, { reply: 'both' }), ...day('u1', D, { reply: 'both' }), ...day('u2', D, { reply: 'neither' })];
  const m = A.computeMetrics(events, { date: D });
  assert.deepEqual(m.funnel, { opens: 2, impressions: 2, views: 2, checkins: 2, confirmed: 1 });
  assert.equal(m.northStar, 1);
});

test('late check-in replies count for the day they are about', () => {
  const events = [...day('u1', '2026-11-28'), ev('checkin_reply', 'u1', '2026-11-29', { answer: 'both', forDate: '2026-11-28' })];
  const d28 = A.computeMetrics(events, { date: '2026-11-28' });
  assert.equal(d28.funnel.checkins, 1);
  assert.equal(d28.northStar, 1);
  assert.equal(A.computeMetrics(events, { date: '2026-11-29' }).funnel.checkins, 0);
  assert.deepEqual(A.metricDates(events), ['2026-11-28'], 'the reply has no day of its own');
  assert.equal(A.computeMetrics(events).kpis.feedbackCoverage, 1);
});

test('North Star = viewers × check-in coverage × positive share', () => {
  const D = '2026-11-29';
  const events = [
    ...day('a', D, { reply: 'both' }), ...day('b', D, { reply: 'both' }), ...day('c', D, { reply: 'layers' }), ...day('d', D),
    ev('checkin_reply', 'e', D, { answer: 'both', forDate: D }), // replied without viewing: in the funnel, not the North Star
  ];
  const m = A.computeMetrics(events, { date: D });
  assert.equal(m.drivers.viewers, 4);
  assert.equal(m.drivers.checkinCoverage, 3 / 4);
  assert.equal(m.drivers.positiveShare, 2 / 3);
  assert.equal(m.northStar, 2);
  assert.equal(Math.round(m.drivers.viewers * m.drivers.checkinCoverage * m.drivers.positiveShare), m.northStar);
  assert.equal(m.funnel.confirmed, 3);
});

test('KPIs over all user-days: coverage, confirmed use, overrides, comfort feedback, calendar share', () => {
  const events = [
    ...day('u1', '2026-11-27', { reply: 'both', calendar: true }),
    ...day('u1', '2026-11-28', { reply: 'neither', override: true }),
    ...day('u1', '2026-11-29'),
    ...day('u2', '2026-11-29', { calendar: true }),
    ev('comfort_prompt_shown', 'u1', '2026-11-29', { eventId: 'a' }), ev('comfort_prompt_shown', 'u1', '2026-11-29', { eventId: 'b' }),
    ev('comfort_tap', 'u1', '2026-11-29', { rating: 'too_cold' }),
    ev('comfort_prompt_shown', 'u2', '2026-11-29', { eventId: 'a' }),
  ];
  const k = A.computeMetrics(events).kpis;
  assert.equal(k.adviceViewDays, 4);
  assert.equal(k.feedbackCoverage, 2 / 4);
  assert.equal(k.confirmedUseRate, 1 / 4);
  assert.equal(k.overrideRate, 1 / 4);
  assert.equal(k.comfortFeedbackRate, 1 / 2, 'per user per day: u1 tapped, u2 did not');
  assert.equal(k.calendarShare, 2 / 4);
});

test('empty log: zeros and nulls, no NaN', () => {
  const m = A.computeMetrics([]);
  assert.equal(m.date, null);
  assert.equal(m.northStar, 0);
  assert.equal(m.drivers.checkinCoverage, null);
  assert.equal(m.kpis.feedbackCoverage, null);
});

test('p95: nearest rank', () => {
  assert.equal(A.p95([]), null);
  assert.equal(A.p95([5]), 5);
  assert.equal(A.p95(Array.from({ length: 20 }, (_, i) => i + 1)), 19);
  assert.equal(A.p95(Array.from({ length: 100 }, (_, i) => 100 - i)), 95);
  assert.equal(A.p95([1, 2, null, 'x', 3]), 3);
});

test('ops: requests exclude "no URL" fallbacks; timeout rate; cost per usable task', () => {
  const run = (source, reason, extra = {}) => ({ result: { source, reason, latencyMs: extra.lat ?? null }, costUSD: extra.cost ?? null, visibleMs: extra.vis ?? null });
  const ops = A.opsMetrics([
    run('ai', null, { cost: 0.0002, vis: 1200, lat: 1100 }), run('ai', null, { cost: 0.0004, vis: 1800, lat: 1700 }),
    run('fallback', 'timeout', { vis: 20000 }), run('fallback', 'invalid_json', { cost: 0.0003, vis: 1500 }),
    run('fallback', 'no_suggest_url', { vis: 2 }),
  ]);
  assert.equal(ops.requests, 4);
  assert.equal(ops.timeoutRate, 1 / 4);
  assert.equal(ops.usable, 2);
  assert.ok(Math.abs(ops.costPerUsable - 0.00045) < 1e-12, 'all AI cost (incl. the rejected answer) / usable');
  assert.equal(ops.p95VisibleMs, 20000);
  assert.equal(ops.p95LatencyMs, 1700);
});

/* ---------- eval metadata ---------- */
test('history runs record model, prompt, safety rules and test data versions', () => {
  const ctx = {};
  vm.runInNewContext(`${fs.readFileSync(path.join(__dirname, '..', 'scenarios.js'), 'utf8')}\nthis.V = TEST_DATA_VERSION;`, ctx);
  assert.ok(typeof ctx.V === 'string' && ctx.V);
  assert.ok(typeof SAFETY_RULES_VERSION === 'string' && SAFETY_RULES_VERSION);
  const entry = H.recordRun({
    input: { safetyTiles: [], events: [] }, result: { source: 'ai', promptVersion: 'v2', model: 'claude-haiku-5-5', tiles: [], headline: 'x' },
    safetyRulesVersion: SAFETY_RULES_VERSION, testDataVersion: ctx.V, visibleMs: 1234,
  });
  assert.deepEqual([entry.model, entry.promptVersion, entry.safetyRulesVersion, entry.testDataVersion, entry.visibleMs],
    ['claude-haiku-5-5', 'v2', SAFETY_RULES_VERSION, ctx.V, 1234]);
});
