// Run:  node --test 'tests/*.test.js'     (or: node tests/timeline.test.js)
// Simulated day: key moments, what the phone shows, forecast shifting; plus the calibration explanation.

const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../lib/timeline.js');
const { explainOffset, computeOffset } = require('../lib/comfort.js');

const EVENTS = [
  { id: 'a', title: 'Class', start: '10:00', end: '11:30', setting: 'indoor' },
  { id: 'b', title: 'Walking tour', start: '13:00', end: '15:00', setting: 'outdoor' },
  { id: 'c', title: 'Dinner', start: '19:00', end: '21:00', setting: 'unknown' },
  { id: 'd', title: 'Early run', start: '06:00', end: '07:00', setting: 'outdoor' },   // over before the day starts
  { id: 'e', title: 'Volleyball', start: '09:00', end: '12:00', setting: 'outdoor' }, // already running at start
];
const START = 9 * 60 + 35;

/* ---------- keysteps ---------- */
test('keysteps: briefing, then start + check-in for outdoor/unknown events only', () => {
  const steps = T.computeKeysteps({ startMin: START, events: EVENTS, calendarAccess: true });
  assert.deepEqual(steps.map((s) => [T.fmtMinutes(s.at), s.kind, s.eventId || null]), [
    ['09:35', 'briefing', null],
    ['12:00', 'checkin', 'e'],          // running at start → no start step, only its check-in
    ['13:00', 'event_start', 'b'],
    ['15:00', 'checkin', 'b'],
    ['19:00', 'event_start', 'c'],
    ['21:00', 'checkin', 'c'],
    ['21:00', 'daily_checkin', null],  // after the last event (21:00 > 20:00)
  ]);
});

test('keysteps: calendar access off → morning briefing + daily check-in at 20:00', () => {
  const steps = T.computeKeysteps({ startMin: START, events: EVENTS, calendarAccess: false });
  assert.deepEqual(steps.map((s) => [T.fmtMinutes(s.at), s.kind]), [['09:35', 'briefing'], ['20:00', 'daily_checkin']]);
});

test('keysteps: at the same minute, a check-in comes before the next start', () => {
  const steps = T.computeKeysteps({ startMin: START, calendarAccess: true, events: [
    { id: 'x', title: 'A', start: '13:00', end: '15:00', setting: 'outdoor' },
    { id: 'y', title: 'B', start: '15:00', end: '16:00', setting: 'outdoor' },
  ] });
  const at15 = steps.filter((s) => s.at === 15 * 60).map((s) => s.kind);
  assert.deepEqual(at15, ['checkin', 'event_start']);
});

test('nextKeystep / firedBetween', () => {
  const steps = T.computeKeysteps({ startMin: START, events: EVENTS, calendarAccess: true });
  assert.equal(T.fmtMinutes(T.nextKeystep(steps, START).at), '12:00');
  assert.equal(T.nextKeystep(steps, 21 * 60), null);
  assert.deepEqual(T.firedBetween(steps, START, 15 * 60).map((s) => s.id), ['checkin:e', 'start:b', 'checkin:b']);
  assert.deepEqual(T.firedBetween(steps, 15 * 60, START), [], 'moving back fires nothing');
});

/* ---------- phone state ---------- */
const at = (hhmm, extra = {}) => T.phoneStateAt({ now: T.toMinutes(hhmm), startMin: START, events: EVENTS, calendarAccess: true, feedback: [], dismissed: [], ...extra });

test('phoneStateAt: live activity during an outdoor event, none during indoor', () => {
  assert.equal(at('13:00').live.id, 'b');
  assert.equal(at('14:59').live.id, 'b');
  assert.equal(at('10:30').live.id, 'e', 'outdoor volleyball overlaps indoor class');
  assert.equal(at('16:00').live, null);
});

test('phoneStateAt: check-ins appear when events end, newest first; answered + dismissed', () => {
  assert.deepEqual(at('15:00').checkins.map((c) => [c.event.id, c.status]), [['b', 'pending'], ['e', 'pending']]);
  const answered = at('15:00', { feedback: [{ eventId: 'b', rating: 'too_hot' }] }).checkins[0];
  assert.deepEqual([answered.status, answered.rating], ['answered', 'too_hot']);
  assert.deepEqual(at('15:00', { dismissed: ['checkin:b'] }).checkins.map((c) => c.event.id), ['e']);
  assert.equal(at('15:00').checkins.some((c) => c.event.id === 'd'), false, 'events over before the day started never ask');
  assert.deepEqual(T.phoneStateAt({ now: 900, startMin: START, events: EVENTS, calendarAccess: false }), { live: null, checkins: [] });
});

test('agoText', () => {
  assert.equal(T.agoText(600, 600), 'now');
  assert.equal(T.agoText(600, 645), '45 min ago');
  assert.equal(T.agoText(600, 720), '2 hr ago');
  assert.equal(T.agoText(600, 750), '2 hr 30 min ago');
});

/* ---------- shiftCity ---------- */
const base = {
  name: 'X', temp: 84, condition: 'Sunny', nowHour: 9, nowMinute: 10,
  hourly: Array.from({ length: 24 }, (_, i) => ({ label: i ? String((9 + i) % 24) : 'Now', hour: (9 + i) % 24, temp: 84 + i, icon: i === 6 ? 'rain' : 'sun', pop: 0, wind: 5 + i })),
  details: { feels: { value: 88 }, wind: { speed: 5, gusts: 12 }, uv: { value: 10, label: 'Very High' }, sun: { sunrise: '06:39', sunset: '16:43' } },
};

test('shiftCity: at the start time nothing changes (cached AI inputs still match)', () => {
  const c = T.shiftCity(base, 9 * 60 + 10);
  assert.equal(c.temp, 84);
  assert.equal(c.hourly.length, 24);
  assert.equal(c.details.feels.value, 88);
});

test('shiftCity: later hour → "Now" moves, temp/feels/wind follow, condition from the hour icon', () => {
  const c = T.shiftCity(base, 15 * 60);
  assert.equal(c.nowHour, 15);
  assert.equal(c.nowMinute, 0);
  assert.equal(c.temp, 90);
  assert.equal(c.hourly[0].label, 'Now');
  assert.equal(c.hourly[0].hour, 15);
  assert.equal(c.condition, 'Rain');
  assert.equal(c.details.feels.value, 94, 'keeps the +4 feels-like gap');
  assert.equal(c.details.wind.speed, 11);
  assert.equal(c.details.uv.value, 10);
  assert.equal(base.temp, 84, 'base is not mutated');
});

test('shiftCity: UV is 0 after sunset; times are clamped to the same day', () => {
  assert.equal(T.shiftCity(base, 19 * 60).details.uv.value, 0);
  assert.equal(T.shiftCity(base, 30 * 60).nowHour, 23);
  assert.equal(T.shiftCity(base, 0).nowHour, 9, 'never before the scenario start');
});

/* ---------- calibration explanation ---------- */
test('explainOffset matches computeOffset and labels each data point', () => {
  const prefs = { calibration: 'just_right', calibrationTempF: 64, clothingWeight: 'medium' };
  const log = [
    { rating: 'too_hot', feelsLikeF: 68, eventId: 'b' },   // surprising: target +3, half → +1.5
    { rating: 'too_hot', feelsLikeF: 85 },                 // expected → 0 (confidence grows)
    { rating: 'got_burned', feelsLikeF: 90 },              // sun
    { rating: 'too_cold', feelsLikeF: 60 },                // surprising: target −3, a quarter of −4.5
  ];
  const x = explainOffset(prefs, log);
  assert.equal(x.total, computeOffset(prefs, log));
  assert.equal(x.base, 0);
  assert.equal(x.baseSource, 'clothing_model');
  assert.deepEqual(x.entries.map((e) => [e.effect, e.step, e.offsetAfter]), [
    ['warmer', 1.5, 1.5], ['expected', 0, 1.5], ['sun', 0, 1.5], ['cooler', -1.1, 0.4],
  ]);
  assert.deepEqual(x.entries.map((e) => e.gain), [0.5, null, null, 0.25]);
  assert.equal(x.entries[3].offsetBefore, 1.5);
  assert.equal(x.entries[3].target, -3);
  assert.equal(x.adjustment, 0.4);
  assert.equal(x.onboarding.typical, 'just_right');
});

test('explainOffset: ratings older than the last 10 are marked expired; total capped at ±10', () => {
  const prefs = { calibration: 'just_right', calibrationTempF: 64, clothingWeight: 'medium' };
  const log = Array.from({ length: 12 }, () => ({ rating: 'too_hot', feelsLikeF: 58 })); // explained by +13
  const x = explainOffset(prefs, log);
  assert.deepEqual(x.entries.slice(0, 2).map((e) => [e.effect, e.offsetAfter]), [['expired', null], ['expired', null]]);
  assert.equal(x.entries[2].gain, 0.5, 'the window restarts from the baseline');
  assert.equal(x.total, 10);
  assert.equal(x.adjustment, 10);
});

test('explainOffset: raw onboarding shift is reported before the ±10 cap; fixed rule without a temperature', () => {
  assert.equal(explainOffset({ calibration: 'too_hot', calibrationTempF: 62, clothingWeight: 'light' }, []).onboarding.rawShift, 16);
  const fixed = explainOffset({ calibration: 'too_hot', clothingWeight: 'light' }, []);
  assert.equal(fixed.baseSource, 'fixed');
  assert.equal(fixed.base, 4);
});

test('dailyCheckinAt: 20:00, or after the last event if later; capped at 23:59', () => {
  assert.equal(T.dailyCheckinAt({ startMin: START, events: [{ end: '18:15' }], calendarAccess: true }), 20 * 60);
  assert.equal(T.dailyCheckinAt({ startMin: START, events: [{ end: '22:30' }], calendarAccess: true }), 22 * 60 + 30);
  assert.equal(T.dailyCheckinAt({ startMin: START, events: [{ end: '22:30' }], calendarAccess: false }), 20 * 60);
  assert.equal(T.dailyCheckinAt({ startMin: START, events: [{ end: '23:59' }, { end: '23:00' }], calendarAccess: true }), 23 * 60 + 59);
});
