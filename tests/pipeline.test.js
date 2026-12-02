// Run:  node --test 'tests/*.test.js'     (or: node tests/pipeline.test.js)
// Be Prepared pipeline: rules thresholds, event windows, number check, validation, merge, fallback.
// Zero dependencies; fetch is mocked, nothing touches the network.

const test = require('node:test');
const assert = require('node:assert/strict');

const { RULE_THRESHOLDS: T, summarizeWindow, evaluateRules, alertBanners } = require('../lib/rules.js');
const S = require('../lib/suggest.js');

/* ---------- fixtures ---------- */
// A window with nothing notable; tests override one field at a time.
const calm = (over = {}) => ({
  source: 'hourly', maxTemp: 68, minTemp: 62, maxFeelsLike: 68, minFeelsLike: 62,
  maxPersonalFeelsLike: 68, minPersonalFeelsLike: 62, maxUV: 1, minHumidity: 50,
  maxGust: 10, maxRainChance: 0, aqi: 40, precipEarlier: 0, ...over,
});
const outdoor = (window, over = {}) => ({ id: 'e1', title: 'Beach volleyball', start: '11:00', end: '15:00', setting: 'outdoor', past: false, window, ...over });
const payloadWith = ({ events = [], alerts = [], profile = {}, daytime = calm(), today = {} } = {}) => ({
  profile: { clothingWeight: 'medium', offsetF: 0, sunSensitive: false, recentRatings: {}, calendarAccess: true, onboarded: true, ...profile },
  location: 'Test City', now: '09:00',
  today: { temp: 84, condition: 'Sunny', hi: 96, lo: 72, feelsLike: 88, personalFeelsLike: 88, uv: 10, humidity: 48, wind: 6, gusts: 12, chanceOfRain: 0, aqi: 58, daytime, ...today },
  alerts, events,
});
const types = (tiles) => tiles.map((t) => t.type).sort();
const ruleFor = (w, over) => evaluateRules(payloadWith({ events: [outdoor(w)], ...over }));

/* ---------- rules: thresholds ---------- */
test('heat: feels-like ≥ 80 triggers, 79 does not', () => {
  assert.ok(types(ruleFor(calm({ maxFeelsLike: T.heatF }))).includes('heat'));
  assert.ok(!types(ruleFor(calm({ maxFeelsLike: T.heatF - 1, maxTemp: 79 }))).includes('heat'));
  assert.ok(types(ruleFor(calm({ maxTemp: 85, maxFeelsLike: 79 }))).includes('heat'), 'actual temp also counts');
});

test('cold: feels-like < 50 triggers, 50 does not', () => {
  assert.ok(types(ruleFor(calm({ minFeelsLike: 49 }))).includes('cold'));
  assert.ok(!types(ruleFor(calm({ minFeelsLike: 50, minTemp: 50 }))).includes('cold'));
});

test('sun: UV ≥ 3 normally, ≥ 2 when sun-sensitive', () => {
  assert.ok(types(ruleFor(calm({ maxUV: 3 }))).includes('sun'));
  assert.ok(!types(ruleFor(calm({ maxUV: 2 }))).includes('sun'));
  assert.ok(types(ruleFor(calm({ maxUV: 2 }), { profile: { sunSensitive: true } })).includes('sun'));
});

test('rain ≥ 40%, wind gusts ≥ 25 mph, air AQI > 100', () => {
  assert.ok(types(ruleFor(calm({ maxRainChance: 40 }))).includes('rain'));
  assert.ok(!types(ruleFor(calm({ maxRainChance: 39 }))).includes('rain'));
  assert.ok(types(ruleFor(calm({ maxGust: 25 }))).includes('wind'));
  assert.ok(!types(ruleFor(calm({ maxGust: 24 }))).includes('wind'));
  assert.ok(types(ruleFor(calm({ aqi: 101 }))).includes('air'));
  assert.ok(!types(ruleFor(calm({ aqi: 100 }))).includes('air'));
});

test('snow: any snowfall; ice: ≤ 32°F with rain/snow earlier', () => {
  assert.ok(types(ruleFor(calm({ snow: 0.5 }))).includes('snow'));
  assert.ok(types(ruleFor(calm({ minTemp: 32, minFeelsLike: 30, precipEarlier: 40 }))).includes('ice'));
  assert.ok(!types(ruleFor(calm({ minTemp: 33, minFeelsLike: 30, precipEarlier: 90 }))).includes('ice'));
  assert.ok(!types(ruleFor(calm({ minTemp: 30, minFeelsLike: 30, precipEarlier: 10 }))).includes('ice'), 'cold but dry');
});

test('alert: any official alert becomes a tile, even with no outdoor events', () => {
  const tiles = evaluateRules(payloadWith({
    events: [outdoor(calm(), { setting: 'indoor' })],
    alerts: [{ type: 'Heat Advisory', until: '20:00' }],
  }));
  assert.deepEqual(tiles, [{ type: 'alert', detail: 'Heat Advisory until 20:00', source: 'rule' }]);
});

test('details: plain tile line with the time; number + event in `more`; bare fact in `key`', () => {
  const tiles = ruleFor(calm({ maxUV: 10, maxGust: 31, maxRainChance: 60 }));
  const d = Object.fromEntries(tiles.map((t) => [t.type, t.detail]));
  assert.equal(d.sun, 'Before you head out at 11:00');
  assert.equal(d.wind, 'Gusts up to 31 mph at 11:00');
  assert.equal(d.rain, '60% chance of rain at 11:00');
  const sun = tiles.find((t) => t.type === 'sun');
  assert.equal(sun.more, 'UV reaches 10 during Beach volleyball (11:00–15:00), so put sunscreen on before you go.');
  assert.equal(sun.key, 'UV 10');
  assert.ok(tiles.every((t) => !/·/.test(t.detail)), 'no data-label separators');
  assert.ok(tiles.every((t) => t.detail.length <= 40));
  assert.ok(tiles.every((t) => t.source === 'rule'));
});

test('GUARDRAIL: "runs warm" and "runs cold" profiles get the same safety tiles (raw values only)', () => {
  const hot = calm({ maxTemp: 96, maxFeelsLike: 100, maxUV: 10 });
  const base = types(ruleFor(hot));
  for (const offsetF of [10, -10]) {
    const w = { ...hot, maxPersonalFeelsLike: 100 + offsetF, minPersonalFeelsLike: 62 + offsetF };
    const got = types(evaluateRules(payloadWith({ events: [outdoor(w)], profile: { offsetF, clothingWeight: 'light' } })));
    assert.deepEqual(got, base);
  }
  assert.ok(base.includes('heat') && base.includes('sun'));
  // A low personal feels-like on its own never suppresses heat
  const coolPersonal = { ...hot, maxPersonalFeelsLike: 70 };
  assert.ok(types(ruleFor(coolPersonal)).includes('heat'));
});

test('which windows: outdoor + unknown only, past skipped, daytime when no events', () => {
  const hotUV = calm({ maxUV: 9 });
  assert.deepEqual(types(ruleFor(hotUV, {})), ['sun']);
  assert.deepEqual(types(evaluateRules(payloadWith({ events: [outdoor(hotUV, { setting: 'unknown' })] }))), ['sun']);
  assert.deepEqual(evaluateRules(payloadWith({ events: [outdoor(hotUV, { setting: 'indoor' })] })), []);
  assert.deepEqual(evaluateRules(payloadWith({ events: [outdoor(null, { past: true })], daytime: calm({ maxGust: 30 }) })).map((t) => t.detail), ['Gusts up to 30 mph today']);
  assert.deepEqual(types(evaluateRules(payloadWith({ events: [], daytime: calm({ maxUV: 5 }) }))), ['sun']);
});

test('worst window wins when several events trigger the same type', () => {
  const tiles = evaluateRules(payloadWith({ events: [
    outdoor(calm({ maxUV: 4 }), { id: 'a', title: 'Coffee' }),
    outdoor(calm({ maxUV: 9 }), { id: 'b', title: 'Hike' }),
  ] }));
  assert.equal(tiles.find((t) => t.type === 'sun').more.startsWith('UV reaches 9 during Hike'), true);
});

/* ---------- event windows ---------- */
test('summarizeWindow: hourly maxima, estimated feels-like, personal offset, daily fields', () => {
  const w = summarizeWindow({
    hours: [{ temp: 90, chanceOfRain: 10, gust: 12 }, { temp: 96, chanceOfRain: 30, gust: 18 }],
    daily: { temp: 84, feelsLike: 88, uv: 10, humidity: 48, dewPoint: 62, aqi: 58 },
    daylight: true, offsetF: 4, precipEarlier: 30,
  });
  assert.equal(w.source, 'hourly');
  assert.equal(w.maxTemp, 96);
  assert.equal(w.maxFeelsLike, 100);          // 96 + (88 − 84)
  assert.equal(w.maxPersonalFeelsLike, 104);  // + offset 4
  assert.equal(w.maxGust, 18);
  assert.equal(w.maxRainChance, 30);
  assert.equal(w.maxUV, 10);
  assert.equal(w.minHumidity, 48);
  assert.equal(w.aqi, 58);
  assert.equal(w.maxHumidity, 48);
  assert.equal(w.dewPoint, 62);
  assert.deepEqual(w.dailyFields, ['maxUV', 'minHumidity', 'maxHumidity', 'dewPoint', 'aqi']);
});

test('summarizeWindow: daily source when no hourly data; UV 0 after dark', () => {
  const w = summarizeWindow({ hours: [], daily: { hi: 61, lo: 52, feelsLike: 51, uv: 4, humidity: 82, gusts: 18, chanceOfRain: 90 }, daylight: false });
  assert.equal(w.source, 'daily');
  assert.equal(w.maxTemp, 61);
  assert.equal(w.maxRainChance, 90);
  assert.equal(w.maxGust, 18);
  assert.equal(w.maxUV, 0);
});

/* ---------- number check ---------- */
const INPUT = S.buildUserInput(payloadWith({
  events: [outdoor(calm({ maxTemp: 96, maxUV: 10, maxRainChance: 60, maxGust: 18 }))],
  alerts: [{ type: 'Heat Advisory', until: '20:00', text: 'Heat index values up to 100 expected.' }],
}), [{ type: 'sun', detail: 'UV 10 during Beach volleyball' }]);
const allowed = S.collectAllowedNumbers(INPUT);
const nums = (text) => S.checkNumbers([text], allowed);

test('number check: payload numbers pass, within ±1', () => {
  for (const t of ['Up to 96°F at the beach', 'UV 10 by noon', '60% chance of rain', 'gusts to 18 mph',
    'Feels like 97° later', 'heat index up to 100°', 'AQI of 58 today', 'UV index is 10']) {
    assert.ok(nums(t).ok, t);
  }
});

test('number check: invented measured numbers fail', () => {
  for (const t of ['Up to 105°F', 'UV 12 midday', '75% chance of rain', 'gusts to 40 mph', 'AQI 150', 'about 50 degrees']) {
    const r = nums(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.bad.length > 0);
  }
});

test('number check: units must match (UV 12 cannot borrow a 12 mph gust)', () => {
  assert.ok(allowed.mph.includes(12));
  assert.equal(nums('UV 12 at noon').ok, false);
  assert.equal(nums('60°F by evening').ok, false, '60 is a rain chance, not a temperature');
  assert.ok(nums('60% chance of rain').ok);
});

test('number check: ranges check both ends; times and unitless numbers pass', () => {
  assert.ok(nums('Between 95–96°F').ok);
  assert.equal(nums('Between 70–96°F').ok, false);
  assert.ok(nums('Leave at 17:30, back by 6').ok);
  assert.ok(nums('Bring SPF 50 and 2 bottles').ok);
  assert.equal(nums('Reapply at 13:00 when it hits 13°').ok, false, 'clock times are not allowed measurements');
});

/* ---------- validation ---------- */
const aiText = (obj) => JSON.stringify(obj);
const good = { headline: 'Hot beach day: sunscreen and water for volleyball.', tiles: [{ type: 'water', detail: 'Bring water to Beach volleyball, up to 96°F' }], needs_clarification: null };

test('validate: accepts good JSON, strips code fences', () => {
  assert.ok(S.validateAIResponse(aiText(good), INPUT).ok);
  const fenced = S.validateAIResponse('```json\n' + aiText(good) + '\n```', INPUT);
  assert.ok(fenced.ok);
  assert.equal(fenced.value.tiles[0].type, 'water');
});

test('validate: drops unknown types and untitled "other", trims long text', () => {
  const v = S.validateAIResponse(aiText({
    headline: 'x'.repeat(120),
    tiles: [{ type: 'pollen', detail: 'High pollen' }, { type: 'other', detail: 'No title' },
      { type: 'other', title: 'Hat', detail: 'y'.repeat(80) }, { type: 'layers', detail: 'Light layers' }],
    needs_clarification: null,
  }), INPUT);
  assert.ok(v.ok);
  assert.deepEqual(v.value.tiles.map((t) => t.type), ['other', 'layers']);
  assert.equal(v.value.tiles[0].detail.length, 44);
  assert.equal(v.value.tiles[0].more, 'y'.repeat(80), 'full text moves to the details sheet');
  assert.equal(v.value.tiles[0].clipped, true);
  assert.equal(v.value.headline.length, 90);
});

test('validate: one bad number rejects the whole response', () => {
  const v = S.validateAIResponse(aiText({ ...good, tiles: [...good.tiles, { type: 'layers', detail: 'Cools to 45°F later' }] }), INPUT);
  assert.equal(v.ok, false);
  assert.match(v.reason, /^number_check: 45°F/);
});

test('validate: invalid JSON / shape; clarification must name a real event', () => {
  assert.equal(S.validateAIResponse('Sure! Here is your briefing.', INPUT).reason, 'invalid_json');
  assert.equal(S.validateAIResponse(aiText({ tiles: [] }), INPUT).reason, 'invalid_shape');
  const unknownEvent = S.validateAIResponse(aiText({ ...good, needs_clarification: { eventId: 'nope', question: 'Indoors?' } }), INPUT);
  assert.equal(unknownEvent.value.needs_clarification, null);
  const real = S.validateAIResponse(aiText({ ...good, needs_clarification: { eventId: 'e1', question: 'Is it indoors?' } }), INPUT);
  assert.deepEqual(real.value.needs_clarification, { eventId: 'e1', question: 'Is it indoors?' });
});

/* ---------- merge ---------- */
test('merge: dedupe by type, AI detail wins but rule tile stays; AI cannot remove rule tiles', () => {
  const rules = [{ type: 'sun', detail: 'UV 10 during X', source: 'rule' }, { type: 'alert', detail: 'Heat Advisory until 20:00', source: 'rule' }];
  const ai = [{ type: 'sun', detail: 'SPF 30+ before X, UV 10' }, { type: 'water', detail: 'Bring 2 bottles' }, { type: 'sun', detail: 'dup' }];
  const out = S.mergeTiles(rules, ai);
  assert.deepEqual(out.map((t) => t.type), ['alert', 'sun', 'water']);
  const sun = out.find((t) => t.type === 'sun');
  assert.deepEqual(sun, { type: 'sun', detail: 'SPF 30+ before X, UV 10', source: 'rule', aiDetail: true });
  assert.equal(out.find((t) => t.type === 'water').source, 'ai');
  assert.deepEqual(S.mergeTiles(rules, []).map((t) => t.type), ['alert', 'sun'], 'AI returning nothing keeps rule tiles');
});

test('merge: rank order and cap at 3 (safety outranks gear)', () => {
  const out = S.mergeTiles([{ type: 'wind', detail: 'w', source: 'rule' }], [
    { type: 'water', detail: 'a' }, { type: 'layers', detail: 'b' }, { type: 'heat', detail: 'c' },
  ]);
  assert.deepEqual(out.map((t) => t.type), ['heat', 'layers', 'wind']);
});

/* ---------- runSuggest: success + fallbacks (mocked fetch) ---------- */
const PAYLOAD = payloadWith({
  events: [outdoor(calm({ maxTemp: 96, maxFeelsLike: 100, maxUV: 10 }))],
  alerts: [{ type: 'Heat Advisory', until: '20:00' }],
});
const RULES = evaluateRules(PAYLOAD);
const workerOk = (text) => async () => new Response(JSON.stringify({ text, model: 'claude-haiku-5-5', usage: { input_tokens: 900, output_tokens: 80 }, latencyMs: 1234, stopReason: 'end_turn' }), { status: 200 });
const run = (fetchImpl, extra = {}) => S.runSuggest({ payload: PAYLOAD, ruleTiles: RULES, url: 'https://w.test/suggest', fetchImpl, ...extra });

test('runSuggest: success → source ai, merged tiles, usage + latency, exact request body', async () => {
  let sent;
  const fetchImpl = async (url, init) => { sent = JSON.parse(init.body); return workerOk(aiText({
    headline: 'Heat advisory today, so plan volleyball around the sun.',
    tiles: [{ type: 'water', detail: 'Bring water to volleyball, up to 96°F' }],
    needs_clarification: null,
  }))(); };
  const r = await run(fetchImpl);
  assert.equal(r.source, 'ai');
  assert.equal(r.reason, null);
  assert.equal(r.promptVersion, 'v4');
  assert.equal(r.alertBanner, true);
  assert.deepEqual(r.tiles.map((t) => t.type), ['sun', 'heat', 'water']); // alert is the banner, so the AI water tile gets its slot
  assert.deepEqual(r.usage, { input_tokens: 900, output_tokens: 80 });
  assert.equal(r.latencyMs, 1234);
  assert.ok(typeof r.raw === 'string');
  assert.equal(sent.system, S.SYSTEM_PROMPT);
  assert.deepEqual(Object.keys(sent).sort(), ['system', 'user']);
  assert.deepEqual(JSON.parse(sent.user).safetyTiles, RULES.map(({ type, detail, more }) => (more ? { type, detail, more } : { type, detail })));
});

test('runSuggest: every failure falls back to rule tiles + template headline with a reason', async () => {
  const cases = [
    ['worker_upstream_error', async () => new Response(JSON.stringify({ error: 'upstream_error' }), { status: 502 })],
    ['worker_forbidden', async () => new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 })],
    ['network_error', async () => { throw new TypeError('Failed to fetch'); }],
    ['invalid_json', workerOk('I think you should wear sunscreen!')],
    ['number_check: 104°F', workerOk(aiText({ headline: 'Scorching 104°F today.', tiles: [], needs_clarification: null }))],
  ];
  for (const [reason, fetchImpl] of cases) {
    const r = await run(fetchImpl);
    assert.equal(r.source, 'fallback', reason);
    assert.equal(r.reason, reason);
    assert.deepEqual(r.tiles, S.mergeTiles(RULES, [], { alertBanner: true }));
    assert.equal(r.alertBanner, true);
    assert.equal(r.headline, 'Heat Advisory until 20:00. Sunny, high of 96°.');
    assert.equal(r.needs_clarification, null);
  }
});

test('runSuggest: cut-off model output is reported as truncated', async () => {
  const cut = async () => new Response(JSON.stringify({ text: '{"headline": "Heat advisory today, so', usage: { input_tokens: 2000, output_tokens: 700 }, latencyMs: 4000, stopReason: 'max_tokens' }), { status: 200 });
  const r = await run(cut);
  assert.equal(r.source, 'fallback');
  assert.equal(r.reason, 'truncated (invalid_json)');
  assert.equal(r.stopReason, 'max_tokens');
  assert.equal(r.usage.output_tokens, 700);
});

test('runSuggest: timeout and missing URL fall back', async () => {
  const hang = (_u, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  assert.equal((await run(hang, { timeoutMs: 20 })).reason, 'timeout');
  assert.equal((await S.runSuggest({ payload: PAYLOAD, ruleTiles: RULES, url: '' })).reason, 'no_suggest_url');
});

test('fallback headline: nothing needed vs some tiles (numbers come from the payload)', () => {
  const p = payloadWith({ today: { condition: 'Cloudy', hi: 61 } });
  assert.equal(S.fallbackHeadline(p, []), 'Cloudy, high of 61°. Nothing special needed today.');
  assert.equal(S.fallbackHeadline(p, [{ type: 'rain' }]), 'Cloudy, high of 61°. A few things to plan for today.');
});

test('system prompt is versioned and pins the response shape', () => {
  assert.equal(S.PROMPT_VERSION, 'v4');
  assert.match(S.SYSTEM_PROMPT, /^You are Be Prepared/);
  assert.match(S.SYSTEM_PROMPT, /"more": string\}\], "needs_clarification": null \| \{"eventId": string, "question": string\}\}$/);
});

/* ---------- official alert banner ---------- */
const HEAT_ALERT = {
  type: 'Heat Advisory', source: 'National Weather Service', severity: 'moderate', until: '20:00',
  text: 'Heat index values up to 100 expected. Drink plenty of fluids and stay out of the sun when possible.',
  url: 'https://alerts.weather.gov',
};

test('alert banner: full original text, agency and url, untouched', () => {
  assert.deepEqual(alertBanners([HEAT_ALERT]), [{
    title: 'Heat Advisory', text: HEAT_ALERT.text, source: 'National Weather Service',
    severity: 'moderate', until: '20:00', url: 'https://alerts.weather.gov',
  }]);
  const long = 'x'.repeat(500);
  assert.equal(alertBanners([{ type: 'Flood Watch', text: long, source: 'NWS' }])[0].text, long, 'never trimmed');
  assert.equal(alertBanners([{ type: 'Flood Watch' }])[0].url, null, 'no url → no Details link');
  assert.equal(alertBanners([{ type: 'X', url: 'javascript:alert(1)' }])[0].url, null, 'only http(s) links');
  assert.deepEqual(alertBanners([]), []);
  assert.deepEqual(alertBanners(undefined), []);
});

test('alert banner: present for every profile (runs warm, runs cold, sun-sensitive, calendar off)', async () => {
  const hot = calm({ maxTemp: 96, maxFeelsLike: 100, maxUV: 10 });
  const profiles = {
    runsWarm: { profile: { offsetF: 10 }, events: [outdoor(hot)] },
    runsCold: { profile: { offsetF: -10 }, events: [outdoor(hot)] },
    sunSensitive: { profile: { sunSensitive: true }, events: [outdoor(hot)] },
    calendarOff: { profile: { calendarAccess: false }, events: [] },
  };
  const aiAlertTile = workerOk(aiText({ headline: 'Heat advisory, so take it easy outside.', tiles: [{ type: 'alert', detail: 'Heat Advisory until 20:00' }], needs_clarification: null }));
  for (const [name, o] of Object.entries(profiles)) {
    const payload = payloadWith({ ...o, alerts: [HEAT_ALERT] });
    const rules = evaluateRules(payload);
    assert.deepEqual(alertBanners(payload.alerts), alertBanners([HEAT_ALERT]), `${name}: banner data`);
    assert.ok(S.buildUserInput(payload, rules).safetyTiles.some((t) => t.type === 'alert'), `${name}: AI still gets the alert`);
    for (const fetchImpl of [aiAlertTile, async () => { throw new TypeError('offline'); }]) {
      const r = await S.runSuggest({ payload, ruleTiles: rules, url: 'https://w.test/suggest', fetchImpl });
      assert.equal(r.alertBanner, true, `${name} (${r.source}): banner on`);
      assert.ok(!r.tiles.some((t) => t.type === 'alert'), `${name} (${r.source}): no duplicate alert tile`);
    }
  }
});

test('alert banner: hiding the alert tile frees its slot for the next safety tile, AI input unchanged', () => {
  const rules = ['alert', 'sun', 'heat', 'cold', 'wind'].map((type) => ({ type, detail: type, source: 'rule' }));
  assert.deepEqual(S.mergeTiles(rules, []).map((t) => t.type), ['alert', 'sun', 'heat'], 'no banner: alert takes a slot');
  assert.deepEqual(S.mergeTiles(rules, [], { alertBanner: true }).map((t) => t.type), ['sun', 'heat', 'cold'], 'banner: cold is not cut');
  const payload = payloadWith({ alerts: [HEAT_ALERT] });
  assert.deepEqual(S.buildUserInput(payload, rules).safetyTiles.map((t) => t.type), ['alert', 'sun', 'heat', 'cold', 'wind']);
  assert.equal(S.hasAlertBanner(payload), true);
  assert.equal(S.hasAlertBanner(payloadWith()), false);
});

test('cache namespace changes with the merge, not only the prompt', () => {
  assert.notEqual(S.CACHE_VERSION, S.PROMPT_VERSION);
  assert.ok(S.CACHE_VERSION.startsWith(S.PROMPT_VERSION));
});

/* ---------- tile line vs details-sheet text (`more`) ---------- */
test('merge: a too-long AI line keeps the rule line but its full text goes to `more`', () => {
  const rules = [{ type: 'sun', detail: 'UV 2 · 13:00–15:00', more: 'UV 2 during Studio tour (13:00–15:00)', source: 'rule' }];
  const v = S.validateAIResponse(aiText({ headline: 'Mild day.', tiles: [{ type: 'sun', detail: 'UV 2 during Studio lot walking tour (13:00-15:00). Sunscreen before you go.' }], needs_clarification: null }), INPUT);
  assert.ok(v.ok);
  const [t] = S.mergeTiles(rules, v.value.tiles);
  assert.equal(t.detail, 'UV 2 · 13:00–15:00', 'tile keeps the short rule line');
  assert.match(t.more, /Sunscreen before you go\.$/, 'full AI text is in the details sheet');
  assert.equal(t.source, 'rule');
});

test('merge: AI `more` that softens a safety tile is dropped; a good one is used', () => {
  const rules = [{ type: 'sun', detail: 'UV 10 · 11:00–15:00', more: 'UV 10 during Beach volleyball (11:00–15:00)', source: 'rule' }];
  const soft = S.mergeTiles(rules, [{ type: 'sun', detail: 'Apply by 10:45; UV 10', more: 'Sunscreen is not needed today.' }])[0];
  assert.equal(soft.more, 'UV 10 during Beach volleyball (11:00–15:00)');
  assert.equal(soft.detail, 'Apply by 10:45; UV 10', 'the line itself kept the number and did not soften');
  const good = S.mergeTiles(rules, [{ type: 'sun', detail: 'Apply by 10:45; UV 10', more: 'Apply sunscreen before volleyball at 11:00 and reapply around 13:00.' }])[0];
  assert.equal(good.aiMore, true);
  assert.match(good.more, /reapply around 13:00/);
});

test('number check covers `more` too', () => {
  const v = S.validateAIResponse(aiText({ headline: 'Hot.', tiles: [{ type: 'sun', detail: 'UV 10 · 11:00', more: 'UV 14 at noon, so cover up.' }], needs_clarification: null }), INPUT);
  assert.equal(v.ok, false);
  assert.match(v.reason, /number_check/);
});

test('merge: AI `more` for the layers tile must keep its change times', () => {
  const comfort = [{ type: 'layers', detail: 'Shed ~13:00 (63°), add by 17:30 (53°)', more: 'Shed a layer around 13:00; add one by 17:30.', source: 'comfort', keepTimes: ['13:00', '17:30'] }];
  const lost = S.mergeTiles(comfort, [{ type: 'layers', detail: 'Shed ~13:00, add by 17:30', more: 'Wear a medium layer and shed it before lunch.' }])[0];
  assert.equal(lost.more, 'Shed a layer around 13:00; add one by 17:30.');
  const kept = S.mergeTiles(comfort, [{ type: 'layers', detail: 'Shed ~13:00, add by 17:30', more: 'Take the jacket off for lunch at 13:00, then put it back on by 17:30.' }])[0];
  assert.equal(kept.aiMore, true);
});

test('merge: a plain AI line without the number is fine if the details text keeps it; otherwise the rule text stays', () => {
  const rules = [{ type: 'sun', detail: 'Before you head out at 11:00', more: 'UV reaches 10 during Beach volleyball (11:00–15:00), so put sunscreen on before you go.', key: 'UV 10', source: 'rule' }];
  const both = S.mergeTiles(rules, [{ type: 'sun', detail: 'Put some on before 11:00', more: 'UV hits 10 during volleyball, so apply before 11:00 and again if you stay past 15:00.' }])[0];
  assert.equal(both.detail, 'Put some on before 11:00');
  assert.equal(both.aiMore, true);
  // AI details text drops the UV number → its line is used, the rule's details text (with UV 10) stays
  const noNum = S.mergeTiles(rules, [{ type: 'sun', detail: 'Put some on before 11:00', more: 'Strong sun at the beach, so cover up.' }])[0];
  assert.equal(noNum.detail, 'Put some on before 11:00');
  assert.match(noNum.more, /UV reaches 10/);
  assert.equal(noNum.aiMore, undefined);
});
