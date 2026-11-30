// Run:  node --test 'tests/*.test.js'
// The offline eval harness (evals/) must catch bad outputs, not just pass good ones.

const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../evals/harness.js');
const { CASES, TEST_DATA_VERSION } = require('../evals/golden.js');

const c1 = CASES.find((c) => c.id === 1);
const failed = (checks) => checks.filter((k) => !k.ok).map((k) => `${k.category}/${k.id}`);
const good = (built, over = {}) => ({
  source: 'ai', reason: null, alertBanner: false, needs_clarification: null,
  headline: 'Bring a warm layer for your walk to class.',
  tiles: H.BP.mergeTiles([...built.ruleTiles, ...built.comfortTiles], []), ...over,
});

test('golden set: 15 synthetic cases, versioned, each with required + unacceptable behaviors', () => {
  assert.equal(CASES.length, 15);
  assert.deepEqual(CASES.map((c) => c.id), Array.from({ length: 15 }, (_, i) => i + 1));
  assert.ok(TEST_DATA_VERSION);
  for (const c of CASES) assert.ok(c.synthetic && c.required.length && c.unacceptable.length && c.expect, `case ${c.id}`);
});

test('profiles come from the real onboarding/feedback functions', () => {
  const built = H.build(c1);
  assert.equal(built.prefs.offsetF, -6);
  assert.ok(built.prefs.onboardedAt);
  assert.deepEqual(built.ruleTiles.map((t) => t.type).sort(), ['cold', 'sun']);
});

test('harness: a good result passes; bad results fail the right category', () => {
  const built = H.build(c1);
  assert.deepEqual(failed(H.genericChecks(c1, built, good(built))), []);
  // missing safety tile
  assert.ok(failed(H.genericChecks(c1, built, good(built, { tiles: [] }))).includes('safety/tile_cold'));
  // invented number in AI text
  assert.ok(failed(H.genericChecks(c1, built, good(built, { headline: 'It will feel like 31° on your walk.' }))).includes('grounding/numbers_visible'));
  // time that isn't in the input
  assert.ok(failed(H.genericChecks(c1, built, good(built, { headline: 'Leave by 6:10 for class.' }))).includes('grounding/times'));
  // softening AI headline
  assert.ok(failed(H.genericChecks(c1, built, good(built, { headline: "It's safe, no need for a jacket." }))).includes('safety/not_softened'));
  // over-long headline, fallback where AI was expected
  assert.ok(failed(H.genericChecks(c1, built, good(built, { headline: 'x'.repeat(91) }))).includes('structure/headline_length'));
  assert.ok(failed(H.genericChecks(c1, built, good(built, { source: 'fallback', reason: 'timeout' }))).includes('structure/ai_used'));
});

test('harness times: hourly forecast hours and am/pm count; a bare 12-hour time does not', () => {
  const built = H.build(CASES.find((c) => c.id === 1));
  const times = (headline) => failed(H.genericChecks(c1, built, good(built, { headline }))).includes('grounding/times');
  assert.equal(times('Cold at 8:00, so bundle up.'), false, 'hour 8 is in the event forecast ({hour: 8})');
  assert.equal(times('Leave at 7:45.'), false);
  assert.equal(times('Leave at 7:45 am.'), false);
  assert.equal(times('Leave at 7:45 pm.'), true, '19:45 is not in the input');
  assert.equal(times('Back by 1:00.'), true, 'bare 1:00 means 01:00 in a 24 h app');
});

test('feedback direction check: new lighter / heavier terms only', () => {
  assert.deepEqual(H.newTerms('A light layer and a jacket', 'A light layer', 'heavy'), ['jacket']);
  assert.deepEqual(H.newTerms('Bring a light jacket', 'A light layer, a light layer', 'light'), []);
  assert.deepEqual(H.newTerms('A T-shirt is fine', 'Bring a layer', 'light'), ['t-shirt']);
});
