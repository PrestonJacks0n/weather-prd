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
- **Repo:** `PrestonJacks0n/weather-prd` (private) is the source of truth. It moved here from `aleyu0/weather` on 2026-11-29 with full history.
- **Hosted:** https://weather-prd-prototype.vercel.app (Vercel, Preston's account, static, public). **Auto-deploys:** a push to `main` updates the live site; other branches get private preview URLs. Details in **`docs/VERCEL.md`**.
- Headless screenshot check (Chrome):
  ```sh
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars \
    --window-size=480,1000 --virtual-time-budget=1500 --screenshot=out.png "file://$PWD/index.html"
  ```

## 3. Architecture

Plain HTML/CSS/JS, no framework. Scripts load in this order: `icons.js` → `data.js` → `lib/presets.js` → `lib/comfort.js` → `lib/storage.js` → `scenarios.js` → `state.js` → `app.js` → `shell.js` → `calendar.js` → `presenter.js`. They are classic scripts sharing globals, not ES modules.

The demo is a whole phone: **lock screen → home screen → Weather or Calendar app**. Each is a `<section class="screen" data-screen="…">` inside `.device`; `Shell.go(name)` shows one. On desktop a **presenter panel** sits beside the phone.

| File | Role |
|---|---|
| `index.html` | Device: `#app-weather` screen (sky, `.pages`, toolbar), `#app-calendar`, `#home`, `#lock`, shared status bar, Dynamic Island, `.homebar` (home indicator). `.presenter` panel outside the device. |
| `styles.css` | Weather UI styling. Uses `@property`-registered CSS vars (`--sky-top/mid/bot`, `--card`, `--wisp`, `--sun`) so the theme cross-fades between cities. |
| `shell.css` | Lock/home screens, app open/close transitions, bottom sheets, Calendar app, presenter panel, and the frame-centering fix. |
| `scenarios.js` | `SCENARIOS`: demo presets. Each = a `makeCity()` spec for the current-location page (or `null` = default LA) + that day's calendar events. These fixed forecasts are "the feed" for the demo. |
| `state.js` | UI glue over `BP`. `State.get()` → `{scenarioId, calendarAccess, prefs, onboarded, events, feedback}` (prefs/events/feedback read from `BP`). Mutators (`saveOnboarding`, `setPrefs`, `addFeedback`, `addEvent`, `removeEvent`, `setCalendarAccess`, `reset`) call `BP` then notify `State.subscribe()` listeners. Only demo-only bits (`scenarioId`, `calendarAccess`) are stored by this file, in `bp.demo.v1`. `loadScenario(id)` swaps `CITIES[0]`, seeds that scenario's events, re-renders. **`briefingContext()` = the exact object to send to the LLM** (profile, today's conditions, alerts, each event with its hourly forecast slice). Helpers: `toMin`, `pad2`, `nowMin`, `clockText`, `sortedEvents`. |
| `shell.js` | `Shell.go(name)`; lock screen (time, date, Be Prepared notification; drag up or click to unlock; tap notification → Weather); home screen icons; home indicator and Esc → home; status-bar clock; first-run onboarding sheet in Weather: 4 one-tap steps → `BP.saveOnboarding({calibration, clothingWeight, sunSensitive})` (calibrated against current feels-like), then calendar permission. Fires a `screenchange` event on `document`. |
| `calendar.js` | Calendar app: day timeline for today from `BP` events, now-line, add/edit/delete sheet with Indoor / Outdoor / Not sure. |
| `presenter.js` | Desktop-only panel: scenario presets, profile (calibration, clothing weight, sunburns easily, calendar access, live comfort offset, replay onboarding), simulated feedback ratings, jump to screen, live "Show the work" JSON of `briefingContext()`, Reset demo. Open by default at ≥1100px wide, collapsible; hidden ≤520px. |
| `icons.js` | `WEATHER_ICONS` (cloud, sun, partly, moon, moon-cloud, rain) and `UI_ICONS` (UI and section-label glyphs, plus prep icons `layers`, `umbrella`, `sunscreen`, `sparkle`). All drawn from scratch as inline SVG. |
| `data.js` | `makeCity(spec)` builds the data shape; `CITIES` array (Los Angeles = real values from screenshots, plus 6 generated cities); `THEMES`; `DEFAULT_PREP`. |
| `app.js` | Renders everything from `CITIES` with template strings, then wires up the interactions. |
| `screenshots/` | Reference screenshots of the real app. Don't modify. |
| `lib/presets.js` | **Be Prepared data layer.** Versioned tile presets (`PRESETS`), `SAFETY_CHECK_TYPES`, `rankTiles()`. |
| `lib/comfort.js` | Pure functions: `computeOffset`, `deriveSunSensitive`, `getSunThreshold`, `applyOffset`. **Safety guardrail lives here.** |
| `lib/storage.js` | localStorage wrapper for prefs, feedback and events, plus onboarding/feedback/event mutators and `buildPrefsContext()`. |
| `tests/data-layer.test.js` | Node built-in test runner, no dependencies: `node --test 'tests/*.test.js'`. |
| `config.js` | `window.BP_CONFIG = { suggestUrl }`, the public URL of the Worker. **Not in `index.html` yet.** |
| `worker/` | Cloudflare Worker `be-prepared-suggest`: a locked-down proxy to the Anthropic API. Its own `package.json` (ESM), `wrangler.jsonc`, `src/`, `test/`. See "Suggest Worker" below. |
| `docs/VERCEL.md` | Vercel hosting: current state, switching a local folder to the new repo, linking the site to the Worker, visibility, costs. |
| `.gitignore` | Ignores `.dev.vars*`, `.env*`, `.wrangler/`, `node_modules/` at any depth. |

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

### Be Prepared data layer (`lib/`), used by the UI via `state.js`
- **Dual-mode modules:** each file is a UMD-style IIFE. In the browser it merges onto `window.BP`; in Node it uses `module.exports`. Browser load order: `lib/presets.js` → `lib/comfort.js` → `lib/storage.js`. Loaded in `index.html` after `data.js`. The UI never touches `localStorage` for prefs/feedback/events directly; it goes through `State` → `BP`.
- **Storage keys:** `bp.prefs.v1`, `bp.feedback.v1`, `bp.events.v1`. Reads never throw: missing key, corrupt JSON, bad shape or blocked storage all return defaults. Writes return true/false.
- **Derived fields:** `offsetF` and `sunSensitive` in prefs are recomputed **from scratch on every write** to prefs or feedback. Values passed in by callers are ignored or ratcheted.
- **Comfort offset:**
  - base from calibration: too_hot = +4, just_right = 0, too_cold = −4
  - feedback adjustment: last 10 entries, too_hot = +1.5 each, too_cold = −1.5 each, clamped to ±6
  - total clamped to ±10 and rounded to 1 decimal
- **Feedback is append-only.** `addFeedback()` is the only writer; there is deliberately no `setFeedback`.
- **Prefs before onboarding:** `getPrefs().onboardedAt === null` means "not onboarded yet".
- **Safety guardrail (cited in the PRD):** personalization can only make safety advice *more* cautious.
  - Safety checks (alert, sun, heat, cold, snow, ice, air) use **raw** forecast values, never `getPersonalFeelsLike()`.
  - `getSunThreshold()` returns 3, or 2 if `sunSensitive`, and never more than 3.
  - A `got_burned` rating turns `sunSensitive` on permanently. `setPrefs({sunSensitive:false})` can't override it; only `resetAll()` / `resetPrefs()` can.
- **LLM context:** `buildPrefsContext()` sends `{clothingWeight, offsetF, sunSensitive, recentRatings}` with counts over the last 10 entries. Never send the raw feedback log.

### Suggest Worker (`worker/`)
The site is static (to be hosted on Vercel), so the browser can't hold an API key. The browser POSTs to this Worker, and the Worker calls Anthropic using a key stored as a Cloudflare secret.

- **Files:**
  - `src/index.js`: entry point.
  - `src/handler.js`: request flow; takes injected `fetch` and timeout so Node tests can run it.
  - `src/lib.js`: pure checks (origin allowlist, body validation, upstream payload, response shaping).
  - `test/worker.test.js`: 18 Node tests with a fake upstream.
- **Commands** (run from `worker/`; nothing installed globally):
  - `npm test`
  - `npx wrangler dev` (local, reads `worker/.dev.vars`)
  - `npx wrangler deploy`
- **Deployed URL:** _not deployed yet_.
- **Contract** (`POST /suggest`):
  - Request: `{ system: string, user: string }`. Both must be non-empty strings, ≤ 12 KB combined (UTF-8). Any other field is **ignored**.
  - 200: `{ text, model, usage: { input_tokens, output_tokens }, latencyMs, stopReason }`. `stopReason: "max_tokens"` means `text` was cut off.
  - Errors are `{ error }`:

    | Status | `error` | When |
    |---|---|---|
    | 400 | `bad_request` | Invalid body |
    | 403 | `forbidden` | Origin not allowed |
    | 404 | `not_found` | Any other route or method |
    | 504 | `timeout` | Upstream took more than 15 s |
    | 502 | `upstream_error` | Upstream failure, refusal or empty answer |
    | 503 | `upstream_error` | Upstream 429/529; retryable |
    | 500 | `upstream_error` | Secret missing |
- **Lockdown rules** (do not loosen without recording a decision):
  1. **One route.** Only `POST /suggest` plus its `OPTIONS` preflight. Everything else is 404.
  2. **Origin allowlist.** Comes from the `ALLOWED_ORIGINS` var in `wrangler.jsonc` (exact origins, or `scheme://host:*` for any port).
     - Default: `http://localhost:*`, `http://127.0.0.1:*`, `https://REPLACE-ME.vercel.app`.
     - Any other Origin, a missing Origin, or `null` (e.g. the page opened as `file://`) gets 403 **with no CORS headers**, and the upstream is never called.
     - Vercel *preview* URLs aren't allowed unless added.
     - The Origin check stops other websites, not scripts: `curl` can fake an Origin. Add rate limiting if abuse becomes a concern.
  3. **Pinned upstream.** `claude-haiku-5-5`, `max_tokens: 700`, `output_config.effort: "low"`, `anthropic-version: 2023-06-01`, 15 s AbortController timeout. The client can't change any of these.
     - **No `temperature`:** Haiku 5.5 returns a 400 for any value other than 1.
     - **Effort is pinned to `low`** because thinking counts toward `max_tokens`.
     - The response is read by block type (`text` only), so leading thinking blocks are skipped.
  4. **Size limits.** The body is read with a 16 KB cap (it doesn't rely on Content-Length alone). `system` + `user` ≤ 12 KB.
  5. **Logs are metadata only:** status, error class, upstream status, latency, token counts. Never the key, request headers, prompts, or upstream error bodies; a test enforces this.
- **Secret handling (hard rule for every agent):**
  - The Anthropic API key exists **only** as the Cloudflare secret `ANTHROPIC_API_KEY`.
  - Never write it into any file, config, commit, test, log or chat, and never ask the user to paste it.
  - To set or rotate it, tell the user to run `npx wrangler secret put ANTHROPIC_API_KEY` from `worker/` in their own terminal.
  - Local dev reads `worker/.dev.vars` (gitignored). The user creates that file themselves; agents don't create or read it.
  - If Cloudflare auth is needed, the user runs `npx wrangler login` themselves.
- **Client config:** `config.js` → `window.BP_CONFIG.suggestUrl`. That URL is **public by design**: it ships to every browser, and only the Worker holds the key.
- **Local testing from the site:** serve the site over http (e.g. `npx serve .` → `http://localhost:3000`) rather than opening it as a file. A `file://` page sends `Origin: null`, which the Worker rejects.

### Interactions
- **Swipe between cities:** `.pages` horizontal scroll-snap; page dots and ←/→ keys also work. `applyTheme(i)` swaps the sky/card CSS vars.
- **Collapsing header:** a scroll listener sets `--p = scrollTop/190` (via rAF). CSS derives every header transform and opacity from `--p`. Overscroll sets `--pull`.
- **Mode switch** (Conditions / Precipitation / Wind): `.seg` buttons. Re-renders `.hourly` and the daily card via `hourlyHTML()` and `dailyHTML()`. State is kept per city in `modeByCity`.
- **Frame fit:** `fit()` sets `--s` to scale the 440×956 stage (minus 372px when the presenter panel is open). `shell.css` adds negative margins so the scaled stage is truly centered.
- **Re-render:** `renderWeather()` rebuilds all city pages from `CITIES`. Call it after changing `CITIES` or after the AI fills in `c.prep`.
- **Screens:** lock → (drag up / click) → home → (tap icon, zooms from icon) → app. Home indicator or Esc → home. Esc on home → lock. Weather shows onboarding the first time it opens if `!State.get().onboarded` (`BP.getPrefs().onboardedAt === null`).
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
- **Non-UI logic goes in `lib/`** as dual-mode (browser `BP.*` + Node `require`) modules, with tests in `tests/`. Run the tests before finishing any change to `lib/`.
- Persisted keys are versioned (`.v1`). If a stored shape changes incompatibly, bump to `.v2` rather than migrating in place.
- **Secrets never enter the repo or the chat.** See "Secret handling" under Suggest Worker. Run `cd worker && npm test` before finishing any change to `worker/`.

## 5. Status

**Done**
- Main screen recreated: header, hourly strip, 10-day list in 3 modes, AQI, Wind compass, Moon, Sunset, UV, Feels Like, Averages, Precipitation, Visibility, Humidity, Pressure.
- 7 swipeable cities with theme cross-fade; glass toolbar with page dots.
- "Be Prepared" card above Conditions, with placeholder copy.
- Be Prepared **data layer**: presets, prefs/feedback/events storage, comfort offset, safety guardrail, LLM context helper. 21 passing tests.
- Phone shell: lock screen with Be Prepared notification, home screen (Weather + Calendar), app transitions, home indicator.
- Calendar app with day timeline and add/edit/delete events tagged Indoor / Outdoor / Not sure (stored via `BP`).
- Onboarding (calibration → clothing weight → sunburns easily → calendar permission), saved with `BP.saveOnboarding`.
- 4 demo scenarios (typical LA day, beach + heat advisory, rainy commute, ambiguous events) and a presenter panel: profile controls, simulated feedback (shows `offsetF` learning), live `briefingContext()`.
- **Suggest Worker** (`worker/`): locked-down Anthropic proxy with 18 passing tests. Not deployed yet. `config.js` has an empty `suggestUrl` placeholder.

**Open / ideas**
- [ ] Real Be Prepared copy and logic. Use `rankTiles()` and the safety rules in `lib/comfort.js` (rules layer runs on **raw** values and its tiles are merged in *after* the LLM so they can't be dropped).
- [ ] **LLM call: wire the client to the Suggest Worker.** The proxy now exists (`worker/`; see "Suggest Worker" above).
  - Remaining client work: build `{ system, user }` from `briefingContext()` + rule tiles, then POST to `BP_CONFIG.suggestUrl`.
  - The Worker returns free `text`, so the system prompt must ask for JSON (tiles `{type, title?, detail}` + `headline`, `needs_clarification`), and the client parses `text` and handles a parse failure.
  - Set `c.prep`, then `renderWeather()`.
- [ ] Deploy the Worker (secret not set yet). Then replace `https://REPLACE-ME.vercel.app` in `worker/wrangler.jsonc` with the real Vercel domain, **`https://weather-prd-prototype.vercel.app`**, and redeploy.
- [ ] Ale: point your local folder at `PrestonJacks0n/weather-prd` and archive `aleyu0/weather` (steps in `docs/VERCEL.md`).
- [ ] Fill `config.js` `suggestUrl`, then add `<script src="config.js">` to `index.html` when the UI calls the Worker.
- [ ] Optional: rate limiting on the Worker (the Origin check alone doesn't stop scripts).
- [ ] Map preset `icon` keys (`alert`, `sun`, `heat`, `cold`, `snow`, `ice`, `layers`, `rain`, `wind`, `water`, `air`, `sparkles`) to SVGs in `icons.js`. Only `layers` exists today.
- [ ] Show `alerts` in the Weather UI (the real app shows a severe-weather card at the top).
- [ ] Real post-event check-in in the phone UI (notification after an event ends → `State.addFeedback`). The presenter panel can already simulate ratings.
- [ ] Eval script: golden cases run against the proxy → pass rate, latency, cost.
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
| 2026-11-29 | Presets in `lib/presets.js`, not `presets.json` | The page runs from `file://` with classic scripts, where JSON can't load without `fetch`. The object stays pure JSON data. |
| 2026-11-29 | No `setFeedback` export | The feedback log is append-only. `addFeedback` is the only writer; `resetFeedback`/`resetAll` are for demos. |
| 2026-11-29 | Personalization only ratchets safety toward caution | PRD requirement. Safety checks use raw values, and the sun threshold is ≤ 3 (2 if sun-sensitive). |
| 2026-11-29 | Whole-phone demo (lock → home → Weather/Calendar) with a fake Calendar app | Shows the feature in context; calendar events are the personalization input. Real Apple/Google/Outlook sync is out of scope (PRD extension). |
| 2026-11-29 | No accounts or backend; state in `localStorage` (via `BP`), reset button | Nothing to set up; a mid-demo refresh doesn't lose onboarding. |
| 2026-11-29 | Fixed scenario forecasts instead of live weather | Demo can't depend on real weather (no heat advisory in December). Fixtures count as "the feed" for guardrail checks. |
| 2026-11-29 | Shell/calendar/presenter styles in `shell.css`, not `styles.css` | Two people editing in parallel; separate files avoid merge conflicts. |
| 2026-11-29 | `TODAY_INDEX` = real weekday | 10-day list labels match the Calendar app's date. |
| 2026-11-29 | `state.js` is a thin layer over `BP`, not its own store | One source of truth for prefs/events/feedback; keeps the tested guardrails in charge. Only `scenarioId` + `calendarAccess` live in `bp.demo.v1`. |
| 2026-11-29 | Suggestions go through a Cloudflare Worker, not the browser | A static site can't hold a secret. The Worker pins the model and params, so it isn't a general Claude proxy. |
| 2026-11-29 | Worker sends no `temperature` (the spec asked for 0.3) and pins `effort: "low"` | `claude-haiku-5-5` returns a 400 for any `temperature` other than 1. Thinking is on by default and counts toward the 700-token cap. |
| 2026-11-29 | Worker uses raw `fetch`, not the Anthropic SDK | Keeps it dependency-free, matching the repo; it makes one fixed call. |
| 2026-11-29 | Vercel hosts the static site only; no env vars or functions in Vercel | The key stays in the Worker (one place). Vercel project is on Preston's free Hobby account. |
| 2026-11-29 | Repo moved to `PrestonJacks0n/weather-prd` (private) | Preston owns the Vercel project; his repo lets Vercel auto-deploy without Ale managing Vercel. Private keeps the Apple UI recreation off public GitHub. |
| 2026-11-29 | Upstream 429/529 → 503; other failures → 502; the response adds `stopReason` | Lets the client retry when the API is rate-limited or overloaded, and lets the eval table spot truncated answers. |

## 7. Changelog
Newest first. Format: `YYYY-MM-DD — who/where — what changed`.

- 2026-11-29 — Claude (cloud, for Preston) — Moved the repo to `PrestonJacks0n/weather-prd` (full history), connected it to the Vercel project (auto-deploy on push), updated `docs/VERCEL.md`.

- 2026-11-29 — Claude (cloud, for Preston) — Deployed `main` to Vercel (https://weather-prd-prototype.vercel.app). Added `docs/VERCEL.md`. No code changes.

- 2026-11-29 — Claude Code (Mac) — Added Suggest Worker (`worker/`: wrangler.jsonc, src/index.js, src/handler.js, src/lib.js, test/worker.test.js, package.json), root `config.js` and `.gitignore`. No UI changes. Secret not yet set; not yet deployed.
- 2026-11-29 — Claude (cloud, for Preston) — Merged main and rebuilt `state.js` on top of `BP`: onboarding now uses `BP.saveOnboarding` (calibration, clothing weight, sun sensitivity), calendar uses `BP` events, presenter edits `BP` prefs and simulates feedback. Added `lib/*.js` script tags.
- 2026-11-29 — Claude (cloud, for Preston) — Added phone shell (lock/home, transitions, home indicator), Calendar app, onboarding, `State` + `briefingContext()`, demo scenarios, presenter panel (`shell.js`, `calendar.js`, `state.js`, `scenarios.js`, `presenter.js`, `shell.css`). `app.js`: mount wrapped in `renderWeather()`, `fit()` accounts for panel. `data.js`: `alerts` field, real `TODAY_INDEX`. Fixed phone frame sitting low / clipped on short windows.
- 2026-11-29 — Claude Code (Mac) — Added the Be Prepared data layer (`lib/presets.js`, `lib/comfort.js`, `lib/storage.js`) and `tests/data-layer.test.js`. No UI changes.
- 2026-11-29 — Claude Code (Mac) — Created AGENT.md.
- 2026-11-29 — Claude Code (Mac) — Added "Be Prepared" card (`prepCard`, `DEFAULT_PREP`, prep icons, `.prep` styles).
- 2026-11-29 — Claude Code (Mac) — Initial recreation of the Weather UI from screenshots.
