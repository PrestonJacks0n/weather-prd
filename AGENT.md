# AGENT.md — Weather app feature prototype

> **To every agent (and human) working here:** this file is the shared memory for this project.
> We work on it from different machines and sessions, so nothing you learn survives unless it's written here.
> **Before you start:** read this whole file.
> **Before you finish:** update the relevant sections (architecture, decisions, status) and add an entry to the **Changelog** at the bottom. Keep entries short and factual.

---

## 1. What this is

A clickable, static web prototype that recreates the current iOS Weather app UI as a **base**, so we can demo a **new feature** on top of it.

- Goal: show the feature in context, looking like the real app. Fidelity of look and feel matters more than real data.
- Source of truth for the existing UI: `screenshots/IMG_0949–0953.PNG` (iPhone, 1320×2868 px = 440×956 pt).
- Data is **mock** for now (`data.js`). Real data can come later via an adapter.

### The feature we're prototyping
**"Be Prepared" card.** A quick overview at the top of the screen (above Conditions) telling the user how to react to today's weather: wear more layers, bring an umbrella, bring sunscreen, and similar advice. Copy is currently **placeholder**.

## 2. How to run

No build step and no dependencies.

```sh
open index.html          # macOS; or open the file in any browser
```

- Desktop: shown inside a phone frame scaled to fit the window.
- Width ≤ 520px (a real phone): fills the screen. Good for demos on an actual iPhone.
- Headless screenshot check (Chrome):
  ```sh
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars \
    --window-size=480,1000 --virtual-time-budget=1500 --screenshot=out.png "file://$PWD/index.html"
  ```

## 3. Architecture

Plain HTML/CSS/JS, no framework. Scripts load in this order: `icons.js` → `data.js` → `scenarios.js` → `state.js` → `app.js` → `shell.js` → `calendar.js` → `presenter.js`. They are classic scripts sharing globals, not ES modules.

The demo is a whole phone: **lock screen → home screen → Weather or Calendar app**. Each is a `<section class="screen" data-screen="…">` inside `.device`; `Shell.go(name)` shows one. On desktop a **presenter panel** sits beside the phone.

| File | Role |
|---|---|
| `index.html` | Device: `#app-weather` screen (sky, `.pages`, toolbar), `#app-calendar`, `#home`, `#lock`, shared status bar, Dynamic Island, `.homebar` (home indicator). `.presenter` panel outside the device. |
| `styles.css` | Weather UI styling. Uses `@property`-registered CSS vars (`--sky-top/mid/bot`, `--card`, `--wisp`, `--sun`) so the theme cross-fades between cities. |
| `shell.css` | Lock/home screens, app open/close transitions, bottom sheets, Calendar app, presenter panel, and the frame-centering fix. |
| `scenarios.js` | `SCENARIOS`: demo presets. Each = a `makeCity()` spec for the current-location page (or `null` = default LA) + that day's calendar events. These fixed forecasts are "the feed" for the demo. |
| `state.js` | `State` (get/set/subscribe/reset, saved in `localStorage` key `wx-demo-v1`): `profile {comfort, calendarAccess}`, `onboarded`, `scenarioId`, `events`, `feedback`. `loadScenario(id)` swaps `CITIES[0]` and re-renders. **`briefingContext()` = the exact object to send to the LLM** (profile, today's conditions, alerts, each event with its hourly forecast slice). Helpers: `toMin`, `pad2`, `nowMin`, `clockText`, `sortedEvents`. |
| `shell.js` | `Shell.go(name)`; lock screen (time, date, Be Prepared notification; drag up or click to unlock; tap notification → Weather); home screen icons; home indicator and Esc → home; status-bar clock; first-run onboarding sheet in Weather (runs cold/average/warm → calendar permission). Fires a `screenchange` event on `document`. |
| `calendar.js` | Calendar app: day timeline for today from `State.events`, now-line, add/edit/delete sheet with Indoor / Outdoor / Not sure. |
| `presenter.js` | Desktop-only panel: scenario presets, comfort profile, calendar access toggle, jump to screen, live "Show the work" JSON of `briefingContext()`, Reset demo. Open by default at ≥1100px wide, collapsible; hidden ≤520px. |
| `icons.js` | `WEATHER_ICONS` (cloud, sun, partly, moon, moon-cloud, rain) and `UI_ICONS` (UI and section-label glyphs, plus prep icons `layers`, `umbrella`, `sunscreen`, `sparkle`). All drawn from scratch as inline SVG. |
| `data.js` | `makeCity(spec)` builds the data shape; `CITIES` array (Los Angeles = real values from screenshots, plus 6 generated cities); `THEMES`; `DEFAULT_PREP`. |
| `app.js` | Renders everything from `CITIES` with template strings, then wires up the interactions. |
| `screenshots/` | Reference screenshots of the real app. Don't modify. |

### Data shape (output of `makeCity`)
```js
{
  name, theme, temp, condition, hi, lo, nowHour, nowMinute,  // nowHour/nowMinute also drive the phone's clock
  prep: { headline, items: [{ icon, title, detail }] },   // Be Prepared card (headline also shows in the lock-screen notification)
  alerts: [{ type, source, severity, until, text }],      // official alerts from the feed; [] if none
  hourly: [{ label, hour, temp, icon, pop, wind, gust }],  // 24 entries
  daily:  [{ label, lo, hi, icon, pop, rain, wmin, wmax, rainBars[12], windSeries[24], gustSeries[24] }], // 10 entries
  details: { aqi, wind, moon, sun, uv, feels, averages, precip, visibility, humidity, pressure }
}
```
`app.js` reads **only** this shape. To plug in real data, write an adapter that produces it.

### Render tree (per city, `pageHTML()` in `app.js`)
```
section.page
├── .scroller (vertical scroll, top mask so content fades under header)
│   └── .content
│       ├── prepCard()        ← NEW FEATURE: "Be Prepared"
│       ├── forecastCard()    ← hourly strip + 10-day list, 3 modes
│       └── detailsHTML()     ← AQI, Wind compass, Moon, 2-col tile grid
└── header.header             ← collapses on scroll via --p (0→1)
```

### Interactions
- **Swipe between cities:** `.pages` horizontal scroll-snap; page dots and ←/→ keys also work. `applyTheme(i)` swaps the sky/card CSS vars.
- **Collapsing header:** a scroll listener sets `--p = scrollTop/190` (via rAF). CSS derives every header transform and opacity from `--p`. Overscroll sets `--pull`.
- **Mode switch** (Conditions / Precipitation / Wind): `.seg` buttons. Re-renders `.hourly` and the daily card via `hourlyHTML()` and `dailyHTML()`. State is kept per city in `modeByCity`.
- **Frame fit:** `fit()` sets `--s` to scale the 440×956 stage (minus 372px when the presenter panel is open). `shell.css` adds negative margins so the scaled stage is truly centered.
- **Re-render:** `renderWeather()` rebuilds all city pages from `CITIES`. Call it after changing `CITIES` or after the AI fills in `c.prep`.
- **Screens:** lock → (drag up / click) → home → (tap icon, zooms from icon) → app. Home indicator or Esc → home. Esc on home → lock. Weather shows onboarding the first time it opens if `!State.get().onboarded`.
- **Demo state:** survives refresh (localStorage) but the phone always starts on the lock screen. "Reset demo" clears it.

### Key layout numbers (in points, matched to the screenshots)
- Content starts at `padding-top: 384px`; side margins 20px; card radius 22px; gap 12px.
- Expanded header: city at top 112px (34px font), temperature 102px weight 200.
- Collapsed header: the city moves up 37px, and the line "62° | Mostly Cloudy" appears at top 116px.
- Scroll mask fades content out between 146 and 160px from the top.
- Hourly column width `COL_W = 58`.

## 4. Conventions

- **Design language:** Apple-style. System font, springs/eases for motion, translucent glass (`backdrop-filter`), respect for `prefers-reduced-motion` and `prefers-reduced-transparency`. Animate only `transform` and `opacity`.
- **New card:** write a `xxxCard(c)` / `xxxTile()` function in `app.js` and add it to `pageHTML()` or `detailsHTML()`. Put its data on the city object (via `makeCity`) and its styles in a labelled section of `styles.css`.
- **Section headers:** use `label(iconKey, 'Text')` for the small uppercase header with icon.
- **Colours:** primary text `#fff`; secondary `var(--secondary)`; dividers `var(--sep)`; card bg `var(--card)`.
- **Icons:** draw original SVGs in `icons.js`. **Do not** copy Apple assets, the SF Symbols font, the Apple logo, or the real sky imagery.
- **Sharing:** this is a recreation of a real company's app UI. Keep it as local files; don't publish it to a public URL without the owner deciding to.
- Keep it dependency-free unless there's a strong reason (note the reason here if you add one).

## 5. Status

**Done**
- Main screen recreated: header, hourly strip, 10-day list in 3 modes, AQI, Wind compass, Moon, Sunset, UV, Feels Like, Averages, Precipitation, Visibility, Humidity, Pressure.
- 7 swipeable cities with theme cross-fade; glass toolbar with page dots.
- "Be Prepared" card above Conditions, with placeholder copy.
- Phone shell: lock screen with Be Prepared notification, home screen (Weather + Calendar), app transitions, home indicator.
- Calendar app with day timeline and add/edit/delete events tagged Indoor / Outdoor / Not sure.
- Onboarding: runs cold / average / warm, then calendar permission.
- 4 demo scenarios (typical LA day, beach + heat advisory, rainy commute, ambiguous events) and a presenter panel showing `briefingContext()`.

**Open / ideas**
- [ ] **Rules layer** (`rules.js`): safety flags from the feed (UV ≥ 6, heat, rain %, `alerts`) merged into `c.prep` *after* the LLM so they can't be dropped.
- [ ] **LLM call** via a small serverless proxy (Cloudflare Worker) so the API key isn't in this public repo. Send `briefingContext()` + rule flags; get back `prep` JSON (`headline`, `items[{icon,title,detail}]` with `icon` limited to keys in `UI_ICONS`, plus `why`, `needs_clarification`). Then `renderWeather()`.
- [ ] Show `alerts` in the Weather UI (the real app shows a severe-weather card at the top).
- [ ] Eval script: golden cases run against the proxy → pass rate, latency, cost.
- [ ] Post-event check-in (too cold / just right / too hot / burned) → `State.feedback`.
- [ ] Real Be Prepared copy and logic (rules from temp swing, rain %, UV, wind → suggestions).
- [ ] Optionally make Be Prepared more compact so Conditions stays visible on first load.
- [ ] Map and Locations-list buttons are not implemented.
- [ ] Real data adapter (API → `makeCity` shape).
- [ ] Background is a gradient approximation, not the real animated sky.

## 6. Decisions log
| Date | Decision | Why |
|---|---|---|
| 2026-11-29 | Plain HTML/CSS/JS, no build | Fast to iterate, opens anywhere, easy to demo on a phone. |
| 2026-11-29 | Mock data via `makeCity()` with a stable shape | Lets real data be swapped in later without touching the UI. |
| 2026-11-29 | Be Prepared card sits above Conditions | It's the "how should I react" summary, so it comes first. |
| 2026-11-29 | Whole-phone demo (lock → home → Weather/Calendar) with a fake Calendar app | Shows the feature in context; calendar events are the personalization input. Real Apple/Google/Outlook sync is out of scope (PRD extension). |
| 2026-11-29 | No accounts or backend; state in `localStorage`, reset button | Nothing to set up; a mid-demo refresh doesn't lose onboarding. |
| 2026-11-29 | Fixed scenario forecasts instead of live weather | Demo can't depend on real weather (no heat advisory in December). Fixtures count as "the feed" for guardrail checks. |
| 2026-11-29 | Shell/calendar/presenter styles in `shell.css`, not `styles.css` | Two people editing in parallel; separate files avoid merge conflicts. |
| 2026-11-29 | `TODAY_INDEX` = real weekday | 10-day list labels match the Calendar app's date. |

## 7. Changelog
Newest first. Format: `YYYY-MM-DD — who/where — what changed`.

- 2026-11-29 — Claude (cloud, for Preston) — Added phone shell (lock/home, transitions, home indicator), Calendar app, onboarding, `State` + `briefingContext()`, demo scenarios, presenter panel (`shell.js`, `calendar.js`, `state.js`, `scenarios.js`, `presenter.js`, `shell.css`). `app.js`: mount wrapped in `renderWeather()`, `fit()` accounts for panel. `data.js`: `alerts` field, real `TODAY_INDEX`. Fixed phone frame sitting low / clipped on short windows.

- 2026-11-29 — Claude Code (Mac) — Created AGENT.md.
- 2026-11-29 — Claude Code (Mac) — Added "Be Prepared" card (`prepCard`, `DEFAULT_PREP`, prep icons, `.prep` styles).
- 2026-11-29 — Claude Code (Mac) — Initial recreation of the Weather UI from screenshots.
