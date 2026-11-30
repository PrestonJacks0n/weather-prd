// Be Prepared — product analytics: the funnel the PRD measures (card seen → advice viewed → check-in →
// confirmed value), plus the metric math for the presenter's Metrics tab. Log I/O never throws;
// the metric functions are PURE (tests/analytics.test.js).
//
// Storage: bp.analytics.v1 — append-only array of events, capped to the last ANALYTICS_MAX.
//          bp.analytics.uid.v1 — this browser's anonymous user id (one demo user per browser).
// Survives "Reset demo" (like AI history): it's measurement data, not demo state.
//
//   browser: <script src="lib/analytics.js"></script> → BP.track, BP.computeMetrics, ...
//   node:    const analytics = require('./lib/analytics.js')  (needs globalThis.localStorage for the log)

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BP = Object.assign(root.BP || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ANALYTICS_KEYS = Object.freeze({ log: 'bp.analytics.v1', uid: 'bp.analytics.uid.v1' });
  const ANALYTICS_MAX = 2000;
  const EVENT_TYPES = Object.freeze([
    'weather_open',          // Weather app opened (top of the funnel)
    'card_impression',       // Be Prepared card entered the viewport
    'advice_view',           // card ≥ 50% visible for 2 s (logged once per localDate)
    'checkin_shown',         // daily "Did today's advice help?" shown
    'checkin_reply',         // its answer: extra.answer ∈ CHECKIN_ANSWERS, extra.forDate = day it's about
    'comfort_prompt_shown',  // post-event comfort check-in shown (extra.eventId)
    'comfort_tap',           // comfort rating tapped (extra.rating)
    'override',              // "Not right?" choice (extra.choice)
  ]);
  const CHECKIN_ANSWERS = Object.freeze(['layers', 'matched', 'both', 'neither']); // "both" = confirmed value
  const NO_REQUEST_REASONS = Object.freeze(['no_suggest_url', 'no_fetch']);       // fallbacks that never called the Worker

  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const isStr = (v) => typeof v === 'string';
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

  /* ---------- never-throwing storage ---------- */
  const ls = () => { try { return globalThis.localStorage || null; } catch (_) { return null; } };
  function read(key, fallback) {
    try { const s = ls(); const raw = s && s.getItem(key); return raw == null ? fallback : JSON.parse(raw); } catch (_) { return fallback; }
  }
  function write(key, value) {
    try { const s = ls(); if (!s) return false; s.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; }
  }

  /** YYYY-MM-DD in local time. */
  const localDateOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  function sanitize(e) {
    if (!isObj(e) || !EVENT_TYPES.includes(e.type) || !isStr(e.at) || !DATE_RE.test(e.localDate) || !isStr(e.userId)) return null;
    return {
      type: e.type, at: e.at, localDate: e.localDate, userId: e.userId,
      scenarioId: isStr(e.scenarioId) ? e.scenarioId : null,
      usedCalendar: e.usedCalendar === true,
      promptVersion: isStr(e.promptVersion) ? e.promptVersion : null,
      source: e.source === 'ai' || e.source === 'fallback' ? e.source : null,
      extra: isObj(e.extra) ? e.extra : {},
    };
  }

  /** This browser's anonymous id (created once). */
  function analyticsUserId() {
    const id = read(ANALYTICS_KEYS.uid, null);
    if (isStr(id) && id) return id;
    const next = `u_${Math.random().toString(36).slice(2, 10)}`;
    write(ANALYTICS_KEYS.uid, next);
    return next;
  }

  /** @returns {Array} the log, oldest → newest; malformed entries skipped. Never throws. */
  function getAnalytics() {
    const v = read(ANALYTICS_KEYS.log, []);
    return Array.isArray(v) ? v.map(sanitize).filter(Boolean) : [];
  }

  /**
   * Append one event. `at`, `localDate` and `userId` are filled in if missing.
   * @returns {object|null} the stored event, or null if invalid
   */
  function track(evt) {
    const e = sanitize({
      at: new Date().toISOString(), localDate: localDateOf(), userId: analyticsUserId(),
      ...(isObj(evt) ? evt : {}),
    });
    if (!e) return null;
    write(ANALYTICS_KEYS.log, [...getAnalytics(), e].slice(-ANALYTICS_MAX));
    return e;
  }

  /** Track only if no event of the same type, localDate and extra.key exists yet. */
  function trackOnce(evt, key) {
    const date = (evt && evt.localDate) || localDateOf();
    if (getAnalytics().some((e) => e.type === evt.type && e.localDate === date && e.extra.key === key)) return null;
    return track({ ...evt, extra: { ...((evt && evt.extra) || {}), key } });
  }

  const clearAnalytics = () => { try { const s = ls(); if (s) s.removeItem(ANALYTICS_KEYS.log); return true; } catch (_) { return false; } };

  /* ---------- metric math (pure) ---------- */

  /** The day an event counts for. A check-in reply counts for the day it's about (late replies). */
  const attributedDate = (e) => (e.type === 'checkin_reply' && e.extra && DATE_RE.test(e.extra.forDate) ? e.extra.forDate : e.localDate);
  const isConfirmed = (e) => e.type === 'checkin_reply' && e.extra && e.extra.answer === 'both';

  /** Set of "userId|date" for events of `type` (optionally filtered): each user once per step per day. */
  function userDays(events, type, pred = () => true) {
    const out = new Set();
    for (const e of events) if (e && e.type === type && pred(e)) out.add(`${e.userId}|${attributedDate(e)}`);
    return out;
  }
  const usersOn = (set, date) => new Set([...set].filter((k) => k.endsWith(`|${date}`)).map((k) => k.slice(0, -date.length - 1)));
  const inter = (a, b) => new Set([...a].filter((x) => b.has(x)));
  const ratio = (a, b) => (b ? a / b : null);

  /** All local dates in the log (attributed), newest first. */
  const metricDates = (events) => [...new Set((events || []).filter(Boolean).map(attributedDate))].sort().reverse();

  /**
   * Funnel for one date, North Star + drivers, and KPIs over all user-days.
   * Every count is distinct users per step per local date.
   */
  function computeMetrics(events, { date } = {}) {
    const ev = (events || []).filter(Boolean);
    const dates = metricDates(ev);
    const d = date || dates[0] || null;

    const opens = userDays(ev, 'weather_open');
    const impressions = userDays(ev, 'card_impression');
    const views = userDays(ev, 'advice_view');
    const replies = userDays(ev, 'checkin_reply');
    const confirmed = userDays(ev, 'checkin_reply', isConfirmed);
    const overrides = userDays(ev, 'override');
    const comfortShown = userDays(ev, 'comfort_prompt_shown');
    const comfortTaps = userDays(ev, 'comfort_tap');
    const calendarViews = userDays(ev, 'advice_view', (e) => e.usedCalendar);

    // Funnel (selected date). Drivers are nested so their product equals the North Star.
    const V = d ? usersOn(views, d) : new Set();
    const C = inter(V, d ? usersOn(replies, d) : new Set());
    const P = inter(C, d ? usersOn(confirmed, d) : new Set());
    const funnel = d ? {
      opens: usersOn(opens, d).size, impressions: usersOn(impressions, d).size, views: V.size,
      checkins: usersOn(replies, d).size, confirmed: usersOn(confirmed, d).size,
    } : { opens: 0, impressions: 0, views: 0, checkins: 0, confirmed: 0 };

    return {
      date: d, dates, funnel,
      northStar: P.size,                                  // daily users with confirmed guidance value (who viewed advice)
      drivers: { viewers: V.size, checkinCoverage: ratio(C.size, V.size), positiveShare: ratio(P.size, C.size) },
      kpis: {                                             // over all advice-view user-days in the log
        adviceViewDays: views.size,
        feedbackCoverage: ratio(inter(views, replies).size, views.size),
        confirmedUseRate: ratio(inter(views, confirmed).size, views.size),
        overrideRate: ratio(inter(views, overrides).size, views.size),
        comfortFeedbackRate: ratio(inter(comfortShown, comfortTaps).size, comfortShown.size),
        calendarShare: ratio(calendarViews.size, views.size),
      },
    };
  }

  /** Nearest-rank p95 (null for no values). */
  function p95(values) {
    const v = (values || []).filter(isNum).sort((a, b) => a - b);
    if (!v.length) return null;
    return v[Math.max(0, Math.ceil(0.95 * v.length) - 1)];
  }

  /**
   * Ops metrics from AI history runs (lib/history.js entries).
   *   requests      runs that called the Worker (not "no URL" fallbacks)
   *   p95VisibleMs  p95 request-start → card visible (run.visibleMs)
   *   timeoutRate   timeouts / requests
   *   costPerUsable AI cost / non-fallback advice delivered (AI runs)
   */
  function opsMetrics(runs) {
    const rs = (runs || []).filter((r) => r && r.result);
    const requests = rs.filter((r) => !NO_REQUEST_REASONS.includes(r.result.reason));
    const timeouts = requests.filter((r) => r.result.reason === 'timeout');
    const usable = rs.filter((r) => r.result.source === 'ai');
    const cost = rs.reduce((s, r) => s + (isNum(r.costUSD) ? r.costUSD : 0), 0);
    return {
      requests: requests.length,
      p95VisibleMs: p95(requests.map((r) => r.visibleMs)),
      p95LatencyMs: p95(usable.map((r) => r.result.latencyMs)),
      timeoutRate: ratio(timeouts.length, requests.length),
      usable: usable.length,
      costUSD: cost,
      costPerUsable: usable.length ? cost / usable.length : null,
    };
  }

  return {
    ANALYTICS_KEYS, ANALYTICS_MAX, EVENT_TYPES, CHECKIN_ANSWERS,
    localDateOf, analyticsUserId, getAnalytics, track, trackOnce, clearAnalytics,
    attributedDate, metricDates, computeMetrics, p95, opsMetrics,
  };
});
