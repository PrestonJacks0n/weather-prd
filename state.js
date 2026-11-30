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

// Put the scenario's forecast, shifted to the simulated time, in CITIES[0] (the "current location" page).
function applyScenarioCity() {
  const prev = CITIES[0];
  const next = BP.shiftCity(scenarioBaseCity(), simMin());
  if (prev && prev.prep && prev.name === next.name) next.prep = prev.prep; // keep the card while it re-runs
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

/** Forecast summary over an event's FULL start→end window (also for events already over). */
function eventWindowFull(ev) {
  const base = scenarioBaseCity();
  const d = base.details;
  const start = toMin(ev.start), end = toMin(ev.end);
  const hours = base.hourly
    .filter((x) => x.hour * 60 + 59 >= start && x.hour * 60 < end)
    .map((x) => ({ temp: x.temp, chanceOfRain: x.pop, gust: x.gust }));
  return BP.summarizeWindow({
    hours,
    daily: { temp: base.temp, hi: base.hi, lo: base.lo, feelsLike: d.feels.value, uv: d.uv.value, humidity: d.humidity.value, gusts: d.wind.gusts, chanceOfRain: base.daily[0].pop, aqi: d.aqi && d.aqi.value },
    daylight: start < toMin(d.sun.sunset) && end > toMin(d.sun.sunrise),
    offsetF: 0,
  });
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

// Everything the AI briefing needs, in one plain object. The LLM call should send
// this (plus the rules-layer safety flags) and nothing it can't trace back here.
// Raw forecast values are for safety checks; personalFeelsLike is for clothing advice only.
function briefingContext() {
  const s = State.get();
  const c = CITIES[0];
  const d = c.details;
  const now = nowMin();
  const hourAt = (h) => c.hourly.find((x) => x.hour === h);

  // --- event-window inputs (lib/rules.js summarizeWindow) ---
  const sunrise = toMin(d.sun.sunrise), sunset = toMin(d.sun.sunset);
  const offsetF = BP.getPrefs().offsetF;
  const daily = {
    temp: c.temp, hi: c.hi, lo: c.lo, feelsLike: d.feels.value, uv: d.uv.value,
    humidity: d.humidity.value, gusts: d.wind.gusts, chanceOfRain: c.daily[0].pop, aqi: d.aqi && d.aqi.value,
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

  const events = !s.calendarAccess ? [] : sortedEvents().map((e) => {
    const start = toMin(e.start), end = toMin(e.end);
    const past = end <= now;
    const forecast = past ? [] : hoursBetween(start, end);
    return {
      id: e.id, title: e.title, location: e.location, start: e.start, end: e.end, setting: e.setting, past, forecast,
      window: past ? null : windowFor(start, end, forecast),
    };
  });

  // Daytime = now → sunset (or now → midnight after dark). Used by the rules when there are no events.
  const dayEnd = now < sunset ? sunset : 24 * 60;
  const daytime = windowFor(now, dayEnd, hoursBetween(now, dayEnd));

  const payload = {
    profile: { ...BP.buildPrefsContext(), calendarAccess: !!s.calendarAccess, onboarded: s.onboarded },
    location: c.name,
    now: clockText(),
    today: {
      temp: c.temp, condition: c.condition, hi: c.hi, lo: c.lo,
      feelsLike: d.feels.value,
      personalFeelsLike: BP.getPersonalFeelsLike(d.feels.value),
      uv: d.uv.value, uvLabel: d.uv.label, sunThreshold: BP.getUserSunThreshold(),
      humidity: d.humidity.value, wind: d.wind.speed, gusts: d.wind.gusts,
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
