// Demo state for the UI. Thin layer over the Be Prepared data layer (lib/storage.js → BP):
//   • prefs, feedback and calendar events are stored ONLY through BP (bp.prefs.v1 / bp.feedback.v1 / bp.events.v1)
//   • this file adds the demo-only bits BP doesn't own (bp.demo.v1): current scenario, calendar permission,
//     the simulated clock (clockMin, minutes since midnight; null = the scenario's start time) and
//     dismissed lock-screen items. The clock only moves the time of day; dates are always the real today.
//   • State.subscribe() lets the shell, calendar and presenter re-render after any change
// No backend and no accounts: everything lives in this browser. "Reset demo" clears it all.

const DEMO_KEY = 'bp.demo.v1';
const BASE_CITY0 = CITIES[0];                 // default LA page from data.js
const scenarioCityCache = {};
const scenarioById = (id) => SCENARIOS.find((s) => s.id === id) || SCENARIOS[0];
// BP.setEvents drops events without an id, so give scenario events stable ones.
const seedEvents = (sc) => BP.setEvents(sc.events.map((e, i) => ({ id: `${sc.id}-${i}`, ...e })));

const State = (() => {
  const readDemo = () => {
    try { return JSON.parse(localStorage.getItem(DEMO_KEY)) || null; } catch { return null; }
  };
  const writeDemo = (d) => { try { localStorage.setItem(DEMO_KEY, JSON.stringify(d)); } catch { /* blocked storage */ } };

  // A scenario's onboarding answers (scenarios.js `profile`), saved the normal way: BP.saveOnboarding
  // derives offsetF from them. Returns the calendar answer (or the current one if there's no profile).
  const applyProfile = (sc, calendarAccess) => {
    const p = sc.profile;
    if (!p) return calendarAccess;
    BP.saveOnboarding({ calibration: p.calibration, clothingWeight: p.clothingWeight, sunSensitive: p.sunSensitive }, p.feltAtF);
    return typeof p.calendarAccess === 'boolean' ? p.calendarAccess : calendarAccess;
  };
  const freshDemo = () => {
    seedEvents(SCENARIOS[0]);
    return { scenarioId: SCENARIOS[0].id, calendarAccess: applyProfile(SCENARIOS[0], null), clockMin: null, dismissed: [], layersShown: false };
  };

  // First run in this browser: the default scenario's events and profile.
  let demo = readDemo();
  if (!demo) {
    demo = freshDemo();
    writeDemo(demo);
  }
  demo = { clockMin: null, dismissed: [], layersShown: false, ...demo }; // older saved demo state

  const subs = new Set();
  const emit = (what) => subs.forEach((fn) => fn(what));

  return {
    /** Snapshot for rendering. prefs/events/feedback come straight from BP. */
    get() {
      const prefs = BP.getPrefs();
      return {
        scenarioId: demo.scenarioId,
        calendarAccess: demo.calendarAccess,       // null = never asked, true/false = answered
        clockMin: demo.clockMin,                   // null = scenario start time
        dismissed: demo.dismissed || [],
        layersShown: !!demo.layersShown,           // a layers tile was shown on this simulated day
        staleForecast: !!demo.staleForecast,       // presenter: pretend the forecast is 4 h old
        prefs,
        onboarded: prefs.onboardedAt !== null,
        events: BP.getEvents(),
        feedback: BP.getFeedback(),
      };
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },

    /** Apply a scenario's onboarding profile (if it has one). Silent: the caller emits. */
    applyScenarioProfile(sc) { const cal = applyProfile(sc, demo.calendarAccess); if (cal !== demo.calendarAccess) { demo = { ...demo, calendarAccess: cal }; writeDemo(demo); } },
    setDemo(patch, { silent = false } = {}) { demo = { ...demo, ...patch }; writeDemo(demo); if (!silent) emit({ demo: patch }); },
    notify(what) { emit(what); },
    dismiss(id) { if (!demo.dismissed.includes(id)) this.setDemo({ dismissed: [...demo.dismissed, id] }); },
    setCalendarAccess(v) { this.setDemo({ calendarAccess: !!v }); },
    setStaleForecast(v) { this.setDemo({ staleForecast: !!v }, { silent: true }); applyScenarioCity(); emit({ demo: { staleForecast: !!v } }); },

    /** answers: { clothingWeight, calibration, sunSensitive }. Calibrated against the current feels-like. */
    saveOnboarding(answers) { BP.saveOnboarding(answers, CITIES[0].details.feels.value); emit({ prefs: true }); },
    setPrefs(patch) { BP.setPrefs(patch); emit({ prefs: true }); },
    addFeedback(entry) {
      const d = CITIES[0].details;
      // layersShown: did today's card show a layers tile (set by briefing.js)? Feeds the layer threshold.
      const e = BP.addFeedback({ feelsLikeF: d.feels.value, uv: d.uv.value, humidity: d.humidity.value, clothingWeight: BP.getPrefs().clothingWeight, layersShown: !!demo.layersShown, ...entry });
      emit({ feedback: true });
      return e;
    },

    addEvent(ev) { const e = BP.addEvent(ev); emit({ events: true }); return e; },   // same id = replace
    removeEvent(id) { BP.removeEvent(id); emit({ events: true }); },
    setEvents(list) { BP.setEvents(list); emit({ events: true }); },

    reset() {
      BP.resetAll();
      demo = freshDemo();
      writeDemo(demo);
      applyScenarioCity();
      if (typeof renderWeather === 'function') renderWeather();
      emit({ reset: true });
    },
  };
})();

// The scenario's forecast as generated at its start time (never time-shifted).
function scenarioBaseCity() {
  const sc = scenarioById(State.get().scenarioId);
  if (!sc.city) return BASE_CITY0;
  return scenarioCityCache[sc.id] || (scenarioCityCache[sc.id] = makeCity(sc.city));
}
const dayStartMin = () => { const b = scenarioBaseCity(); return b.nowHour * 60 + b.nowMinute; };
const simMin = () => { const m = State.get().clockMin; return m == null ? dayStartMin() : m; };
/** The simulated moment as a timestamp: today's real date at the simulated time of day. */
const simNowMs = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t.getTime() + simMin() * 60000; };

// Put the scenario's forecast, shifted to the simulated time, in CITIES[0] (the "current location" page).
function applyScenarioCity() {
  const prev = CITIES[0];
  const next = BP.shiftCity(scenarioBaseCity(), simMin());
  if (prev && prev.prep && prev.name === next.name) next.prep = prev.prep; // keep the card while it re-runs
  // Presenter "Simulate stale forecast": pretend the last fetch was 4 h before the simulated now.
  if (State.get().staleForecast) next.fetchedAt = new Date(simNowMs() - 4 * 60 * 60000).toISOString();
  CITIES[0] = next;
}
applyScenarioCity(); // runs before app.js renders

// Switch scenario: new forecast + that scenario's calendar events, clock back to its start.
// Feedback is kept. Prefs are kept too, unless the scenario has its own onboarding `profile`.
function loadScenario(id) {
  const sc = scenarioById(id);
  seedEvents(sc);
  State.applyScenarioProfile(sc);
  State.setDemo({ scenarioId: sc.id, clockMin: null, dismissed: [], layersShown: false }, { silent: true });
  applyScenarioCity();                  // CITIES[0] must update before anyone re-renders
  if (typeof renderWeather === 'function') renderWeather();
  State.notify({ demo: { scenarioId: sc.id }, clock: true });
}

// Move the simulated clock (same day). Emits { clock: { from, to } } so the phone can show
// banners for the key moments that just happened.
function setClock(min) {
  const from = simMin();
  State.setDemo({ clockMin: min }, { silent: true });
  applyScenarioCity();
  if (typeof renderWeather === 'function') renderWeather();
  State.notify({ clock: { from, to: simMin() } });
}

/** Key moments of the simulated day for the current scenario, calendar and events (lib/timeline.js). */
function dayKeysteps() {
  const s = State.get();
  return BP.computeKeysteps({ startMin: dayStartMin(), events: s.events, calendarAccess: !!s.calendarAccess });
}

/** Forecast summary over an event's FULL start→end window (also for events already over), from the
 *  event's own city when it has one. { forecastAvailable: false, city } when we have no forecast there. */
function eventWindowFull(ev) {
  const ec = eventCity(ev, scenarioBaseCity());
  if (!ec.city) return { forecastAvailable: false, city: ec.name };
  const t = forecastTools(ec.city, 0, 0);
  const start = toMin(ev.start), end = toMin(ev.end);
  const w = t.windowFor(start, end, t.hoursBetween(start, end));
  if (!ec.home) w.city = ec.city.name;
  return w;
}

/** Record a post-event check-in, measured against the conditions DURING that event. */
function rateEvent(eventId, rating) {
  const ev = BP.getEvents().find((e) => e.id === eventId);
  if (!ev) return null;
  const w = eventWindowFull(ev);
  const mid = w.maxFeelsLike != null && w.minFeelsLike != null ? Math.round((w.maxFeelsLike + w.minFeelsLike) / 2) : null;
  return State.addFeedback({
    eventId, rating,
    ...(mid != null ? { feelsLikeF: mid } : {}),
    ...(w.maxUV != null ? { uv: w.maxUV } : {}),
    ...(w.minHumidity != null ? { humidity: w.minHumidity } : {}),
  });
}

/* ---------- helpers shared by shell / calendar / AI layer ---------- */
const pad2 = (n) => String(n).padStart(2, '0');
const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const nowMin = () => CITIES[0].nowHour * 60 + CITIES[0].nowMinute;
const clockText = () => `${pad2(CITIES[0].nowHour)}:${pad2(CITIES[0].nowMinute)}`;
const sortedEvents = () => BP.getEvents().sort((a, b) => toMin(a.start) - toMin(b.start));

/**
 * Which forecast an event uses. No `city` (or the home city's name) → home. A city we have in CITIES →
 * that city. Anything else → { city: null, name }: no forecast, and never silently the home one.
 */
function eventCity(ev, home = CITIES[0]) {
  const name = String((ev && ev.city) || '').trim();
  if (!name || name.toLowerCase() === home.name.toLowerCase()) return { city: home, home: true, name: home.name };
  const other = CITIES.slice(1).find((c) => c.name.toLowerCase() === name.toLowerCase());
  return other ? { city: other, home: false, name: other.name } : { city: null, home: false, name };
}

/** Window helpers bound to one city's forecast. `now` = minutes; hours before it are skipped. */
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

// Everything the AI briefing needs, in one plain object. The LLM call should send
// this (plus the rules-layer safety flags) and nothing it can't trace back here.
// Raw forecast values are for safety checks; personalFeelsLike is for clothing advice only.
function briefingContext() {
  const s = State.get();
  const c = CITIES[0];
  const d = c.details;
  const now = nowMin();
  const offsetF = BP.getPrefs().offsetF;
  const home = forecastTools(c, now, offsetF);
  const { daily, hoursBetween, windowFor, sunset } = home;

  const events = !s.calendarAccess ? [] : sortedEvents().map((e) => {
    const start = toMin(e.start), end = toMin(e.end);
    const past = end <= now;
    const ec = eventCity(e, c);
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

  // Forecast freshness: stale if hourly data is missing or the fetch is older than 3 h (simulated time).
  const status = BP.forecastStatus({ fetchedAt: c.fetchedAt, nowMs: simNowMs(), hourlyCount: (c.hourly || []).length });
  const fetched = new Date(c.fetchedAt);
  const forecast = {
    updatedAt: Number.isFinite(fetched.getTime()) ? `${pad2(fetched.getHours())}:${pad2(fetched.getMinutes())}` : null,
    ...status,
  };

  const payload = {
    profile: { ...BP.buildPrefsContext(), calendarAccess: !!s.calendarAccess, onboarded: s.onboarded },
    location: c.name,
    now: clockText(),
    forecast,
    today: {
      temp: c.temp, condition: c.condition, hi: c.hi, lo: c.lo,
      feelsLike: d.feels.value,
      personalFeelsLike: BP.getPersonalFeelsLike(d.feels.value),
      uv: d.uv.value, uvLabel: d.uv.label, sunThreshold: BP.getUserSunThreshold(),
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
  payload.today.layerChanges = BP.findLayerChanges(payload, s.prefs, { daytimeHours: hoursBetween(now, dayEnd) });
  return payload;
}
