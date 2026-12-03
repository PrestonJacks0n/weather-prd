// Presenter panel (desktop only). Views:
//   - Demo controls: scenario presets, time of day (jump between key moments), comfort offset
//     (click → calibration history), user profile (collapses once onboarded), preference feedback,
//     what the AI received / returned (+ Regenerate), screen jumps, and Reset.
//   - Calibration history (opened from the comfort offset): onboarding + every rating, the data
//     point, what the model expected, and how it moved the offset (BP.explainOffset).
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
    clock: S24('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    next: S24('<path d="M4.5 6.5 11 12l-6.5 5.5zM12.5 6.5 19 12l-6.5 5.5z"/>'),
    restart: S24('<path d="M6 5.5v13M19 6.5 10.5 12l8.5 5.5z"/>'),
    back: S24('<path d="M14.5 6 8.5 12l6 6"/>'),
    dial: S24('<path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l3.5-5"/><circle cx="12" cy="16" r="1" fill="currentColor" stroke="none"/>'),
    play: S24('<path d="M8 5.5v13l10-6.5z"/>'),
    chart: S24('<path d="M4 20.5h16"/><path d="M6.5 17v-5M11 17V7.5M15.5 17v-7M20 17V4.5"/>'),
    sunny: UI_ICONS.uv, sparkle: UI_ICONS.sparkle, code: S24('<path d="M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5"/>'),
  };
  const ico = (k) => `<span class="pr-i" aria-hidden="true">${I[k] || ''}</span>`;
  const SCENE_ICON = { 'cold-commute': ['sun', 't-sky'], 'la-today': ['partly', 't-sky'], 'beach-heat': ['sun', 't-heat'], 'rainy-commute': ['rain', 't-rain'], ambiguous: ['question', 't-ask'] };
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
          <button data-view="controls" role="tab">${ico('sliders')}<span>Controls</span></button>
          <button data-view="history" role="tab">${ico('history')}<span>AI history</span></button>
          <button data-view="metrics" role="tab">${ico('chart')}<span>Metrics</span></button>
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
        ${head('phone', 'Jump to')}
        ${seg('go', [['lock', 'Lock', 'lock'], ['home', 'Home', 'home'], ['weather', 'Weather', 'sunny'], ['calendar', 'Calendar', 'cal']], 'Jump to screen').replace('pr-seg', 'pr-seg pr-go')}
      </section>

      <section class="pr-sec pr-profile">
        <button class="pr-sec-head pr-collapse" data-profile-toggle aria-expanded="true">${ico('user')}<h3>User profile</h3>${ico('chevron')}</button>
        <p class="pr-note pr-profile-sum"></p>
        <div class="pr-profile-body">
          <div class="pr-field"><span class="pr-label pr-felt-label">Felt</span>${seg('calibration', [['too_cold', 'Too cold'], ['just_right', 'Just right'], ['too_hot', 'Too warm']], 'How it felt')}</div>
          <div class="pr-field"><span class="pr-label">Wearing</span>${seg('clothing', [['light', 'Light'], ['medium', 'Medium'], ['heavy', 'Heavy']], 'What they were wearing')}</div>
          <div class="pr-switches">
            <label class="pr-switch"><span>Sunburns easily<small class="pr-sun-lock" hidden>${ico('lock')}Locked after a burn</small></span><input type="checkbox" role="switch" data-sun /></label>
            <label class="pr-switch"><span>Calendar access</span><input type="checkbox" role="switch" data-cal /></label>
            <label class="pr-switch"><span>Simulate stale forecast<small>Last fetch 4 h before the simulated time</small></span><input type="checkbox" role="switch" data-stale /></label>
          </div>
          <button class="pr-link" data-replay>${ico('refresh')}Replay onboarding</button>
        </div>
      </section>

      <section class="pr-sec pr-comfort">
        ${head('dial', 'Comfort model', '<span class="pr-meta pr-offset-count"></span>')}
        <div class="pr-hist-stats pr-model">
          <div title="Added to feels-like for clothing advice only. Safety rules use raw values."><b class="pr-offset-big"></b><span>Comfort offset</span></div>
          <div title="A swing this big in their feels-like earns a shed/add-a-layer tip"><b class="pr-layer-big"></b><span>Layer threshold</span></div>
        </div>
        <dl class="pr-why">
          <dt>Offset</dt><dd class="pr-baseline"></dd>
          <dt>Layers</dt><dd><span class="pr-layer-why"></span> <span class="pr-layer-today"></span></dd>
        </dl>
        <button class="pr-link" data-open-view="comfort">${ico('history')}Calibration history${ico('chevron')}</button>
      </section>

      <section class="pr-sec pr-time">
        ${head('clock', 'Time of day', '<span class="pr-meta pr-time-date"></span>')}
        <div class="pr-time-now"><b class="pr-time-big"></b><span class="pr-time-what"></span></div>
        <div class="pr-time-btns">
          <button class="pr-btn" data-time="start" title="Back to the start of the scenario's day">${ico('restart')}Start</button>
          <button class="pr-btn primary" data-time="next" title="Fast-forward to the next moment where something happens">${ico('next')}<span class="pr-next-label">Next</span></button>
        </div>
        <ol class="pr-steps"></ol>
      </section>

      <section class="pr-sec">
        ${head('chat', 'Preference feedback', '<span class="pr-meta">simulated rating</span>')}
        <div class="pr-ratings">
          <button data-rating="too_cold" class="cold">${ico('snow')}Too cold</button>
          <button data-rating="just_right" class="right">${ico('ok')}Just right</button>
          <button data-rating="too_hot" class="hot">${ico('heat')}Too warm</button>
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


      <footer class="pr-foot">
        <button class="pr-reset">${ico('reset')}Reset demo</button>
        <span class="pr-meta">Default scenario, no profile, no calendar access: onboarding runs again. History is kept.</span>
      </footer>
      </div>

      <div class="pr-view" data-panel="comfort" hidden>
        <div class="pr-subhead">
          <button class="pr-link" data-open-view="controls">${ico('back')}Controls</button>
        </div>
        <section class="pr-sec">
          ${head('dial', 'Calibration history')}
          <div class="pr-hist-stats pr-cal-stats"></div>
          <details class="pr-disc"><summary>${ico('question')}<span>How the offset is computed</span>${ico('chevron')}</summary><div class="pr-disc-body"><p class="pr-note pr-cal-rule"></p></div></details>
        </section>
        <div class="pr-hist-list pr-cal-list"></div>
      </div>

      <div class="pr-view" data-panel="metrics" hidden>
        <section class="pr-sec">
          <header class="pr-sec-head">${ico('chart')}<h3>Funnel</h3><label class="pr-meta pr-date-pick">Day <select data-metrics-date aria-label="Local date"></select></label></header>
          <ol class="pr-funnel"></ol>
          <p class="pr-note">Distinct users per step on that day. Check-in replies count for the day they’re about.</p>
        </section>
        <section class="pr-sec">
          ${head('sparkle', 'North Star', '<span class="pr-meta">selected day</span>')}
          <div class="pr-ns"><b class="pr-ns-value"></b><span>daily users with confirmed guidance value (“Both”)</span></div>
          <p class="pr-note pr-ns-drivers"></p>
        </section>
        <section class="pr-sec">
          ${head('dial', 'KPIs', '<span class="pr-meta">all days · per user per day</span>')}
          <div class="pr-hist-stats six pr-kpis"></div>
        </section>
        <section class="pr-sec">
          ${head('clock', 'Ops', '<span class="pr-meta">from AI history</span>')}
          <div class="pr-hist-stats three pr-ops"></div>
        </section>
        <footer class="pr-foot pr-hist-foot">
          <div class="pr-hist-actions pr-metrics-actions">
            <p class="pr-meta pr-hist-count pr-metrics-count"></p>
            <button class="pr-btn" data-export-metrics title="Download the metrics and the raw event log">${ico('download')}Export JSON</button>
          </div>
          <div><button class="pr-link pr-danger" data-clear-metrics>${ico('trash')}Clear metrics</button></div>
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
    el.querySelector('[data-stale]').checked = !!s.staleForecast;
    const feelsNow = CITIES[0].details.feels.value;
    const calT = s.onboarded && p.calibrationTempF != null ? p.calibrationTempF : null;
    el.querySelector('.pr-felt-label').textContent = calT != null ? `Felt at ${calT}°F` : `Felt at ${feelsNow}°F (now)`;

    // Comfort offset card (click → calibration history)
    const big = el.querySelector('.pr-offset-big');
    big.textContent = s.onboarded ? fmtOffset(p.offsetF) : '–';
    big.className = `pr-offset-big ${!s.onboarded ? '' : p.offsetF > 0 ? 'warm' : p.offsetF < 0 ? 'cool' : ''}`;
    el.querySelector('.pr-baseline').textContent = s.onboarded ? baselineText(p) : 'Not onboarded yet. Set Felt and Wearing in User profile.';
    el.querySelector('.pr-offset-count').textContent = s.onboarded ? plural(1 + s.feedback.length, 'data point') : 'not onboarded';

    // Layer threshold (lib/comfort.js explainLayerThreshold) + today's layer changes (lib/layers.js)
    el.querySelector('.pr-layer-big').textContent = `${p.layerThresholdF}°F`;
    el.querySelector('.pr-layer-why').textContent = layerWhy(BP.explainLayerThreshold(s.feedback));
    const lc = briefingContext().today.layerChanges;
    el.querySelector('.pr-layer-today').textContent = lc.changes.length
      ? `Today: ${lc.changes.map((c) => `${c.direction === 'remove' ? 'shed' : 'add'} a layer at ${c.atTime}`).join(', ')}.`
      : 'No layer change today.';

    // User profile: open until onboarding is done, then collapsed (click to expand)
    if (s.onboarded !== lastOnboarded) { profileOpen = !s.onboarded; lastOnboarded = s.onboarded; }
    const prof = el.querySelector('.pr-profile');
    prof.classList.toggle('collapsed', !profileOpen);
    prof.querySelector('[data-profile-toggle]').setAttribute('aria-expanded', profileOpen);
    prof.querySelector('.pr-profile-sum').textContent = s.onboarded
      ? [`Felt ${FELT[p.calibration]}${p.calibrationTempF != null ? ` at ${p.calibrationTempF}°F` : ''}`, CLOTHES[p.clothingWeight],
        p.sunSensitive ? 'burns easily' : null, `calendar ${s.calendarAccess ? 'on' : 'off'}`, s.staleForecast ? 'stale forecast' : null].filter(Boolean).join(' · ')
      : 'Not onboarded yet.';

    const n = s.feedback.length;
    el.querySelector('.pr-fb').textContent = n ? `${plural(n, 'rating')} logged · last: ${(RATING[s.feedback[n - 1].rating] || [s.feedback[n - 1].rating])[0].toLowerCase()}` : 'No ratings yet. Each may nudge the comfort offset.';

    renderTime();
    renderComfort();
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


  // One line: why the layer threshold is what it is.
  function layerWhy(x) {
    const parts = [];
    if (x.missed) parts.push(`−${x.missed}: felt off on a day with no layers tip`);
    if (x.mismatched) parts.push(`+${x.mismatched}: felt off despite the tip`);
    if (!parts.length) {
      return x.matched ? `Default ${x.base}°F. Layers tips matched how it felt (${plural(x.matched, 'rating')}).`
        : `Default ${x.base}°F. A swing this big in their feels-like earns a shed/add-a-layer tip.`;
    }
    const clamped = x.total !== x.raw ? ` (kept within ${BP.LAYER_THRESHOLD_MIN_F}–${BP.LAYER_THRESHOLD_MAX_F}°F)` : '';
    return `Starts at ${x.base}°F. ${parts.join('; ')}${clamped}.`;
  }
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  let profileOpen = true;
  let lastOnboarded = null;

  /* ---------- time of day (key moments only) ---------- */
  const STEP_ICON = { briefing: 'sparkle', event_start: 'play', checkin: 'chat', daily_checkin: 'check' };
  function renderTime() {
    const steps = dayKeysteps();
    const now = simMin();
    const here = steps.filter((x) => x.at === now);
    const next = BP.nextKeystep(steps, now);
    el.querySelector('.pr-time-date').textContent = new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    el.querySelector('.pr-time-big').textContent = clockText();
    el.querySelector('.pr-time-what').textContent = here.length ? here.map((x) => x.label).join(' · ') : 'Between key moments';
    const nextBtn = el.querySelector('[data-time="next"]');
    nextBtn.disabled = !next;
    nextBtn.querySelector('.pr-next-label').textContent = next ? `Next · ${BP.fmtMinutes(next.at)}` : 'End of day';
    nextBtn.title = next ? `Fast-forward to ${BP.fmtMinutes(next.at)}: ${next.label}` : 'No more key moments today';
    el.querySelector('[data-time="start"]').disabled = now === dayStartMin();
    el.querySelector('.pr-steps').innerHTML = steps.map((x) => {
      const state = x.at < now ? 'past' : x.at === now ? 'current' : 'future';
      return `<li><button class="${state}" data-step="${x.at}" title="Jump to ${BP.fmtMinutes(x.at)}">
        <span class="pr-step-time">${BP.fmtMinutes(x.at)}</span>${ico(STEP_ICON[x.kind])}<span class="pr-step-label">${esc(x.label)}</span></button></li>`;
    }).join('') + (s0().calendarAccess ? '' : '<li class="pr-step-note">Calendar access is off, so only the morning briefing happens.</li>');
  }
  const s0 = () => State.get();

  /* ---------- calibration history ---------- */
  const RATING = {
    too_cold: ['Too cold', 'snow', 'cool'], just_right: ['Just right', 'ok', 'neutral'],
    too_hot: ['Too warm', 'heat', 'warm'], got_burned: ['Got burned', 'burn', 'burn'],
  };
  function eventTitle(id) {
    if (!id) return null;
    const ev = BP.getEvents().find((e) => e.id === id);
    if (ev) return ev.title;
    for (const sc of SCENARIOS) sc.events.forEach((e, i) => { if (`${sc.id}-${i}` === id) id = e.title; });
    return id;
  }
  function renderComfort() {
    if (view !== 'comfort') return;
    const st = State.get();
    const p = st.prefs;
    const x = BP.explainOffset(p, st.feedback);
    const counted = x.entries.filter((e) => e.inWindow && e.step !== 0).length;
    el.querySelector('.pr-cal-stats').innerHTML = `
      <div><b class="${x.total > 0 ? 'warmv' : x.total < 0 ? 'coolv' : ''}">${st.onboarded ? fmtOffset(x.total) : '–'}</b><span>Now</span></div>
      <div><b>${st.onboarded ? fmtOffset(x.base) : '–'}</b><span>Baseline</span></div>
      <div title="How far the ratings moved it from the baseline"><b>${fmtOffset(x.adjustment)}</b><span>Feedback</span></div>
      <div title="Ratings that moved the offset"><b>${counted}/${x.entries.length}</b><span>Moved it</span></div>`;
    el.querySelector('.pr-cal-rule').textContent = `Starts at the onboarding baseline, then replays the last ${BP.FEEDBACK_WINDOW} ratings, oldest first, recomputed from scratch each time. Each rating is checked against the offset learned so far, in the clothing they wore (what the card advised: light on hot days, warm on cold days, else their usual clothing). A rating that matches the prediction doesn't move it. A surprising one moves it part of the way toward the nearest offset that explains it: half the gap, then a third, a quarter… never less than ${Math.round(BP.LEARN_MIN_GAIN * 100)}%, and at most ${BP.LEARN_MAX_STEP_F}°F per rating. So early answers move it a lot and later ones fine-tune it. "Just right" after we advised the lightest (or warmest) clothing means the advice worked, so it doesn't count as running cold (or warm). Total capped at ±${BP.OFFSET_CLAMP_F}°F. Safety rules never use it.`;

    const items = x.entries.slice().reverse().map((e) => {
      const f = e.entry;
      const [label, icon, tone] = RATING[f.rating] || [f.rating, 'chat', 'neutral'];
      const clothes = e.clothing;
      const data = [
        f.feelsLikeF != null ? `${f.feelsLikeF}°F feels-like` : 'no temperature recorded',
        `${CLOTHES[clothes] || clothes}${f.clothingSource === 'advice' ? ' (as advised)' : ''}`,
        f.uv != null ? `UV ${f.uv}` : null,
      ].filter(Boolean).join(' · ');
      const felt = f.feelsLikeF != null ? Math.round((f.feelsLikeF + e.offsetBefore) * 10) / 10 : null;
      const sofar = `With the ${fmtOffset(e.offsetBefore)} learned so far, ${f.feelsLikeF}°F feels like ${felt}°F to them.`;
      let why, pill;
      if (e.effect === 'sun') { why = 'Turned on sun sensitivity: sunscreen reminders start at UV 2 instead of 3. A burn doesn’t change the comfort offset.'; pill = ['sun', 'Sun-sensitive on']; }
      else if (e.effect === 'expired') { why = `Older than the last ${BP.FEEDBACK_WINDOW} ratings, so it no longer counts.`; pill = ['muted', 'Expired']; }
      else if (e.predicted == null) { why = `No temperature with this rating, so it counts as a fixed ${fmtOffset(e.step)}.`; pill = [e.step > 0 ? 'warm' : e.step < 0 ? 'cool' : 'muted', fmtOffset(e.step)]; }
      else if (e.effect === 'advice_worked') { why = `${sofar} Even in ${CLOTHES[clothes]}, as advised, most people would feel ${FELT[e.predicted]}. They said “${label.toLowerCase()}”, so the advice worked. That isn't a sign they run ${e.predicted === 'too_hot' ? 'cold' : 'warm'}, so no change. Confidence grows: the next surprise moves it less.`; pill = ['muted', '±0']; }
      else if (e.effect === 'expected') { why = `${sofar} In ${CLOTHES[clothes]} we predicted “${FELT[e.predicted]}” and they agreed, so no change. Confidence grows: the next surprise moves it less.`; pill = ['muted', '±0'];}
      else { why = `${sofar} In ${CLOTHES[clothes]} we predicted “${FELT[e.predicted]}”, but they said “${label.toLowerCase()}”. The nearest offset that explains that is ${fmtOffset(e.target)}, so it moved ${Math.round(e.gain * 100)}% of the way${Math.abs(e.step) >= BP.LEARN_MAX_STEP_F ? ` (capped at ${BP.LEARN_MAX_STEP_F}°F)` : ''}: they run ${e.step > 0 ? 'warmer' : 'cooler'} than we thought.`; pill = [e.step > 0 ? 'warm' : 'cool', fmtOffset(e.step)]; }
      const src = f.eventId ? `Check-in · ${esc(eventTitle(f.eventId))}` : 'Panel';
      return `<div class="pr-cal-item">
        <span class="pr-run-ico ${tone}">${I[icon]}</span>
        <span class="pr-run-main">
          <span class="pr-run-top"><b>${label}</b><i class="pr-tag neutral">${src}</i>${timeEl(f.at)}</span>
          <span class="pr-cal-data">${esc(data)}</span>
          <span class="pr-cal-why">${esc(why)}</span>
          <span class="pr-cal-impact"><span class="pr-pill ${pill[0]}">${esc(pill[1])}</span>${e.offsetAfter != null ? `<span>Offset after: <b>${fmtOffset(e.offsetAfter)}</b></span>` : ''}</span>
        </span>
      </div>`;
    });

    if (st.onboarded) {
      const o = x.onboarding;
      let why, data;
      if (x.baseSource === 'clothing_model') {
        data = `Felt ${FELT[o.calibration]} at ${o.calibrationTempF}°F · ${CLOTHES[o.clothingWeight]}`;
        why = o.typical === o.calibration
          ? `Most people in ${CLOTHES[o.clothingWeight]} would also feel ${FELT[o.typical]} at ${o.calibrationTempF}°F, so the answer tells us nothing new.`
          : `Most people in ${CLOTHES[o.clothingWeight]} would feel ${FELT[o.typical]} at ${o.calibrationTempF}°F. The smallest shift that explains “${FELT[o.calibration]}” is ${fmtOffset(o.rawShift)}${Math.abs(o.rawShift) > BP.OFFSET_CLAMP_F ? `, capped at ±${BP.OFFSET_CLAMP_F}°F` : ''}.`;
      } else {
        data = `Felt ${FELT[o.calibration]} · ${CLOTHES[o.clothingWeight]} · no temperature recorded`;
        why = 'No onboarding temperature was saved, so this uses the fixed ±4°F rule.';
      }
      items.push(`<div class="pr-cal-item onboarding">
        <span class="pr-run-ico neutral">${I.user}</span>
        <span class="pr-run-main">
          <span class="pr-run-top"><b>Onboarding</b><i class="pr-tag neutral">Baseline</i>${timeEl(p.onboardedAt)}</span>
          <span class="pr-cal-data">${esc(data)}</span>
          <span class="pr-cal-why">${esc(why)}</span>
          <span class="pr-cal-impact"><span class="pr-pill ${x.base > 0 ? 'warm' : x.base < 0 ? 'cool' : 'muted'}">${fmtOffset(x.base)}</span><span>Baseline</span></span>
        </span>
      </div>`);
    }
    el.querySelector('.pr-cal-list').innerHTML = items.length ? items.join('')
      : `<div class="pr-empty">${ico('dial')}<b>No calibration yet</b><span>Finish onboarding (or set Felt / Wearing in User profile) to create the baseline.</span></div>`;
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
    else if (t.hasAttribute('data-stale')) State.setStaleForecast(t.checked);
    else if (d.rating) State.addFeedback({ rating: d.rating });
    else if (d.time === 'start') setClock(dayStartMin());
    else if (d.time === 'next') { const n = BP.nextKeystep(dayKeysteps(), simMin()); if (n) setClock(n.at); }
    else if (d.step !== undefined) setClock(+d.step);
    else if (d.openView) setView(d.openView);
    else if (t.hasAttribute('data-profile-toggle')) { profileOpen = !profileOpen; render(); }
    else if (t.hasAttribute('data-replay')) { State.setPrefs({ onboardedAt: null }); Shell.go('home'); setTimeout(() => Shell.go('weather'), 50); }
    else if (d.go) Shell.go(d.go);
    else if (t.hasAttribute('data-copy')) copyCode(t);
    else if (d.view) setView(d.view);
    else if (t.hasAttribute('data-regen')) Briefing.regenerate();
    else if (t.hasAttribute('data-export')) exportHistory();
    else if (t.hasAttribute('data-export-metrics')) exportMetrics();
    else if (t.hasAttribute('data-clear-metrics')) {
      if (confirm('Clear all metrics events? This can’t be undone.')) { BP.clearAnalytics(); document.dispatchEvent(new Event('bp:analytics-cleared')); metricsDate = null; renderMetrics(); }
    }
    else if (t.hasAttribute('data-clear-history')) { if (confirm('Clear all AI generation history? This can’t be undone.')) { BP.clearHistory(); renderHistory(); } }
    else if (t.hasAttribute('data-clear-cache')) { BP.clearCache(); renderHistory(); }
    else if (t.classList.contains('pr-reset')) State.reset();
    else if (t.classList.contains('pr-close')) setOpen(false);
    else if (t.classList.contains('pr-toggle')) setOpen(true);
  });

  /* ---------- view switch ---------- */
  let view = 'controls';
  function setView(v) {
    view = ['history', 'comfort', 'metrics'].includes(v) ? v : 'controls';
    el.querySelectorAll('[data-view]').forEach((b) => {
      const on = b.dataset.view === (view === 'comfort' ? 'controls' : view);
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on);
    });
    el.querySelectorAll('.pr-view').forEach((p) => { p.hidden = p.dataset.panel !== view; });
    el.querySelector('.pr-body').scrollTop = 0;
    if (view === 'history') renderHistory();
    if (view === 'comfort') renderComfort();
    if (view === 'metrics') renderMetrics();
  }

  // Read-only view of BP.lastResult (set by briefing.js after every run).
  const tileHTML = (t) => {
    const title = t.type === 'other' ? t.title : (BP.PRESETS.types[t.type] || BP.PRESETS.types.other).title;
    const src = t.source === 'rule' || t.source === 'comfort' ? 'rule' : 'ai';
    const kind = t.source === 'comfort' ? 'Comfort' : 'Rule';
    const tag = src === 'rule' && (t.aiDetail || t.aiMore) ? `${kind} · AI wording` : src === 'rule' ? kind : 'AI';
    return `<li><span class="pr-tile-ico ${src}" aria-hidden="true">${PREP_ICONS[t.type] || PREP_ICONS.sparkles}</span>
      <span><span class="pr-tile-top"><b>${esc(title)}</b><i class="pr-tag ${src}">${esc(tag)}</i></span><span class="pr-tile-detail">${esc(t.detail)}</span>${t.more ? `<span class="pr-tile-detail pr-tile-more" title="Details sheet text">${esc(t.more)}</span>` : ''}</span></li>`;
  };
  const outputHTML = (r) => `
    ${r.reason ? `<p class="pr-callout warn">${ico('warn')}<span>Fell back to rules: <b>${esc(r.reason)}</b></span></p>` : ''}
    ${(r.overridden || []).includes('headline') ? `<p class="pr-callout warn">${ico('warn')}<span>AI headline softened a warning, so the template headline is shown.</span></p>` : ''}
    <p class="pr-ai-head">${esc(r.headline)}</p>
    ${r.tiles.length ? `<ul class="pr-tiles">${r.tiles.map(tileHTML).join('')}</ul>` : '<p class="pr-note">No tiles: nothing needed today.</p>'}
    ${r.needs_clarification ? `<p class="pr-callout ask">${ico('question')}<span>Asks about <code>${esc(r.needs_clarification.eventId)}</code>: ${esc(r.needs_clarification.question)}</span></p>` : ''}`;
  const fmtTime = (iso) => {
    const d = new Date(iso);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
  };
  // Compact time for list rows: "11:25 AM" today, "Nov 29" otherwise (full time in the title).
  const fmtShort = (iso) => {
    const d = new Date(iso);
    return d.toDateString() === new Date().toDateString()
      ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };
  const timeEl = (iso) => (iso ? `<span class="pr-run-time" title="${esc(fmtTime(iso))}">${esc(fmtShort(iso))}</span>` : '<span class="pr-run-time"></span>');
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
  const histPanel = el.querySelector('[data-panel="history"]');
  const histList = histPanel.querySelector('.pr-hist-list');

  function renderHistory() {
    if (view !== 'history') return;
    const runs = BP.getHistory().slice().reverse(); // newest first
    histPanel.querySelector('.pr-hist-count').textContent = `${plural(runs.length, 'run')} recorded · ${plural(BP.cacheSize(), 'input')} cached`;

    const ai = runs.filter((r) => r.result.source === 'ai');
    const lat = ai.map((r) => r.result.latencyMs).filter((x) => typeof x === 'number');
    const cost = runs.reduce((sum, r) => sum + (r.costUSD || 0), 0);
    const checks = runs.flatMap((r) => r.checks.filter((c) => c.status !== 'n/a'));
    const passed = checks.filter((c) => c.status === 'pass').length;
    const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
    const aiPct = pct(ai.length, runs.length), checkPct = pct(passed, checks.length);
    const tone = (v) => (v === 100 ? 'good' : v >= 80 ? 'warn' : 'bad');
    // The history list must not depend on lib/funnel.js: if it's missing (e.g. blocked), skip the ops stats.
    const ops = BP.opsMetrics ? BP.opsMetrics(runs) : { p95LatencyMs: null, timeoutRate: null, requests: 0 };
    histPanel.querySelector('.pr-hist-stats').classList.add('six');
    histPanel.querySelector('.pr-hist-stats').innerHTML = `
      <div><b class="${runs.length ? tone(aiPct) : ''}">${runs.length ? aiPct + '%' : '–'}</b><span>AI used</span></div>
      <div title="Automatic checks passed"><b class="${checks.length ? tone(checkPct) : ''}">${checks.length ? checkPct + '%' : '–'}</b><span>Checks</span></div>
      <div title="Average AI latency"><b>${lat.length ? fmtMs(Math.round(lat.reduce((a, b) => a + b, 0) / lat.length)) : '–'}</b><span>Latency</span></div>
      <div><b>${runs.length ? fmtCost(cost) || '$0' : '–'}</b><span>Est. cost</span></div>
      <div title="95th percentile AI latency (Worker round trip)"><b>${ops.p95LatencyMs != null ? fmtMs(ops.p95LatencyMs) : '–'}</b><span>p95 latency</span></div>
      <div title="Timeouts / requests to the Worker"><b class="${ops.requests ? (ops.timeoutRate ? 'bad' : 'good') : ''}">${fmtPct(ops.timeoutRate)}</b><span>Timeout rate</span></div>`;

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
              ${timeEl(r.at)}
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
    const data = { exportedAt: new Date().toISOString(), ...evalMeta(), systemPrompt: BP.SYSTEM_PROMPT, runs: BP.getHistory() };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = `be-prepared-history-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ---------- product metrics (lib/funnel.js) ---------- */
  const fmtPct = (r) => (r == null ? '–' : `${Math.round(r * 100)}%`);
  const evalMeta = () => ({
    promptVersion: BP.PROMPT_VERSION, safetyRulesVersion: BP.SAFETY_RULES_VERSION, testDataVersion: TEST_DATA_VERSION,
    model: (BP.getHistory().slice().reverse().find((r) => r.model) || {}).model || null,
  });
  const metricsPanel = el.querySelector('[data-panel="metrics"]');
  let metricsDate = null;
  const FUNNEL = [['opens', 'Weather opens'], ['impressions', 'Card impressions'], ['views', 'Advice views'], ['checkins', 'Check-ins'], ['confirmed', 'Confirmed (Both)']];
  function renderMetrics() {
    if (view !== 'metrics') return;
    const events = BP.getAnalytics();
    const m = BP.computeMetrics(events, { date: metricsDate });
    const today = BP.localDateOf();
    const dates = m.dates.includes(today) ? m.dates : [today, ...m.dates];
    const sel = metricsPanel.querySelector('[data-metrics-date]');
    sel.innerHTML = dates.map((d) => `<option value="${esc(d)}" ${d === (m.date || today) ? 'selected' : ''}>${esc(d)}${d === today ? ' (today)' : ''}</option>`).join('');

    const max = Math.max(1, ...FUNNEL.map(([k]) => m.funnel[k]));
    metricsPanel.querySelector('.pr-funnel').innerHTML = FUNNEL.map(([k, label]) => `
      <li><span class="pr-fn-label">${label}</span><span class="pr-fn-bar"><i style="width:${(m.funnel[k] / max) * 100}%"${m.funnel[k] ? '' : ' hidden'}></i></span><b>${m.funnel[k]}</b></li>`).join('');

    const dr = m.drivers;
    metricsPanel.querySelector('.pr-ns-value').textContent = m.northStar;
    metricsPanel.querySelector('.pr-ns-drivers').textContent = dr.viewers
      ? `${plural(dr.viewers, 'advice viewer')} × ${fmtPct(dr.checkinCoverage)} check-in coverage × ${fmtPct(dr.positiveShare)} positive share = ${m.northStar}`
      : 'No advice views on this day yet. Open Weather and keep the Be Prepared card on screen for 2 seconds.';

    const k = m.kpis;
    metricsPanel.querySelector('.pr-kpis').innerHTML = `
      <div title="Advice-view days with any check-in reply / advice-view days"><b>${fmtPct(k.feedbackCoverage)}</b><span>Coverage</span></div>
      <div title="Advice-view days answered “Both” / advice-view days"><b>${fmtPct(k.confirmedUseRate)}</b><span>Confirmed</span></div>
      <div title="Advice-view days with a “Not right?” override / advice-view days"><b>${fmtPct(k.overrideRate)}</b><span>Overrides</span></div>
      <div title="Comfort ratings / comfort prompts shown (per user per day)"><b>${fmtPct(k.comfortFeedbackRate)}</b><span>Comfort replies</span></div>
      <div title="Advice views whose advice included a calendar event"><b>${fmtPct(k.calendarShare)}</b><span>Calendar</span></div>
      <div title="Distinct user-days with an advice view"><b>${k.adviceViewDays}</b><span>View days</span></div>`;

    const ops = BP.opsMetrics(BP.getHistory());
    metricsPanel.querySelector('.pr-ops').innerHTML = `
      <div title="95th percentile from request start to the card showing the result"><b>${ops.p95VisibleMs != null ? fmtMs(ops.p95VisibleMs) : '–'}</b><span>p95 to visible</span></div>
      <div title="Timeouts / requests to the Worker (${ops.requests})"><b>${fmtPct(ops.timeoutRate)}</b><span>Timeout rate</span></div>
      <div title="AI cost / AI (non-fallback) briefings delivered (${ops.usable})"><b>${ops.costPerUsable != null ? fmtCost(ops.costPerUsable) || '$0' : '–'}</b><span>Cost / usable</span></div>`;
    metricsPanel.querySelector('.pr-metrics-count').textContent = `${plural(events.length, 'event')} · ${plural(ops.requests, 'request')}`;
  }
  metricsPanel.querySelector('[data-metrics-date]').addEventListener('change', (e) => { metricsDate = e.target.value; renderMetrics(); });

  function exportMetrics() {
    const events = BP.getAnalytics();
    const data = {
      exportedAt: new Date().toISOString(), ...evalMeta(),
      metricsByDate: BP.metricDates(events).map((d) => BP.computeMetrics(events, { date: d })),
      ops: BP.opsMetrics(BP.getHistory()),
      events,
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = `be-prepared-metrics-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  document.addEventListener('bp:analytics', renderMetrics);
  document.addEventListener('bp:history', renderMetrics);

  document.addEventListener('bp:history', renderHistory);

  State.subscribe(render);
  document.addEventListener('screenchange', render);
  setOpen(wide());
  setView('controls');
  render();
})();
