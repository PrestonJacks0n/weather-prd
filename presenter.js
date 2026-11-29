// Presenter panel (desktop only): scenario presets, user profile (BP prefs), simulated
// feedback (shows the comfort offset learning), screen jumps, a live view of exactly
// what the AI receives, and Reset. Hidden on phone widths.

const Presenter = (() => {
  const el = document.querySelector('.presenter');
  const wide = () => innerWidth >= 1100;
  const seg = (attr, opts) => `<div class="pr-seg">${opts.map(([v, t]) => `<button data-${attr}="${v}">${t}</button>`).join('')}</div>`;

  el.innerHTML = `
    <button class="pr-toggle" aria-expanded="true">Demo controls</button>
    <div class="pr-body">
      <div class="pr-head"><b>Demo controls</b><button class="pr-close" aria-label="Hide demo controls">×</button></div>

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

      <button class="pr-reset">Reset demo</button>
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
    json.textContent = JSON.stringify(briefingContext(), null, 2);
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
    else if (t.classList.contains('pr-reset')) State.reset();
    else if (t.classList.contains('pr-close')) setOpen(false);
    else if (t.classList.contains('pr-toggle')) setOpen(true);
  });

  State.subscribe(render);
  document.addEventListener('screenchange', render);
  setOpen(wide());
  render();
})();
