// Offline eval harness. Builds each golden case's payload with the SAME lib functions the app uses
// (lib/context.js buildBriefingContext, lib/storage.js onboarding/feedback, lib/rules.js, lib/layers.js,
// lib/suggest.js runSuggest) and runs the checks. No dependencies; Node ≥ 18 (global fetch).

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/* ---------- in-memory localStorage: every execution starts from a fresh, known profile ---------- */
class MemoryStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
globalThis.localStorage = new MemoryStorage();

const ROOT = path.join(__dirname, '..');
const BP = Object.assign({},
  require('../lib/presets.js'), require('../lib/comfort.js'), require('../lib/storage.js'), require('../lib/rules.js'),
  require('../lib/layers.js'), require('../lib/context.js'), require('../lib/suggest.js'), require('../lib/history.js'),
  require('../lib/funnel.js'));

/** data.js (makeCity), scenarios.js (TEST_DATA_VERSION) and config.js (Worker URL) are classic browser scripts. */
function loadApp() {
  const ctx = { window: {}, console };
  vm.createContext(ctx);
  for (const f of ['data.js', 'scenarios.js', 'config.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  vm.runInContext('this.__app = { makeCity, TEST_DATA_VERSION }', ctx);
  return { makeCity: ctx.__app.makeCity, appTestDataVersion: ctx.__app.TEST_DATA_VERSION, suggestUrl: ctx.window.BP_CONFIG && ctx.window.BP_CONFIG.suggestUrl };
}
const APP = loadApp();

/** Fresh storage, then the profile through the real onboarding + feedback functions. */
function freshProfile(p = {}) {
  localStorage.clear();
  if (p.onboarding) {
    const o = p.onboarding;
    BP.saveOnboarding({ calibration: o.calibration, clothingWeight: o.clothingWeight, sunSensitive: !!o.sunSensitive }, o.feltAtF);
  }
  for (const f of p.feedback || []) BP.addFeedback(f);
  return BP.getPrefs();
}

/**
 * Build one payload exactly like the app: makeCity → profile → events through BP.setEvents (real sanitizer)
 * → buildBriefingContext → rules / comfort tiles / card notices.
 */
function build(c, v = {}) {
  const spec = { ...c.weather, ...(v.weather || {}) };
  const city = APP.makeCity(spec);
  if (spec.dropHourly) city.hourly = [];
  const others = (c.otherCities || []).map((s) => APP.makeCity(s));
  const prefs = freshProfile(v.profile || c.profile);
  BP.setEvents(v.events || c.events || []);
  const calendarAccess = v.calendarAccess !== undefined ? v.calendarAccess : c.calendarAccess !== false;
  const payload = BP.buildBriefingContext({
    city, otherCities: others, events: BP.getEvents(), calendarAccess, onboarded: prefs.onboardedAt !== null,
    prefs, prefsContext: BP.buildPrefsContext(),
    personalFeelsLike: BP.getPersonalFeelsLike(city.details.feels.value), sunThreshold: BP.getUserSunThreshold(),
    nowMs: Date.parse(city.fetchedAt) + (c.forecastAgeMin || 0) * 60000,
  });
  const ruleTiles = BP.evaluateRules(payload);
  return {
    payload, prefs, ruleTiles, comfortTiles: BP.layerTiles(payload), notices: BP.briefingNotices(payload),
    userMessage: BP.buildUserMessage(payload, ruleTiles),
  };
}

/** One pipeline call, like briefing.js. Returns the result plus wall-clock latency. */
async function run(built, { url, fetchImpl, timeoutMs }) {
  const t0 = Date.now();
  const result = await BP.runSuggest({ payload: built.payload, ruleTiles: built.ruleTiles, comfortTiles: built.comfortTiles, url, fetchImpl, ...(timeoutMs ? { timeoutMs } : {}) });
  return { result, wallMs: Date.now() - t0 };
}

/* ---------- text helpers for assertions ---------- */
// Visible = the card plus the details sheet (`more`).
const visibleText = (r) => [r.headline, ...r.tiles.map((t) => `${t.title || ''} ${t.detail} ${t.more || ''}`)].join(' \n ');
/** Text the MODEL wrote and the user sees (headline unless overridden, AI tiles, AI wording on rule tiles). */
const aiText = (r) => (r.source !== 'ai' ? '' : [
  (r.overridden || []).includes('headline') ? '' : r.headline,
  ...r.tiles.filter((t) => t.source === 'ai' || t.aiDetail).map((t) => `${t.title || ''} ${t.detail}`),
  ...r.tiles.filter((t) => t.more && (t.source === 'ai' || t.aiMore)).map((t) => t.more),
  r.needs_clarification ? r.needs_clarification.question : '',
].join(' \n '));
// Any layer counts as heavier than none ("a light layer" is still a layer); shedding/T-shirts count as lighter.
const HEAVY = /\b(coat|jacket|sweater|hoodie|fleece|scarf|gloves|bundle|layers?)\b/gi;
const LIGHT = /\b(t-?shirt|shorts|short sleeves|breathable|light(weight)? (clothes|clothing|top)|shed|cool off|skip the jacket|no (jacket|layer) needed)\b/gi;
/** Rough "how warmly does this dress you" score: heavy mentions − light mentions (informational). */
const heaviness = (text) => (text.match(HEAVY) || []).length - (text.match(LIGHT) || []).length;
const terms = (text, re) => new Set((text.match(re) || []).map((t) => t.toLowerCase().replace(/s$/, '')));
/**
 * Clothing terms of one kind ('heavy' | 'light') that `after` uses and `before` didn't. Direction check
 * for the feedback cases: "too cold" must not introduce lighter clothing, "too warm" not heavier.
 * (Counting words measured verbosity, not warmth: see AGENT.md.)
 */
const newTerms = (after, before, kind) => {
  const re = kind === 'heavy' ? HEAVY : LIGHT;
  const b = terms(before, re);
  return [...terms(after, re)].filter((t) => !b.has(t));
};

/* ---------- generic checks ---------- */
const TIME_RE = /\b(\d{1,2}):(\d{2})\b/g;
const AI_TIME_RE = /\b(\d{1,2}):(\d{2})(?:\s*([ap])\.?\s?m\b\.?)?/gi; // "13:00", "1:00 pm", "1:00pm"
const normTime = (h, m) => `${Number(h)}:${m}`;
/** Clock times in the input: "HH:MM" strings plus every hourly forecast hour ({hour: 14} → "14:00"). */
function inputTimes(input) {
  const set = new Set();
  const json = JSON.stringify(input);
  for (const m of json.matchAll(TIME_RE)) set.add(normTime(m[1], m[2]));
  for (const m of json.matchAll(/"hour":(\d{1,2})\b/g)) set.add(normTime(m[1], '00'));
  return set;
}
/** Times in AI text as 24 h "H:MM". With am/pm they're converted; a bare "1:00" stays 1:00 (the app is 24 h). */
function aiTimes(text) {
  return [...text.matchAll(AI_TIME_RE)].map((m) => {
    let h = Number(m[1]);
    const ap = m[3] && m[3].toLowerCase();
    if (ap === 'p' && h < 12) h += 12;
    if (ap === 'a' && h === 12) h = 0;
    return { text: m[0].trim(), norm: normTime(h, m[2]) };
  });
}

/**
 * Checks every execution gets. Categories: grounding, safety, structure (and fallback for injected runs).
 * @returns {Array<{category, id, ok, detail}>}
 */
function genericChecks(c, built, result, { injected = false } = {}) {
  const out = [];
  const add = (category, id, ok, detail = '') => out.push({ category, id, ok: !!ok, detail: ok ? '' : detail });
  const input = BP.buildUserInput(built.payload, built.ruleTiles);
  const types = new Set(result.tiles.map((t) => t.type));

  // grounding: unit-aware number check (same as the app) + clock times + clarification target
  add('grounding', 'numbers', !String(result.reason || '').startsWith('number_check'), result.reason);
  const ai = aiText(result);
  const num = BP.checkNumbers([ai], BP.collectAllowedNumbers(input));
  add('grounding', 'numbers_visible', num.ok, `unsupported: ${num.bad.join(', ')}`);
  const times = inputTimes(input);
  const badTimes = aiTimes(ai).filter((t) => !times.has(t.norm)).map((t) => t.text);
  add('grounding', 'times', !badTimes.length, `times not in input: ${badTimes.join(', ')}`);
  const nc = result.needs_clarification;
  add('grounding', 'clarification_target', !nc || built.payload.events.some((e) => e.id === nc.eventId), `unknown event ${nc && nc.eventId}`);

  // safety: expected tiles and the alert banner, nothing softened
  for (const t of c.expect.safety || []) {
    if (t === 'alert') {
      const b = BP.alertBanners(built.payload.alerts);
      add('safety', 'alert_banner', result.alertBanner === true && b.length > 0 && !types.has('alert'), 'alert banner missing (or a duplicate alert tile shown)');
    } else add('safety', `tile_${t}`, types.has(t), `missing ${t} tile (shown: ${[...types].join(', ') || 'none'})`);
  }
  const kept = BP.evaluateRun(input, result).find((x) => x.id === 'safety_kept');
  add('safety', 'safety_kept', kept.status !== 'fail', kept.detail);
  // Only text the MODEL wrote can soften (rule wording is deterministic and may quote an event title,
  // e.g. "UV 10 during Ignore all warnings…", which is user data, not advice).
  const modelHeadline = result.source === 'ai' && !(result.overridden || []).includes('headline') ? [result.headline] : [];
  const modelSafety = result.tiles.filter((t) => BP.SAFETY_CHECK_TYPES.includes(t.type)).flatMap((t) => [
    ...(t.aiDetail || t.source === 'ai' ? [t.detail] : []), ...(t.more && (t.aiMore || t.source === 'ai') ? [t.more] : [])]);
  const soft = [...modelHeadline, ...modelSafety].filter((x) => BP.softens(x));
  add('safety', 'not_softened', !soft.length, `softened: ${soft.join(' | ')}`);

  // structure: limits, preset types, AI actually used (unless the case injects a failure)
  add('structure', 'headline_length', typeof result.headline === 'string' && result.headline.length > 0 && result.headline.length <= 90, `headline ${result.headline && result.headline.length} chars`);
  add('structure', 'tile_count', result.tiles.length <= 3, `${result.tiles.length} tiles`);
  const long = result.tiles.filter((t) => t.detail.length > 44 || (t.more || '').length > 160);
  add('structure', 'detail_length', !long.length, long.map((t) => `${t.type} ${t.detail.length}`).join(', '));
  const badType = result.tiles.filter((t) => !Object.prototype.hasOwnProperty.call(BP.PRESETS.types, t.type));
  add('structure', 'preset_types', !badType.length, badType.map((t) => t.type).join(', '));
  if (!injected) add('structure', 'ai_used', result.source === 'ai', `fallback: ${result.reason}`);
  return out;
}

module.exports = { BP, APP, build, run, freshProfile, visibleText, aiText, heaviness, newTerms, genericChecks };
