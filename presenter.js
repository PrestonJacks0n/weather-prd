// Presenter panel (desktop only): scenario presets, comfort profile, screen jumps,
// a live view of exactly what the AI receives, and Reset. Hidden on phone widths.

const Presenter = (() => {
  const el = document.querySelector('.presenter');
  const wide = () => innerWidth >= 1100;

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
        <h3>User profile</h3>
        <div class="pr-seg" data-group="comfort">
          <button data-comfort="cold">Runs cold</button><button data-comfort="neutral">Average</button><button data-comfort="warm">Runs warm</button>
        </div>
        <label class="pr-check"><input type="checkbox" data-cal /> Calendar access granted</label>
      </section>

      <section>
        <h3>Jump to</h3>
        <div class="pr-seg">
          <button data-go="lock">Lock</button><button data-go="home">Home</button><button data-go="weather">Weather</button><button data-go="calendar">Calendar</button>
        </div>
      </section>

      <section class="pr-work">
        <h3>Show the work <span class="pr-sub">what the AI receives</span></h3>
        <pre class="pr-json"></pre>
        <button class="pr-small" data-copy>Copy JSON</button>
      </section>

      <button class="pr-reset">Reset demo</button>
    </div>`;

  const json = el.querySelector('.pr-json');

  function render() {
    const s = State.get();
    el.querySelectorAll('[data-scenario]').forEach((b) => b.classList.toggle('on', b.dataset.scenario === s.scenarioId));
    el.querySelectorAll('[data-comfort]').forEach((b) => b.classList.toggle('on', b.dataset.comfort === s.profile.comfort));
    el.querySelector('[data-cal]').checked = !!s.profile.calendarAccess;
    el.querySelectorAll('[data-go]').forEach((b) => b.classList.toggle('on', b.dataset.go === Shell.current));
    json.textContent = JSON.stringify(briefingContext(), null, 2);
  }

  function setOpen(open) {
    document.body.classList.toggle('presenting', open);
    el.classList.toggle('open', open);
    el.querySelector('.pr-toggle').setAttribute('aria-expanded', open);
    dispatchEvent(new Event('resize')); // re-fit the phone frame
  }

  el.addEventListener('click', (e) => {
    const t = e.target.closest('button, input');
    if (!t) return;
    if (t.dataset.scenario) loadScenario(t.dataset.scenario);
    else if (t.dataset.comfort) { State.setProfile({ comfort: t.dataset.comfort }); State.set({ onboarded: State.get().profile.calendarAccess !== null }); }
    else if (t.hasAttribute('data-cal')) State.setProfile({ calendarAccess: t.checked });
    else if (t.dataset.go) Shell.go(t.dataset.go);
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
