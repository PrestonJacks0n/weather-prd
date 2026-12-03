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
const { computeOffset, getSunThreshold, impliedShift, typicalRating, baseOffset, CLOTHING_COMFORT_F, COMFORT_BAND_F } = require('../lib/comfort.js');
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

test('computeOffset: entries with no temperature use the fixed ±1.5; total clamps at ±10', () => {
  const hot = fb(...Array(10).fill('too_hot')); // +15 → clamped to +10
  assert.equal(computeOffset({ calibration: 'just_right' }, hot), 10);
  assert.equal(computeOffset({ calibration: 'too_hot' }, fb('too_hot', 'too_hot')), 7);
  const cold = fb(...Array(10).fill('too_cold'));
  assert.equal(computeOffset({ calibration: 'just_right' }, cold), -10);
  assert.equal(computeOffset({ calibration: 'too_cold' }, fb('too_cold')), -5.5);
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
  // Cold in heavy layers at 58°F, where a typical person in heavy layers is comfortable (50–62°F) → runs cold
  const p = BP.saveOnboarding({ clothingWeight: 'heavy', calibration: 'too_cold' }, 58);
  assert.equal(p.clothingWeight, 'heavy');
  assert.equal(p.calibrationTempF, 58);
  assert.equal(p.offsetF, -8);
  assert.ok(p.onboardedAt);
  assert.equal(BP.getPersonalFeelsLike(60), 52);
});

test('addFeedback is append-only and recomputes the offset from scratch', () => {
  BP.saveOnboarding({ clothingWeight: 'medium', calibration: 'just_right' }, 62);
  const a = BP.addFeedback({ rating: 'too_hot', feelsLikeF: 70, uv: 5, humidity: 40 });
  BP.addFeedback({ rating: 'too_hot' });
  assert.ok(a.id && a.at);
  assert.equal(a.eventId, null);
  assert.equal(BP.getFeedback().length, 2);
  // 70°F is the top of the medium band: half the way to 71 (+0.5), then a legacy entry's fixed +1.5
  assert.equal(BP.getPrefs().offsetF, 2);
  // offsetF passed in by a caller is ignored — it's always derived
  assert.equal(BP.setPrefs({ offsetF: 99 }).offsetF, 2);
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
    offsetF: 10, // too warm in light clothes at 65°F (typical: too cold) → +13, capped at +10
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

/* ---------- clothing-aware comfort model ---------- */
const onb = (clothingWeight, calibration, calibrationTempF) => ({ clothingWeight, calibration, calibrationTempF });

test('comfort model: typical comfort per outfit (light 72, medium 64, heavy 56, ±6)', () => {
  assert.deepEqual(CLOTHING_COMFORT_F, { light: 72, medium: 64, heavy: 56 });
  assert.equal(COMFORT_BAND_F, 6);
  assert.equal(typicalRating(62, 'light'), 'too_cold');
  assert.equal(typicalRating(62, 'heavy'), 'just_right');
  assert.equal(typicalRating(95, 'light'), 'too_hot');
});

test('comfort model: only surprising answers move the baseline', () => {
  assert.equal(baseOffset(onb('light', 'too_hot', 62)), 10, 'hot in a T-shirt on a mild day → runs warm (16, capped)');
  assert.equal(impliedShift('too_hot', 62, 'light'), 16);
  assert.equal(baseOffset(onb('heavy', 'too_hot', 62)), 0, 'hot because overdressed → no signal');
  assert.equal(baseOffset(onb('light', 'too_hot', 95)), 0, 'hot on a hot day → no signal');
  assert.equal(baseOffset(onb('light', 'too_cold', 62)), 0, 'cold because underdressed → no signal');
  assert.equal(baseOffset(onb('heavy', 'too_cold', 62)), -10, 'cold in a coat → runs cold (−12, capped)');
  assert.equal(baseOffset(onb('light', 'just_right', 55)), 10, 'comfy in a T-shirt at 55°F → runs warm (11, capped)');
  assert.equal(baseOffset(onb('light', 'just_right', 95)), -10, 'comfy in a T-shirt at 95°F → runs cold');
  assert.equal(baseOffset(onb('medium', 'just_right', 64)), 0);
  assert.equal(baseOffset(onb('medium', 'too_hot', 66)), 4, 'mildly surprising → small shift (70 − 66)');
});

test('comfort model: no onboarding temperature → old fixed ±4', () => {
  assert.equal(baseOffset({ calibration: 'too_hot', clothingWeight: 'light' }), 4);
  assert.equal(baseOffset({ calibration: 'too_cold', calibrationTempF: null }), -4);
});

test('comfort model: feedback only moves the offset when it disagrees with the current model', () => {
  const p = onb('medium', 'just_right', 64); // base 0
  assert.equal(computeOffset(p, [{ rating: 'too_hot', feelsLikeF: 85 }]), 0, 'too hot at 85°F in medium: expected');
  assert.equal(computeOffset(p, [{ rating: 'too_cold', feelsLikeF: 45 }]), 0, 'too cold at 45°F: expected');
  // surprising: half the gap to the nearest explaining offset, at most 3°F
  assert.equal(computeOffset(p, [{ rating: 'too_hot', feelsLikeF: 68 }]), 1.5, 'too hot at 68°F: target +3, half → +1.5');
  assert.equal(computeOffset(p, [{ rating: 'too_hot', feelsLikeF: 60 }]), 3, 'too hot at 60°F: target +11, capped at 3');
  assert.equal(computeOffset(p, [{ rating: 'just_right', feelsLikeF: 45 }]), 3, 'fine at 45°F → runs warm');
  assert.equal(computeOffset(p, [{ rating: 'just_right', feelsLikeF: 85 }]), -3, 'fine at 85°F (in medium) → runs cold');
  // judged in the clothing worn at the time
  assert.equal(computeOffset(p, [{ rating: 'too_hot', feelsLikeF: 66, clothingWeight: 'heavy' }]), 0, 'too hot in a coat at 66°F: expected');
  assert.equal(computeOffset(p, [{ rating: 'too_hot', feelsLikeF: 66, clothingWeight: 'light' }]), 3, 'same day in a T-shirt: surprising');
  // judged against the user's own model: a warm-runner feeling hot in light clothes is pushed only within the cap
  const warm = onb('light', 'too_hot', 62); // base +10
  assert.equal(computeOffset(warm, [{ rating: 'too_hot', feelsLikeF: 70 }]), 10, 'expected for them');
  assert.equal(computeOffset(warm, [{ rating: 'too_cold', feelsLikeF: 66 }]), 7, 'surprising the other way → nudges back');
});

test('comfort model: judged against the offset learned so far, not the baseline', () => {
  const p = onb('medium', 'just_right', 64); // base 0
  // too hot at 66 → +2.5 (half of 71−66). At +2.5, 67°F feels like 69.5: just right in medium, so a
  // second "too hot" at 67 is still surprising, but "just right" at 67 now agrees.
  assert.equal(computeOffset(p, [{ rating: 'too_hot', feelsLikeF: 66 }, { rating: 'just_right', feelsLikeF: 67 }]), 2.5);
  assert.equal(computeOffset(p, [{ rating: 'too_hot', feelsLikeF: 66 }, { rating: 'too_hot', feelsLikeF: 67 }]), 3, 'a third of the way from +2.5 to +4');
});

test('comfort model: steps shrink as answers pile up (narrows in), and recompute from scratch', () => {
  const p = onb('medium', 'just_right', 64);
  const many = Array.from({ length: 10 }, () => ({ rating: 'too_hot', feelsLikeF: 64 })); // explained by +7
  const path = many.map((_, i) => computeOffset(p, many.slice(0, i + 1)));
  const steps = path.map((v, i) => Math.round((v - (i ? path[i - 1] : 0)) * 10) / 10);
  assert.deepEqual(path.slice(0, 4), [3, 4.3, 5, 5.4]);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i] <= steps[i - 1], `step ${i} not larger than the one before`);
  assert.ok(path[9] > 6 && path[9] <= 7, `converges toward +7, got ${path[9]}`);
  assert.equal(computeOffset(p, many), computeOffset(p, many));
});

test('comfort model: agreeing answers build confidence, so a later surprise moves it less', () => {
  const p = onb('medium', 'just_right', 64);
  const surprise = { rating: 'too_hot', feelsLikeF: 66 }; // target +5
  const agree = { rating: 'just_right', feelsLikeF: 64 };
  assert.equal(computeOffset(p, [surprise]), 2.5, 'first answer: half the gap');
  assert.equal(computeOffset(p, [agree, agree, agree, surprise]), 1, 'after 3 agreeing answers: a fifth');
});

test('comfort model: "just right" in the clothing we advised for heat or cold means the advice worked', () => {
  const p = onb('medium', 'too_cold', 62); // base −4
  // the rehearsal: too warm on a mild walk (usual clothes), then just right at a 98°F beach in light clothes as advised
  const walk = { rating: 'too_hot', feelsLikeF: 64, clothingWeight: 'medium', clothingSource: 'profile' };
  const beach = { rating: 'just_right', feelsLikeF: 98, clothingWeight: 'light', clothingSource: 'advice' };
  assert.equal(computeOffset(p, [walk]), -1);
  assert.equal(computeOffset(p, [walk, beach]), -1, 'beach: no change');
  // same answer in clothes they picked themselves is still evidence they run cold
  assert.ok(computeOffset(p, [walk, { ...beach, clothingSource: 'profile' }]) < -1);
  // cold side: just right at 30°F in the heavy layers we advised
  assert.equal(computeOffset(onb('medium', 'just_right', 64), [{ rating: 'just_right', feelsLikeF: 30, clothingWeight: 'heavy', clothingSource: 'advice' }]), 0);
  // "too warm" despite light clothes on a hot day is expected either way
  assert.equal(computeOffset(p, [{ ...beach, rating: 'too_hot' }]), -4);
});

test('feedback entries keep the clothing worn (and drop invalid values)', () => {
  BP.saveOnboarding({ clothingWeight: 'medium', calibration: 'just_right' }, 64);
  assert.equal(BP.addFeedback({ rating: 'too_hot', feelsLikeF: 60, clothingWeight: 'light' }).clothingWeight, 'light');
  assert.equal(BP.addFeedback({ rating: 'too_hot', feelsLikeF: 60, clothingWeight: 'kilt' }).clothingWeight, null);
  assert.equal(BP.addFeedback({ rating: 'too_hot', feelsLikeF: 90, clothingWeight: 'light', clothingSource: 'advice' }).clothingSource, 'advice');
  assert.equal(BP.addFeedback({ rating: 'too_hot', feelsLikeF: 90, clothingSource: 'guess' }).clothingSource, null);
});
