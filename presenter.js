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

  // Panel-only glyphs, drawn in the same 24px / 1.7 stroke style as icons.js (S24 lives there).
  const I = {
    sliders: S24('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
    history: S24('<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3.5 4v4h4"/><path d="M12 8v4l3 2"/>'),
    close: S24('<path d="M6 6l12 12M18 6 6 18"/>'),
    scene: S24('<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M3 15l5-4 4 3 3-2 6 4"/>'),
    user: S24('<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>'),
    chat: S24('<path d="M4.5 5.5h15a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5V17.5h-1A1.5 1.5 0 0 1 3 16V7a1.5 1.5 0 0 1 1.5-1.5z"/>'),
    phone: S24('<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>'),
    lock: S24('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'),
    home: S24('<path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.5v10h12v-10"/>'),
    cal: S24('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
    refresh: S24('<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v4.5h-4.5"/>'),
    reset: S24('<path d="M4 12a8 8 0 1 0 2.3-5.6"/><path d="M4 4v4.5h4.5"/>'),
    copy: S24('<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 8.5V5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3"/>'),
    download: S24('<path d="M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5"/><path d="M4 18.5v1a1.5 1.5 0 0 0 1.5 1.5h13a1.5 1.5 0 0 0 1.5-1.5v-1"/>'),
    trash: S24('<path d="M4 6.5h16M9.5 6.5V4h5v2.5M6.5 6.5l1 14h9l1-14"/>'),
    chevron: S24('<path d="M9 6l6 6-6 6"/>'),
    check: S24('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    x: S24('<path d="M7 7l10 10M17 7 7 17"/>'),
    minus: S24('<path d="M7 12h10"/>'),
    warn: PREP_ICONS.alert,
    question: S24('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7"/><circle cx="12" cy="17" r=".9" fill="currentColor" stroke="none"/>'),
    snow: PREP_ICONS.cold, heat: PREP_ICONS.heat, ok: S24('<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 10"/>'), burn: UI_ICONS.sunscreen,
    sunny: UI_ICONS.uv, sparkle: UI_ICONS.sparkle, code: S24('<path d="M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5"/>'),
  };
  const ico = (k) => `<span class="pr-i" aria-hidden="true">${I[k] || ''}</span>`;
  const SCENE_ICON = { 'la-today': ['partly', 't-sky'], 'beach-heat': ['sun', 't-heat'], 'rainy-commute': ['rain', 't-rain'], ambiguous: ['question', 't-ask'] };
  const sceneIcon = (id) => {
    const [k, tone] = SCENE_ICON[id] || ['partly', 't-sky'];
    return `<span class="pr-scene-ico ${tone}" aria-hidden="true">${WEATHER_ICONS[k] || I[k]}</span>`;
  };
  // Segmented control. opts: [value, label, iconKey?]
  const seg = (attr, opts, label) => `<div class="pr-seg" role="group"${label ? ` aria-label="${label}"` : ''}>${opts.map(([v, t, k]) => `<button data-${attr}="${v}">${k ? ico(k) : ''}<span>${t}</span></button>`).join('')}</div>`;
  // Code block that scrolls on its own (never widens the panel), with a copy-to-clipboard icon.
  const code = (html, cls = '') => `<div class="pr-code"><pre class="pr-json ${cls}">${html}</pre><button class="pr-copy" data-copy title="Copy to clipboard" aria-label="Copy to clipboard">${I.copy}</button></div>`;
  const head = (icon, title, meta = '') => `<header class="pr-sec-head">${ico(icon)}<h3>${title}</h3>${meta}</header>`;

  el.innerHTML = `
    <button class="pr-toggle" aria-expanded="true">${ico('sliders')}Demo controls</button>
    <div class="pr-body">
      <div class="pr-head">
        <div class="pr-seg pr-tabs" role="tablist" aria-label="Panel view">
          <button data-view="controls" role="tab">${ico('sliders')}<span>Demo controls</span></button>
          <button data-view="history" role="tab">${ico('history')}<span>AI history</span><b class="pr-badge" hidden></b></button>
        </div>
        <button class="pr-close" aria-label="Hide demo controls" title="Hide panel">${I.close}</button>
      </div>

      <div class="pr-view" data-panel="controls">

      <section class="pr-sec">
        ${head('scene', 'Scenario')}
        <div class="pr-scenarios">${SCENARIOS.map((s) => `
          <button data-scenario="${s.id}">${sceneIcon(s.id)}<span class="pr-scene-text"><b>${s.label}</b><span class="pr-scene-desc">${s.desc}</span></span><span class="pr-scene-check" aria-hidden="true">${I.check}</span></button>`).join('')}
        </div>
      </section>

      <section class="pr-sec">
        ${head('user', 'User profile', '<span class="pr-chip pr-offset"></span>')}
        <div class="pr-field"><span class="pr-label pr-felt-label">Felt</span>${seg('calibration', [['too_cold', 'Too cold'], ['just_right', 'Just right'], ['too_hot', 'Too warm']], 'How it felt')}</div>
        <div class="pr-field"><span class="pr-label">Wearing</span>${seg('clothing', [['light', 'Light'], ['medium', 'Medium'], ['heavy', 'Heavy']], 'What they were wearing')}</div>
        <p class="pr-note pr-baseline"></p>
        <div class="pr-switches">
          <label class="pr-switch"><span>Sunburns easily<small class="pr-sun-lock" hidden>${ico('lock')}Locked after a burn</small></span><input type="checkbox" role="switch" data-sun /></label>
          <label class="pr-switch"><span>Calendar access</span><input type="checkbox" role="switch" data-cal /></label>
        </div>
        <button class="pr-link" data-replay>${ico('refresh')}Replay onboarding</button>
      </section>

      <section class="pr-sec">
        ${head('chat', 'Simulate feedback', '<span class="pr-meta">after an event</span>')}
        <div class="pr-ratings">
          <button data-rating="too_cold" class="cold">${ico('snow')}Too cold</button>
          <button data-rating="just_right" class="right">${ico('ok')}Just right</button>
          <button data-rating="too_hot" class="hot">${ico('heat')}Too hot</button>
          <button data-rating="got_burned" class="burn">${ico('burn')}Got burned</button>
        </div>
        <p class="pr-note pr-fb"></p>
      </section>

      <section class="pr-sec pr-ai">
        ${head('sparkle', 'AI briefing', '<span class="pr-chip pr-ai-src" hidden></span><button class="pr-icon-btn" data-regen title="Regenerate: fresh call with the same input, skips the cache">' + I.refresh + '<span>Regenerate</span></button>')}
        <div class="pr-ai-body"><p class="pr-note">Waiting for the first briefing…</p></div>
        <div class="pr-ai-meta"></div>
        <details class="pr-disc pr-work">
          <summary>${ico('code')}<span>Input sent to the AI</span><span class="pr-meta">exact user message</span>${ico('chevron')}</summary>
          <div class="pr-disc-body">
            ${code('')}
          </div>
        </details>
        <details class="pr-disc pr-raw" hidden>
          <summary>${ico('sparkle')}<span>Raw model text</span>${ico('chevron')}</summary>
          <div class="pr-disc-body">${code('', 'pr-raw-text wrap')}</div>
        </details>
      </section>

      <section class="pr-sec">
        ${head('phone', 'Jump to')}
        ${seg('go', [['lock', 'Lock', 'lock'], ['home', 'Home', 'home'], ['weather', 'Weather', 'sunny'], ['calendar', 'Calendar', 'cal']], 'Jump to screen').replace('pr-seg', 'pr-seg pr-go')}
      </section>

      <footer class="pr-foot">
        <button class="pr-reset">${ico('reset')}Reset demo</button>
        <span class="pr-meta">Clears profile, ratings and events. History is kept.</span>
      </footer>
      </div>

      <div class="pr-view" data-panel="history" hidden>
        <section class="pr-sec">
          <div class="pr-hist-stats"></div>
          <div class="pr-hist-actions">
            <p class="pr-meta pr-hist-count"></p>
            <button class="pr-btn" data-export title="Download every run for eval scripts">${ico('download')}Export JSON</button>
          </div>
        </section>
        <div class="pr-hist-list"></div>
        <footer class="pr-foot pr-hist-foot">
          <div>
            <button class="pr-link" data-clear-cache title="Next runs call the AI again">${ico('refresh')}Clear cache</button>
            <button class="pr-link pr-danger" data-clear-history>${ico('trash')}Clear history</button>
          </div>
        </footer>
      </div>
    </div>`;

  const json = el.querySelector('.pr-work .pr-json');
  const fmtOffset = (n) => `${n > 0 ? '+' : ''}${n.toFixed(1)}°F`;
  const fmtMs = (ms) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

  function render() {
    const s = State.get();
    const p = s.prefs;
    const toggle = (attr, val) => el.querySelectorAll(`[data-${attr}]`).forEach((b) => {
      const on = b.dataset[attr] === val;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    });
    toggle('scenario', s.scenarioId);
    toggle('calibration', s.onboarded ? p.calibration : null);
    toggle('clothing', s.onboarded ? p.clothingWeight : null);
    toggle('go', Shell.current);
    const burned = s.feedback.some((f) => f.rating === 'got_burned'); // ratchet: can't undo a burn
    const sun = el.querySelector('[data-sun]');
    sun.checked = p.sunSensitive;
    sun.disabled = burned;
    el.querySelector('.pr-sun-lock').hidden = !burned;
    el.querySelector('[data-cal]').checked = !!s.calendarAccess;
    const feelsNow = CITIES[0].details.feels.value;
    const calT = s.onboarded && p.calibrationTempF != null ? p.calibrationTempF : null;
    el.querySelector('.pr-felt-label').textContent = calT != null ? `Felt at ${calT}°F` : `Felt at ${feelsNow}°F (now)`;
    el.querySelector('.pr-baseline').textContent = s.onboarded ? baselineText(p) : 'Pick how it feels and what they’re wearing to set the baseline.';
    const off = el.querySelector('.pr-offset');
    off.textContent = s.onboarded ? `Offset ${fmtOffset(p.offsetF)}` : 'Not onboarded';
    off.className = `pr-chip pr-offset ${!s.onboarded ? 'muted' : p.offsetF > 0 ? 'warm' : p.offsetF < 0 ? 'cool' : ''}`;
    off.title = 'Comfort offset: added to feels-like for clothing advice only. Safety rules use raw values.';
    const n = s.feedback.length;
    el.querySelector('.pr-fb').textContent = n ? `${n} rating${n > 1 ? 's' : ''} logged · last: ${s.feedback[n - 1].rating.replace('_', ' ')}` : 'No ratings yet. Each one nudges the comfort offset.';
    const ctx = briefingContext();
    json.textContent = JSON.stringify(BP.buildUserInput(ctx, BP.evaluateRules(ctx)), null, 2); // exact user message
  }

  function setOpen(open) {
    document.body.classList.toggle('presenting', open);
    el.classList.toggle('open', open);
    el.querySelector('.pr-toggle').setAttribute('aria-expanded', open);
    dispatchEvent(new Event('resize')); // re-fit the phone frame
  }

  // Plain-language explanation of the clothing-aware baseline (lib/comfort.js).
  const FELT = { too_cold: 'too cold', just_right: 'just right', too_hot: 'too warm' };
  const CLOTHES = { light: 'light clothes', medium: 'medium layers', heavy: 'heavy layers' };
  function baselineText(p) {
    const t = p.calibrationTempF;
    if (t == null) return `No onboarding temperature yet, so using a fixed ${fmtOffset(BP.baseOffset(p))}.`;
    const typical = BP.typicalRating(t, p.clothingWeight);
    const base = BP.baseOffset(p);
    const verdict = base > 0 ? `runs warm (${fmtOffset(base)})` : base < 0 ? `runs cold (${fmtOffset(base)})` : 'no adjustment';
    const why = typical === p.calibration
      ? `Most people in ${CLOTHES[p.clothingWeight]} would also feel ${FELT[typical]} at ${t}°F, so ${verdict}.`
      : base === 0
        ? `Most people in ${CLOTHES[p.clothingWeight]} would feel ${FELT[typical]} at ${t}°F. Feeling ${FELT[p.calibration]} is within normal variation there, so no adjustment.`
        : `Most people in ${CLOTHES[p.clothingWeight]} would feel ${FELT[typical]} at ${t}°F. They felt ${FELT[p.calibration]}, so ${verdict}.`;
    return p.offsetF !== base ? `${why} Feedback moves it to ${fmtOffset(p.offsetF)}.` : why;
  }

  // Editing "Felt" / "Wearing" re-takes the onboarding reading at the current feels-like,
  // exactly like the onboarding sheet does. It also counts as onboarded (so the sheet doesn't pop mid-demo).
  const markOnboarded = () => (State.get().onboarded ? {} : { onboardedAt: new Date().toISOString() });

  function copyCode(btn) {
    const text = btn.parentElement.querySelector('pre').textContent;
    navigator.clipboard?.writeText(text).then(() => {
      btn.innerHTML = I.check;
      btn.classList.add('done');
      btn.title = 'Copied';
      setTimeout(() => { btn.innerHTML = I.copy; btn.classList.remove('done'); btn.title = 'Copy to clipboard'; }, 1200);
    });
  }

  el.addEventListener('click', (e) => {
    const t = e.target.closest('button, input');
    if (!t) return;
    const d = t.dataset;
    if (d.scenario) loadScenario(d.scenario);
    else if (d.calibration) State.setPrefs({ calibration: d.calibration, calibrationTempF: CITIES[0].details.feels.value, ...markOnboarded() });
    else if (d.clothing) State.setPrefs({ clothingWeight: d.clothing, calibrationTempF: CITIES[0].details.feels.value, ...markOnboarded() });
    else if (t.hasAttribute('data-sun')) State.setPrefs({ sunSensitive: t.checked });
    else if (t.hasAttribute('data-cal')) State.setCalendarAccess(t.checked);
    else if (d.rating) State.addFeedback({ rating: d.rating });
    else if (t.hasAttribute('data-replay')) { State.setPrefs({ onboardedAt: null }); Shell.go('home'); setTimeout(() => Shell.go('weather'), 50); }
    else if (d.go) Shell.go(d.go);
    else if (t.hasAttribute('data-copy')) copyCode(t);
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
    el.querySelectorAll('[data-view]').forEach((b) => {
      b.classList.toggle('on', b.dataset.view === view);
      b.setAttribute('aria-selected', b.dataset.view === view);
    });
    el.querySelectorAll('.pr-view').forEach((p) => { p.hidden = p.dataset.panel !== view; });
    el.querySelector('.pr-body').scrollTop = 0;
    if (view === 'history') renderHistory();
  }

  // Read-only view of BP.lastResult (set by briefing.js after every run).
  const tileHTML = (t) => {
    const title = t.type === 'other' ? t.title : (BP.PRESETS.types[t.type] || BP.PRESETS.types.other).title;
    const src = t.source === 'rule' ? 'rule' : 'ai';
    const tag = t.source === 'rule' && t.aiDetail ? 'Rule · AI wording' : t.source === 'rule' ? 'Rule' : 'AI';
    return `<li><span class="pr-tile-ico ${src}" aria-hidden="true">${PREP_ICONS[t.type] || PREP_ICONS.sparkles}</span>
      <span><span class="pr-tile-top"><b>${esc(title)}</b><i class="pr-tag ${src}">${esc(tag)}</i></span><span class="pr-tile-detail">${esc(t.detail)}</span></span></li>`;
  };
  const outputHTML = (r) => `
    ${r.reason ? `<p class="pr-callout warn">${ico('warn')}<span>Fell back to rules: <b>${esc(r.reason)}</b></span></p>` : ''}
    <p class="pr-ai-head">${esc(r.headline)}</p>
    ${r.tiles.length ? `<ul class="pr-tiles">${r.tiles.map(tileHTML).join('')}</ul>` : '<p class="pr-note">No tiles: nothing needed today.</p>'}
    ${r.needs_clarification ? `<p class="pr-callout ask">${ico('question')}<span>Asks about <code>${esc(r.needs_clarification.eventId)}</code>: ${esc(r.needs_clarification.question)}</span></p>` : ''}`;
  const fmtTime = (iso) => {
    const d = new Date(iso);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
  };
  const fmtCost = (usd) => (usd == null ? '' : `$${usd < 0.01 ? usd.toFixed(5) : usd.toFixed(3)}`);
  const srcChip = (r) => (r.source === 'ai' ? ['ai', 'AI'] : ['rule', 'Fallback']);

  function renderAI() {
    const r = BP.lastResult;
    if (!r) return;
    const [cls, label] = srcChip(r);
    const chip = el.querySelector('.pr-ai-src');
    chip.hidden = false;
    chip.className = `pr-chip pr-ai-src ${cls}`;
    chip.textContent = label;
    const meta = [`Prompt ${r.promptVersion}`];
    if (r.cached) meta.push(`cached ${fmtTime(r.cachedAt)}`);
    if (r.latencyMs != null) meta.push(fmtMs(r.latencyMs));
    if (r.usage) meta.push(`${r.usage.input_tokens} → ${r.usage.output_tokens} tokens`);
    if (r.stopReason === 'max_tokens') meta.push('hit max_tokens');
    el.querySelector('.pr-ai-meta').innerHTML = meta.map((m) => `<span>${esc(m)}</span>`).join('');
    setRegen(false);
    el.querySelector('.pr-ai-body').innerHTML = outputHTML(r);
    el.querySelector('.pr-raw').hidden = !r.raw;
    el.querySelector('.pr-raw-text').textContent = r.raw || '';
  }
  document.addEventListener('bp:suggest', renderAI);

  const regenBtn = el.querySelector('[data-regen]');
  function setRegen(busy) {
    regenBtn.disabled = busy;
    regenBtn.classList.toggle('busy', busy);
    regenBtn.querySelector('span').textContent = busy ? 'Regenerating…' : 'Regenerate';
  }
  document.addEventListener('bp:running', (e) => { if (e.detail && e.detail.force) setRegen(true); });

  /* ---------- AI generation history ---------- */
  const STATUS = { pass: 'check', fail: 'x', warn: 'warn', 'n/a': 'minus' };
  const histList = el.querySelector('.pr-hist-list');
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function updateBadge() {
    const n = BP.getHistory().length;
    const b = el.querySelector('.pr-badge');
    b.hidden = !n;
    b.textContent = n > 99 ? '99+' : n;
  }

  function renderHistory() {
    updateBadge();
    if (view !== 'history') return;
    const runs = BP.getHistory().slice().reverse(); // newest first
    el.querySelector('.pr-hist-count').textContent = `${plural(runs.length, 'run')} recorded · ${plural(BP.cacheSize(), 'input')} cached`;

    const ai = runs.filter((r) => r.result.source === 'ai');
    const lat = ai.map((r) => r.result.latencyMs).filter((x) => typeof x === 'number');
    const cost = runs.reduce((sum, r) => sum + (r.costUSD || 0), 0);
    const checks = runs.flatMap((r) => r.checks.filter((c) => c.status !== 'n/a'));
    const passed = checks.filter((c) => c.status === 'pass').length;
    const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
    const aiPct = pct(ai.length, runs.length), checkPct = pct(passed, checks.length);
    const tone = (v) => (v === 100 ? 'good' : v >= 80 ? 'warn' : 'bad');
    el.querySelector('.pr-hist-stats').innerHTML = `
      <div><b class="${runs.length ? tone(aiPct) : ''}">${runs.length ? aiPct + '%' : '–'}</b><span>AI used</span></div>
      <div title="Automatic checks passed"><b class="${checks.length ? tone(checkPct) : ''}">${checks.length ? checkPct + '%' : '–'}</b><span>Checks</span></div>
      <div title="Average AI latency"><b>${lat.length ? fmtMs(Math.round(lat.reduce((a, b) => a + b, 0) / lat.length)) : '–'}</b><span>Latency</span></div>
      <div><b>${runs.length ? fmtCost(cost) || '$0' : '–'}</b><span>Est. cost</span></div>`;

    histList.innerHTML = runs.length ? runs.map((r) => {
      const res = r.result;
      const [cls, label] = srcChip(res);
      const scored = r.checks.filter((c) => c.status !== 'n/a');
      const ok = scored.filter((c) => c.status === 'pass').length;
      const fail = ok < scored.length;
      const meta = [];
      if (res.latencyMs != null) meta.push(fmtMs(res.latencyMs));
      if (res.usage) meta.push(`${res.usage.input_tokens} → ${res.usage.output_tokens} tok`);
      if (r.costUSD != null) meta.push(fmtCost(r.costUSD));
      return `<details class="pr-run" data-run="${esc(r.id)}">
        <summary>
          <span class="pr-run-ico ${cls}" aria-label="${label}">${cls === 'ai' ? I.sparkle : I.warn}</span>
          <span class="pr-run-main">
            <span class="pr-run-top">
              <b>${esc(r.scenarioLabel || 'Run')}</b>
              ${r.trigger === 'regenerate' ? '<i class="pr-tag regen">Regenerated</i>' : ''}
              <span class="pr-run-time">${esc(fmtTime(r.at))}</span>
            </span>
            <span class="pr-run-head">${esc(res.headline)}</span>
            <span class="pr-run-meta">
              <span class="pr-pill ${fail ? 'fail' : 'pass'}">${ico(fail ? 'warn' : 'check')}${ok}/${scored.length}</span>
              ${meta.map((m) => `<span>${esc(m)}</span>`).join('')}
              ${res.reason ? `<span class="pr-run-reason">${esc(res.reason)}</span>` : ''}
            </span>
          </span>
          ${ico('chevron')}
        </summary>
        <div class="pr-run-body"></div>
      </details>`;
    }).join('') : `<div class="pr-empty">${ico('history')}<b>No runs yet</b><span>Briefings show up here as they’re generated. Pick a scenario to start one.</span></div>`;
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
      <ul class="pr-checks">${r.checks.map((c) => `<li class="${c.status === 'n/a' ? 'na' : esc(c.status)}"><span class="pr-check-ico" aria-label="${esc(c.status)}">${I[STATUS[c.status]] || I.minus}</span><span>${esc(c.label)}${c.detail ? ` <small>${esc(c.detail)}</small>` : ''}</span></li>`).join('')}</ul>
      <h4>Output <span class="pr-meta">prompt ${esc(res.promptVersion)}</span></h4>
      ${outputHTML(res)}
      ${res.raw ? `<details class="pr-disc"><summary>${ico('sparkle')}<span>Raw model text</span>${ico('chevron')}</summary><div class="pr-disc-body">${code(esc(res.raw), 'wrap')}</div></details>` : ''}
      <details class="pr-disc"><summary>${ico('code')}<span>Input sent to the AI</span>${ico('chevron')}</summary><div class="pr-disc-body">${code(esc(JSON.stringify(r.input, null, 2)))}</div></details>`;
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
  updateBadge();
  render();
})();
