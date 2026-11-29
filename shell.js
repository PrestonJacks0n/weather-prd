// Phone shell: lock screen → home screen → apps (Weather, Calendar), plus the
// first-run onboarding sheet inside Weather. Screens are <section class="screen">
// elements inside .device; exactly one has .active.

const APP_ICONS = {
  weather: `<span class="app-icon weather-icon">${WEATHER_ICONS.partly}</span>`,
  calendar: () => {
    const d = new Date();
    return `<span class="app-icon calendar-icon"><small>${d.toLocaleDateString('en-US', { weekday: 'short' })}</small><b>${d.getDate()}</b></span>`;
  },
};

const Shell = (() => {
  const device = document.querySelector('.device');
  const screens = {};
  document.querySelectorAll('.device > .screen').forEach((el) => { screens[el.dataset.screen] = el; });
  let current = null;

  function go(name) {
    if (!screens[name] || name === current) return;
    const prev = current;
    current = name;
    Object.entries(screens).forEach(([k, el]) => {
      el.classList.toggle('active', k === name);
      el.toggleAttribute('inert', k !== name);
    });
    device.dataset.screen = name;
    document.dispatchEvent(new CustomEvent('screenchange', { detail: { name, prev } }));
  }

  /* ---------- lock screen ---------- */
  const lock = screens.lock;
  function renderLock() {
    const today = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    const c = CITIES[0];
    const prep = c.prep || {};
    lock.innerHTML = `
      <div class="wallpaper"></div>
      <div class="lock-top">
        <div class="lock-date">${today}</div>
        <div class="lock-time">${clockText()}</div>
      </div>
      <div class="lock-notifs">
        <button class="notif" data-open="weather">
          ${APP_ICONS.weather}
          <span class="notif-body">
            <span class="notif-head"><b>Weather</b><span>now</span></span>
            <span class="notif-title">Be Prepared · ${c.temp}° ${c.condition}</span>
            <span class="notif-text">${prep.headline || 'Your plan-aware briefing for today is ready.'}</span>
          </span>
        </button>
      </div>
      <div class="lock-hint">Swipe up or click to open</div>`;
  }

  // Drag up to unlock (touch or mouse); a plain click also unlocks on desktop.
  let drag = null;
  lock.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    drag = { y: e.clientY, dy: 0, onNotif: !!e.target.closest('.notif') };
    lock.classList.add('dragging');
  });
  addEventListener('pointermove', (e) => {
    if (!drag) return;
    const scale = device.getBoundingClientRect().height / device.offsetHeight || 1;
    drag.dy = Math.min(0, (e.clientY - drag.y) / scale);
    lock.style.transform = `translateY(${drag.dy}px)`;
  });
  addEventListener('pointerup', () => {
    if (!drag) return;
    const { dy, onNotif } = drag;
    drag = null;
    lock.classList.remove('dragging');
    lock.style.transform = '';
    if (Math.abs(dy) < 6) go(onNotif ? 'weather' : 'home'); // click / tap
    else if (dy < -90) go('home');                          // swipe up
  });

  /* ---------- home screen ---------- */
  function renderHome() {
    screens.home.innerHTML = `
      <div class="wallpaper dim"></div>
      <div class="home-grid">
        <button class="app-btn" data-open="weather">${APP_ICONS.weather}<span>Weather</span></button>
        <button class="app-btn" data-open="calendar">${APP_ICONS.calendar()}<span>Calendar</span></button>
      </div>
      <div class="home-note">Prototype · Group 10</div>`;
  }
  screens.home.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open]');
    if (!b) return;
    const r = b.querySelector('.app-icon').getBoundingClientRect();
    const d = device.getBoundingClientRect();
    // zoom the app out of its icon
    const app = screens[b.dataset.open];
    app.style.transformOrigin = `${((r.left + r.width / 2 - d.left) / d.width) * 100}% ${((r.top + r.height / 2 - d.top) / d.height) * 100}%`;
    go(b.dataset.open);
  });

  /* ---------- home indicator / Esc ---------- */
  document.querySelector('.homebar').addEventListener('click', () => go('home'));
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.querySelector('.sheet-wrap.open')) go(current === 'home' ? 'lock' : 'home');
  });

  /* ---------- clock in the status bar ---------- */
  const renderClock = () => { document.querySelector('.statusbar .clock').textContent = clockText(); };

  /* ---------- onboarding (first time Weather opens) ---------- */
  const weather = screens.weather;
  const sheet = document.createElement('div');
  sheet.className = 'sheet-wrap onboard';
  weather.appendChild(sheet);

  function showOnboarding(step = 1) {
    const comfortBtn = (v, t, sub) => `<button class="choice" data-comfort="${v}"><b>${t}</b><span>${sub}</span></button>`;
    sheet.innerHTML = step === 1 ? `
      <div class="sheet">
        <div class="sheet-ico">${UI_ICONS.sparkle}</div>
        <h2>Personalize Be Prepared</h2>
        <p>Compared to most people, how do you usually feel outside?</p>
        <div class="choices">
          ${comfortBtn('cold', 'I run cold', 'Often reach for a jacket')}
          ${comfortBtn('neutral', 'About average', 'Comfortable most days')}
          ${comfortBtn('warm', 'I run warm', 'Heat gets to me fast')}
        </div>
      </div>` : `
      <div class="sheet">
        <div class="sheet-ico">${APP_ICONS.calendar()}</div>
        <h2>Allow “Weather” to read your calendar?</h2>
        <p>Weather uses event times and locations to tailor what to wear and bring. Events never leave this device in the prototype.</p>
        <div class="choices row">
          <button class="choice" data-cal="no"><b>Don’t Allow</b></button>
          <button class="choice primary" data-cal="yes"><b>Allow</b></button>
        </div>
      </div>`;
    sheet.classList.add('open');
  }
  sheet.addEventListener('click', (e) => {
    const c = e.target.closest('[data-comfort]');
    if (c) { State.setProfile({ comfort: c.dataset.comfort }); showOnboarding(2); return; }
    const k = e.target.closest('[data-cal]');
    if (k) {
      State.setProfile({ calendarAccess: k.dataset.cal === 'yes' });
      State.set({ onboarded: true });
      sheet.classList.remove('open');
    }
  });

  document.addEventListener('screenchange', (e) => {
    if (e.detail.name === 'weather' && !State.get().onboarded) setTimeout(() => showOnboarding(1), 350);
    if (e.detail.name === 'lock') renderLock();
  });

  State.subscribe((s, patch) => {
    renderClock(); renderLock();
    if (patch.reset) { sheet.classList.remove('open'); go('lock'); }
  });

  renderLock(); renderHome(); renderClock();
  go('lock');
  return { go, showOnboarding, get current() { return current; } };
})();
