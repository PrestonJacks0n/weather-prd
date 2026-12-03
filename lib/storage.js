// Be Prepared — persistence for preferences, feedback and calendar events (localStorage).
//
// Guarantees:
//   • Reads NEVER throw. Missing key, corrupt JSON, wrong shape, or blocked localStorage
//     → safe defaults. Individually malformed list entries are skipped.
//   • Writes never throw either; they return true/false (false = not persisted).
//   • offsetF, sunSensitive and layerThresholdF are DERIVED. Every write to prefs or feedback recomputes
//     them from scratch via lib/comfort.js — values passed in for them are ignored.
//   • Feedback is append-only: addFeedback() is the only writer; there is no setFeedback.
//
// Load order in the browser (after the existing scripts is fine):
//   <script src="lib/presets.js"></script>
//   <script src="lib/comfort.js"></script>
//   <script src="lib/storage.js"></script>      → window.BP.*
// Node: const BP = require('./lib/storage.js')  (needs globalThis.localStorage, e.g. a stub)

(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const comfort = isNode ? require('./comfort.js') : root.BP;
  if (!comfort || typeof comfort.computeOffset !== 'function') {
    throw new Error('lib/storage.js: load lib/comfort.js first');
  }
  const api = factory(comfort);
  if (isNode) module.exports = api;
  else root.BP = Object.assign(root.BP || {}, api);
})(typeof self !== 'undefined' ? self : this, function (comfort) {
  'use strict';

  const KEYS = Object.freeze({
    prefs: 'bp.prefs.v1',
    feedback: 'bp.feedback.v1',
    events: 'bp.events.v1',
  });

  const CLOTHING = ['light', 'medium', 'heavy'];
  const CALIBRATION = ['too_cold', 'just_right', 'too_hot'];
  const RATINGS = ['too_cold', 'just_right', 'too_hot', 'got_burned'];
  const SETTINGS = ['indoor', 'outdoor', 'unknown'];

  /** Defaults before onboarding. onboardedAt === null means "not onboarded yet". */
  function defaultPrefs() {
    return {
      clothingWeight: 'medium',
      calibration: 'just_right',
      calibrationTempF: null,
      sunSensitive: false,
      offsetF: 0,
      layerThresholdF: comfort.LAYER_THRESHOLD_DEFAULT_F,
      onboardedAt: null,
    };
  }

  /* ---------- low-level, never-throwing localStorage access ---------- */

  function ls() {
    try { return globalThis.localStorage || null; } catch (_) { return null; } // access itself can throw (privacy modes)
  }

  function readJSON(key) {
    try {
      const store = ls();
      if (!store) return undefined;
      const raw = store.getItem(key);
      if (raw == null) return undefined;
      return JSON.parse(raw);
    } catch (_) {
      return undefined;
    }
  }

  function writeJSON(key, value) {
    try {
      const store = ls();
      if (!store) return false;
      store.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false; // quota exceeded, blocked storage, etc.
    }
  }

  function removeKey(key) {
    try { const s = ls(); if (s) s.removeItem(key); return true; } catch (_) { return false; }
  }

  /* ---------- sanitizers (shape validation on every read and write) ---------- */

  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const isStr = (v) => typeof v === 'string';
  const numOrNull = (v) => (isNum(v) ? v : null);

  function sanitizePrefs(v) {
    const d = defaultPrefs();
    if (!isObj(v)) return d;
    return {
      clothingWeight: CLOTHING.includes(v.clothingWeight) ? v.clothingWeight : d.clothingWeight,
      calibration: CALIBRATION.includes(v.calibration) ? v.calibration : d.calibration,
      calibrationTempF: numOrNull(v.calibrationTempF),
      sunSensitive: v.sunSensitive === true,
      offsetF: isNum(v.offsetF) ? v.offsetF : d.offsetF,
      layerThresholdF: isNum(v.layerThresholdF) ? v.layerThresholdF : d.layerThresholdF,
      onboardedAt: isStr(v.onboardedAt) ? v.onboardedAt : null,
    };
  }

  function sanitizeFeedbackEntry(e) {
    if (!isObj(e) || !RATINGS.includes(e.rating) || !isStr(e.id)) return null;
    return {
      id: e.id,
      eventId: isStr(e.eventId) ? e.eventId : null,
      rating: e.rating,
      feelsLikeF: numOrNull(e.feelsLikeF),
      uv: numOrNull(e.uv),
      humidity: numOrNull(e.humidity),
      clothingWeight: CLOTHING.includes(e.clothingWeight) ? e.clothingWeight : null, // what they wore (optional)
      clothingSource: e.clothingSource === 'advice' || e.clothingSource === 'profile' ? e.clothingSource : null, // advice = what the card told them to wear
      layersShown: typeof e.layersShown === 'boolean' ? e.layersShown : null,        // was a layers tile shown that day (optional)
      at: isStr(e.at) ? e.at : null,
    };
  }

  function sanitizeEvent(e) {
    if (!isObj(e) || !isStr(e.id) || !e.id) return null;
    return {
      id: e.id,
      title: isStr(e.title) ? e.title : '',
      start: isStr(e.start) ? e.start : '',
      end: isStr(e.end) ? e.end : '',
      location: isStr(e.location) ? e.location : '',
      city: isStr(e.city) ? e.city.trim() : '',                 // optional: city whose forecast applies ('' = home)
      setting: SETTINGS.includes(e.setting) ? e.setting : 'unknown',
    };
  }

  const sanitizeList = (v, fn) => (Array.isArray(v) ? v.map(fn).filter(Boolean) : []);

  function newId(prefix) {
    try {
      if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
    } catch (_) { /* fall through */ }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  /* ---------- derived fields ---------- */

  function withDerived(prefs, feedbackLog) {
    return {
      ...prefs,
      offsetF: comfort.computeOffset(prefs, feedbackLog),
      sunSensitive: comfort.deriveSunSensitive(prefs, feedbackLog),
      layerThresholdF: comfort.computeLayerThreshold(feedbackLog),
    };
  }

  /* ---------- preferences ---------- */

  /** @returns {object} current prefs, or defaults. Never throws. */
  function getPrefs() {
    return sanitizePrefs(readJSON(KEYS.prefs));
  }

  /**
   * Merge a partial update into stored prefs, recompute derived fields, persist.
   * offsetF in the patch is ignored (derived). sunSensitive: true is honored; false
   * cannot override a "got_burned" in the feedback log (safety only ratchets one way).
   * @returns {object} the prefs as stored
   */
  function setPrefs(patch) {
    const merged = sanitizePrefs({ ...getPrefs(), ...(isObj(patch) ? patch : {}) });
    const next = withDerived(merged, getFeedback());
    writeJSON(KEYS.prefs, next);
    return next;
  }

  /**
   * Save onboarding answers.
   * @param {{clothingWeight: 'light'|'medium'|'heavy', calibration: 'too_cold'|'just_right'|'too_hot', sunSensitive?: boolean}} answers
   * @param {number} currentFeelsLikeF  forecast feels-like at the moment of onboarding
   * @returns {object} the prefs as stored
   */
  function saveOnboarding(answers, currentFeelsLikeF) {
    const a = isObj(answers) ? answers : {};
    return setPrefs({
      clothingWeight: a.clothingWeight,
      calibration: a.calibration,
      sunSensitive: a.sunSensitive === true,
      calibrationTempF: numOrNull(currentFeelsLikeF),
      onboardedAt: new Date().toISOString(),
    });
  }

  /** Recompute offsetF / sunSensitive from current prefs + feedback and persist. */
  function recomputePrefs() {
    return setPrefs({});
  }

  /* ---------- feedback (append-only) ---------- */

  /** @returns {Array} feedback log, oldest → newest. Never throws. */
  function getFeedback() {
    return sanitizeList(readJSON(KEYS.feedback), sanitizeFeedbackEntry);
  }

  /**
   * Append one feedback entry and recompute prefs. id and at are filled in if missing.
   * @param {{rating: 'too_cold'|'just_right'|'too_hot'|'got_burned', eventId?: string|null,
   *          feelsLikeF?: number, uv?: number, humidity?: number, id?: string, at?: string}} entry
   * @returns {object|null} the stored entry, or null if the rating is invalid (nothing written)
   */
  function addFeedback(entry) {
    const e = sanitizeFeedbackEntry({
      ...(isObj(entry) ? entry : {}),
      id: isObj(entry) && isStr(entry.id) && entry.id ? entry.id : newId('fb'),
      at: isObj(entry) && isStr(entry.at) ? entry.at : new Date().toISOString(),
    });
    if (!e) return null;
    writeJSON(KEYS.feedback, [...getFeedback(), e]);
    recomputePrefs();
    return e;
  }

  /* ---------- calendar events ---------- */

  /** @returns {Array} saved events. Never throws. */
  function getEvents() {
    return sanitizeList(readJSON(KEYS.events), sanitizeEvent);
  }

  /** Replace the whole event list (invalid entries dropped). @returns {Array} stored list */
  function setEvents(events) {
    const list = sanitizeList(events, sanitizeEvent);
    writeJSON(KEYS.events, list);
    return list;
  }

  /**
   * Add an event, or replace the existing one with the same id. id generated if missing;
   * setting defaults to "unknown".
   * @returns {object} the stored event
   */
  function addEvent(event) {
    const ev = sanitizeEvent({ ...(isObj(event) ? event : {}), id: isObj(event) && isStr(event.id) && event.id ? event.id : newId('ev') });
    setEvents([...getEvents().filter((x) => x.id !== ev.id), ev]);
    return ev;
  }

  /** @returns {boolean} true if an event was removed */
  function removeEvent(id) {
    const list = getEvents();
    const next = list.filter((x) => x.id !== id);
    if (next.length === list.length) return false;
    setEvents(next);
    return true;
  }

  /* ---------- personalization helpers ---------- */

  /**
   * Forecast feels-like + the user's offset. Use for comfort/clothing advice (e.g. "layers").
   * NEVER use for safety checks — those take raw forecast values (see lib/comfort.js).
   */
  function getPersonalFeelsLike(feelsLikeF) {
    return comfort.applyOffset(feelsLikeF, getPrefs().offsetF);
  }

  /** Sun threshold for the stored user (3, or 2 if sun-sensitive). */
  function getUserSunThreshold() {
    return comfort.getSunThreshold(getPrefs());
  }

  /**
   * Compact context for the LLM endpoint. Sends counts of recent ratings only —
   * never the raw feedback log (no timestamps, event ids or readings).
   */
  function buildPrefsContext() {
    const prefs = getPrefs();
    const recent = getFeedback().slice(-comfort.FEEDBACK_WINDOW);
    const recentRatings = { too_hot: 0, too_cold: 0, just_right: 0, got_burned: 0 };
    recent.forEach((e) => { recentRatings[e.rating] += 1; });
    return {
      clothingWeight: prefs.clothingWeight,
      offsetF: prefs.offsetF,
      sunSensitive: prefs.sunSensitive,
      recentRatings,
    };
  }

  /* ---------- demo resets ---------- */

  function resetPrefs() { return removeKey(KEYS.prefs); }
  /** Clears the log and recomputes the offset. sunSensitive stays on if it was already stored (use resetAll to clear it). */
  function resetFeedback() { const ok = removeKey(KEYS.feedback); if (readJSON(KEYS.prefs) !== undefined) recomputePrefs(); return ok; }
  function resetEvents() { return removeKey(KEYS.events); }
  function resetAll() { return [removeKey(KEYS.prefs), removeKey(KEYS.feedback), removeKey(KEYS.events)].every(Boolean); }

  return {
    STORAGE_KEYS: KEYS,
    defaultPrefs,
    getPrefs, setPrefs, saveOnboarding, recomputePrefs,
    getFeedback, addFeedback,
    getEvents, setEvents, addEvent, removeEvent,
    getPersonalFeelsLike, getUserSunThreshold, buildPrefsContext,
    resetPrefs, resetFeedback, resetEvents, resetAll,
  };
});
