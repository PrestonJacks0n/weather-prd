// Shared demo state: onboarding profile, calendar events, current scenario, feedback.
// Kept in localStorage so an accidental refresh mid-demo doesn't wipe it;
// "Reset demo" in the presenter panel (or State.reset()) starts over.
// No backend and no accounts: everything lives in this browser only.

const STORE_KEY = 'wx-demo-v1';

const BASE_CITY0 = CITIES[0];                 // default LA page from data.js
const scenarioCityCache = {};
const scenarioById = (id) => SCENARIOS.find((s) => s.id === id) || SCENARIOS[0];
const cloneEvents = (evs) => evs.map((e, i) => ({ id: `e${Date.now().toString(36)}${i}`, ...e }));

const State = (() => {
  const fresh = () => ({
    version: 1,
    onboarded: false,
    profile: { comfort: null, calendarAccess: null }, // comfort: 'cold' | 'neutral' | 'warm'
    scenarioId: SCENARIOS[0].id,
    events: cloneEvents(SCENARIOS[0].events),
    feedback: [],                                     // [{ date, eventId?, rating: 'cold' | 'right' | 'hot' | 'burned' }]
  });

  let s;
  try { s = JSON.parse(localStorage.getItem(STORE_KEY)); } catch { s = null; }
  if (!s || s.version !== 1) s = fresh();

  const subs = new Set();
  const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* private mode etc. */ } };
  const emit = (patch) => subs.forEach((fn) => fn(s, patch));

  return {
    get: () => s,
    set(patch) { s = { ...s, ...patch }; save(); emit(patch); },
    setProfile(patch) { this.set({ profile: { ...s.profile, ...patch } }); },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    reset() {
      s = fresh(); save();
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

// Switch scenario: new forecast + that scenario's calendar events.
function loadScenario(id) {
  const sc = scenarioById(id);
  State.get().scenarioId = sc.id; // so applyScenarioCity sees it before subscribers run
  applyScenarioCity();
  if (typeof renderWeather === 'function') renderWeather();
  State.set({ scenarioId: sc.id, events: cloneEvents(sc.events) });
}

/* ---------- helpers shared by shell / calendar / AI layer ---------- */
const pad2 = (n) => String(n).padStart(2, '0');
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const nowMin = () => CITIES[0].nowHour * 60 + CITIES[0].nowMinute;
const clockText = () => `${pad2(CITIES[0].nowHour)}:${pad2(CITIES[0].nowMinute)}`;
const sortedEvents = () => [...State.get().events].sort((a, b) => toMin(a.start) - toMin(b.start));

// Everything the AI briefing needs, in one plain object. The LLM call should send
// this (plus the rules-layer safety flags) and nothing it can't trace back here.
function briefingContext() {
  const s = State.get();
  const c = CITIES[0];
  const d = c.details;
  const now = nowMin();
  const hourAt = (h) => c.hourly.find((x) => x.hour === h);

  const events = s.profile.calendarAccess === false ? [] : sortedEvents().map((e) => {
    const start = toMin(e.start), end = toMin(e.end);
    const past = end <= now;
    const forecast = [];
    if (!past) {
      for (let h = Math.floor(Math.max(start, now) / 60); h * 60 < end; h++) {
        const x = hourAt(h % 24);
        if (x) forecast.push({ hour: x.hour, temp: x.temp, icon: x.icon, chanceOfRain: x.pop, wind: x.wind, gust: x.gust });
      }
    }
    return { title: e.title, location: e.location, start: e.start, end: e.end, setting: e.setting, past, forecast };
  });

  return {
    profile: { comfort: s.profile.comfort || 'unknown', calendarAccess: !!s.profile.calendarAccess },
    location: c.name,
    now: clockText(),
    today: {
      temp: c.temp, condition: c.condition, hi: c.hi, lo: c.lo,
      feelsLike: d.feels.value, uv: d.uv.value, uvLabel: d.uv.label,
      humidity: d.humidity.value, wind: d.wind.speed, gusts: d.wind.gusts,
      chanceOfRain: c.daily[0].pop,
    },
    alerts: c.alerts,
    events,
    recentFeedback: s.feedback.slice(-5),
  };
}
