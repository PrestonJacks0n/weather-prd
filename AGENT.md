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

Plain HTML/CSS/JS, no framework. Scripts load in this order: `icons.js` → `data.js` → `app.js`. They are classic scripts sharing globals, not ES modules.

| File | Role |
|---|---|
| `index.html` | Device shell: sky background (sun glow, cloud wisps), `.pages` container, status bar, Dynamic Island, bottom glass toolbar. |
| `styles.css` | All styling. Uses `@property`-registered CSS vars (`--sky-top/mid/bot`, `--card`, `--wisp`, `--sun`) so the theme cross-fades between cities. |
| `icons.js` | `WEATHER_ICONS` (cloud, sun, partly, moon, moon-cloud, rain) and `UI_ICONS` (UI and section-label glyphs, plus prep icons `layers`, `umbrella`, `sunscreen`, `sparkle`). All drawn from scratch as inline SVG. |
| `data.js` | `makeCity(spec)` builds the data shape; `CITIES` array (Los Angeles = real values from screenshots, plus 6 generated cities); `THEMES`; `DEFAULT_PREP`. |
| `app.js` | Renders everything from `CITIES` with template strings, then wires up the interactions. |
| `screenshots/` | Reference screenshots of the real app. Don't modify. |

### Data shape (output of `makeCity`)
```js
{
  name, theme, temp, condition, hi, lo, nowHour, nowMinute,
  prep: { headline, items: [{ icon, title, detail }] },   // Be Prepared card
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
- **Frame fit:** `fit()` sets `--s` to scale the 440×956 stage.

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

**Open / ideas**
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

## 7. Changelog
Newest first. Format: `YYYY-MM-DD — who/where — what changed`.

- 2026-11-29 — Claude Code (Mac) — Created AGENT.md.
- 2026-11-29 — Claude Code (Mac) — Added "Be Prepared" card (`prepCard`, `DEFAULT_PREP`, prep icons, `.prep` styles).
- 2026-11-29 — Claude Code (Mac) — Initial recreation of the Weather UI from screenshots.
