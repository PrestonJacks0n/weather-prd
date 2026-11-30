// Run:  node --test 'tests/*.test.js'
// Demo scenarios (scenarios.js is a classic browser script, so it's evaluated in a vm sandbox).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { computeOffset } = require('../lib/comfort.js');
const { evaluateRules, summarizeWindow } = require('../lib/rules.js');

const ctx = {};
vm.runInNewContext(`${fs.readFileSync(path.join(__dirname, '..', 'scenarios.js'), 'utf8')}\nthis.SCENARIOS = SCENARIOS;`, ctx);
const SCENARIOS = JSON.parse(JSON.stringify(ctx.SCENARIOS)); // plain objects from this realm
const cold = SCENARIOS[0];

test('default scenario is the cold commute', () => {
  assert.equal(cold.id, 'cold-commute');
  assert.deepEqual(cold.events.map((e) => [e.title, e.start, e.end, e.setting]), [
    ['Walk to campus', '08:00', '08:30', 'outdoor'],
    ['Class', '09:00', '12:00', 'indoor'],
    ['Lunch on the patio', '13:00', '14:00', 'outdoor'],
    ['Walk home', '17:30', '18:15', 'outdoor'],
  ]);
});

test('cold commute profile runs cold from its onboarding answers (no hardcoded offset)', () => {
  const p = cold.profile;
  assert.equal(p.offsetF, undefined);
  const offset = computeOffset({ calibration: p.calibration, clothingWeight: p.clothingWeight, calibrationTempF: p.feltAtF }, []);
  assert.ok(offset < 0, `offset ${offset} should be negative`);
});

test('cold commute forecast: ~44 feels-like at 7:30, ~70 at lunch, ~52 by 18:00, dry, calm, no alert', () => {
  const c = cold.city;
  const gap = c.details.feels.value - c.temp;
  const feelsAt = (h) => c.hourlyTemps[h - c.nowHour] + gap;
  assert.equal(c.details.feels.value, 44);
  assert.ok(Math.abs(feelsAt(13) - 70) <= 2 && Math.abs(feelsAt(14) - 70) <= 2);
  assert.ok(Math.abs(feelsAt(18) - 52) <= 2);
  assert.ok(c.hourlyPops.every((p) => p === 0));
  assert.ok(Math.max(...c.hourlyWind) <= 8);
  assert.equal(c.details.uv.label, 'Moderate');
  assert.equal(c.alerts, undefined);
});

test('heat advisory fixture carries a Details url', () => {
  const beach = SCENARIOS.find((s) => s.id === 'beach-heat');
  assert.equal(beach.city.alerts[0].url, 'https://alerts.weather.gov');
});

test('cold commute: walk to campus gets a cold tile, lunch gets sunscreen (raw values)', () => {
  const c = cold.city;
  const gap = c.details.feels.value - c.temp;
  const win = (h, daylight) => summarizeWindow({
    hours: [{ temp: c.hourlyTemps[h - c.nowHour], chanceOfRain: 0, gust: 7 }],
    daily: { temp: c.temp, feelsLike: c.temp + gap, uv: c.details.uv.value, humidity: 38 }, daylight,
  });
  const tiles = evaluateRules({
    profile: { sunSensitive: false }, alerts: [], today: {},
    events: [
      { id: 'a', title: 'Walk to campus', setting: 'outdoor', past: false, window: win(8, true) },
      { id: 'b', title: 'Lunch on the patio', setting: 'outdoor', past: false, window: win(13, true) },
    ],
  });
  const byType = Object.fromEntries(tiles.map((t) => [t.type, t.detail]));
  assert.equal(byType.cold, 'Feels like 47°F during Walk to campus');
  assert.equal(byType.sun, 'UV 5 during Walk to campus');
});
