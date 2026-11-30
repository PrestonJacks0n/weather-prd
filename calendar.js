// Demo Calendar app: a day timeline for "today". Events are stored via BP (lib/storage.js, bp.events.v1).
// Tap an event to edit it, + to add one. Each event has an indoor/outdoor/not-sure
// setting so the AI briefing knows whether weather matters (and asks when unsure).

const Calendar = (() => {
  const root = document.getElementById('app-calendar');
  const HOUR_H = 56;
  const SETTINGS = { outdoor: 'Outdoor', indoor: 'Indoor', unknown: 'Not sure' };
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  root.innerHTML = `
    <header class="cal-head">
      <div class="cal-top">
        <span class="cal-month"></span>
        <button class="cal-add" aria-label="Add event">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
        </button>
      </div>
      <div class="cal-week"></div>
      <div class="cal-day"></div>
    </header>
    <div class="cal-scroll"><div class="cal-grid" style="height:${24 * HOUR_H}px"></div></div>
    <div class="sheet-wrap event-sheet"></div>`;

  const grid = root.querySelector('.cal-grid');
  const scroller = root.querySelector('.cal-scroll');
  const sheet = root.querySelector('.event-sheet');

  function renderHeader() {
    const t = new Date();
    root.querySelector('.cal-month').textContent = t.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    root.querySelector('.cal-day').textContent = t.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    const start = new Date(t); start.setDate(t.getDate() - t.getDay());
    root.querySelector('.cal-week').innerHTML = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const today = d.toDateString() === t.toDateString();
      return `<div class="wk ${today ? 'today' : ''}"><small>${'SMTWTFS'[i]}</small><b>${d.getDate()}</b></div>`;
    }).join('');
  }

  function renderGrid() {
    let html = '';
    const now = nowMin();
    for (let h = 0; h < 24; h++) {
      const nearNow = Math.abs(h * 60 - now) < 18; // hide the hour label under the now-label, like iOS
      html += `<div class="hr-line" style="top:${h * HOUR_H}px"><span>${nearNow ? '' : `${pad2(h)}:00`}</span></div>`;
    }
    for (const e of sortedEvents()) {
      const s = toMin(e.start), en = Math.max(toMin(e.end), s + 15);
      const past = en <= now;
      html += `<button class="ev ${e.setting} ${past ? 'past' : ''}" data-id="${e.id}"
        style="top:${(s / 60) * HOUR_H}px;height:${Math.max(24, ((en - s) / 60) * HOUR_H - 2)}px">
        <b>${esc(e.title)}</b>
        <span>${esc(e.start)}–${esc(e.end)}${e.location ? ' · ' + esc(e.location) : ''}${e.city ? ' · ' + esc(e.city) : ''}</span>
        <i class="tag">${SETTINGS[e.setting] || 'Not sure'}</i>
      </button>`;
    }
    html += `<div class="now-line" style="top:${(now / 60) * HOUR_H}px"><span>${clockText()}</span></div>`;
    grid.innerHTML = html;
  }

  function scrollToNow() {
    scroller.scrollTop = Math.max(0, (nowMin() / 60 - 1.5) * HOUR_H);
  }

  /* ---------- add / edit sheet ---------- */
  /** @param {object|null} ev  event to edit (null = new)  @param {{focus?: 'location'}} [opts] */
  function openEditor(ev, opts = {}) {
    const isNew = !ev;
    const nextHour = pad2(Math.min(22, CITIES[0].nowHour + 1));
    const e = ev || { title: '', location: '', start: `${nextHour}:00`, end: `${pad2(+nextHour + 1)}:00`, setting: 'unknown' };
    sheet.innerHTML = `
      <form class="sheet ev-form">
        <div class="sheet-bar">
          <button type="button" class="link" data-act="cancel">Cancel</button>
          <b>${isNew ? 'New Event' : 'Edit Event'}</b>
          <button type="submit" class="link strong">${isNew ? 'Add' : 'Done'}</button>
        </div>
        <div class="field-group">
          <input name="title" placeholder="Title" value="${esc(e.title)}" required maxlength="60" />
          <input name="location" placeholder="Location" value="${esc(e.location)}" maxlength="60" />
          <input name="city" placeholder="City (if not here)" value="${esc(e.city || '')}" maxlength="40" />
        </div>
        <div class="field-group">
          <label>Starts <input type="time" name="start" value="${esc(e.start)}" required /></label>
          <label>Ends <input type="time" name="end" value="${esc(e.end)}" required /></label>
        </div>
        <div class="field-group">
          <div class="seg-label">Where is it?</div>
          <div class="setting-seg">
            ${Object.entries(SETTINGS).map(([k, v]) => `<label><input type="radio" name="setting" value="${k}" ${e.setting === k ? 'checked' : ''}/><span>${v}</span></label>`).join('')}
          </div>
        </div>
        ${isNew ? '' : '<button type="button" class="danger" data-act="delete">Delete Event</button>'}
      </form>`;
    sheet.dataset.id = isNew ? '' : e.id;
    sheet.classList.add('open');
    if (isNew || opts.focus) setTimeout(() => sheet.querySelector(`[name=${opts.focus || 'title'}]`).focus(), 300);
  }
  const closeEditor = () => sheet.classList.remove('open');

  sheet.addEventListener('submit', (evt) => {
    evt.preventDefault();
    const f = new FormData(evt.target);
    let start = f.get('start'), end = f.get('end');
    if (toMin(end) <= toMin(start)) end = `${pad2(Math.min(23, +start.slice(0, 2) + 1))}:${start.slice(3)}`;
    const data = { title: f.get('title').trim(), location: f.get('location').trim(), city: f.get('city').trim(), start, end, setting: f.get('setting') || 'unknown' };
    const id = sheet.dataset.id;
    State.addEvent(id ? { id, ...data } : data); // BP.addEvent: same id replaces, no id = new
    closeEditor();
  });
  sheet.addEventListener('click', (evt) => {
    const act = evt.target.closest('[data-act]')?.dataset.act;
    if (act === 'cancel') closeEditor();
    if (act === 'delete') {
      State.removeEvent(sheet.dataset.id);
      closeEditor();
    }
    if (evt.target === sheet) closeEditor(); // tap the dimmed backdrop
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheet.classList.contains('open')) closeEditor(); });

  root.querySelector('.cal-add').addEventListener('click', () => openEditor(null));
  grid.addEventListener('click', (e) => {
    const b = e.target.closest('.ev');
    if (b) openEditor(State.get().events.find((x) => x.id === b.dataset.id));
  });

  document.addEventListener('screenchange', (e) => {
    if (e.detail.name === 'calendar') { renderHeader(); renderGrid(); scrollToNow(); }
    else closeEditor();
  });
  State.subscribe(() => renderGrid());

  renderHeader(); renderGrid();
  return { openEditor };
})();
