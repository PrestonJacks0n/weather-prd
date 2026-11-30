// Product analytics glue (browser only). Logs the funnel through BP.track (lib/analytics.js):
//   weather_open     Weather app opened (screenchange)
//   card_impression  Be Prepared card enters the viewport (ready, page 0, Weather on screen)
//   advice_view      card ≥ 50% visible for 2 s, once per local date
//   checkin_shown / checkin_reply / comfort_prompt_shown / comfort_tap   (from activity.js)
//   override         "Not right?" choices (from briefing.js)
// Every event carries scenarioId, usedCalendar, promptVersion and source of the advice on screen.
// Fires 'bp:analytics' on document after each new event (the presenter's Metrics tab listens).

const Tracking = (() => {
  const VIEW_RATIO = 0.5;
  const VIEW_MS = 2000;
  const TICK_MS = 250;

  const base = () => {
    const r = BP.lastResult || {};
    return { scenarioId: State.get().scenarioId, usedCalendar: !!r.usedCalendar, promptVersion: r.promptVersion || BP.PROMPT_VERSION, source: r.source || null };
  };
  const emitted = (e) => { if (e) document.dispatchEvent(new CustomEvent('bp:analytics', { detail: e })); return e; };
  const log = (type, extra = {}) => emitted(BP.track({ type, ...base(), extra }));
  const logOnce = (type, key, extra = {}) => emitted(BP.trackOnce({ type, ...base(), extra }, key));

  document.addEventListener('screenchange', (e) => { if (e.detail.name === 'weather') log('weather_open'); });

  /* ---------- card visibility (polled; the card element is re-rendered often) ---------- */
  function visibleRatio() {
    if (Shell.current !== 'weather' || document.visibilityState === 'hidden') return 0;
    const card = document.querySelector('.page[data-idx="0"] .prep');
    if (!card || card.classList.contains('is-loading')) return 0;
    const r = card.getBoundingClientRect();
    const clips = ['.page[data-idx="0"] .scroller', '.pages', '.device'].map((s) => document.querySelector(s)).filter(Boolean).map((x) => x.getBoundingClientRect());
    const top = Math.max(r.top, ...clips.map((c) => c.top)), bottom = Math.min(r.bottom, ...clips.map((c) => c.bottom));
    const left = Math.max(r.left, ...clips.map((c) => c.left)), right = Math.min(r.right, ...clips.map((c) => c.right));
    if (bottom <= top || right <= left || !r.width || !r.height) return 0;
    return ((bottom - top) * (right - left)) / (r.width * r.height);
  }

  let wasVisible = false;
  let since = 0;
  let viewedOn = BP.getAnalytics().some((e) => e.type === 'advice_view' && e.localDate === BP.localDateOf()) ? BP.localDateOf() : null;
  setInterval(() => {
    const ratio = visibleRatio();
    if (ratio > 0 && !wasVisible) log('card_impression');
    wasVisible = ratio > 0;
    if (ratio < VIEW_RATIO) { since = 0; return; }
    const now = performance.now();
    if (!since) since = now;
    const date = BP.localDateOf();
    if (now - since >= VIEW_MS && viewedOn !== date) {
      viewedOn = date;
      logOnce('advice_view', date, { visibleRatio: Math.round(ratio * 100) / 100 });
    }
  }, TICK_MS);

  // After "Clear metrics", today's advice view can be logged again.
  document.addEventListener('bp:analytics-cleared', () => { viewedOn = null; wasVisible = false; since = 0; });

  return { log, logOnce };
})();
// The lock screen rendered before this file loaded; render again so shown-events are logged.
if (typeof Shell !== 'undefined' && Shell.refreshLock) Shell.refreshLock();
