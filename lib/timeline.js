// Be Prepared — simulated day timeline. PURE functions (no DOM, no storage).
//
// The demo clock only moves between KEY MOMENTS ("keysteps"), never to arbitrary times:
//   • briefing     scenario start time → morning briefing notification
//   • event_start  an outdoor / not-sure event begins → Live Activity on the lock screen
//   • checkin      that event ends → the Live Activity turns into a feedback check-in
//   • daily_checkin  20:00 or the end of the last event, whichever is later → "Did today's advice help?"
// Only the time of day moves; the date is always the real today.
//
//   browser: <script src="lib/timeline.js"></script> → BP.computeKeysteps, BP.shiftCity, ...
//   node:    const timeline = require('./lib/timeline.js')

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BP = Object.assign(root.BP || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const toMin = (hhmm) => { const [h, m] = String(hhmm || '').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const fmtMin = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  const WEATHER_SENSITIVE = (e) => e && (e.setting === 'outdoor' || e.setting === 'unknown');
  const KIND_ORDER = { briefing: 0, checkin: 1, event_start: 2, daily_checkin: 3 }; // same minute: wrap up, then start
  const DAILY_CHECKIN_MIN = 20 * 60;

  /**
   * When the daily "Did today's advice help?" check-in appears: 20:00, or after the last calendar event
   * (any setting) if that ends later. Capped at 23:59, and never before the day starts.
   */
  function dailyCheckinAt({ startMin = 0, events, calendarAccess }) {
    const lastEnd = calendarAccess ? Math.max(0, ...(events || []).map((e) => toMin(e && e.end))) : 0;
    return Math.min(24 * 60 - 1, Math.max(DAILY_CHECKIN_MIN, lastEnd, startMin + 1));
  }

  /**
   * Key moments of the simulated day.
   * @param {{startMin: number, events: Array<{id,title,start,end,setting}>, calendarAccess: boolean}} o
   * @returns {Array<{id, at, kind: 'briefing'|'event_start'|'checkin'|'daily_checkin', eventId?, title?, label}>} sorted by time
   */
  function computeKeysteps({ startMin, events, calendarAccess }) {
    const steps = [{ id: 'briefing', at: startMin, kind: 'briefing', label: 'Morning briefing' }];
    if (calendarAccess) {
      for (const e of events || []) {
        if (!WEATHER_SENSITIVE(e)) continue;                 // indoor plans don't need weather moments
        const s = toMin(e.start), end = toMin(e.end);
        if (end <= startMin || end <= s) continue;           // already over when the day starts
        if (s > startMin) steps.push({ id: `start:${e.id}`, at: s, kind: 'event_start', eventId: e.id, title: e.title, label: `${e.title} starts` });
        steps.push({ id: `checkin:${e.id}`, at: end, kind: 'checkin', eventId: e.id, title: e.title, label: `${e.title} ends · check-in` });
      }
    }
    steps.push({ id: 'daily_checkin', at: dailyCheckinAt({ startMin, events, calendarAccess }), kind: 'daily_checkin', label: 'Daily check-in' });
    return steps.sort((a, b) => a.at - b.at || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  }

  /** First keystep strictly after `now`, or null at the end of the day. */
  const nextKeystep = (steps, now) => steps.find((s) => s.at > now) || null;

  /** Keysteps passed when the clock moves from `from` (exclusive) to `to` (inclusive). */
  const firedBetween = (steps, from, to) => steps.filter((s) => s.at > from && s.at <= to);

  /**
   * What the phone should show at `now`.
   * @returns {{ live: object|null, checkins: Array<{event, status: 'pending'|'answered', rating?: string}> }}
   *   live      the outdoor/not-sure event in progress (start ≤ now < end) → Live Activity
   *   checkins  ended weather-sensitive events not dismissed, newest first; 'answered' once rated
   */
  function phoneStateAt({ now, startMin, events, calendarAccess, feedback, dismissed }) {
    if (!calendarAccess) return { live: null, checkins: [] };
    const hidden = new Set(dismissed || []);
    const evs = (events || []).filter(WEATHER_SENSITIVE);
    const live = evs.find((e) => toMin(e.start) <= now && now < toMin(e.end)) || null;
    const checkins = evs
      .filter((e) => { const end = toMin(e.end); return end <= now && end > startMin && !hidden.has(`checkin:${e.id}`); })
      .sort((a, b) => toMin(b.end) - toMin(a.end))
      .map((event) => {
        const f = (feedback || []).filter((x) => x && x.eventId === event.id).slice(-1)[0];
        return f ? { event, status: 'answered', rating: f.rating } : { event, status: 'pending' };
      });
    return { live, checkins };
  }

  /** "now", "45 min ago", "2 hr ago", "2 hr 30 min ago" relative to the simulated clock. */
  function agoText(at, now) {
    const d = Math.max(0, now - at);
    if (d === 0) return 'now';
    const h = Math.floor(d / 60), m = d % 60;
    return h ? `${h} hr${m ? ` ${m} min` : ''} ago` : `${m} min ago`;
  }

  const CONDITION_BY_ICON = { sun: 'Sunny', partly: 'Partly Cloudy', cloud: 'Cloudy', rain: 'Rain', moon: 'Clear', 'moon-cloud': 'Partly Cloudy' };

  /**
   * The city as it looks at `minutes` (minutes since midnight, same day): the hourly strip starts
   * at the current hour ("Now"), the header shows that hour's temperature and condition, feels-like
   * keeps today's feels-like gap, wind follows the hour, and UV is 0 after sunset.
   * At the scenario's own start time it returns an unchanged copy (so cached AI inputs still match).
   */
  function shiftCity(base, minutes) {
    const start = base.nowHour * 60 + base.nowMinute;
    const last = (base.nowHour + base.hourly.length - 1) * 60 + 59;
    const m = Math.max(start, Math.min(minutes, last, 24 * 60 - 1));
    if (m === start) return { ...base, details: { ...base.details } };
    const k = Math.min(base.hourly.length - 1, Math.floor(m / 60) - base.nowHour);
    const h = base.hourly[k];
    const d = base.details;
    const gap = d.feels.value - base.temp;
    const dark = m >= toMin(d.sun.sunset) || m < toMin(d.sun.sunrise);
    const fetched = Date.parse(base.fetchedAt);
    return {
      ...base,
      // The forecast "as seen at a later hour" counts as a refetch at that hour.
      ...(Number.isFinite(fetched) ? { fetchedAt: new Date(fetched + (m - start) * 60000).toISOString() } : {}),
      nowHour: Math.floor(m / 60),
      nowMinute: m % 60,
      temp: h.temp,
      condition: k === 0 ? base.condition : (CONDITION_BY_ICON[h.icon] || base.condition),
      hourly: base.hourly.slice(k).map((x, i) => (i === 0 ? { ...x, label: 'Now' } : x)),
      details: {
        ...d,
        feels: { ...d.feels, value: h.temp + gap },
        wind: { ...d.wind, speed: h.wind },
        uv: dark ? { ...d.uv, value: 0, label: 'Low', desc: 'No UV after sunset.' } : d.uv,
      },
    };
  }

  return { computeKeysteps, dailyCheckinAt, DAILY_CHECKIN_MIN, nextKeystep, firedBetween, phoneStateAt, agoText, shiftCity, toMinutes: toMin, fmtMinutes: fmtMin };
});
