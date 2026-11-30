// Test helper (not a test file): scenarios.js evaluated in a vm sandbox, and a briefingContext()-shaped
// payload for a scenario at its start time (home forecast only; mirrors state.js closely enough for lib tests).

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = {};
vm.runInNewContext(`${fs.readFileSync(path.join(__dirname, '..', '..', 'scenarios.js'), 'utf8')}\nthis.SCENARIOS = SCENARIOS;`, ctx);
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
    maxHumidity: c.details.humidity ? c.details.humidity.value : null, dewPoint: c.details.humidity ? c.details.humidity.dew : null,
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

module.exports = { SCENARIOS, scenarioPayload, toMin };
