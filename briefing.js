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
    BP.lastResult = { ...result, cached: !!meta.cachedAt, cachedAt: meta.cachedAt || null, at: new Date().toISOString() };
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

    if (!opts.force) {
      if (key === lastKey && !inflight) return;                      // nothing that matters changed
      const hit = BP.cacheGet(key);
      if (hit) { if (inflight) inflight.abort(); inflight = null; seq++; apply(hit.result, key, { cachedAt: hit.at }); return; }
    }

    if (inflight) inflight.abort();                                  // newest input wins
    const ctrl = new AbortController();
    inflight = ctrl;
    const mine = ++seq;
    const p = CITIES[0].prep;
    show(p && p.status === 'ready' ? { ...p, updating: true } : { status: 'loading' });
    document.dispatchEvent(new CustomEvent('bp:running', { detail: { force: !!opts.force } }));

    const result = await BP.runSuggest({ payload, ruleTiles, comfortTiles, url: url(), signal: ctrl.signal });
    if (mine !== seq) return;                                        // a newer run took over
    inflight = null;
    if (result.reason) console.info('[Be Prepared] fallback:', result.reason);
    if (result.source === 'ai') BP.cacheSet(key, result);            // fallbacks are never cached (they retry)
    BP.recordRun({ input: BP.buildUserInput(payload, ruleTiles), result, trigger: opts.force ? 'regenerate' : 'auto', ...scenario() });
    document.dispatchEvent(new CustomEvent('bp:history'));
    apply(result, key);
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

  State.subscribe(() => schedule());

  // First paint: skeleton, then run right away (a cached answer shows instantly).
  show({ status: 'loading' });
  schedule(0);

  return {
    /** Re-run the current input with a fresh call, ignoring the cache. Replaces the cache entry on success. */
    regenerate: () => { clearTimeout(timer); return run({ force: true }); },
    get busy() { return !!inflight; },
  };
})();
