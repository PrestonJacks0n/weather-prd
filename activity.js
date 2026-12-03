// Phone-side "key moments" UI, driven by the simulated clock (state.js setClock, lib/timeline.js):
//   • Lock screen: a Live Activity while an outdoor / not-sure event is happening, which turns into a
//     check-in ("How was it?" + 4 ratings) when it ends, then a thank-you showing what the rating did
//     to the comfort offset. Below it, notifications (morning briefing, older check-ins).
//   • In-app banner: when the clock reaches a key moment while you're inside an app.
//   • Dynamic Island: widens with a live status during an event / pending check-in.
// Ratings go through rateEvent() → State.addFeedback, measured against the conditions DURING the event.

const Activity = (() => {
  const device = document.querySelector('.device');
  const island = document.querySelector('.island');

  const RATINGS = [
    ['too_cold', 'Too cold', PREP_ICONS.cold], ['just_right', 'Just right', S24('<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 10"/>')],
    ['too_hot', 'Too warm', PREP_ICONS.heat], ['got_burned', 'Got burned', UI_ICONS.sunscreen],
  ];
  const RATING_LABEL = Object.fromEntries(RATINGS.map(([k, t]) => [k, t]));
  const CLOSE = S24('<path d="M7 7l10 10M17 7 7 17"/>');

  const s = () => State.get();
  const phone = () => {
    const st = s();
    return BP.phoneStateAt({ now: simMin(), startMin: dayStartMin(), events: st.events, calendarAccess: !!st.calendarAccess, feedback: st.feedback, dismissed: st.dismissed });
  };

  /** Safety-rule tiles for ONE event's full window (raw values, same rules as the briefing). */
  function eventTiles(ev) {
    const window = eventWindowFull(ev);
    const tiles = BP.evaluateRules({ profile: { sunSensitive: s().prefs.sunSensitive }, alerts: [], today: {}, events: [{ ...ev, past: false, window }] });
    return { window, tiles: BP.rankTiles(tiles) };
  }
  const shortDetail = (t) => t.key || t.detail.replace(/ (at \d\d:\d\d|today)$/, ''); // rule tiles carry `key` ("UV 10")

  /* ---------- cards ---------- */
  function liveCard(ev) {
    const { window: w, tiles } = eventTiles(ev);
    const chips = w.forecastAvailable === false
      ? `<span class="la-chip">${PREP_ICONS.sparkles}<span>No forecast for ${esc(w.city)} yet</span></span>`
      : tiles.length
      ? tiles.map((t) => `<span class="la-chip">${PREP_ICONS[BP.PRESETS.types[t.type].icon] || ''}<span>${esc(shortDetail(t))}</span></span>`).join('')
      : `<span class="la-chip">${PREP_ICONS.sparkles}<span>Up to ${w.maxTemp}°F · nothing to watch</span></span>`;
    const start = toMin(ev.start), end = toMin(ev.end), now = simMin();
    const pct = Math.max(0, Math.min(100, ((now - start) / (end - start)) * 100));
    return `<div class="la live">
      <div class="la-head">${PREP_ICONS.sparkles}<span>Be Prepared</span><span class="la-time">ends ${esc(ev.end)}</span></div>
      <div class="la-title">${esc(ev.title)}</div>
      <div class="la-sub">${esc(ev.start)}–${esc(ev.end)}${ev.location ? ` · ${esc(ev.location)}` : ''}</div>
      <div class="la-chips">${chips}</div>
      <div class="la-bar"><i style="width:${pct}%"></i></div>
    </div>`;
  }

  function checkinCard(c, { banner = false } = {}) {
    const ev = c.event;
    const ago = BP.agoText(toMin(ev.end), simMin());
    const dismiss = `<button class="la-x" data-dismiss="checkin:${esc(ev.id)}" aria-label="Dismiss">${CLOSE}</button>`;
    if (c.status === 'answered') {
      const p = s().prefs;
      const x = BP.explainOffset(p, s().feedback);
      const mine = x.entries.filter((e) => e.entry.eventId === ev.id).slice(-1)[0];
      const what = !mine ? ''
        : mine.effect === 'sun' ? 'Sunscreen reminders now start at UV 2.'
        : mine.effect === 'expected' ? `That matches what we expected, so your comfort offset stays ${fmtOff(p.offsetF)}.`
        : mine.effect === 'advice_worked' ? `Good, the advice worked. Your comfort offset stays ${fmtOff(p.offsetF)}.`
        : `Your comfort offset is now ${fmtOff(p.offsetF)}. Tomorrow’s advice will account for it.`;
      return `<div class="la checkin done">
        <div class="la-head">${PREP_ICONS.sparkles}<span>Be Prepared</span><span class="la-time">${esc(ago)}</span>${dismiss}</div>
        <div class="la-title">Thanks! “${esc(RATING_LABEL[c.rating] || c.rating)}” for ${esc(ev.title)}</div>
        <div class="la-sub">${esc(what)}</div>
      </div>`;
    }
    if (banner || Shell.current === 'lock') track('logOnce', 'comfort_prompt_shown', `ev:${ev.id}`, { eventId: ev.id });
    const w = eventWindowFull(ev);
    const cond = w.maxFeelsLike != null ? `Felt like ${w.minFeelsLike === w.maxFeelsLike ? '' : `${w.minFeelsLike}–`}${w.maxFeelsLike}°F` : '';
    return `<div class="la checkin">
      <div class="la-head">${PREP_ICONS.sparkles}<span>Be Prepared · Check-in</span><span class="la-time">${esc(banner ? 'now' : ago)}</span>${dismiss}</div>
      <div class="la-title">How was ${esc(ev.title)}?</div>
      <div class="la-sub">${esc(ev.start)}–${esc(ev.end)}${cond ? ` · ${esc(cond)}` : ''}</div>
      <div class="la-rate">${RATINGS.map(([k, t, svg]) => `<button data-rate="${k}" data-event="${esc(ev.id)}" class="${k}">${svg}<span>${t}</span></button>`).join('')}</div>
    </div>`;
  }
  const fmtOff = (n) => `${n > 0 ? '+' : ''}${n.toFixed(1)}°F`;

  /* ---------- daily "Did today's advice help?" check-in (analytics only, never the comfort offset) ---------- */
  const DAILY = [['layers', 'Helped me choose layers'], ['matched', 'Matched how it felt'], ['both', 'Both'], ['neither', 'Neither']];
  const DAILY_LABEL = Object.fromEntries(DAILY);
  const today = () => BP.localDateOf();
  const dailyAt = () => { const st = s(); return BP.dailyCheckinAt({ startMin: dayStartMin(), events: st.events, calendarAccess: !!st.calendarAccess }); };
  /** Today's answer in THIS demo (demo state, so Reset demo / a scenario switch asks again).
   *  The analytics log keeps every reply for the metrics, but it survives Reset, so it can't drive the card. */
  const dailyReply = () => { const a = s().dailyAnswer; return a && a.forDate === today() ? { extra: a } : null; };
  const dailyDue = () => simMin() >= dailyAt() && !s().dismissed.includes(`daily:${today()}`);
  const track = (fn, ...a) => { if (typeof Tracking !== 'undefined') Tracking[fn](...a); };

  function dailyCard({ banner = false } = {}) {
    const reply = dailyReply();
    const dismiss = `<button class="la-x" data-dismiss="daily:${esc(today())}" aria-label="Dismiss">${CLOSE}</button>`;
    if (reply) {
      return `<div class="la checkin done">
        <div class="la-head">${PREP_ICONS.sparkles}<span>Be Prepared</span><span class="la-time">${esc(BP.fmtMinutes(dailyAt()))}</span>${dismiss}</div>
        <div class="la-title">Thanks! “${esc(DAILY_LABEL[reply.extra.answer] || reply.extra.answer)}”</div>
        <div class="la-sub">This helps us tune tomorrow’s advice. It doesn’t change your comfort settings.</div>
      </div>`;
    }
    if (banner || Shell.current === 'lock') track('logOnce', 'checkin_shown', `daily:${today()}`, { forDate: today() });
    return `<div class="la checkin la-daily">
      <div class="la-head">${PREP_ICONS.sparkles}<span>Be Prepared · Daily check-in</span><span class="la-time">${esc(banner ? 'now' : BP.agoText(dailyAt(), simMin()))}</span>${dismiss}</div>
      <div class="la-title">Did today’s advice help?</div>
      <div class="la-rate la-daily-rate">${DAILY.map(([k, t]) => `<button data-daily="${k}"><span>${t}</span></button>`).join('')}</div>
    </div>`;
  }

  function briefingNotif() {
    const c = CITIES[0];
    const prep = c.prep || {};
    const text = (prep.needsClarification && prep.needsClarification.question) || prep.headline || 'Your plan-aware briefing for today is ready.';
    return `<button class="notif" data-open="weather">
      ${APP_ICONS.weather}
      <span class="notif-body">
        <span class="notif-head"><b>Weather</b><span>${esc(BP.agoText(dayStartMin(), simMin()))}</span></span>
        <span class="notif-title">Be Prepared · ${c.temp}° ${esc(c.condition)}</span>
        <span class="notif-text">${esc(text)}</span>
      </span>
    </button>`;
  }

  /** Official alerts mirrored on the lock screen: title + issuing agency, straight from the feed. */
  function alertNotifs() {
    return BP.alertBanners(CITIES[0].alerts).map((a) => `<button class="notif notif-alert" data-open="weather">
      ${APP_ICONS.weather}
      <span class="notif-body">
        <span class="notif-head"><b>Weather</b><span>${a.until ? `until ${esc(a.until)}` : 'now'}</span></span>
        <span class="notif-title">${UI_ICONS.alertFill}${esc(a.title)}</span>
        <span class="notif-text">${esc(a.source)}</span>
      </span>
    </button>`).join('');
  }

  /** Everything below the lock-screen clock: Live Activity, official alerts, check-ins, then notifications. */
  function lockStackHTML() {
    const { live, checkins } = phone();
    const cards = [];
    if (live) cards.push(liveCard(live));
    const alerts = alertNotifs();
    if (alerts) cards.push(alerts);
    if (dailyDue()) cards.push(dailyCard());
    checkins.slice(0, live ? 1 : 2).forEach((c) => cards.push(checkinCard(c)));
    return `<div class="lock-stack">${cards.join('')}${briefingNotif()}</div>`;
  }

  /* ---------- Dynamic Island ---------- */
  function renderIsland() {
    if (!island) return;
    const { live, checkins } = phone();
    const pending = checkins.find((c) => c.status === 'pending');
    island.classList.toggle('live', !!(live || pending));
    island.innerHTML = pending
      ? `<span class="di-ico">${PREP_ICONS.sparkles}</span><span class="di-text">How was it?</span>`
      : live ? `<span class="di-ico">${(eventTiles(live).tiles[0] && PREP_ICONS[BP.PRESETS.types[eventTiles(live).tiles[0].type].icon]) || PREP_ICONS.sparkles}</span><span class="di-text">ends ${esc(live.end)}</span>`
        : '';
  }

  /* ---------- in-app banner ---------- */
  const banner = document.createElement('div');
  banner.className = 'banner';
  banner.setAttribute('role', 'status');
  device.appendChild(banner);
  let bannerTimer = 0;
  let bannerStep = null;

  function bannerHTML(step) {
    if (step.kind === 'briefing') return briefingNotif();
    if (step.kind === 'daily_checkin') return dailyDue() ? dailyCard({ banner: true }) : '';
    const ev = BP.getEvents().find((e) => e.id === step.eventId);
    if (!ev) return '';
    if (step.kind === 'event_start') return liveCard(ev);
    const c = phone().checkins.find((x) => x.event.id === ev.id) || { event: ev, status: 'pending' };
    return checkinCard(c, { banner: true });
  }
  function showBanner(step, ms) {
    const html = bannerHTML(step);
    if (!html) return;
    bannerStep = step;
    banner.innerHTML = html;
    banner.classList.add('show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(hideBanner, ms);
  }
  function hideBanner() { banner.classList.remove('show'); bannerStep = null; }

  /* ---------- events ---------- */
  document.addEventListener('click', (e) => {
    const rate = e.target.closest('[data-rate]');
    const daily = e.target.closest('[data-daily]');
    if (daily && device.contains(daily)) {
      e.stopPropagation();
      track('log', 'checkin_reply', { answer: daily.dataset.daily, forDate: today() }); // analytics only
      State.setDemo({ dailyAnswer: { forDate: today(), answer: daily.dataset.daily } }, { silent: true }); // card shows the thank-you
      if (bannerStep && bannerStep.kind === 'daily_checkin') { banner.innerHTML = bannerHTML(bannerStep); clearTimeout(bannerTimer); bannerTimer = setTimeout(hideBanner, 4000); }
      Shell.refreshLock();
      return;
    }
    if (rate && device.contains(rate)) {
      e.stopPropagation();
      track('log', 'comfort_tap', { rating: rate.dataset.rate, eventId: rate.dataset.event });
      rateEvent(rate.dataset.event, rate.dataset.rate);
      if (bannerStep && bannerStep.kind === 'checkin') { clearTimeout(bannerTimer); bannerTimer = setTimeout(hideBanner, 4000); }
      return;
    }
    const x = e.target.closest('[data-dismiss]');
    if (x && device.contains(x)) { e.stopPropagation(); if (banner.contains(x)) hideBanner(); State.dismiss(x.dataset.dismiss); return; }
    const open = e.target.closest('.banner [data-open]');
    if (open) { hideBanner(); Shell.go(open.dataset.open); }
  }, true);

  State.subscribe((what) => {
    renderIsland();
    if (bannerStep) {                       // keep an open banner in sync (e.g. after rating)
      const html = bannerHTML(bannerStep);
      if (html) banner.innerHTML = html; else hideBanner();
    }
    if (!what || !what.clock || !what.clock.to) return;
    const fired = BP.firedBetween(dayKeysteps(), what.clock.from, what.clock.to);
    if (!fired.length) { if (what.clock.to < what.clock.from) hideBanner(); return; }
    if (Shell.current === 'lock') return;   // the lock screen shows them itself
    const last = fired[fired.length - 1];
    showBanner(last, last.kind === 'checkin' || last.kind === 'daily_checkin' ? 12000 : 6000);
  });
  document.addEventListener('bp:suggest', () => {
    if (bannerStep && bannerStep.kind === 'briefing') banner.innerHTML = bannerHTML(bannerStep);
  });

  // The lock screen shows the same cards itself, so never leave a banner over it.
  document.addEventListener('screenchange', (e) => { if (e.detail.name === 'lock') hideBanner(); });

  renderIsland();
  return { lockStackHTML, renderIsland };
})();
if (typeof Shell !== 'undefined' && Shell.refreshLock) Shell.refreshLock();
