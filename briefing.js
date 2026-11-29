// Be Prepared pipeline glue (browser only): payload → safety rules → Worker/AI → validate → merge → card.
//   payload:  briefingContext()            (state.js, Preston's builder, extended with event windows)
//   rules:    BP.evaluateRules(payload)    (lib/rules.js — raw values only)
//   AI call:  BP.runSuggest(...)           (lib/suggest.js — validation, number check, merge, fallback)
//   output:   CITIES[0].prep → renderPrepCard(), lock-screen notification, BP.lastResult, 'bp:suggest' event
//
// Re-runs (debounced) whenever State emits: scenario, profile, feedback, calendar access, events, reset.
// Identical inputs are served from an in-memory cache, so toggling back and forth doesn't re-bill.

const Briefing = (() => {
  const DEBOUNCE_MS = 700;
  const cache = new Map();   // user message → AI result (only successful AI results are cached)
  let timer = 0;
  let inflight = null;       // AbortController of the current request
  let seq = 0;
  let lastKey = null;        // input of the result currently on screen

  const url = () => (window.BP_CONFIG && window.BP_CONFIG.suggestUrl) || '';

  function show(prep) {
    CITIES[0].prep = prep;
    renderPrepCard();
    if (window.Shell && Shell.refreshLock) Shell.refreshLock();
  }

  function apply(result, key) {
    lastKey = key;
    BP.lastResult = { ...result, at: new Date().toISOString() };
    show({
      status: 'ready',
      source: result.source,
      headline: result.headline,
      tiles: result.tiles,
      needsClarification: result.needs_clarification,
    });
    document.dispatchEvent(new CustomEvent('bp:suggest', { detail: BP.lastResult }));
  }

  async function run() {
    const payload = briefingContext();
    const ruleTiles = BP.evaluateRules(payload);
    const key = BP.buildUserMessage(payload, ruleTiles);
    if (key === lastKey && !inflight) return;                       // nothing that matters changed
    if (cache.has(key)) { if (inflight) inflight.abort(); inflight = null; apply(cache.get(key), key); return; }

    if (inflight) inflight.abort();                                  // newest input wins
    const ctrl = new AbortController();
    inflight = ctrl;
    const mine = ++seq;
    const p = CITIES[0].prep;
    show(p && p.status === 'ready' ? { ...p, updating: true } : { status: 'loading' });

    const result = await BP.runSuggest({ payload, ruleTiles, url: url(), signal: ctrl.signal });
    if (mine !== seq) return;                                        // a newer run took over
    inflight = null;
    if (result.reason) console.info('[Be Prepared] fallback:', result.reason);
    if (result.source === 'ai') cache.set(key, result);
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

  State.subscribe(() => schedule());

  // First paint: skeleton, then run right away.
  show({ status: 'loading' });
  schedule(0);

  return { run: () => schedule(0), clearCache: () => cache.clear() };
})();
