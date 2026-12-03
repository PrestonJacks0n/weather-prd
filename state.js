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

  // A clean start: the default scenario's forecast and calendar events, no profile and no
  // calendar access, so the user goes through onboarding (which asks for calendar access).
  const freshDemo = () => {
    seedEvents(SCENARIOS[0]);
    return { scenarioId: SCENARIOS[0].id, calendarAccess: null, clockMin: null, dismissed: [], layersShown: false };
  };

  // First run in this browser (and Reset demo): the default scenario, not onboarded.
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
        dailyAnswer: demo.dailyAnswer || null,     // { forDate, answer }: daily check-in answered in this demo (Reset clears it)
        prefs,
        onboarded: prefs.onboardedAt !== null,
        events: BP.getEvents(),
        feedback: BP.getFeedback(),
      };
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },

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
      const e = BP.addFeedback({ feelsLikeF: d.feels.value, uv: d.uv.value, humidity: d.humidity.value, clothingWeight: BP.getPrefs().clothingWeight, clothingSource: 'profile', layersShown: !!demo.layersShown, ...entry });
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
// The user profile (prefs, feedback, calendar access) is kept: scenarios are weather + calendar only.
function loadScenario(id) {
  const sc = scenarioById(id);
  seedEvents(sc);
  State.setDemo({ scenarioId: sc.id, clockMin: null, dismissed: [], layersShown: false, dailyAnswer: null }, { silent: true });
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
  // Clothing = what the card advised for this event (heat → light, cold → heavy), else their usual clothing.
  const worn = w.forecastAvailable === false ? { clothing: BP.getPrefs().clothingWeight, source: 'profile' } : BP.adviceClothing(w, BP.getPrefs().clothingWeight);
  return State.addFeedback({
    eventId, rating, clothingWeight: worn.clothing, clothingSource: worn.source,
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

// Event city + per-city window helpers live in lib/context.js (shared with the offline evals).
// Other places with a forecast: the saved city pages plus FORECAST_PLACES (looked up, not saved).
const forecastPlaces = () => CITIES.slice(1).concat(typeof FORECAST_PLACES !== 'undefined' ? FORECAST_PLACES : []);
const eventCity = (ev, home = CITIES[0]) => BP.eventCity(ev, home, forecastPlaces());
const forecastTools = (c, now, offsetF) => BP.forecastTools(c, now, offsetF);

// Everything the AI briefing needs, in one plain object (built by lib/context.js from the current state).
// The LLM call sends this (plus the rules-layer safety flags) and nothing it can't trace back here.
// Raw forecast values are for safety checks; personalFeelsLike is for clothing advice only.
function briefingContext() {
  const s = State.get();
  return BP.buildBriefingContext({
    city: CITIES[0], otherCities: forecastPlaces(),
    events: BP.getEvents(), calendarAccess: !!s.calendarAccess, onboarded: s.onboarded,
    prefs: s.prefs, prefsContext: BP.buildPrefsContext(),
    personalFeelsLike: BP.getPersonalFeelsLike(CITIES[0].details.feels.value), sunThreshold: BP.getUserSunThreshold(),
    nowMs: simNowMs(),
  });
}
