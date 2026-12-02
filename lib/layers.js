// Be Prepared — layer changes during the day (COMFORT, never safety). Pure functions.
//
// Walks the hourly PERSONAL feels-like (hourly temp + current feels-like gap + comfort offset)
// across the moments the user is outside, and reports when it swings by the user's layer
// threshold: "shed a layer around 13:00", "add a layer by 17:30 for Walk home".
//
// GUARDRAIL: this is the only place personal feels-like turns into a tile, and that tile is
// `layers` (rank 3: below every safety tile). Nothing here feeds lib/rules.js.
//
//   browser: <script src="lib/layers.js"></script>  (after lib/comfort.js) → BP.findLayerChanges, BP.layerTiles
//   node:    const layers = require('./lib/layers.js')

(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const comfort = isNode ? require('./comfort.js') : root.BP;
  if (!comfort || typeof comfort.computeLayerThreshold !== 'function') throw new Error('lib/layers.js: load lib/comfort.js first');
  const api = factory(comfort);
  if (isNode) module.exports = api;
  else root.BP = Object.assign(root.BP || {}, api);
})(typeof self !== 'undefined' ? self : this, function (comfort) {
  'use strict';

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const pad2 = (n) => String(n).padStart(2, '0');
  const toMin = (hhmm) => { const [h, m] = String(hhmm || '').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const fmt = (min) => `${pad2(Math.floor(min / 60) % 24)}:${pad2(min % 60)}`;
  const clampThreshold = (t) => Math.min(comfort.LAYER_THRESHOLD_MAX_F, Math.max(comfort.LAYER_THRESHOLD_MIN_F, t));

  /**
   * The moments to check, in time order: each upcoming outdoor/unknown event's hours (from its start,
   * or now if it's running), or, when there are none, the daytime hours from now.
   */
  function outdoorPoints(payload, daytimeHours) {
    const now = toMin(payload.now);
    const events = (Array.isArray(payload.events) ? payload.events : []).filter((e) =>
      e && !e.past && (e.setting === 'outdoor' || e.setting === 'unknown') && Array.isArray(e.forecast) && e.forecast.length);
    const pts = [];
    if (events.length) {
      for (const e of events) {
        for (const h of e.forecast) {
          if (!isNum(h.temp) || !isNum(h.hour)) continue;
          pts.push({ at: Math.max(h.hour * 60, toMin(e.start), now), temp: h.temp, eventId: e.id, gap: isNum(e.feelsGap) ? e.feelsGap : null });
        }
      }
    } else {
      for (const h of Array.isArray(daytimeHours) ? daytimeHours : []) {
        if (!isNum(h.temp) || !isNum(h.hour)) continue;
        pts.push({ at: Math.max(h.hour * 60, now), temp: h.temp });
      }
    }
    pts.sort((a, b) => a.at - b.at);
    return { basis: events.length ? 'events' : 'daytime', points: pts.filter((p, i) => i === 0 || p.at !== pts[i - 1].at) };
  }

  /**
   * Find when the user should shed or add a layer.
   *
   * The reference starts at the first outdoor moment (or now). Walking forward, when personal feels-like
   * reaches reference + threshold → "remove" and the reference moves there; reference − threshold → "add"
   * (same). Only the first crossing of each direction is reported (max one remove, one add).
   *
   * @param {object} payload  briefingContext(): uses now, today.temp, today.feelsLike, profile.offsetF, events[].forecast
   * @param {{layerThresholdF?: number, offsetF?: number}} [prefs]
   * @param {{daytimeHours?: Array<{hour, temp}>}} [opts]  hourly forecast now → end of daytime (used when no outdoor events)
   * @returns {{thresholdF: number, basis: 'events'|'daytime', changes: Array<{direction: 'remove'|'add', atTime, fromF, toF, eventId?}>}}
   */
  function findLayerChanges(payload, prefs = {}, opts = {}) {
    const p = payload || {};
    const t = p.today || {};
    const thresholdF = clampThreshold(isNum(prefs.layerThresholdF) ? prefs.layerThresholdF : comfort.LAYER_THRESHOLD_DEFAULT_F);
    const offset = isNum(prefs.offsetF) ? prefs.offsetF : (p.profile && isNum(p.profile.offsetF) ? p.profile.offsetF : 0);
    const gap = isNum(t.feelsLike) && isNum(t.temp) ? t.feelsLike - t.temp : 0;
    const personal = (temp, g) => Math.round(temp + (isNum(g) ? g : gap) + offset); // event in another city: its own gap

    const { basis, points } = outdoorPoints(p, opts.daytimeHours);
    const changes = [];
    if (!points.length) return { thresholdF, basis, changes };

    let ref = personal(points[0].temp, points[0].gap);
    const seen = new Set();
    for (const pt of points.slice(1)) {
      const f = personal(pt.temp, pt.gap);
      const dir = f - ref >= thresholdF ? 'remove' : ref - f >= thresholdF ? 'add' : null;
      if (!dir) continue;
      if (!seen.has(dir)) {
        seen.add(dir);
        changes.push({ direction: dir, atTime: fmt(pt.at), fromF: ref, toF: f, ...(pt.eventId ? { eventId: pt.eventId } : {}) });
      }
      ref = f;
      if (seen.size === 2) break;
    }
    return { thresholdF, basis, changes };
  }

  const short = (s, n = 18) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

  /**
   * Deterministic `layers` comfort tile from today.layerChanges (≤ 60 characters). The AI may reword it.
   * `keepTimes`: the change times; mergeTiles only takes AI wording that still mentions each of them.
   * `detail` is the short plain tile line with the times (≤ 40 chars); `more` is the full sentence with the
   * feels-like temperatures and events, for the details sheet.
   * @returns {Array<{type: 'layers', detail, more, source: 'comfort', keepTimes: string[]}>}  [] when nothing changes
   */
  function layerTiles(payload) {
    const lc = payload && payload.today && payload.today.layerChanges;
    const ch = lc && Array.isArray(lc.changes) ? lc.changes : [];
    if (!ch.length) return [];
    const title = (id) => { const e = (payload.events || []).find((x) => x && x.id === id); return e && e.title ? short(e.title) : null; };
    const forEv = (c) => { const ev = c.eventId ? title(c.eventId) : null; return ev ? ` for ${ev}` : ''; };
    const sentence = (c) => c.direction === 'remove'
      ? `shed a layer around ${c.atTime}${forEv(c)}, when it feels like ${c.toF}°`
      : `add a layer by ${c.atTime}${forEv(c)}, when it feels like ${c.toF}°`;
    let detail, more;
    if (ch.length === 1) {
      const c = ch[0];
      detail = c.direction === 'remove' ? `Shed a layer around ${c.atTime}` : `Add a layer by ${c.atTime}`;
      more = `${sentence(c)[0].toUpperCase()}${sentence(c).slice(1)}.`;
    } else {
      const [a, b] = ch;
      detail = a.direction === 'remove'
        ? `Shed a layer at ${a.atTime}, add one at ${b.atTime}`
        : `Add a layer at ${a.atTime}, shed it at ${b.atTime}`;
      const s1 = sentence(a);
      more = `${s1[0].toUpperCase()}${s1.slice(1)}; ${sentence(b)}.`;
    }
    return [{ type: 'layers', detail, more, source: 'comfort', keepTimes: ch.map((c) => c.atTime) }];
  }

  return { findLayerChanges, layerTiles };
});
