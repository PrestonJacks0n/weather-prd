// Presenter panel (desktop only). Two views, switched at the top:
//   - Demo controls: scenario presets, user profile (BP prefs), simulated feedback (shows the
//     comfort offset learning), screen jumps, exactly what the AI receives, what it returned
//     (+ Regenerate), and Reset.
//   - AI history: every real run (input, output, automatic checks, latency, tokens, cost) from
//     lib/history.js, with Export JSON for evals. Survives reloads and "Reset demo".
// Hidden on phone widths.

const Presenter = (() => {
  const el = document.querySelector('.presenter');
  const wide = () => innerWidth >= 1100;
  const seg = (attr, opts) => `<div class="pr-seg">${opts.map(([v, t]) => `<button data-${attr}="${v}">${t}</button>`).join('')}</div>`;

  el.innerHTML = `
    <button class="pr-toggle" aria-expanded="true">Demo controls</button>
    <div class="pr-body">
      <div class="pr-head"><b class="pr-title">Demo controls</b><button class="pr-close" aria-label="Hide demo controls">×</button></div>
      ${seg('view', [['controls', 'Demo controls'], ['history', 'AI history']])}

      <div class="pr-view" data-panel="controls">

      <section>
        <h3>Scenario</h3>
        <div class="pr-scenarios">${SCENARIOS.map((s) => `
          <button data-scenario="${s.id}"><b>${s.label}</b><span>${s.desc}</span></button>`).join('')}
        </div>
      </section>

      <section>
        <h3>User profile <span class="pr-sub pr-offset"></span></h3>
        ${seg('calibration', [['too_cold', 'Runs cold'], ['just_right', 'Average'], ['too_hot', 'Runs warm']])}
        <div style="height:6px"></div>
        ${seg('clothing', [['light', 'Light'], ['medium', 'Medium'], ['heavy', 'Heavy']])}
        <label class="pr-check"><input type="checkbox" data-sun /> Sunburns easily</label>
        <label class="pr-check"><input type="checkbox" data-cal /> Calendar access granted</label>
        <button class="pr-small" data-replay>Replay onboarding</button>
      </section>

      <section>
        <h3>Simulate feedback <span class="pr-sub">after an event</span></h3>
        ${seg('rating', [['too_cold', 'Too cold'], ['just_right', 'Just right'], ['too_hot', 'Too hot'], ['got_burned', 'Got burned']])}
        <div class="pr-note pr-fb"></div>
      </section>

      <section>
        <h3>Jump to</h3>
        ${seg('go', [['lock', 'Lock'], ['home', 'Home'], ['weather', 'Weather'], ['calendar', 'Calendar']])}
      </section>

      <section class="pr-work">
        <h3>Show the work <span class="pr-sub">what the AI receives</span></h3>
        <pre class="pr-json"></pre>
        <button class="pr-small" data-copy>Copy JSON</button>
      </section>

      <section class="pr-ai">
        <h3>What the AI returned <span class="pr-sub pr-ai-meta"></span></h3>
        <div class="pr-ai-body"><p class="pr-note">Waiting for the first briefing…</p></div>
        <button class="pr-small" data-regen>Regenerate</button>
        <span class="pr-note pr-regen-note">Fresh call with the same input; skips the cache.</span>
      </section>

      <button class="pr-reset">Reset demo</button>
      </div>

      <div class="pr-view" data-panel="history" hidden>
        <section>
          <h3>AI generation history <span class="pr-sub pr-hist-count"></span></h3>
          <div class="pr-hist-stats"></div>
          <div class="pr-hist-actions">
            <button class="pr-small" data-export>Export JSON</button>
            <button class="pr-small" data-clear-history>Clear history</button>
            <button class="pr-small" data-clear-cache>Clear cache</button>
          </div>
          <p class="pr-note">Checks come from the PRD rules (not a full eval set). Export JSON to score runs in an eval script.</p>
        </section>
        <div class="pr-hist-list"></div>
      </div>
    </div>`;

  const json = el.querySelector('.pr-json');
  const fmtOffset = (n) => `${n > 0 ? '+' : ''}${n.toFixed(1)}°F`;

  function render() {
    const s = State.get();
    const p = s.prefs;
    const toggle = (attr, val) => el.querySelectorAll(`[data-${attr}]`).forEach((b) => b.classList.toggle('on', b.dataset[attr] === val));
    toggle('scenario', s.scenarioId);
    toggle('calibration', s.onboarded ? p.calibration : null);
    toggle('clothing', s.onboarded ? p.clothingWeight : null);
    toggle('go', Shell.current);
    el.querySelector('[data-sun]').checked = p.sunSensitive;
    el.querySelector('[data-sun]').disabled = s.feedback.some((f) => f.rating === 'got_burned'); // ratchet: can't undo a burn
    el.querySelector('[data-cal]').checked = !!s.calendarAccess;
    el.querySelector('.pr-offset').textContent = s.onboarded ? `comfort offset ${fmtOffset(p.offsetF)}` : 'not onboarded yet';
    const n = s.feedback.length;
    el.querySelector('.pr-fb').textContent = n ? `${n} rating${n > 1 ? 's' : ''} logged · last: ${s.feedback[n - 1].rating.replace('_', ' ')}` : 'No feedback yet.';
    const ctx = briefingContext();
    json.textContent = JSON.stringify(BP.buildUserInput(ctx, BP.evaluateRules(ctx)), null, 2); // exact user message
  }

  function setOpen(open) {
    document.body.classList.toggle('presenting', open);
    el.classList.toggle('open', open);
    el.querySelector('.pr-toggle').setAttribute('aria-expanded', open);
    dispatchEvent(new Event('resize')); // re-fit the phone frame
  }

  // Editing the profile from the panel counts as onboarded (so the sheet doesn't pop mid-demo).
  const markOnboarded = () => (State.get().onboarded ? {} : { onboardedAt: new Date().toISOString() });

  el.addEventListener('click', (e) => {
    const t = e.target.closest('button, input');
    if (!t) return;
    const d = t.dataset;
    if (d.scenario) loadScenario(d.scenario);
    else if (d.calibration) State.setPrefs({ calibration: d.calibration, ...markOnboarded() });
    else if (d.clothing) State.setPrefs({ clothingWeight: d.clothing, ...markOnboarded() });
    else if (t.hasAttribute('data-sun')) State.setPrefs({ sunSensitive: t.checked });
    else if (t.hasAttribute('data-cal')) State.setCalendarAccess(t.checked);
    else if (d.rating) State.addFeedback({ rating: d.rating });
    else if (t.hasAttribute('data-replay')) { State.setPrefs({ onboardedAt: null }); Shell.go('home'); setTimeout(() => Shell.go('weather'), 50); }
    else if (d.go) Shell.go(d.go);
    else if (t.hasAttribute('data-copy')) navigator.clipboard?.writeText(json.textContent).then(() => { t.textContent = 'Copied'; setTimeout(() => { t.textContent = 'Copy JSON'; }, 1200); });
    else if (d.view) setView(d.view);
    else if (t.hasAttribute('data-regen')) Briefing.regenerate();
    else if (t.hasAttribute('data-export')) exportHistory();
    else if (t.hasAttribute('data-clear-history')) { if (confirm('Clear all AI generation history? This can’t be undone.')) { BP.clearHistory(); renderHistory(); } }
    else if (t.hasAttribute('data-clear-cache')) { BP.clearCache(); renderHistory(); }
    else if (t.classList.contains('pr-reset')) State.reset();
    else if (t.classList.contains('pr-close')) setOpen(false);
    else if (t.classList.contains('pr-toggle')) setOpen(true);
  });

  /* ---------- view switch ---------- */
  let view = 'controls';
  function setView(v) {
    view = v === 'history' ? 'history' : 'controls';
    el.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    el.querySelectorAll('.pr-view').forEach((p) => { p.hidden = p.dataset.panel !== view; });
    el.querySelector('.pr-title').textContent = view === 'history' ? 'AI history' : 'Demo controls';
    if (view === 'history') renderHistory();
  }

  // Read-only view of BP.lastResult (set by briefing.js after every run).
  const TAG = { rule: 'rule', ai: 'AI' };
  const tileHTML = (t) => {
    const title = t.type === 'other' ? t.title : (BP.PRESETS.types[t.type] || BP.PRESETS.types.other).title;
    const tag = t.source === 'rule' && t.aiDetail ? 'rule · AI wording' : TAG[t.source] || t.source;
    return `<li><i class="pr-tag ${esc(t.source)}">${esc(tag)}</i><b>${esc(title)}</b> ${esc(t.detail)}</li>`;
  };
  const fmtTime = (iso) => {
    const d = new Date(iso);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
  };
  const fmtCost = (usd) => (usd == null ? '' : `$${usd < 0.01 ? usd.toFixed(5) : usd.toFixed(3)}`);

  function renderAI() {
    const r = BP.lastResult;
    if (!r) return;
    const meta = [r.source === 'ai' ? 'AI' : 'Fallback (rules only)', `prompt ${r.promptVersion}`];
    if (r.cached) meta.push(`cached ${fmtTime(r.cachedAt)}`);
    if (r.latencyMs != null) meta.push(`${r.latencyMs} ms`);
    if (r.usage) meta.push(`${r.usage.input_tokens} in / ${r.usage.output_tokens} out tokens`);
    if (r.stopReason === 'max_tokens') meta.push('hit max_tokens');
    el.querySelector('.pr-ai-meta').textContent = meta.join(' · ');
    setRegen(false);
    el.querySelector('.pr-ai-body').innerHTML = `
      ${r.reason ? `<p class="pr-note pr-warn">Fallback reason: ${esc(r.reason)}</p>` : ''}
      <p class="pr-ai-head">${esc(r.headline)}</p>
      ${r.tiles.length ? `<ul class="pr-tiles">${r.tiles.map(tileHTML).join('')}</ul>` : '<p class="pr-note">No tiles (nothing needed).</p>'}
      ${r.needs_clarification ? `<p class="pr-note">Asks about event <code>${esc(r.needs_clarification.eventId)}</code>: ${esc(r.needs_clarification.question)}</p>` : ''}
      ${r.raw ? `<details><summary class="pr-note">Raw model text</summary><pre class="pr-json">${esc(r.raw)}</pre></details>` : ''}`;
  }
  document.addEventListener('bp:suggest', renderAI);

  const regenBtn = el.querySelector('[data-regen]');
  function setRegen(busy) {
    regenBtn.disabled = busy;
    regenBtn.textContent = busy ? 'Regenerating…' : 'Regenerate';
  }
  document.addEventListener('bp:running', (e) => { if (e.detail && e.detail.force) setRegen(true); });

  /* ---------- AI generation history ---------- */
  const STATUS_ICON = { pass: '✓', fail: '✕', warn: '!', 'n/a': '–' };
  const histList = el.querySelector('.pr-hist-list');
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function renderHistory() {
    if (view !== 'history') return;
    const runs = BP.getHistory().slice().reverse(); // newest first
    el.querySelector('.pr-hist-count').textContent = `${plural(runs.length, 'run')} · ${plural(BP.cacheSize(), 'cached input')}`;

    const ai = runs.filter((r) => r.result.source === 'ai');
    const lat = ai.map((r) => r.result.latencyMs).filter((x) => typeof x === 'number');
    const cost = runs.reduce((sum, r) => sum + (r.costUSD || 0), 0);
    const checks = runs.flatMap((r) => r.checks.filter((c) => c.status !== 'n/a'));
    const passed = checks.filter((c) => c.status === 'pass').length;
    el.querySelector('.pr-hist-stats').innerHTML = runs.length ? `
      <div><b>${Math.round((ai.length / runs.length) * 100)}%</b><span>AI used</span></div>
      <div><b>${checks.length ? Math.round((passed / checks.length) * 100) : 0}%</b><span>checks passed</span></div>
      <div><b>${lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) + ' ms' : '–'}</b><span>avg AI latency</span></div>
      <div><b>${fmtCost(cost) || '$0'}</b><span>est. cost</span></div>` : '';

    histList.innerHTML = runs.length ? runs.map((r) => {
      const res = r.result;
      const scored = r.checks.filter((c) => c.status !== 'n/a');
      const ok = scored.filter((c) => c.status === 'pass').length;
      const meta = [`${ok}/${scored.length} checks`];
      if (res.latencyMs != null) meta.push(`${res.latencyMs} ms`);
      if (res.usage) meta.push(`${res.usage.input_tokens}/${res.usage.output_tokens} tok`);
      if (r.costUSD != null) meta.push(fmtCost(r.costUSD));
      return `<details class="pr-run" data-run="${esc(r.id)}">
        <summary>
          <span class="pr-run-top">
            <i class="pr-tag ${res.source === 'ai' ? 'ai' : 'rule'}">${res.source === 'ai' ? 'AI' : 'Fallback'}</i>
            ${r.trigger === 'regenerate' ? '<i class="pr-tag regen">Regenerated</i>' : ''}
            <b>${esc(r.scenarioLabel || 'Run')}</b>
            <span class="pr-run-time">${esc(fmtTime(r.at))} · prompt ${esc(res.promptVersion)}</span>
          </span>
          <span class="pr-run-head">${esc(res.headline)}</span>
          <span class="pr-run-meta ${ok < scored.length ? 'has-fail' : ''}">${esc(meta.join(' · '))}${res.reason ? ` · <em>${esc(res.reason)}</em>` : ''}</span>
        </summary>
        <div class="pr-run-body"></div>
      </details>`;
    }).join('') : '<p class="pr-note">No runs yet. Briefings are recorded here as they’re generated.</p>';
  }

  // Fill a run's details only when opened (inputs are a few KB each).
  histList.addEventListener('toggle', (e) => {
    const d = e.target;
    if (!d.matches || !d.matches('.pr-run') || !d.open) return;
    const body = d.querySelector('.pr-run-body');
    if (body.childElementCount) return;
    const r = BP.getHistory().find((x) => x.id === d.dataset.run);
    if (!r) return;
    const res = r.result;
    body.innerHTML = `
      <h4>Checks</h4>
      <ul class="pr-checks">${r.checks.map((c) => `<li class="${c.status === 'n/a' ? 'na' : esc(c.status)}"><i>${STATUS_ICON[c.status] || '?'}</i>${esc(c.label)}${c.detail ? ` <span>${esc(c.detail)}</span>` : ''}</li>`).join('')}</ul>
      <h4>Output</h4>
      ${res.reason ? `<p class="pr-note pr-warn">Fallback reason: ${esc(res.reason)}</p>` : ''}
      <p class="pr-ai-head">${esc(res.headline)}</p>
      ${res.tiles.length ? `<ul class="pr-tiles">${res.tiles.map(tileHTML).join('')}</ul>` : '<p class="pr-note">No tiles.</p>'}
      ${res.needs_clarification ? `<p class="pr-note">Asks about <code>${esc(res.needs_clarification.eventId)}</code>: ${esc(res.needs_clarification.question)}</p>` : ''}
      ${res.raw ? `<details><summary class="pr-note">Raw model text</summary><pre class="pr-json">${esc(res.raw)}</pre></details>` : ''}
      <details><summary class="pr-note">Input (exact user message)</summary><pre class="pr-json">${esc(JSON.stringify(r.input, null, 2))}</pre></details>`;
  }, true);

  function exportHistory() {
    const data = { exportedAt: new Date().toISOString(), promptVersion: BP.PROMPT_VERSION, systemPrompt: BP.SYSTEM_PROMPT, runs: BP.getHistory() };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = `be-prepared-history-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  document.addEventListener('bp:history', renderHistory);

  State.subscribe(render);
  document.addEventListener('screenchange', render);
  setOpen(wide());
  setView('controls');
  render();
})();
