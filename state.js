// Demo state for the UI. Thin layer over the Be Prepared data layer (lib/storage.js → BP):
//   • prefs, feedback and calendar events are stored ONLY through BP (bp.prefs.v1 / bp.feedback.v1 / bp.events.v1)
//   • this file adds the demo-only bits BP doesn't own: current scenario + calendar permission (bp.demo.v1)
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

  // First run in this browser: seed the default scenario's events.
  let demo = readDemo();
  if (!demo) {
    demo = { scenarioId: SCENARIOS[0].id, calendarAccess: null };
    writeDemo(demo);
    seedEvents(SCENARIOS[0]);
  }

  const subs = new Set();
  const emit = (what) => subs.forEach((fn) => fn(what));

  return {
    /** Snapshot for rendering. prefs/events/feedback come straight from BP. */
    get() {
      const prefs = BP.getPrefs();
      return {
        scenarioId: demo.scenarioId,
        calendarAccess: demo.calendarAccess,       // null = never asked, true/false = answered
        prefs,
        onboarded: prefs.onboardedAt !== null,
        events: BP.getEvents(),
        feedback: BP.getFeedback(),
      };
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },

    setDemo(patch) { demo = { ...demo, ...patch }; writeDemo(demo); emit({ demo: patch }); },
    setCalendarAccess(v) { this.setDemo({ calendarAccess: !!v }); },

    /** answers: { clothingWeight, calibration, sunSensitive }. Calibrated against the current feels-like. */
    saveOnboarding(answers) { BP.saveOnboarding(answers, CITIES[0].details.feels.value); emit({ prefs: true }); },
    setPrefs(patch) { BP.setPrefs(patch); emit({ prefs: true }); },
    addFeedback(entry) {
      const d = CITIES[0].details;
      const e = BP.addFeedback({ feelsLikeF: d.feels.value, uv: d.uv.value, humidity: d.humidity.value, clothingWeight: BP.getPrefs().clothingWeight, ...entry });
      emit({ feedback: true });
      return e;
    },

    addEvent(ev) { const e = BP.addEvent(ev); emit({ events: true }); return e; },   // same id = replace
    removeEvent(id) { BP.removeEvent(id); emit({ events: true }); },
    setEvents(list) { BP.setEvents(list); emit({ events: true }); },

    reset() {
      BP.resetAll();
      demo = { scenarioId: SCENARIOS[0].id, calendarAccess: null };
      writeDemo(demo);
      seedEvents(SCENARIOS[0]);
      applyScenarioCity();
      if (typeof renderWeather === 'function') renderWeather();
      emit({ reset: true });
    },
  };
})();

// Put the scenario's forecast in CITIES[0] (the "current location" page).
function applyScenarioCity() {
  const sc = scenarioById(State.get().scenarioId);
  if (!sc.city) { CITIES[0] = BASE_CITY0; return; }
  CITIES[0] = scenarioCityCache[sc.id] || (scenarioCityCache[sc.id] = makeCity(sc.city));
}
applyScenarioCity(); // runs before app.js renders

// Switch scenario: new forecast + that scenario's calendar events. Prefs and feedback are kept.
function loadScenario(id) {
  const sc = scenarioById(id);
  seedEvents(sc);
  State.setDemo({ scenarioId: sc.id }); // emits after the events are in place…
  applyScenarioCity();                  // …but CITIES[0] must update before anyone re-renders,
  if (typeof renderWeather === 'function') renderWeather();
  State.setDemo({});                    // so emit once more now that the forecast is swapped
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

  return {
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
}
