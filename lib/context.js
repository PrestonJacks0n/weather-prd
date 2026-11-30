// Be Prepared — the briefing payload (what the AI and the rules receive), built from plain data.
// PURE: no DOM, no storage. The app (state.js briefingContext()) and the offline evals (evals/) both call
// buildBriefingContext(), so they can't drift apart.
//
//   browser: <script src="lib/context.js"></script>  (after lib/rules.js and lib/layers.js) → BP.buildBriefingContext
//   node:    const { buildBriefingContext } = require('./lib/context.js')

(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const deps = isNode ? { ...require('./rules.js'), ...require('./layers.js') } : root.BP;
  if (!deps || typeof deps.summarizeWindow !== 'function' || typeof deps.findLayerChanges !== 'function') {
    throw new Error('lib/context.js: load lib/rules.js and lib/layers.js first');
  }
  const api = factory(deps);
  if (isNode) module.exports = api;
  else root.BP = Object.assign(root.BP || {}, api);
})(typeof self !== 'undefined' ? self : this, function (BP) {
  'use strict';

  const pad2 = (n) => String(n).padStart(2, '0');
  const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return (h || 0) * 60 + (m || 0); };

  /**
   * Which forecast an event uses. No `city` (or the home city's name) → home. A city in `others` →
   * that city. Anything else → { city: null, name }: no forecast, and never silently the home one.
   */
  function eventCity(ev, home, others = []) {
    const name = String((ev && ev.city) || '').trim();
    if (!name || name.toLowerCase() === home.name.toLowerCase()) return { city: home, home: true, name: home.name };
    const other = others.find((c) => c && c.name.toLowerCase() === name.toLowerCase());
    return other ? { city: other, home: false, name: other.name } : { city: null, home: false, name };
  }

  /** Window helpers bound to one city's forecast (makeCity shape). `now` = minutes; hours before it are skipped. */
  function forecastTools(c, now, offsetF) {
    const d = c.details;
    const hourAt = (h) => (c.hourly || []).find((x) => x.hour === h);
    const sunrise = toMin(d.sun.sunrise), sunset = toMin(d.sun.sunset);
    const daily = {
      temp: c.temp, hi: c.hi, lo: c.lo, feelsLike: d.feels.value, uv: d.uv.value,
      humidity: d.humidity.value, dewPoint: d.humidity.dew, gusts: d.wind.gusts, chanceOfRain: c.daily[0].pop, aqi: d.aqi && d.aqi.value,
    };
    const hoursBetween = (from, to) => {           // hourly entries covering [from, to) minutes, from now on
      const out = [];
      for (let h = Math.floor(Math.max(from, now) / 60); h * 60 < to; h++) {
        const x = hourAt(h % 24);
        if (x) out.push({ hour: x.hour, temp: x.temp, icon: x.icon, chanceOfRain: x.pop, wind: x.wind, gust: x.gust });
      }
      return out;
    };
    const windowFor = (from, to, hours) => BP.summarizeWindow({
      hours, daily, offsetF,
      daylight: from < sunset && to > sunrise,
      precipEarlier: Math.max(0, ...hoursBetween(now, to).map((x) => x.chanceOfRain)),
    });
    return { daily, hoursBetween, windowFor, sunrise, sunset, feelsGap: d.feels.value - c.temp };
  }

  /**
   * Everything the AI briefing needs, in one plain object. Raw forecast values are for safety checks;
   * personalFeelsLike is for clothing advice only.
   *
   * @param {object} o
   * @param {object} o.city            current-location city (makeCity shape, already shifted to "now")
   * @param {Array}  [o.otherCities]   cities an event's `city` may name
   * @param {Array}  o.events          stored events ({id, title, location, city?, start, end, setting})
   * @param {boolean} o.calendarAccess
   * @param {boolean} o.onboarded
   * @param {object} o.prefs           stored prefs (offsetF, layerThresholdF, …)
   * @param {object} o.prefsContext    BP.buildPrefsContext() output
   * @param {number} o.personalFeelsLike  BP.getPersonalFeelsLike(current feels-like)
   * @param {number} o.sunThreshold    BP.getUserSunThreshold()
   * @param {number} o.nowMs           the (simulated) moment, for forecast freshness
   */
  function buildBriefingContext(o) {
    const c = o.city;
    const d = c.details;
    const now = c.nowHour * 60 + c.nowMinute;
    const offsetF = o.prefs.offsetF;
    const home = forecastTools(c, now, offsetF);
    const { daily, hoursBetween, windowFor, sunset } = home;
    const sorted = (o.events || []).slice().sort((a, b) => toMin(a.start) - toMin(b.start));

    const events = !o.calendarAccess ? [] : sorted.map((e) => {
      const start = toMin(e.start), end = toMin(e.end);
      const past = end <= now;
      const ec = eventCity(e, c, o.otherCities || []);
      const base = {
        id: e.id, title: e.title, location: e.location, ...(e.city ? { city: e.city } : {}),
        start: e.start, end: e.end, setting: e.setting, past,
        ...(!past && !String(e.location || '').trim() ? { locationMissing: true } : {}),
      };
      if (past) return { ...base, forecast: [], window: null };
      if (!ec.city) return { ...base, forecast: [], window: { forecastAvailable: false, city: ec.name } };
      const t = ec.home ? home : forecastTools(ec.city, now, offsetF);
      const forecast = t.hoursBetween(start, end);
      const window = t.windowFor(start, end, forecast);
      if (!ec.home) window.city = ec.city.name;
      return { ...base, forecast, window, ...(ec.home ? {} : { feelsGap: t.feelsGap }) };
    });

    // Daytime = now → sunset (or now → midnight after dark). Used by the rules when there are no events.
    const dayEnd = now < sunset ? sunset : 24 * 60;
    const daytime = windowFor(now, dayEnd, hoursBetween(now, dayEnd));

    // Forecast freshness: stale if hourly data is missing or the fetch is older than 3 h.
    const status = BP.forecastStatus({ fetchedAt: c.fetchedAt, nowMs: o.nowMs, hourlyCount: (c.hourly || []).length });
    const fetched = new Date(c.fetchedAt);
    const forecast = {
      updatedAt: Number.isFinite(fetched.getTime()) ? `${pad2(fetched.getHours())}:${pad2(fetched.getMinutes())}` : null,
      ...status,
    };

    const payload = {
      profile: { ...o.prefsContext, calendarAccess: !!o.calendarAccess, onboarded: o.onboarded },
      location: c.name,
      now: `${pad2(c.nowHour)}:${pad2(c.nowMinute)}`,
      forecast,
      today: {
        temp: c.temp, condition: c.condition, hi: c.hi, lo: c.lo,
        feelsLike: d.feels.value,
        personalFeelsLike: o.personalFeelsLike,
        uv: d.uv.value, uvLabel: d.uv.label, sunThreshold: o.sunThreshold,
        humidity: d.humidity.value, dewPoint: d.humidity.dew, wind: d.wind.speed, gusts: d.wind.gusts,
        chanceOfRain: c.daily[0].pop,
        aqi: daily.aqi,
        sunrise: d.sun.sunrise, sunset: d.sun.sunset,
        daytime,
      },
      alerts: c.alerts,
      events,
    };
    // Comfort only (lib/layers.js): when the PERSONAL feels-like swings by the learned threshold.
    // Never read by the safety rules.
    payload.today.layerChanges = BP.findLayerChanges(payload, o.prefs, { daytimeHours: hoursBetween(now, dayEnd) });
    return payload;
  }

  return { eventCity, forecastTools, buildBriefingContext };
});
