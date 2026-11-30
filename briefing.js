// Be Prepared pipeline glue (browser only): payload → safety rules → Worker/AI → validate → merge → card.
//   payload:  briefingContext()            (state.js, Preston's builder, extended with event windows)
//   rules:    BP.evaluateRules(payload)    (lib/rules.js — raw values only)
//   AI call:  BP.runSuggest(...)           (lib/suggest.js — validation, number check, merge, fallback)
//   cache:    BP.cacheGet / BP.cacheSet    (lib/history.js — exact input → AI result, persists in localStorage)
//   history:  BP.recordRun                 (lib/history.js — every real run, for the presenter's history view)
//   output:   CITIES[0].prep → renderPrepCard(), lock-screen notification, BP.lastResult, 'bp:suggest' event
//
// Re-runs (debounced) whenever State emits: scenario, profile, feedback, calendar access, events, reset.
// Identical inputs (same prompt version + same user message) are served from the persistent cache,
// so reloads and toggling back and forth don't re-bill. Briefing.regenerate() bypasses the cache.

const Briefing = (() => {
  const DEBOUNCE_MS = 700;
  let timer = 0;
  let inflight = null;       // AbortController of the current request
  let seq = 0;
  let lastKey = null;        // cache key of the result currently on screen
  let notices = null;        // BP.briefingNotices(payload): stale / missing location / no forecast (deterministic)

  const url = () => (window.BP_CONFIG && window.BP_CONFIG.suggestUrl) || '';
  const scenario = () => {
    const id = State.get().scenarioId;
    const sc = SCENARIOS.find((s) => s.id === id);
    return { scenarioId: id, scenarioLabel: sc ? sc.label : id };
  };

  function show(prep) {
    CITIES[0].prep = prep;
    renderPrepCard();
    if (typeof Shell !== 'undefined' && Shell.refreshLock) Shell.refreshLock();
  }

  function apply(result, key, meta = {}) {
    lastKey = key;
    BP.lastResult = { ...result, cached: !!meta.cachedAt, cachedAt: meta.cachedAt || null, usedCalendar: !!meta.usedCalendar, at: new Date().toISOString() };
    // Remember (per simulated day) that a layers tile was shown, so feedback can record it.
    if ((result.tiles || []).some((t) => t.type === 'layers') && !State.get().layersShown) State.setDemo({ layersShown: true }, { silent: true });
    show({
      status: 'ready',
      source: result.source,
      reason: result.reason || null,
      headline: result.headline,
      tiles: result.tiles,
      needsClarification: result.needs_clarification,
      notices,
    });
    document.dispatchEvent(new CustomEvent('bp:suggest', { detail: BP.lastResult }));
  }

  /** @param {{force?: boolean}} [opts]  force = skip the cache (Regenerate) */
  async function run(opts = {}) {
    const payload = briefingContext();
    const ruleTiles = BP.evaluateRules(payload);
    const comfortTiles = BP.layerTiles(payload);                     // comfort only, never safety
    notices = BP.briefingNotices(payload);
    const userMessage = BP.buildUserMessage(payload, ruleTiles);
    const key = BP.cacheKey(BP.CACHE_VERSION, userMessage);
    // Advice "used calendar context" when it included at least one upcoming event.
    const usedCalendar = !!(payload.profile.calendarAccess && payload.events.some((e) => !e.past));

    if (!opts.force) {
      if (key === lastKey && !inflight) return;                      // nothing that matters changed
      const hit = BP.cacheGet(key);
      if (hit) { if (inflight) inflight.abort(); inflight = null; seq++; apply(hit.result, key, { cachedAt: hit.at, usedCalendar }); return; }
    }

    if (inflight) inflight.abort();                                  // newest input wins
    const ctrl = new AbortController();
    inflight = ctrl;
    const mine = ++seq;
    const p = CITIES[0].prep;
    show(p && p.status === 'ready' ? { ...p, updating: true } : { status: 'loading' });
    document.dispatchEvent(new CustomEvent('bp:running', { detail: { force: !!opts.force } }));

    const t0 = performance.now();                                    // request start (for request-to-visible latency)
    const result = await BP.runSuggest({ payload, ruleTiles, comfortTiles, url: url(), signal: ctrl.signal });
    if (mine !== seq) return;                                        // a newer run took over
    inflight = null;
    if (result.reason) console.info('[Be Prepared] fallback:', result.reason);
    if (result.source === 'ai') BP.cacheSet(key, result);            // fallbacks are never cached (they retry)
    apply(result, key, { usedCalendar });                            // renders the card synchronously
    const visibleMs = Math.round(performance.now() - t0);
    BP.recordRun({
      input: BP.buildUserInput(payload, ruleTiles), result, trigger: opts.force ? 'regenerate' : 'auto', ...scenario(),
      visibleMs, safetyRulesVersion: BP.SAFETY_RULES_VERSION, testDataVersion: TEST_DATA_VERSION,
    });
    document.dispatchEvent(new CustomEvent('bp:history'));
  }

  function schedule(delay = DEBOUNCE_MS) {
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  }

  // Indoors / Outdoors answers to a clarification question → update the event, which re-runs.
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.prep [data-clarify]');
    if (!b) return;
    const ev = BP.getEvents().find((x) => x.id === b.dataset.event);
    if (!ev) return;
    const p = CITIES[0].prep;
    if (p && p.status === 'ready') show({ ...p, needsClarification: null, updating: true });
    State.addEvent({ ...ev, setting: b.dataset.clarify === 'indoor' ? 'indoor' : 'outdoor' });
  });

  // "Add location" → open that event in the Calendar editor, focused on Location.
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.prep [data-add-location]');
    if (!b) return;
    const ev = BP.getEvents().find((x) => x.id === b.dataset.event);
    if (!ev) return;
    Shell.go('calendar');
    setTimeout(() => Calendar.openEditor(ev, { focus: 'location' }), 350);
  });

  // "Not right?" → choices → log `override`. Comfort choices also record normal comfort feedback.
  document.addEventListener('click', (e) => {
    if (e.target.closest('.prep [data-override-open]')) { overrideUI = 'open'; renderPrepCard(); return; }
    const b = e.target.closest('.prep [data-override]');
    if (!b) return;
    const choice = b.dataset.override;
    if (typeof Tracking !== 'undefined') Tracking.log('override', { choice });
    overrideUI = 'done';
    renderPrepCard();
    if (choice === 'too_warm') State.addFeedback({ rating: 'too_hot' });
    else if (choice === 'too_cold') State.addFeedback({ rating: 'too_cold' });
    else if (choice === 'plans') Shell.go('calendar');
  });

  State.subscribe((what) => {
    if (what && (what.reset || (what.demo && what.demo.scenarioId))) overrideUI = 'closed'; // new day/scenario
    schedule();
  });

  // First paint: skeleton, then run right away (a cached answer shows instantly).
  show({ status: 'loading' });
  schedule(0);

  return {
    /** Re-run the current input with a fresh call, ignoring the cache. Replaces the cache entry on success. */
    regenerate: () => { clearTimeout(timer); return run({ force: true }); },
    get busy() { return !!inflight; },
  };
})();
