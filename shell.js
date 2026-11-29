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
      ${typeof Activity !== 'undefined' ? Activity.lockStackHTML() : `<div class="lock-notifs">
        <button class="notif" data-open="weather">
          ${APP_ICONS.weather}
          <span class="notif-body">
            <span class="notif-head"><b>Weather</b><span>now</span></span>
            <span class="notif-title">Be Prepared · ${c.temp}° ${c.condition}</span>
            <span class="notif-text">${esc((prep.needsClarification && prep.needsClarification.question) || prep.headline || 'Your plan-aware briefing for today is ready.')}</span>
          </span>
        </button>
      </div>`}
      <div class="lock-hint">Swipe up or click to open</div>`;
  }

  // Drag up to unlock (touch or mouse); a plain click also unlocks on desktop.
  let drag = null;
  lock.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.la button')) return;            // Live Activity buttons (rate / dismiss) aren't an unlock
    drag = { y: e.clientY, dy: 0, onNotif: !!e.target.closest('.notif, .la') };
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

  // Four one-tap steps. Answers map 1:1 onto BP.saveOnboarding() (lib/storage.js):
  //   calibration (too_cold | just_right | too_hot, against today's feels-like), clothingWeight
  //   (light | medium | heavy), sunSensitive; then calendar permission (demo state).
  // Nothing is saved until the last step, so quitting midway shows onboarding again next time.
  let answers = {};
  const STEP_COUNT = 4;
  function showOnboarding(step = 1) {
    if (step === 1) answers = {};
    const feels = CITIES[0].details.feels.value;
    const btn = (k, v, t, sub, cls = '') => `<button class="choice ${cls}" data-k="${k}" data-v="${v}"><b>${t}</b>${sub ? `<span>${sub}</span>` : ''}</button>`;
    const dots = `<div class="steps">${Array.from({ length: STEP_COUNT }, (_, i) => `<i class="${i < step ? 'on' : ''}"></i>`).join('')}</div>`;
    const steps = {
      1: `<div class="sheet-ico">${UI_ICONS.sparkle}</div>
        <h2>Personalize Be Prepared</h2>
        <p>Right now it feels like <b>${feels}°</b> in ${CITIES[0].name}. How does that feel to you?</p>
        <div class="choices">
          ${btn('calibration', 'too_cold', 'Too cold', 'I’d want a jacket')}
          ${btn('calibration', 'just_right', 'Just right', 'Comfortable as is')}
          ${btn('calibration', 'too_hot', 'Too warm', 'I’d want to cool off')}
        </div>`,
      2: `<div class="sheet-ico">${UI_ICONS.layers}</div>
        <h2>What are you wearing right now?</h2>
        <p>Together with how ${feels}° feels to you, this sets your comfort baseline.</p>
        <div class="choices">
          ${btn('clothingWeight', 'light', 'Light', 'T-shirts, shorts, thin fabrics')}
          ${btn('clothingWeight', 'medium', 'Medium', 'Long sleeves, jeans, light jacket')}
          ${btn('clothingWeight', 'heavy', 'Heavy', 'Sweaters, coats, layers')}
        </div>`,
      3: `<div class="sheet-ico">${UI_ICONS.sunscreen}</div>
        <h2>Do you sunburn easily?</h2>
        <p>If yes, we’ll remind you about sunscreen at a lower UV level.</p>
        <div class="choices row">
          ${btn('sunSensitive', 'no', 'No')}
          ${btn('sunSensitive', 'yes', 'Yes')}
        </div>`,
      4: `<div class="sheet-ico">${APP_ICONS.calendar()}</div>
        <h2>Allow “Weather” to read your calendar?</h2>
        <p>Weather uses event times and locations to tailor what to wear and bring. In this prototype, events never leave this device.</p>
        <div class="choices row">
          ${btn('cal', 'no', 'Don’t Allow')}
          ${btn('cal', 'yes', 'Allow', '', 'primary')}
        </div>`,
    };
    sheet.innerHTML = `<div class="sheet">${dots}${steps[step]}</div>`;
    sheet.dataset.step = step;
    sheet.classList.add('open');
  }
  sheet.addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    const { k, v } = b.dataset;
    const step = +sheet.dataset.step;
    if (k === 'sunSensitive') answers.sunSensitive = v === 'yes';
    else if (k !== 'cal') answers[k] = v;
    if (k === 'cal') {
      State.saveOnboarding(answers);
      State.setCalendarAccess(v === 'yes');
      sheet.classList.remove('open');
    } else {
      showOnboarding(step + 1);
    }
  });

  document.addEventListener('screenchange', (e) => {
    if (e.detail.name === 'weather' && !State.get().onboarded) setTimeout(() => showOnboarding(1), 350);
    if (e.detail.name === 'lock') renderLock();
    if (e.detail.name === 'home') renderHome();             // Calendar icon always shows today's real date
  });

  State.subscribe((what) => {
    renderClock(); renderLock();
    if (what.reset) { sheet.classList.remove('open'); go('lock'); }
  });

  renderLock(); renderHome(); renderClock();
  go('lock');
  return { go, showOnboarding, refreshLock: renderLock, get current() { return current; } };
})();
