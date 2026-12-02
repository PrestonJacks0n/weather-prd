// Renders the weather UI from CITIES (data.js). No framework — plain template strings.

const COL_W = 58; // hourly column width
const MODES = {
  conditions: { title: 'Conditions', sub: 'Temperature (°F)' },
  precip: { title: 'Precipitation', sub: 'Intensity · Chance of Rain' },
  wind: { title: 'Wind', sub: 'Speed (mph) · Gusts' },
};
const MODE_KEYS = Object.keys(MODES);
const modeByCity = CITIES.map(() => 'conditions');

/* ---------- helpers ---------- */
const STOPS = [[30, [76, 143, 247]], [45, [90, 200, 224]], [55, [155, 210, 124]], [62, [201, 214, 90]],
  [70, [242, 207, 59]], [80, [245, 163, 59]], [95, [240, 100, 58]]];
function tempColor(t) {
  if (t <= STOPS[0][0]) return `rgb(${STOPS[0][1]})`;
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i - 1], [t2, c2] = STOPS[i];
    if (t <= t2) {
      const f = (t - t1) / (t2 - t1);
      return `rgb(${c1.map((v, k) => Math.round(v + (c2[k] - v) * f))})`;
    }
  }
  return `rgb(${STOPS[STOPS.length - 1][1]})`;
}
const label = (icon, text) => `<div class="label">${UI_ICONS[icon]}<span>${text}</span></div>`;
const pathFrom = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');

/* ---------- forecast card (hourly + daily, 3 modes) ---------- */
function hourlyHTML(c, mode) {
  const H = c.hourly;
  if (mode === 'conditions') {
    return `<div class="hr-track">${H.map((h) => `
      <div class="hr-col">
        <div class="hr-t">${h.label}</div>
        <div class="hr-i">${WEATHER_ICONS[h.icon]}${h.pop ? `<span class="pop">${h.pop}%</span>` : ''}</div>
        <div class="hr-v">${h.temp}°</div>
      </div>`).join('')}</div>`;
  }
  if (mode === 'precip') {
    return `<div class="hr-track precip">${H.map((h) => `
      <div class="hr-col">
        <div class="hr-t">${h.label}</div>
        <div class="pbar"><i style="height:${Math.round((h.pop / 100) * 70)}%"></i></div>
        <div class="hr-p">${h.pop}%</div>
      </div>`).join('')}<div class="pbase"></div></div>`;
  }
  // wind
  const W = H.length * COL_W, HT = 46;
  const max = Math.max(...H.map((h) => h.gust)) + 2;
  const y = (v) => HT - 6 - (v / max) * (HT - 14);
  const pts = H.map((h, i) => [i * COL_W + COL_W / 2, y(h.wind)]);
  const gpts = H.map((h, i) => [i * COL_W + COL_W / 2, y(h.gust)]);
  pts.unshift([0, pts[0][1]]); pts.push([W, pts[pts.length - 1][1]]);
  gpts.unshift([0, gpts[0][1]]); gpts.push([W, gpts[gpts.length - 1][1]]);
  return `<div class="hr-track wind">${H.map((h) => `
      <div class="hr-col">
        <div class="hr-t">${h.label}</div>
        <div class="hr-w">${h.wind}<small>mph</small></div>
      </div>`).join('')}
      <svg class="wchart" width="${W}" height="${HT}" viewBox="0 0 ${W} ${HT}">
        <path d="${pathFrom(gpts)}L${W} ${HT}L0 ${HT}Z" fill="rgba(110,215,225,.16)"/>
        <path d="${pathFrom(pts)}" fill="none" stroke="#63d2d6" stroke-width="3" stroke-linecap="round"/>
        <circle cx="${COL_W / 2}" cy="${y(H[0].wind)}" r="4" fill="#fff" stroke="#123" stroke-width="2"/>
      </svg></div>`;
}

function dailyHTML(c, mode) {
  const D = c.daily;
  if (mode === 'conditions') {
    const min = Math.min(...D.map((d) => d.lo)), max = Math.max(...D.map((d) => d.hi));
    const pct = (t) => ((t - min) / (max - min)) * 100;
    return D.map((d, i) => `
      <div class="drow cond">
        <div class="d-day">${d.label}</div>
        <div class="d-ico">${WEATHER_ICONS[d.icon]}${d.icon === 'rain' && d.pop ? `<span class="pop">${d.pop}%</span>` : ''}</div>
        <div class="d-lo">${d.lo}°</div>
        <div class="range"><i style="left:${pct(d.lo)}%;width:${pct(d.hi) - pct(d.lo)}%;background:linear-gradient(90deg,${tempColor(d.lo)},${tempColor((d.lo + d.hi) / 2)},${tempColor(d.hi)})"></i>
          ${i === 0 ? `<b style="left:${pct(c.temp)}%"></b>` : ''}</div>
        <div class="d-hi">${d.hi}°</div>
      </div>`).join('');
  }
  if (mode === 'precip') {
    const nowBucket = Math.floor(c.nowHour / 2);
    return D.map((d, i) => `
      <div class="drow precip">
        <div class="d-day">${d.label}</div>
        <div class="mbars">${d.rainBars.map((v, k) => `<span class="${k >= 4 && k < 9 ? 'day' : ''} ${i === 0 && k === nowBucket ? 'now' : ''}"><i style="height:${Math.round(v * 100)}%"></i></span>`).join('')}</div>
        <div class="d-amt">${d.rain}</div>
        <div class="d-pop">${UI_ICONS.drop}${d.pop || (i === 0 ? 30 : 0)}%</div>
      </div>`).join('');
  }
  return D.map((d) => {
    const W = 150, HT = 36, max = 12;
    const y = (v) => HT - 4 - (Math.min(v, max) / max) * (HT - 8);
    const sp = d.windSeries.map((v, k) => [(k / 23) * W, y(v)]);
    const gp = d.gustSeries.map((v, k) => [(k / 23) * W, y(v)]);
    return `
      <div class="drow wind">
        <div class="d-day">${d.label}</div>
        <svg class="mwind" viewBox="0 0 ${W} ${HT}" preserveAspectRatio="none">
          <rect x="0" y="0" width="${W}" height="${HT}" fill="rgba(0,20,60,.22)"/>
          <rect x="${W / 3}" y="0" width="${W / 3}" height="${HT}" fill="rgba(255,255,255,.1)"/>
          <path d="${pathFrom(gp)}L${W} ${HT}L0 ${HT}Z" fill="rgba(110,215,225,.22)"/>
          <path d="${pathFrom(sp)}" fill="none" stroke="#63d2d6" stroke-width="2.4" vector-effect="non-scaling-stroke"/>
        </svg>
        <div class="d-wr">${d.wmin} - ${d.wmax} <span>mph</span></div>
      </div>`;
  }).join('');
}

function forecastCard(c, idx) {
  const mode = modeByCity[idx];
  return `
  <div class="card forecast" data-idx="${idx}">
    <div class="fc-head">
      <div><div class="fc-title">${MODES[mode].title}</div><div class="fc-sub">${MODES[mode].sub}</div></div>
      <div class="seg" style="--i:${MODE_KEYS.indexOf(mode)}" role="tablist">
        <span class="knob"></span>
        <button data-mode="conditions" aria-label="Conditions">${WEATHER_ICONS.cloud}</button>
        <button data-mode="precip" aria-label="Precipitation">${UI_ICONS.segDrop}</button>
        <button data-mode="wind" aria-label="Wind">${UI_ICONS.segWind}</button>
      </div>
    </div>
    <div class="hourly">${hourlyHTML(c, mode)}</div>
  </div>
  <div class="card daily">${dailyHTML(c, mode)}</div>`;
}

/* ---------- "Be prepared" overview (sits above Conditions) ---------- */
// c.prep is set by briefing.js:
//   { status: 'loading' }                                   → skeleton (first run)
//   { status: 'ready', headline, tiles, needsClarification, updating }
//   source: 'ai' | 'fallback'. A fallback (rules only) adds a small muted "Basic forecast advice" line;
//   the technical reason stays in the presenter.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function prepTileHTML(t) {
  const preset = (BP.PRESETS.types[t.type] || BP.PRESETS.types.other);
  return `<div class="prep-item">
        <span class="prep-ico">${PREP_ICONS[preset.icon] || PREP_ICONS.sparkles}</span>
        <span class="prep-title">${esc(t.type === 'other' ? t.title : preset.title)}</span>
        <span class="prep-detail">${esc(t.detail)}</span>
      </div>`;
}

/* ---------- official alert banner (sits ABOVE Be Prepared) ---------- */
// Rendered straight from the feed (c.alerts via BP.alertBanners): never from prefs, feedback,
// calendar access or the AI result, and never through the AI. Not part of the 3-tile cap.
function alertBannerHTML(c) {
  const list = BP.alertBanners(c.alerts);
  if (!list.length) return '';
  return `<div class="alert-banners">${list.map((a) => `
    <div class="card alert-card" role="alert">
      <h2 class="alert-title">${UI_ICONS.alertFill}<span>${esc(a.title)}</span></h2>
      ${a.text ? `<p class="alert-text">${esc(a.text)}</p>` : ''}
      <div class="alert-foot">
        <span class="alert-source">${esc(a.source)}</span>
        ${a.url ? `<a class="alert-link" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Details${UI_ICONS.chevron || ''}</a>` : ''}
      </div>
    </div>`).join('')}</div>`;
}

// Deterministic lines from BP.briefingNotices (never from the AI): stale forecast, missing event
// location (+ Add location → Calendar editor), events in a place we have no forecast for.
const STALE_TEXT = {
  old: (n) => `Forecast may be out of date${n.updatedAt ? ` (updated ${n.updatedAt})` : ''}.`,
  no_hourly: () => 'Hourly forecast is missing, so this may be out of date.',
  unknown_age: () => 'Forecast may be out of date.',
};
const staleHTML = (n) => (n && n.stale
  ? `<p class="prep-stale">${UI_ICONS.alertFill}<span>${esc((STALE_TEXT[n.stale.reason] || STALE_TEXT.unknown_age)(n.stale))}</span></p>` : '');
function noticesHTML(n) {
  if (!n) return '';
  const loc = n.locationAsk ? `<div class="prep-loc">
      <p><b>${esc(n.locationAsk.question)}</b> Advice for it is general for today.</p>
      <div class="prep-ask"><button data-add-location data-event="${esc(n.locationAsk.eventId)}">Add location</button></div>
    </div>` : '';
  const nf = (n.noForecast || []).map((x) => `<p class="prep-note">No forecast for ${esc(x.place)} yet, advice is for ${esc(n.home)}.</p>`).join('');
  return loc + nf;
}

// "Not right?" override (handled in briefing.js): closed → open (choices) → done ("Thanks, noted.").
let overrideUI = 'closed';
const OVERRIDES = [['too_warm', 'Too warm for me'], ['too_cold', 'Too cold for me'], ['plans', 'My plans are wrong'], ['dismiss', 'Dismiss']];
function overrideHTML() {
  if (overrideUI === 'done') return '<span class="prep-override-done">Thanks, noted.</span>';
  if (overrideUI === 'open') return `<div class="prep-override" role="group" aria-label="What’s not right?">${OVERRIDES.map(([k, t]) => `<button data-override="${k}">${t}</button>`).join('')}</div>`;
  return '<button class="prep-override-link" data-override-open aria-expanded="false">Not right?</button>';
}

function prepCard(c) {
  const p = c.prep || {};
  if (p.status !== 'ready') {
    return `<div class="card pad prep is-loading" aria-busy="true">
    ${label('sparkle', 'Be Prepared')}
    <p class="prep-head"><span class="sk sk-line"></span><span class="sk sk-line short"></span></p>
    <div class="prep-items" style="--n:3">${'<div class="prep-item"><span class="sk sk-ico"></span><span class="sk sk-line"></span><span class="sk sk-line short"></span></div>'.repeat(3)}</div>
  </div>`;
  }
  const nc = p.needsClarification;
  const tiles = p.tiles || [];
  return `<div class="card pad prep ${p.updating ? 'is-updating' : ''}" aria-busy="${p.updating ? 'true' : 'false'}" data-prep-open tabindex="0" aria-label="Be Prepared. Open details">
    ${label('sparkle', p.updating ? 'Be Prepared · Updating…' : 'Be Prepared')}
    ${staleHTML(p.notices)}
    <p class="prep-head">${esc(nc ? nc.question : p.headline)}</p>
    ${nc ? `<div class="prep-ask">
      <button data-clarify="indoor" data-event="${esc(nc.eventId)}">Indoors</button>
      <button data-clarify="outdoor" data-event="${esc(nc.eventId)}">Outdoors</button>
    </div>` : ''}
    ${tiles.length ? `<div class="prep-items" style="--n:${tiles.length}">${tiles.map(prepTileHTML).join('')}</div>` : ''}
    ${noticesHTML(p.notices)}
    <div class="prep-foot ${overrideUI === 'open' ? 'open' : ''}">
      ${p.source === 'fallback' ? '<span class="prep-note">Basic forecast advice</span>' : '<span></span>'}
      ${overrideHTML()}
    </div>
  </div>`;
}

/** Re-render just the Be Prepared card on the current-location page (keeps scroll position). */
function renderPrepCard() {
  const el = document.querySelector('.page[data-idx="0"] .prep');
  if (el) el.outerHTML = prepCard(CITIES[0]);
  if (prepSheet && prepSheet.classList.contains('open')) fillPrepSheet(); // keep an open sheet current
}

/* ---------- Be Prepared details sheet (tap the card) ----------
   Everything the card holds, written out in full: headline, then one bullet per tile with its
   title and full text (`more`, else the tile line), top to bottom, so nothing is cut off. */
let prepSheet = null;
function prepSheetHTML(p) {
  const usedCalendar = !!(BP.lastResult && BP.lastResult.usedCalendar);
  const tiles = p.tiles || [];
  const bullet = (t) => {
    const preset = BP.PRESETS.types[t.type] || BP.PRESETS.types.other;
    return `<li>
      <span class="prep-ico">${PREP_ICONS[preset.icon] || PREP_ICONS.sparkles}</span>
      <span><b>${esc(t.type === 'other' ? t.title : preset.title)}</b><span>${esc(t.more || t.detail)}</span></span>
    </li>`;
  };
  const n = p.notices || {};
  const extra = [
    n.locationAsk ? `${n.locationAsk.question} Advice for it is general for today.` : null,
    ...(n.noForecast || []).map((x) => `No forecast for ${x.place} yet, advice is for ${n.home}.`),
  ].filter(Boolean);
  return `<div class="sheet prep-sheet" role="dialog" aria-modal="true" aria-labelledby="prep-sheet-title">
    <div class="prep-sheet-top">
      <h2 id="prep-sheet-title">${UI_ICONS.sparkle}Be Prepared</h2>
      <button class="prep-sheet-x" data-prep-close aria-label="Close">${UI_ICONS.close}</button>
    </div>
    <p class="prep-sheet-sub">${usedCalendar ? 'Based on the weather conditions and your calendar events' : 'Based on today’s weather conditions'}</p>
    ${staleHTML(n)}
    <p class="prep-sheet-head">${esc(p.headline || '')}</p>
    ${tiles.length ? `<ul class="prep-sheet-list">${tiles.map(bullet).join('')}</ul>` : ''}
    ${extra.map((x) => `<p class="prep-sheet-note">${esc(x)}</p>`).join('')}
    ${p.source === 'fallback' ? '<p class="prep-sheet-note">Basic forecast advice</p>' : ''}
  </div>`;
}
function fillPrepSheet() { prepSheet.innerHTML = prepSheetHTML(CITIES[0].prep || {}); }
function openPrepSheet({ keyboard = false } = {}) {
  const p = CITIES[0].prep;
  if (!p || p.status !== 'ready') return;
  if (!prepSheet) {
    prepSheet = document.createElement('div');
    prepSheet.className = 'sheet-wrap prep-sheet-wrap';
    document.getElementById('app-weather').appendChild(prepSheet);
  }
  fillPrepSheet();
  requestAnimationFrame(() => prepSheet.classList.add('open'));
  // Keyboard users land on the close button; a tap doesn't move focus (no stray focus ring).
  if (keyboard) setTimeout(() => { const x = prepSheet.querySelector('[data-prep-close]'); if (x) x.focus({ preventScroll: true }); }, 50);
}
function closePrepSheet() { if (prepSheet) prepSheet.classList.remove('open'); }
// Tap anywhere on the card except its own buttons (Indoors/Outdoors, Add location, Not right?) → sheet.
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-prep-close]') || (prepSheet && e.target === prepSheet)) { closePrepSheet(); return; }
  const card = e.target.closest('[data-prep-open]');
  if (!card || e.target.closest('button, a')) return;
  openPrepSheet();
});
document.addEventListener('screenchange', closePrepSheet);
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-prep-open]')) { e.preventDefault(); openPrepSheet({ keyboard: true }); }
});

/* ---------- detail tiles ---------- */
function aqiCard(a) {
  const pos = Math.min(100, (a.value / 300) * 100);
  return `<div class="card pad">
    ${label('aqi', 'Air Quality')}
    <div class="big">${a.value}</div>
    <div class="sub">${a.label}</div>
    <div class="scale aqi-scale"><b style="left:${pos}%"></b></div>
    <p class="foot">${a.desc}</p>
  </div>`;
}

function compass(speed, deg) {
  let ticks = '';
  for (let a = 0; a < 360; a += 3) {
    if ([0, 90, 180, 270].some((c) => Math.abs(((a - c + 540) % 360) - 180) < 8)) continue;
    const major = a % 30 === 0;
    const r1 = major ? 70 : 73, r2 = 80, rad = (a * Math.PI) / 180;
    ticks += `<line x1="${(Math.sin(rad) * r1).toFixed(1)}" y1="${(-Math.cos(rad) * r1).toFixed(1)}" x2="${(Math.sin(rad) * r2).toFixed(1)}" y2="${(-Math.cos(rad) * r2).toFixed(1)}" stroke="rgba(255,255,255,${major ? 0.6 : 0.28})" stroke-width="1"/>`;
  }
  const P = (a, r) => { const rad = (a * Math.PI) / 180; return [Math.sin(rad) * r, -Math.cos(rad) * r]; };
  const [t1, t2, h1, h2] = [P(deg, 36), P(deg, 76), P(deg + 180, 36), P(deg + 180, 76)];
  const ah = (deg + 180) % 360;
  const L = (p, q) => `M${p[0].toFixed(1)} ${p[1].toFixed(1)}L${q[0].toFixed(1)} ${q[1].toFixed(1)}`;
  return `<svg class="compass" viewBox="-96 -96 192 192">
    <circle r="34" fill="rgba(0,20,60,.12)"/>
    ${ticks}
    <g font-size="12" font-weight="600" fill="rgba(255,255,255,.85)" text-anchor="middle" dominant-baseline="central">
      <text y="-77">N</text><text x="77">E</text><text y="77">S</text><text x="-77">W</text></g>
    <path d="${L(t1, t2)}" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
    <circle cx="${t2[0]}" cy="${t2[1]}" r="6" fill="#fff"/>
    <path d="${L(h1, h2)}" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
    <path d="M-8 6L0 -4L8 6" transform="translate(${h2[0]} ${h2[1]}) rotate(${ah})" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <text y="-4" text-anchor="middle" font-size="20" font-weight="600" fill="#fff">${speed}</text>
    <text y="14" text-anchor="middle" font-size="13" font-weight="500" fill="#fff">mph</text>
  </svg>`;
}

function windCard(w) {
  return `<div class="card pad split">
    <div>${label('wind', 'Wind')}
      <div class="rows">
        <div class="row"><span>Wind</span><span>${w.speed} mph</span></div>
        <div class="row"><span>Gusts</span><span>${w.gusts} mph</span></div>
        <div class="row"><span>Direction</span><span>${w.deg}° ${w.dir}</span></div>
      </div>
    </div>
    ${compass(w.speed, w.deg)}
  </div>`;
}

function moonCard(m) {
  return `<div class="card pad split">
    <div>${label('moon', m.phase)}
      <div class="rows">
        <div class="row"><span>Illumination</span><span>${m.illumination}%</span></div>
        <div class="row"><span>Moonset</span><span>${m.moonset}</span></div>
        <div class="row"><span>Next Full Moon</span><span>${m.nextFull} <small>DAYS</small></span></div>
      </div>
    </div>
    <div class="moon" style="--lit:${m.illumination}"></div>
  </div>`;
}

function sunTile(s, c) {
  const W = 160, HT = 84, hz = 46;
  const y = (x) => hz - 34 * Math.cos(2 * Math.PI * (x / W - 0.5));
  const pts = []; for (let x = 0; x <= W; x += 4) pts.push([x, y(x)]);
  const sx = (W * (c.nowHour + c.nowMinute / 60)) / 24;
  return `<div class="tile">
    ${label('sunset', 'Sunset')}
    <div class="big">${s.sunset}</div>
    <svg class="sunarc" viewBox="0 0 ${W} ${HT}" preserveAspectRatio="none">
      <defs><clipPath id="above"><rect width="${W}" height="${hz}"/></clipPath><clipPath id="below"><rect y="${hz}" width="${W}" height="${HT}"/></clipPath></defs>
      <path d="${pathFrom(pts)}" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="2.5" clip-path="url(#above)"/>
      <path d="${pathFrom(pts)}" fill="none" stroke="rgba(10,30,80,.45)" stroke-width="2.5" clip-path="url(#below)"/>
      <line x1="0" x2="${W}" y1="${hz}" y2="${hz}" stroke="rgba(255,255,255,.5)" stroke-width="1"/>
    </svg>
    <span class="sundot" style="left:${(sx / W) * 100}%;top:${104 + (y(sx) / HT) * 84}px"></span>
    <p class="foot">Sunrise: ${s.sunrise}</p>
  </div>`;
}

function uvTile(u) {
  return `<div class="tile">
    ${label('uv', 'UV Index')}
    <div class="big">${u.value}</div>
    <div class="sub">${u.label}</div>
    <div class="scale uv-scale"><b style="left:${(u.value / 11) * 100}%"></b></div>
    <p class="foot">${u.desc}</p>
  </div>`;
}

const simpleTile = (icon, title, big, sub, foot) => `<div class="tile">
    ${label(icon, title)}
    <div class="big">${big}</div>
    ${sub ? `<div class="sub">${sub}</div>` : ''}
    <p class="foot">${foot}</p>
  </div>`;

function averagesTile(a) {
  return `<div class="tile">
    ${label('chart', 'Averages')}
    <div class="big">${a.diff >= 0 ? '+' : ''}${a.diff}°</div>
    <div class="sub small">${a.diff >= 0 ? 'above' : 'below'} average daily high</div>
    <div class="foot avg">
      <div><span>Today</span><b>H:${a.today}°</b></div>
      <div><span>Average</span><b>H:${a.avg}°</b></div>
    </div>
  </div>`;
}

function pressureTile(p) {
  const min = 28.5, max = 31.5, f = (p.value - min) / (max - min);
  let ticks = '';
  const N = 46;
  for (let i = 0; i <= N; i++) {
    const a = -135 + (270 * i) / N, rad = (a * Math.PI) / 180;
    const near = Math.abs(i / N - f);
    const op = near < 0.25 ? 0.75 - near * 2 : 0.25;
    ticks += `<line x1="${(Math.sin(rad) * 48).toFixed(1)}" y1="${(-Math.cos(rad) * 48).toFixed(1)}" x2="${(Math.sin(rad) * 58).toFixed(1)}" y2="${(-Math.cos(rad) * 58).toFixed(1)}" stroke="rgba(255,255,255,${op.toFixed(2)})" stroke-width="1.4"/>`;
  }
  const ma = ((-135 + 270 * f) * Math.PI) / 180;
  return `<div class="tile">
    ${label('gauge', 'Pressure')}
    <svg class="gauge" viewBox="-66 -66 132 124">
      ${ticks}
      <line x1="${(Math.sin(ma) * 45).toFixed(1)}" y1="${(-Math.cos(ma) * 45).toFixed(1)}" x2="${(Math.sin(ma) * 61).toFixed(1)}" y2="${(-Math.cos(ma) * 61).toFixed(1)}" stroke="#fff" stroke-width="4" stroke-linecap="round"/>
      <g transform="translate(-8 -30) scale(.8)" color="#fff">${UI_ICONS.arrowUp.replace('<svg', '<svg width="20" height="20"')}</g>
      <text y="9" text-anchor="middle" font-size="20" font-weight="600" fill="#fff">${p.value.toFixed(2)}</text>
      <text y="26" text-anchor="middle" font-size="13" font-weight="500" fill="#fff">inHg</text>
      <text x="-30" y="56" text-anchor="middle" font-size="13" fill="#fff">Low</text>
      <text x="30" y="56" text-anchor="middle" font-size="13" fill="#fff">High</text>
    </svg>
  </div>`;
}

function detailsHTML(c) {
  const d = c.details;
  return `
    ${aqiCard(d.aqi)}
    ${windCard(d.wind)}
    ${moonCard(d.moon)}
    <div class="grid">
      ${sunTile(d.sun, c)}
      ${uvTile(d.uv)}
      ${simpleTile('thermo', 'Feels Like', `${d.feels.value}°`, '', d.feels.desc)}
      ${averagesTile(d.averages)}
      ${simpleTile('drop', 'Precipitation', d.precip.value, 'Today', d.precip.desc)}
      ${simpleTile('eye', 'Visibility', d.visibility.value, '', d.visibility.desc)}
      ${simpleTile('humidity', 'Humidity', `${d.humidity.value}%`, '', `The dew point is ${d.humidity.dew}° right now.`)}
      ${pressureTile(d.pressure)}
    </div>
    <p class="attribution">Weather data is mock data for prototyping.</p>`;
}

/* ---------- page ---------- */
function pageHTML(c, idx) {
  return `<section class="page" data-idx="${idx}">
    <div class="scroller">
      <div class="content">${idx === 0 ? alertBannerHTML(c) + prepCard(c) : ''}${forecastCard(c, idx)}${detailsHTML(c)}</div>
    </div>
    <header class="header">
      <h1 class="city">${c.name}</h1>
      <div class="expanded">
        <div class="big-temp">${c.temp}°</div>
        <div class="cond">${c.condition}</div>
        <div class="hl">H:${c.hi}°&nbsp; L:${c.lo}°</div>
      </div>
      <div class="compact">${c.temp}°&nbsp; | &nbsp;${c.condition}</div>
    </header>
  </section>`;
}

/* ---------- mount ---------- */
const device = document.querySelector('.device');
const pages = document.querySelector('.pages');
const dots = document.querySelector('.dots');

// (Re)render every city page. Called once on load, and again by state.js when the
// demo scenario changes CITIES[0], or by the AI layer after it fills in `c.prep`.
function renderWeather() {
  pages.innerHTML = CITIES.map(pageHTML).join('');
  dots.innerHTML = CITIES.map((_, i) => `<button class="dot ${i === 0 ? 'loc' : ''}" data-i="${i}" aria-label="${CITIES[i].name}">${i === 0 ? UI_ICONS.location : ''}</button>`).join('');
  CITIES.forEach((_, i) => { modeByCity[i] = 'conditions'; });
  wireHeaders();
  pages.scrollLeft = 0;
  current = 0;
  applyTheme(0);
}

function applyTheme(i) {
  const t = THEMES[CITIES[i].theme] || THEMES.cloudy;
  const s = device.style;
  s.setProperty('--sky-top', t.top); s.setProperty('--sky-mid', t.mid); s.setProperty('--sky-bot', t.bot);
  s.setProperty('--card', t.card); s.setProperty('--wisp', t.wisp); s.setProperty('--sun', t.sun);
  dots.querySelectorAll('.dot').forEach((d, k) => d.classList.toggle('on', k === i));
}
let current = 0;

// Swiping between cities
pages.addEventListener('scroll', () => {
  const i = Math.round(pages.scrollLeft / pages.clientWidth);
  if (i !== current) { current = i; applyTheme(i); }
}, { passive: true });
const goTo = (i) => pages.scrollTo({ left: i * pages.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
dots.addEventListener('click', (e) => { const b = e.target.closest('.dot'); if (b) goTo(+b.dataset.i); });
addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight') goTo(Math.min(CITIES.length - 1, current + 1));
  if (e.key === 'ArrowLeft') goTo(Math.max(0, current - 1));
});

// Collapsing header, driven 1:1 by scroll position
function wireHeaders() { document.querySelectorAll('.page').forEach((page) => {
  const sc = page.querySelector('.scroller');
  const header = page.querySelector('.header');
  let raf = 0;
  const update = () => {
    raf = 0;
    const y = Math.max(0, sc.scrollTop);
    const p = Math.min(1, y / 190);
    header.style.setProperty('--p', p.toFixed(3));
    header.style.setProperty('--pull', Math.min(0, sc.scrollTop).toFixed(1)); // follows overscroll bounce
  };
  sc.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(update); }, { passive: true });
  update();
}); }
renderWeather();

// Mode switcher (Conditions / Precipitation / Wind)
pages.addEventListener('click', (e) => {
  const btn = e.target.closest('.seg button');
  if (!btn) return;
  const card = btn.closest('.forecast');
  const idx = +card.dataset.idx, mode = btn.dataset.mode;
  if (modeByCity[idx] === mode) return;
  modeByCity[idx] = mode;
  const c = CITIES[idx];
  card.querySelector('.seg').style.setProperty('--i', MODE_KEYS.indexOf(mode));
  card.querySelector('.fc-title').textContent = MODES[mode].title;
  card.querySelector('.fc-sub').textContent = MODES[mode].sub;
  const hourly = card.querySelector('.hourly');
  const keep = hourly.scrollLeft;
  hourly.innerHTML = hourlyHTML(c, mode);
  hourly.scrollLeft = keep;
  const daily = card.nextElementSibling;
  daily.innerHTML = dailyHTML(c, mode);
  [hourly, daily].forEach((el) => { el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap'); });
});

// Fit the device frame in the browser window (desktop)
function fit() {
  const panel = document.body.classList.contains('presenting') ? 372 : 0; // presenter.js side panel
  const s = Math.min(1, (innerHeight - 48) / 982, (innerWidth - 48 - panel) / 466);
  document.documentElement.style.setProperty('--s', s);
}
addEventListener('resize', fit); fit();
