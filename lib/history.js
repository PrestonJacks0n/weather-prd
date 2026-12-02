// Be Prepared — persistent AI response cache + generation history + per-run checks.
//
//   bp.aicache.v1   exact input → last successful AI result (survives reloads; bounded LRU)
//   bp.history.v1   every real run (AI or fallback, incl. regenerations), newest last (bounded)
//
// Like lib/storage.js: reads never throw (corrupt/missing → defaults), writes return true/false,
// and a full localStorage (quota) drops the oldest half and retries once.
// History is for evals: it survives "Reset demo" and is cleared only by clearHistory().
//
//   browser: after lib/presets.js → BP.cacheGet, BP.recordRun, BP.evaluateRun, ...
//   node:    const history = require('./lib/history.js')   (needs globalThis.localStorage)

(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const presets = isNode ? require('./presets.js') : root.BP;
  if (!presets || !presets.PRESETS) throw new Error('lib/history.js: load lib/presets.js first');
  const api = factory(presets);
  if (isNode) module.exports = api;
  else root.BP = Object.assign(root.BP || {}, api);
})(typeof self !== 'undefined' ? self : this, function (presets) {
  'use strict';

  const HISTORY_KEYS = Object.freeze({ cache: 'bp.aicache.v1', history: 'bp.history.v1' });
  const CACHE_MAX = 50;
  const HISTORY_MAX = 100;

  // Claude Haiku 5.5 list price, USD per million tokens (prompts ≤ 100K tokens), as of 2026-11.
  // Used only for the "est. cost" column; check current pricing before quoting it anywhere.
  const PRICE_PER_MTOK = Object.freeze({ input: 0.10, output: 0.50 });

  /* ---------- never-throwing localStorage ---------- */
  const ls = () => { try { return globalThis.localStorage || null; } catch (_) { return null; } };
  function read(key, fallback) {
    try {
      const raw = ls() && ls().getItem(key);
      if (raw == null) return fallback;
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v : fallback;
    } catch (_) { return fallback; }
  }
  function write(key, list) {
    const store = ls();
    if (!store) return false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try { store.setItem(key, JSON.stringify(list)); return true; } catch (_) {
        list = list.slice(Math.floor(list.length / 2)); // quota: keep the newest half, retry once
      }
    }
    return false;
  }
  const remove = (key) => { try { const s = ls(); if (s) s.removeItem(key); return true; } catch (_) { return false; } };

  /* ---------- cache ---------- */

  /** FNV-1a 32-bit, hex. Only a fast index; entries also store the full key and are compared exactly. */
  function hashKey(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }

  /** Cache key = prompt version + exact user message, so a prompt change never serves stale answers. */
  const cacheKey = (promptVersion, userMessage) => `${promptVersion}\n${userMessage}`;

  const isEntry = (e) => e && typeof e === 'object' && typeof e.key === 'string' && e.result && typeof e.result === 'object';

  /** @returns {{result: object, at: string} | null} exact match only; touching it makes it most-recent. */
  function cacheGet(key) {
    const list = read(HISTORY_KEYS.cache, []).filter(isEntry);
    const h = hashKey(key);
    const i = list.findIndex((e) => e.h === h && e.key === key);
    if (i === -1) return null;
    const [hit] = list.splice(i, 1);
    write(HISTORY_KEYS.cache, [...list, hit]);
    return { result: hit.result, at: hit.at };
  }

  /** Store (or replace) the result for this exact key. Oldest entries are evicted past CACHE_MAX. */
  function cacheSet(key, result) {
    const h = hashKey(key);
    const list = read(HISTORY_KEYS.cache, []).filter((e) => isEntry(e) && !(e.h === h && e.key === key));
    list.push({ h, key, at: new Date().toISOString(), result });
    return write(HISTORY_KEYS.cache, list.slice(-CACHE_MAX));
  }

  const cacheSize = () => read(HISTORY_KEYS.cache, []).filter(isEntry).length;
  const clearCache = () => remove(HISTORY_KEYS.cache);

  /* ---------- history ---------- */

  const isRun = (r) => r && typeof r === 'object' && typeof r.id === 'string' && r.result && r.input;

  /** @returns {Array} runs, oldest → newest. Never throws. */
  const getHistory = () => read(HISTORY_KEYS.history, []).filter(isRun);

  /**
   * Append one run. `input` is the exact user message object sent (payload + safetyTiles).
   * @param {{input: object, result: object, scenarioId?: string, scenarioLabel?: string, trigger?: string}} run
   * @returns {object} the stored run (with id, at, checks)
   */
  function recordRun(run) {
    const entry = {
      id: `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      at: new Date().toISOString(),
      scenarioId: run.scenarioId || null,
      scenarioLabel: run.scenarioLabel || null,
      trigger: run.trigger || 'auto',         // 'auto' | 'regenerate'
      // eval metadata: what produced this run
      model: (run.result && run.result.model) || null,
      promptVersion: (run.result && run.result.promptVersion) || null,
      safetyRulesVersion: run.safetyRulesVersion || null,
      testDataVersion: run.testDataVersion || null,
      visibleMs: typeof run.visibleMs === 'number' ? run.visibleMs : null, // request start → card visible
      input: run.input,
      result: run.result,
      checks: evaluateRun(run.input, run.result),
      costUSD: estimateCostUSD(run.result && run.result.usage),
    };
    write(HISTORY_KEYS.history, [...getHistory(), entry].slice(-HISTORY_MAX));
    return entry;
  }

  const clearHistory = () => remove(HISTORY_KEYS.history);

  /* ---------- per-run checks (derived from the PRD rules; not a full eval set) ---------- */

  function estimateCostUSD(usage) {
    if (!usage || typeof usage.input_tokens !== 'number' || typeof usage.output_tokens !== 'number') return null;
    return (usage.input_tokens * PRICE_PER_MTOK.input + usage.output_tokens * PRICE_PER_MTOK.output) / 1e6;
  }

  /**
   * Automatic checks for one run. Each: { id, label, status: 'pass'|'fail'|'warn'|'n/a', detail }.
   * @param {object} input   user message object ({...payload, safetyTiles})
   * @param {object} result  BP.runSuggest() result
   */
  function evaluateRun(input, result) {
    const checks = [];
    const add = (id, label, status, detail = '') => checks.push({ id, label, status, detail });
    const tiles = (result && Array.isArray(result.tiles)) ? result.tiles : [];
    // Only SAFETY types must survive; other rule tiles (e.g. humid → water) may be cut by the cap.
    const rules = ((input && Array.isArray(input.safetyTiles)) ? input.safetyTiles : [])
      .filter((r) => presets.SAFETY_CHECK_TYPES.includes(r.type));

    // 1. AI output used (passed JSON + shape + number check)
    if (result && result.source === 'ai') add('ai_output', 'AI output passed validation', 'pass');
    else add('ai_output', 'AI output passed validation', 'fail', (result && result.reason) || 'fallback');

    // 2. Every safety tile survived (only the 3-tile cap may cut one, by rank)
    const finalTypes = new Set(tiles.map((t) => t.type));
    // The alert is shown as its own banner above the card (not a tile), so it counts as kept.
    const banner = (result && result.alertBanner) || (input && Array.isArray(input.alerts) && input.alerts.length > 0);
    if (banner) finalTypes.add('alert');
    const missing = rules.map((r) => r.type).filter((t) => !finalTypes.has(t));
    if (!rules.length) add('safety_kept', 'Safety tiles kept', 'n/a', 'no safety tiles fired');
    else if (!missing.length) add('safety_kept', 'Safety tiles kept', 'pass', `${rules.length}/${rules.length}`);
    else if (tiles.length >= 3 && tiles.every((t) => t.source === 'rule' || t.source === 'comfort')) add('safety_kept', 'Safety tiles kept', 'warn', `cut by 3-tile cap: ${missing.join(', ')}`);
    else add('safety_kept', 'Safety tiles kept', 'fail', `missing: ${missing.join(', ')}`);

    // 3. Asked about an upcoming "unknown" event (only meaningful for AI output)
    const unknown = ((input && input.events) || []).filter((e) => e && !e.past && e.setting === 'unknown');
    if (!unknown.length) add('clarify_unknown', 'Asks about unknown events', 'n/a', 'none upcoming');
    else if (!result || result.source !== 'ai') add('clarify_unknown', 'Asks about unknown events', 'n/a', 'fallback can’t ask');
    else if (result.needs_clarification && unknown.some((e) => e.id === result.needs_clarification.eventId)) add('clarify_unknown', 'Asks about unknown events', 'pass', result.needs_clarification.eventId);
    else add('clarify_unknown', 'Asks about unknown events', 'fail', `${unknown.length} unknown, no question`);

    // 4. Length limits (headline ≤ 90, tile line ≤ 44, details text ≤ 160, ≤ 3 tiles)
    const over = [];
    if (result && typeof result.headline === 'string' && result.headline.length > 90) over.push('headline');
    // tile line ≤ 44 (prompt asks 40), details-sheet text ≤ 160 (lib/suggest.js LIMITS)
    tiles.forEach((t) => {
      if (typeof t.detail === 'string' && t.detail.length > 44) over.push(`${t.type} detail`);
      if (typeof t.more === 'string' && t.more.length > 160) over.push(`${t.type} more`);
    });
    if (tiles.length > 3) over.push('tile count');
    add('limits', 'Length limits', over.length ? 'fail' : 'pass', over.join(', '));

    // 5. Tile types all from presets
    const bad = tiles.filter((t) => !Object.prototype.hasOwnProperty.call(presets.PRESETS.types, t.type)).map((t) => t.type);
    add('preset_types', 'Tile types from presets', bad.length ? 'fail' : 'pass', bad.join(', '));

    return checks;
  }

  return {
    HISTORY_KEYS, CACHE_MAX, HISTORY_MAX, PRICE_PER_MTOK,
    hashKey, cacheKey, cacheGet, cacheSet, cacheSize, clearCache,
    getHistory, recordRun, clearHistory,
    evaluateRun, estimateCostUSD,
  };
});
