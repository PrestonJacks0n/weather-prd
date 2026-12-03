// Be Prepared — event-window forecast summaries + deterministic SAFETY rules. Pure functions.
//
// GUARDRAIL: rules read RAW forecast values only (temp, feels-like, UV, gusts, rain chance,
// AQI, alerts). They never read personalFeelsLike / clothingWeight. Personalization can only
// make them MORE cautious (the sun threshold drops from 3 to 2 for sun-sensitive users).
// Rule tiles are merged in AFTER the AI, so the AI can reword them but never remove them.
//
//   browser: <script src="lib/rules.js"></script>  (after lib/comfort.js) → BP.evaluateRules, ...
//   node:    const rules = require('./lib/rules.js')

(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const comfort = isNode ? require('./comfort.js') : root.BP;
  if (!comfort || typeof comfort.getSunThreshold !== 'function') throw new Error('lib/rules.js: load lib/comfort.js first');
  const api = factory(comfort);
  if (isNode) module.exports = api;
  else root.BP = Object.assign(root.BP || {}, api);
})(typeof self !== 'undefined' ? self : this, function (comfort) {
  'use strict';

  // Bump on ANY change to RULE_THRESHOLDS or rule logic. Recorded on every AI history run (eval metadata).
  const SAFETY_RULES_VERSION = 'r1';

  /** Every safety threshold in one place (°F, %, mph, AQI). Cite/tune here only. */
  const RULE_THRESHOLDS = Object.freeze({
    heatF: 80,              // heat: feels-like (or temp) ≥ 80°F
    coldF: 50,              // cold: feels-like (or temp) < 50°F
    iceF: 32,               // ice: temp ≤ 32°F …
    icePrecipChance: 40,    // … with rain/snow chance ≥ 40% earlier in the day
    aqi: 100,               // air: AQI > 100
    rainChance: 40,         // rain: chance ≥ 40%
    gustMph: 25,            // wind: gusts ≥ 25 mph
    humidTempF: 75,         // water: temp ≥ 75°F …
    humidDewPointF: 65,     // … with dew point ≥ 65°F …
    humidHumidity: 70,      // … or humidity ≥ 70%
    // sun: UV ≥ comfort.getSunThreshold(prefs) → 3, or 2 if sun-sensitive (never above 3)
  });

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const nums = (arr) => arr.filter(isNum);
  const maxOf = (arr) => (nums(arr).length ? Math.max(...nums(arr)) : null);
  const minOf = (arr) => (nums(arr).length ? Math.min(...nums(arr)) : null);

  /**
   * Summarize the forecast over one time window.
   * @param {object} o
   * @param {Array<{temp:number, chanceOfRain:number, gust:number, snow?:number}>} o.hours  hourly slice (may be empty)
   * @param {{hi, lo, feelsLike, temp, uv, humidity, dewPoint?, gusts, chanceOfRain, aqi?, snow?}} o.daily  today's daily values
   * @param {boolean} o.daylight      does the window overlap sunrise..sunset? (UV is 0 after dark)
   * @param {number}  o.offsetF       personal comfort offset (only feeds the *personal* fields)
   * @param {number|null} [o.precipEarlier]  max rain/snow chance from now through the window end
   *
   * Feels-like has no hourly values in the feed, so with hourly data it's estimated per hour as
   * hourly temp + (current feels-like − current temp). UV, humidity and AQI are daily-only;
   * `dailyFields` lists which window values came from daily data.
   */
  function summarizeWindow({ hours, daily, daylight, offsetF = 0, precipEarlier = null }) {
    const d = daily || {};
    const hourly = Array.isArray(hours) && hours.length > 0;
    const w = { source: hourly ? 'hourly' : 'daily' };

    if (hourly) {
      const gap = isNum(d.feelsLike) && isNum(d.temp) ? d.feelsLike - d.temp : 0;
      const feels = hours.map((h) => (isNum(h.temp) ? h.temp + gap : null));
      w.maxTemp = maxOf(hours.map((h) => h.temp));
      w.minTemp = minOf(hours.map((h) => h.temp));
      w.maxFeelsLike = maxOf(feels);
      w.minFeelsLike = minOf(feels);
      w.maxGust = maxOf(hours.map((h) => h.gust));
      w.maxRainChance = maxOf(hours.map((h) => h.chanceOfRain));
      const snow = hours.map((h) => h.snow).filter(isNum);
      if (snow.length) w.snow = snow.reduce((a, b) => a + b, 0);
      w.dailyFields = ['maxUV', 'minHumidity', 'maxHumidity', 'dewPoint'];
      w.feelsLikeMethod = 'hourly temp + current feels-like gap';
    } else {
      w.maxTemp = isNum(d.hi) ? d.hi : null;
      w.minTemp = isNum(d.lo) ? d.lo : null;
      w.maxFeelsLike = isNum(d.feelsLike) ? d.feelsLike : null;
      w.minFeelsLike = w.maxFeelsLike;
      w.maxGust = isNum(d.gusts) ? d.gusts : null;
      w.maxRainChance = isNum(d.chanceOfRain) ? d.chanceOfRain : null;
    }
    if (w.snow === undefined && isNum(d.snow)) w.snow = d.snow;

    w.maxPersonalFeelsLike = comfort.applyOffset(w.maxFeelsLike, offsetF);
    w.minPersonalFeelsLike = comfort.applyOffset(w.minFeelsLike, offsetF);
    w.maxUV = daylight ? (isNum(d.uv) ? d.uv : null) : 0;
    w.minHumidity = isNum(d.humidity) ? d.humidity : null;
    w.maxHumidity = w.minHumidity;                       // daily value: the feed has no hourly humidity
    w.dewPoint = isNum(d.dewPoint) ? d.dewPoint : null;  // daily value
    if (isNum(d.aqi)) { w.aqi = d.aqi; if (w.dailyFields) w.dailyFields.push('aqi'); }
    w.precipEarlier = isNum(precipEarlier) ? precipEarlier : w.maxRainChance;
    return w;
  }

  /* ---------- rules ---------- */

  const short = (s, n = 22) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

  /**
   * Windows the rules look at: outdoor/unknown upcoming events, else daytime if there are no events.
   * Events whose place has no forecast (window.forecastAvailable === false) are skipped and never
   * evaluated against the home forecast; if that leaves no events, the daytime window is used.
   */
  function windowsToCheck(payload) {
    const events = Array.isArray(payload.events)
      ? payload.events.filter((e) => e && !e.past && e.window && e.window.forecastAvailable !== false) : [];
    if (events.length === 0) {
      const dw = payload.today && payload.today.daytime;
      return dw ? [{ label: 'today', window: dw }] : [];
    }
    return events
      .filter((e) => e.setting === 'outdoor' || e.setting === 'unknown')
      .map((e) => ({
        label: short(e.title || 'your event') + (e.window.city ? ` in ${e.window.city}` : ''), // other city: say which
        when: e.start && e.end ? `${e.start}–${e.end}` : null,
        start: e.start || null,
        window: e.window, eventId: e.id,
      }));
  }

  /**
   * Safety tiles from RAW values. One tile per type (worst window wins).
   * Plain-English wording, three texts per tile:
   *   detail  the tile line, short advice with the time: "Before you head out at 13:00"
   *   more    the details-sheet sentence, with the number and the event:
   *           "UV reaches 6 during Beach volleyball (13:00–15:00), so put sunscreen on before you go."
   *   key     the bare fact, for Live Activity chips: "UV 6"
   * Every measured number is in detail or more, so the AI may reword either (see mergeTiles).
   * @param {object} payload  briefingContext() output (with event windows + today.daytime)
   * @returns {Array<{type, detail, more?, key?, source: 'rule'}>}
   */
  function evaluateRules(payload) {
    if (!payload || typeof payload !== 'object') return [];
    const T = RULE_THRESHOLDS;
    const sunThreshold = comfort.getSunThreshold({ sunSensitive: !!(payload.profile && payload.profile.sunSensitive) });
    const best = {}; // type → { score, detail, more, key }
    const put = (type, score, detail, more, key) => { if (!best[type] || score > best[type].score) best[type] = { score, detail, more, key }; };

    // alert: any official alert in the payload (not tied to a window)
    const alerts = Array.isArray(payload.alerts) ? payload.alerts : [];
    if (alerts.length) {
      const a = alerts[0];
      put('alert', 1, `${a.type || 'Weather alert'}${a.until ? ` until ${a.until}` : ' today'}`);
    }

    for (const { label, when, start, window: w } of windowsToCheck(payload)) {
      const day = label === 'today';
      const at = day ? 'today' : start ? `at ${start}` : `for ${label}`;           // tile line
      const during = day ? 'today' : `during ${label}${when ? ` (${when})` : ''}`;  // details sheet
      const offer = (type, score, key, detail, more) => put(type, score, detail, more, key);

      if (isNum(w.maxUV) && w.maxUV >= sunThreshold) {
        offer('sun', w.maxUV, `UV ${w.maxUV}`, `Before you head out ${at}`,
          `UV reaches ${w.maxUV} ${during}, so put sunscreen on before you go.`);
      }

      const hot = maxOf([w.maxFeelsLike, w.maxTemp]);
      if (isNum(hot) && hot >= T.heatF) {
        const feels = hot === w.maxFeelsLike && w.maxFeelsLike !== w.maxTemp;
        offer('heat', hot, feels ? `Feels like ${hot}°F` : `Up to ${hot}°F`, `${feels ? 'Feels like' : 'Up to'} ${hot}° ${at}`,
          `It'll ${feels ? 'feel like' : 'reach'} ${hot}°F ${during}, so wear light, loose clothes.`);
      }

      const coldest = minOf([w.minFeelsLike, w.minTemp]);
      if (isNum(coldest) && coldest < T.coldF) {
        const feels = coldest === w.minFeelsLike && w.minFeelsLike !== w.minTemp;
        offer('cold', -coldest, feels ? `Feels like ${coldest}°F` : `Down to ${coldest}°F`, `${feels ? 'Feels like' : 'Down to'} ${coldest}° ${at}`,
          `It'll ${feels ? 'feel like' : 'drop to'} ${coldest}°F ${during}, so bring a jacket.`);
      }

      if ((isNum(w.snow) && w.snow > 0) || w.snow === true) {
        offer('snow', isNum(w.snow) ? w.snow : 1, 'Snow', `Snow expected ${at}`, `Snow is expected ${during}. Wear boots with good grip.`);
      }

      if (isNum(w.minTemp) && w.minTemp <= T.iceF &&
          ((isNum(w.precipEarlier) && w.precipEarlier >= T.icePrecipChance) || (isNum(w.snow) && w.snow > 0))) {
        offer('ice', -w.minTemp, `${w.minTemp}°F, icy`, `Could be icy ${at} (${w.minTemp}°)`,
          `It'll be ${w.minTemp}°F after rain or snow ${during}, so watch for ice.`);
      }

      if (isNum(w.aqi) && w.aqi > T.aqi) {
        offer('air', w.aqi, `AQI ${w.aqi}`, `Unhealthy air ${at} (AQI ${w.aqi})`,
          `The air quality index reaches ${w.aqi} ${during}. Consider spending less time outside.`);
      }
      if (isNum(w.maxRainChance) && w.maxRainChance >= T.rainChance) {
        offer('rain', w.maxRainChance, `${w.maxRainChance}% rain`, `${w.maxRainChance}% chance of rain ${at}`,
          `There's a ${w.maxRainChance}% chance of rain ${during}, so bring an umbrella.`);
      }
      if (isNum(w.maxGust) && w.maxGust >= T.gustMph) {
        offer('wind', w.maxGust, `Gusts ${w.maxGust} mph`, `Gusts up to ${w.maxGust} mph ${at}`,
          `Gusts reach ${w.maxGust} mph ${during}, so hold onto anything loose.`);
      }

      // water: humid heat (comfort/hydration, ranked below every safety tile by its preset)
      const muggy = isNum(w.dewPoint) && w.dewPoint >= T.humidDewPointF;
      const damp = isNum(w.maxHumidity) && w.maxHumidity >= T.humidHumidity;
      if (isNum(w.maxTemp) && w.maxTemp >= T.humidTempF && (muggy || damp)) {
        const how = muggy ? `dew point ${w.dewPoint}°F` : `${w.maxHumidity}% humidity`;
        offer('water', w.maxTemp, muggy ? `Dew point ${w.dewPoint}°F` : `${w.maxHumidity}% humidity`, `Sip water often, it's humid ${at}`,
          `It's humid (${how}) ${during}, so bring water.`);
      }
    }

    return Object.keys(best).map((type) => {
      const b = best[type];
      return { type, detail: b.detail, ...(b.more ? { more: b.more } : {}), ...(b.key ? { key: b.key } : {}), source: 'rule' };
    });
  }

  /* ---------- official alert banner ---------- */

  /**
   * Official alerts for the banner above the Be Prepared card, exactly as the feed gave them.
   * Depends ONLY on the alerts: never on prefs, feedback, calendar access or the AI result, and
   * alert text never goes through the AI. Text and agency are passed through untouched (no trimming);
   * `url` is kept only if it's http(s), otherwise null (the "Details" link is hidden).
   * @param {Array<{type, source, severity, until, text, url?}>} alerts
   * @returns {Array<{title, text, source, severity, until, url}>}
   */
  function alertBanners(alerts) {
    if (!Array.isArray(alerts)) return [];
    const str = (v) => (typeof v === 'string' ? v : '');
    return alerts.filter((a) => a && typeof a === 'object' && !Array.isArray(a)).map((a) => ({
      title: str(a.type) || 'Weather Alert',
      text: str(a.text),
      source: str(a.source),
      severity: str(a.severity) || null,
      until: str(a.until) || null,
      url: /^https?:\/\//i.test(str(a.url)) ? a.url : null,
    }));
  }

  /* ---------- forecast freshness ---------- */

  const STALE_FORECAST_MIN = 180; // older than 3 hours → "may be out of date"

  /**
   * Is the forecast fresh enough to describe? Stale when the hourly data is missing, the fetch time is
   * unknown, or it's older than STALE_FORECAST_MIN.
   * @param {{fetchedAt?: string, nowMs: number, hourlyCount: number}} o
   * @returns {{ageMinutes: number|null, stale: boolean, reason: null|'no_hourly'|'unknown_age'|'old'}}
   */
  function forecastStatus({ fetchedAt, nowMs, hourlyCount }) {
    const t = Date.parse(fetchedAt);
    const ageMinutes = Number.isFinite(t) && isNum(nowMs) ? Math.max(0, Math.round((nowMs - t) / 60000)) : null;
    const reason = !hourlyCount ? 'no_hourly' : ageMinutes === null ? 'unknown_age' : ageMinutes > STALE_FORECAST_MIN ? 'old' : null;
    return { ageMinutes, stale: reason !== null, reason };
  }

  /* ---------- card notices (deterministic, never from the AI) ---------- */

  /**
   * Extra lines the Be Prepared card shows from the payload alone:
   *   stale:       payload.forecast says the forecast may be out of date
   *   locationAsk: the first upcoming event with no location → "Where is …?" + Add location
   *   noForecast:  upcoming events in a place we have no forecast for
   * @returns {{stale: object|null, locationAsk: {eventId, title, question}|null, noForecast: Array<{eventId, title, place}>, home: string}}
   */
  function briefingNotices(payload) {
    const p = payload || {};
    const upcoming = (Array.isArray(p.events) ? p.events : []).filter((e) => e && !e.past);
    const missing = upcoming.find((e) => e.locationMissing);
    const f = p.forecast;
    return {
      home: p.location || '',
      stale: f && f.stale ? { reason: f.reason, ageMinutes: f.ageMinutes, updatedAt: f.updatedAt || null } : null,
      locationAsk: missing ? { eventId: missing.id, title: missing.title, question: `Where is ${missing.title || 'this event'}?` } : null,
      noForecast: upcoming.filter((e) => e.window && e.window.forecastAvailable === false)
        .map((e) => ({ eventId: e.id, title: e.title, place: e.window.city || e.city || e.location || 'that place' })),
    };
  }

  /**
   * What the card told the user to wear for a window, from the same heat / cold rules:
   * heat tile ("wear light, loose clothes") → light; cold tile ("bring a jacket") → heavy;
   * neither, or both (a day of layers) → `fallback` (their usual clothing). Used to record what they
   * most likely wore when they rate an event, so "just right" after following the advice counts as agreement.
   * @returns {{clothing: string, source: 'advice'|'profile'}}
   */
  function adviceClothing(w, fallback) {
    const T = RULE_THRESHOLDS;
    const hot = w ? maxOf([w.maxFeelsLike, w.maxTemp]) : null;
    const coldest = w ? minOf([w.minFeelsLike, w.minTemp]) : null;
    const heat = isNum(hot) && hot >= T.heatF, cold = isNum(coldest) && coldest < T.coldF;
    if (heat && !cold) return { clothing: 'light', source: 'advice' };
    if (cold && !heat) return { clothing: 'heavy', source: 'advice' };
    return { clothing: fallback, source: 'profile' };
  }

  return { SAFETY_RULES_VERSION, RULE_THRESHOLDS, adviceClothing, STALE_FORECAST_MIN, summarizeWindow, evaluateRules, alertBanners, forecastStatus, briefingNotices };
});
