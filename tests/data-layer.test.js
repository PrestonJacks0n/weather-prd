// Run:  node --test 'tests/*.test.js'     (or: node tests/data-layer.test.js)
// Zero dependencies — uses Node's built-in test runner and an in-memory localStorage stub.

const test = require('node:test');
const assert = require('node:assert/strict');

/* ---------- localStorage stub ---------- */
class MemoryStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
globalThis.localStorage = new MemoryStorage();

const { PRESETS, rankTiles } = require('../lib/presets.js');
const { computeOffset, getSunThreshold } = require('../lib/comfort.js');
const BP = require('../lib/storage.js');

const fb = (...ratings) => ratings.map((rating) => ({ rating }));
test.beforeEach(() => globalThis.localStorage.clear());

/* ---------- computeOffset ---------- */
test('computeOffset: no feedback → calibration base only', () => {
  assert.equal(computeOffset({ calibration: 'too_hot' }, []), 4);
  assert.equal(computeOffset({ calibration: 'just_right' }, []), 0);
  assert.equal(computeOffset({ calibration: 'too_cold' }, null), -4);
  assert.equal(computeOffset(null, undefined), 0);
});

test('computeOffset: mixed feedback', () => {
  // +1.5 +1.5 -1.5 +0 +0 = +1.5, base 0
  assert.equal(computeOffset({ calibration: 'just_right' }, fb('too_hot', 'too_hot', 'too_cold', 'just_right', 'got_burned')), 1.5);
  // base -4, feedback +1.5 → -2.5
  assert.equal(computeOffset({ calibration: 'too_cold' }, fb('too_hot', 'too_hot', 'too_cold')), -2.5);
});

test('computeOffset: only the last 10 entries count', () => {
  const log = [...fb('too_cold', 'too_cold', 'too_cold', 'too_cold'), ...fb(...Array(10).fill('just_right'))];
  assert.equal(computeOffset({ calibration: 'just_right' }, log), 0);
});

test('computeOffset: feedback clamps at +6 and total clamps at +10', () => {
  const hot = fb(...Array(10).fill('too_hot')); // +15 → clamped to +6
  assert.equal(computeOffset({ calibration: 'just_right' }, hot), 6);
  assert.equal(computeOffset({ calibration: 'too_hot' }, hot), 10);
});

test('computeOffset: feedback clamps at -6 and total clamps at -10', () => {
  const cold = fb(...Array(10).fill('too_cold')); // -15 → clamped to -6
  assert.equal(computeOffset({ calibration: 'just_right' }, cold), -6);
  assert.equal(computeOffset({ calibration: 'too_cold' }, cold), -10);
});

test('computeOffset: rounds to 1 decimal and never returns -0', () => {
  const r = computeOffset({ calibration: 'just_right' }, fb('too_hot', 'too_cold'));
  assert.ok(Object.is(r, 0));
});

/* ---------- storage robustness ---------- */
test('corrupt JSON in localStorage returns defaults without throwing', () => {
  localStorage.setItem('bp.prefs.v1', '{not json');
  localStorage.setItem('bp.feedback.v1', 'oops]');
  localStorage.setItem('bp.events.v1', '');
  assert.doesNotThrow(() => {
    assert.deepEqual(BP.getPrefs(), BP.defaultPrefs());
    assert.deepEqual(BP.getFeedback(), []);
    assert.deepEqual(BP.getEvents(), []);
    BP.buildPrefsContext();
    BP.getPersonalFeelsLike(60);
  });
});

test('wrong shapes are sanitized (non-array log, bad entries, bad enums)', () => {
  localStorage.setItem('bp.prefs.v1', JSON.stringify({ clothingWeight: 'chainmail', calibration: 42 }));
  localStorage.setItem('bp.feedback.v1', JSON.stringify({ not: 'an array' }));
  localStorage.setItem('bp.events.v1', JSON.stringify([null, 5, { id: 'e1', setting: 'space' }]));
  assert.equal(BP.getPrefs().clothingWeight, 'medium');
  assert.equal(BP.getPrefs().calibration, 'just_right');
  assert.deepEqual(BP.getFeedback(), []);
  assert.equal(BP.getEvents().length, 1);
  assert.equal(BP.getEvents()[0].setting, 'unknown');
});

test('missing keys return defaults', () => {
  assert.deepEqual(BP.getPrefs(), BP.defaultPrefs());
  assert.deepEqual(BP.getFeedback(), []);
  assert.deepEqual(BP.getEvents(), []);
});

test('blocked localStorage never throws', () => {
  const saved = globalThis.localStorage;
  globalThis.localStorage = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  try {
    assert.doesNotThrow(() => {
      assert.deepEqual(BP.getPrefs(), BP.defaultPrefs());
      BP.saveOnboarding({ clothingWeight: 'light', calibration: 'too_hot' }, 60);
      BP.addFeedback({ rating: 'too_hot' });
      BP.resetAll();
    });
  } finally {
    globalThis.localStorage = saved;
  }
});

/* ---------- onboarding, feedback, offset recompute ---------- */
test('saveOnboarding stores answers and derives offset', () => {
  const p = BP.saveOnboarding({ clothingWeight: 'heavy', calibration: 'too_cold' }, 58);
  assert.equal(p.clothingWeight, 'heavy');
  assert.equal(p.calibrationTempF, 58);
  assert.equal(p.offsetF, -4);
  assert.ok(p.onboardedAt);
  assert.equal(BP.getPersonalFeelsLike(60), 56);
});

test('addFeedback is append-only and recomputes the offset from scratch', () => {
  BP.saveOnboarding({ clothingWeight: 'medium', calibration: 'just_right' }, 62);
  const a = BP.addFeedback({ rating: 'too_hot', feelsLikeF: 70, uv: 5, humidity: 40 });
  BP.addFeedback({ rating: 'too_hot' });
  assert.ok(a.id && a.at);
  assert.equal(a.eventId, null);
  assert.equal(BP.getFeedback().length, 2);
  assert.equal(BP.getPrefs().offsetF, 3);
  // offsetF passed in by a caller is ignored — it's always derived
  assert.equal(BP.setPrefs({ offsetF: 99 }).offsetF, 3);
  assert.equal(BP.addFeedback({ rating: 'freezing' }), null);
  assert.equal(BP.getFeedback().length, 2);
});

/* ---------- safety guardrail ---------- */
test('got_burned sets sunSensitive and lowers the sun threshold to 2', () => {
  BP.saveOnboarding({ clothingWeight: 'light', calibration: 'just_right', sunSensitive: false }, 70);
  assert.equal(BP.getUserSunThreshold(), 3);
  BP.addFeedback({ rating: 'got_burned', uv: 7 });
  assert.equal(BP.getPrefs().sunSensitive, true);
  assert.equal(BP.getUserSunThreshold(), 2);
  // cannot be switched back off while the burn is in the log
  assert.equal(BP.setPrefs({ sunSensitive: false }).sunSensitive, true);
  // the burn doesn't move the comfort offset
  assert.equal(BP.getPrefs().offsetF, 0);
});

test('getSunThreshold never exceeds 3', () => {
  assert.equal(getSunThreshold(null), 3);
  assert.equal(getSunThreshold({}), 3);
  assert.equal(getSunThreshold({ sunSensitive: 'yes' }), 3);
  assert.equal(getSunThreshold({ sunSensitive: true }), 2);
});

/* ---------- events ---------- */
test('addEvent / removeEvent / getEvents', () => {
  const ev = BP.addEvent({ title: 'Soccer', start: '2026-11-29T17:00:00Z', end: '2026-11-29T18:30:00Z', location: 'Park', setting: 'outdoor' });
  assert.ok(ev.id);
  BP.addEvent({ ...ev, title: 'Soccer (moved)' }); // same id → replaces
  assert.equal(BP.getEvents().length, 1);
  assert.equal(BP.getEvents()[0].title, 'Soccer (moved)');
  assert.equal(BP.removeEvent(ev.id), true);
  assert.equal(BP.removeEvent(ev.id), false);
  assert.deepEqual(BP.getEvents(), []);
});

/* ---------- LLM context ---------- */
test('buildPrefsContext sends counts, not the raw log', () => {
  BP.saveOnboarding({ clothingWeight: 'light', calibration: 'too_hot' }, 65);
  ['too_hot', 'too_hot', 'just_right', 'got_burned'].forEach((rating) => BP.addFeedback({ rating, eventId: 'secret-event' }));
  const ctx = BP.buildPrefsContext();
  assert.deepEqual(ctx, {
    clothingWeight: 'light',
    offsetF: 7,
    sunSensitive: true,
    recentRatings: { too_hot: 2, too_cold: 0, just_right: 1, got_burned: 1 },
  });
  assert.ok(!JSON.stringify(ctx).includes('secret-event'));
});

/* ---------- resets ---------- */
test('resetAll clears everything', () => {
  BP.saveOnboarding({ clothingWeight: 'light', calibration: 'too_hot' }, 65);
  BP.addFeedback({ rating: 'got_burned' });
  BP.addEvent({ title: 'x' });
  BP.resetAll();
  assert.deepEqual(BP.getPrefs(), BP.defaultPrefs());
  assert.deepEqual(BP.getFeedback(), []);
  assert.deepEqual(BP.getEvents(), []);
});

/* ---------- rankTiles ---------- */
test('rankTiles sorts by rank and caps at 3', () => {
  const out = rankTiles([
    { type: 'water', detail: 'd1' },
    { type: 'rain', detail: 'd2' },
    { type: 'alert', detail: 'd3' },
    { type: 'layers', detail: 'd4' },
    { type: 'sun', detail: 'd5' },
  ]);
  assert.deepEqual(out.map((t) => t.type), ['alert', 'sun', 'layers']);
});

test('rankTiles keeps input order for equal ranks', () => {
  const out = rankTiles([{ type: 'wind', detail: '' }, { type: 'rain', detail: '' }]);
  assert.deepEqual(out.map((t) => t.type), ['wind', 'rain']);
});

test('rankTiles maps unknown types to "other" and keeps AI titles', () => {
  const input = [{ type: 'pollen', title: 'Take allergy meds', detail: 'High pollen' }, { type: 'rain', detail: 'x' }];
  const out = rankTiles(input);
  assert.deepEqual(out.map((t) => t.type), ['rain', 'other']);
  assert.equal(out[1].title, 'Take allergy meds');
  assert.equal(input[0].type, 'pollen', 'input is not mutated');
  assert.deepEqual(rankTiles(null), []);
});

test('presets config is intact', () => {
  assert.equal(typeof PRESETS.version, 'number');
  assert.deepEqual(Object.keys(PRESETS.types), ['alert', 'sun', 'heat', 'cold', 'snow', 'ice', 'layers', 'rain', 'wind', 'water', 'air', 'other']);
  assert.equal(PRESETS.types.other.title, null);
  assert.equal(PRESETS.types.other.icon, 'sparkles');
});
