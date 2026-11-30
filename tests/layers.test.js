// Run:  node --test 'tests/*.test.js'
// Layer changes (comfort, lib/layers.js) and the learned layer threshold (lib/comfort.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class MemoryStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
globalThis.localStorage = new MemoryStorage();

const { findLayerChanges, layerTiles } = require('../lib/layers.js');
const { computeLayerThreshold, explainLayerThreshold, LAYER_THRESHOLD_MIN_F: MIN, LAYER_THRESHOLD_MAX_F: MAX } = require('../lib/comfort.js');
const { evaluateRules } = require('../lib/rules.js');
const S = require('../lib/suggest.js');
const BP = require('../lib/storage.js');

const ctx = {};
vm.runInNewContext(`${fs.readFileSync(path.join(__dirname, '..', 'scenarios.js'), 'utf8')}\nthis.SCENARIOS = SCENARIOS;`, ctx);
const SCENARIOS = JSON.parse(JSON.stringify(ctx.SCENARIOS));
const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

/** Same shape as briefingContext() (state.js) for a scenario at its start time. */
function scenarioPayload(sc, { offsetF = 0, calendarAccess = true } = {}) {
  const c = sc.city;
  const now = c.nowHour * 60 + c.nowMinute;
  const hourly = c.hourlyTemps.map((temp, i) => ({ hour: (c.nowHour + i) % 24, temp, chanceOfRain: 0, gust: 5 }));
  const hoursBetween = (from, to) => {
    const out = [];
    for (let h = Math.floor(Math.max(from, now) / 60); h * 60 < to; h++) { const x = hourly.find((y) => y.hour === h % 24); if (x) out.push(x); }
    return out;
  };
  const feelsLike = c.details.feels.value;
  const daily = { temp: c.temp, feelsLike, uv: c.details.uv.value, humidity: c.details.humidity.value };
  const win = (hours, from, to) => ({
    maxTemp: Math.max(...hours.map((h) => h.temp)), minTemp: Math.min(...hours.map((h) => h.temp)),
    maxFeelsLike: Math.max(...hours.map((h) => h.temp)) + feelsLike - c.temp, minFeelsLike: Math.min(...hours.map((h) => h.temp)) + feelsLike - c.temp,
    maxUV: from < (c.sunsetH * 60) && to > c.sunriseH * 60 ? daily.uv : 0, maxGust: 5, maxRainChance: 0,
  });
  const events = !calendarAccess ? [] : sc.events.map((e, i) => {
    const start = toMin(e.start), end = toMin(e.end);
    const forecast = hoursBetween(start, end);
    return { id: `${sc.id}-${i}`, ...e, past: end <= now, forecast, window: end <= now ? null : win(forecast, start, end) };
  });
  const dayEnd = c.sunsetH * 60;
  const payload = {
    profile: { offsetF, sunSensitive: false, calendarAccess },
    now: `${String(c.nowHour).padStart(2, '0')}:${String(c.nowMinute).padStart(2, '0')}`,
    today: { temp: c.temp, feelsLike, daytime: win(hoursBetween(now, dayEnd), now, dayEnd) },
    alerts: c.alerts || [], events,
  };
  return { payload, daytimeHours: hoursBetween(now, dayEnd) };
}

const cold = SCENARIOS.find((s) => s.id === 'cold-commute');

test('cold commute: shed a layer early afternoon, add one for the walk home', () => {
  const { payload, daytimeHours } = scenarioPayload(cold, { offsetF: -6 });
  const r = findLayerChanges(payload, { offsetF: -6, layerThresholdF: 10 }, { daytimeHours });
  assert.equal(r.basis, 'events');
  assert.deepEqual(r.changes, [
    { direction: 'remove', atTime: '13:00', fromF: 41, toF: 63, eventId: 'cold-commute-2' },
    { direction: 'add', atTime: '17:30', fromF: 63, toF: 53, eventId: 'cold-commute-3' },
  ]);
  payload.today.layerChanges = r;
  const [tile] = layerTiles(payload);
  assert.deepEqual(tile, { type: 'layers', detail: 'Shed a layer ~13:00 (63°), add one by 17:30 (53°)', source: 'comfort', keepTimes: ['13:00', '17:30'] });
  assert.ok(tile.detail.length <= 60);
});

test('cold commute: indoor class hours are not checked (no tip while in class)', () => {
  const { payload } = scenarioPayload(cold);
  const r = findLayerChanges(payload, { layerThresholdF: 6 });
  assert.ok(r.changes.every((c) => toMin(c.atTime) < 9 * 60 || toMin(c.atTime) >= 12 * 60));
});

test('calendar off: daytime hours from now are walked instead', () => {
  const { payload, daytimeHours } = scenarioPayload(cold, { calendarAccess: false });
  const r = findLayerChanges(payload, { layerThresholdF: 10 }, { daytimeHours });
  assert.equal(r.basis, 'daytime');
  assert.equal(r.changes[0].direction, 'remove');
  assert.equal(r.changes[0].atTime, '10:00');
  assert.equal(r.changes.length, 1, 'daytime ends at sunset, before the evening drop');
});

test('flat day: no layer changes, no layers tile', () => {
  const flat = { now: '08:00', today: { temp: 65, feelsLike: 65 }, profile: { offsetF: 0 }, events: [] };
  const daytimeHours = Array.from({ length: 9 }, (_, i) => ({ hour: 8 + i, temp: 63 + (i % 3) }));
  const r = findLayerChanges(flat, {}, { daytimeHours });
  assert.deepEqual(r.changes, []);
  assert.deepEqual(layerTiles({ ...flat, today: { ...flat.today, layerChanges: r } }), []);
  assert.deepEqual(layerTiles({}), []);
});

test('at most one remove and one add (first crossing of each)', () => {
  const p = { now: '06:00', today: { temp: 50, feelsLike: 50 }, events: [] };
  const temps = [50, 61, 72, 60, 49, 62, 50];
  const r = findLayerChanges(p, { layerThresholdF: 10 }, { daytimeHours: temps.map((temp, i) => ({ hour: 6 + i, temp })) });
  assert.deepEqual(r.changes.map((c) => [c.direction, c.atTime]), [['remove', '07:00'], ['add', '09:00']]);
});

test('GUARDRAIL: runs warm vs runs cold get identical safety tiles; layer data stays out of the rules', () => {
  const warm = scenarioPayload(cold, { offsetF: 10 });
  const coldP = scenarioPayload(cold, { offsetF: -10 });
  warm.payload.today.layerChanges = findLayerChanges(warm.payload, { offsetF: 10, layerThresholdF: 14 }, warm);
  coldP.payload.today.layerChanges = findLayerChanges(coldP.payload, { offsetF: -10, layerThresholdF: 6 }, coldP);
  assert.deepEqual(evaluateRules(warm.payload), evaluateRules(coldP.payload));
  assert.notDeepEqual(warm.payload.today.layerChanges.changes, coldP.payload.today.layerChanges.changes, 'layer timing may differ');
  // layers is a comfort tile: never in the safety tiles, always ranked below them
  assert.ok(!evaluateRules(warm.payload).some((t) => t.type === 'layers'));
  const rules = ['sun', 'cold', 'heat'].map((type) => ({ type, detail: type, source: 'rule' }));
  const merged = S.mergeTiles([...rules, ...layerTiles(coldP.payload)], []);
  assert.deepEqual(merged.map((t) => t.type), ['sun', 'cold', 'heat'], 'safety tiles outrank layers');
});

test('merge: the AI may reword the layers tile (keeping the times); it stays a comfort tile', () => {
  const comfortTile = { type: 'layers', detail: 'Shed a layer around 13:00 (feels 63°)', source: 'comfort', keepTimes: ['13:00'] };
  const merge = (detail) => S.mergeTiles([{ type: 'sun', detail: 'UV 5', source: 'rule' }, comfortTile], [{ type: 'layers', detail }]).find((t) => t.type === 'layers');
  assert.deepEqual(merge('Jacket off for lunch at 13:00'), { ...comfortTile, detail: 'Jacket off for lunch at 13:00', aiDetail: true });
  assert.deepEqual(merge('Bring a jacket for the morning walk'), comfortTile, 'wording without the time is not used');
});

test('number check: the AI can cite layer change temperatures', () => {
  const { payload, daytimeHours } = scenarioPayload(cold, { offsetF: -6 });
  payload.today.layerChanges = findLayerChanges(payload, { offsetF: -6, layerThresholdF: 10 }, { daytimeHours });
  const allowed = S.collectAllowedNumbers(payload);
  assert.ok(S.checkNumbers(['Jacket off by 13:00 when it feels like 63°, back on at 53°'], allowed).ok);
  assert.ok(!S.checkNumbers(['It will feel like 88° at lunch'], allowed).ok);
});

/* ---------- learned threshold ---------- */
const fb = (rating, layersShown) => ({ rating, ...(layersShown === undefined ? {} : { layersShown }) });

test('threshold: default 10; missed swings lower it, mismatched tips raise it, just right keeps it', () => {
  assert.equal(computeLayerThreshold([]), 10);
  assert.equal(computeLayerThreshold([fb('too_cold', false), fb('too_hot', false)]), 8);
  assert.equal(computeLayerThreshold([fb('too_cold', true)]), 11);
  assert.equal(computeLayerThreshold([fb('just_right', true), fb('just_right', false), fb('got_burned', false)]), 10);
  assert.equal(computeLayerThreshold([fb('too_cold'), fb('too_hot')]), 10, 'entries without layersShown are ignored');
  const x = explainLayerThreshold([fb('too_cold', false), fb('just_right', true), fb('too_hot')]);
  assert.deepEqual([x.missed, x.matched, x.ignored, x.total], [1, 1, 1, 9]);
});

test('threshold: clamped to 6..14, only the last 10 ratings count', () => {
  assert.equal(computeLayerThreshold(Array(10).fill(fb('too_cold', false))), MIN);
  assert.equal(computeLayerThreshold(Array(10).fill(fb('too_hot', true))), MAX);
  const log = [...Array(10).fill(fb('too_cold', false)), ...Array(10).fill(fb('just_right', true))];
  assert.equal(computeLayerThreshold(log), 10);
  for (let i = 0; i < 200; i++) {
    const r = ['too_cold', 'too_hot', 'just_right', 'got_burned'][i % 4];
    const t = computeLayerThreshold(Array.from({ length: i % 15 }, (_, k) => fb(r, (k + i) % 3 === 0)));
    assert.ok(t >= MIN && t <= MAX);
  }
});

test('threshold: stored prefs recompute it from the log on every write; callers cannot set it', () => {
  localStorage.clear();
  BP.saveOnboarding({ clothingWeight: 'medium', calibration: 'just_right' }, 64);
  assert.equal(BP.getPrefs().layerThresholdF, 10);
  BP.addFeedback({ rating: 'too_cold', layersShown: false });
  BP.addFeedback({ rating: 'too_cold', layersShown: false });
  assert.equal(BP.getPrefs().layerThresholdF, 8);
  assert.equal(BP.getFeedback()[0].layersShown, false);
  BP.setPrefs({ layerThresholdF: 3 });
  assert.equal(BP.getPrefs().layerThresholdF, 8, 'derived, not settable');
  BP.addFeedback({ rating: 'too_hot', layersShown: true });
  assert.equal(BP.getPrefs().layerThresholdF, 9);
  BP.resetFeedback();
  assert.equal(BP.getPrefs().layerThresholdF, 10);
  BP.addFeedback({ rating: 'too_cold' });
  assert.equal(BP.getFeedback()[0].layersShown, null, 'optional field');
  assert.equal(BP.getPrefs().layerThresholdF, 10);
});
