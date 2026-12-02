// Hand-drawn SVG glyphs (original, SF Symbols-style in spirit only).

const cloudShape = (fill = '#fff', tx = 0, ty = 0, s = 1) => `
  <g transform="translate(${tx} ${ty}) scale(${s})" fill="${fill}">
    <circle cx="11" cy="18" r="5.5"/><circle cx="18" cy="13.5" r="7.5"/><circle cx="24.5" cy="18.5" r="5"/>
    <rect x="5.5" y="17" width="24" height="6.5" rx="3.25"/>
  </g>`;

const sunRays = (cx, cy, r, len, color) => {
  let out = '';
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const x1 = cx + Math.cos(a) * (r + 2), y1 = cy + Math.sin(a) * (r + 2);
    const x2 = cx + Math.cos(a) * (r + 2 + len), y2 = cy + Math.sin(a) * (r + 2 + len);
    out += `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${color}" stroke-width="1.8" stroke-linecap="round"/>`;
  }
  return out;
};

const SUN_Y = '#ffd43b';

const WEATHER_ICONS = {
  cloud: `<svg viewBox="0 0 34 30">${cloudShape()}</svg>`,
  sun: `<svg viewBox="0 0 34 30"><circle cx="17" cy="15" r="6.5" fill="${SUN_Y}"/>${sunRays(17, 15, 6.5, 3.5, SUN_Y)}</svg>`,
  partly: `<svg viewBox="0 0 34 30"><circle cx="22" cy="10" r="5" fill="${SUN_Y}"/>${sunRays(22, 10, 5, 2.6, SUN_Y)}${cloudShape('#fff', -3, 4, 0.92)}</svg>`,
  moon: `<svg viewBox="0 0 34 30"><path fill="#fff" d="M20.5 6.5a9 9 0 1 0 7 13.2A8 8 0 0 1 20.5 6.5z"/></svg>`,
  'moon-cloud': `<svg viewBox="0 0 34 30"><path fill="#fff" d="M23 3.5a6.5 6.5 0 1 0 6 9.6A5.8 5.8 0 0 1 23 3.5z"/>${cloudShape('#fff', -3, 4, 0.92)}</svg>`,
  rain: `<svg viewBox="0 0 34 30">${cloudShape('#fff', 0, -5, 0.95)}
    <g stroke="#5ac8fa" stroke-width="1.8" stroke-linecap="round">
      <line x1="11" y1="22" x2="10" y2="25"/><line x1="16" y1="22" x2="15" y2="25"/><line x1="21" y1="22" x2="20" y2="25"/>
      <line x1="13.5" y1="26.5" x2="12.8" y2="28.5"/><line x1="18.5" y1="26.5" x2="17.8" y2="28.5"/>
    </g></svg>`,
};

const UI_ICONS = {
  location: `<svg viewBox="0 0 16 16"><path fill="currentColor" d="M14.2 1.8 1.9 7.1c-.6.3-.5 1.1.1 1.2l5.2 1 1 5.2c.1.6.9.7 1.2.1l5.3-12.3c.2-.4-.2-.8-.5-.5z"/></svg>`,
  map: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M3 6.5 8.5 4l7 2.5L21 4v13.5L15.5 20l-7-2.5L3 20z"/><path d="M8.5 4v13.5M15.5 6.5V20"/></svg>`,
  list: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/><path d="M9 6h11M9 12h11M9 18h11"/></svg>`,
  segCloud: `<svg viewBox="0 0 34 30">${cloudShape('#fff', 0, 0, 1)}<circle cx="23" cy="8" r="0" /></svg>`,
  segDrop: `<svg viewBox="0 0 20 20"><path fill="currentColor" d="M10 2.5c2.6 3.6 5 6.6 5 9.4a5 5 0 0 1-10 0c0-2.8 2.4-5.8 5-9.4z"/></svg>`,
  segWind: `<svg viewBox="0 0 22 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 8h11a2.5 2.5 0 1 0-2.5-2.5"/><path d="M2 11.5h15a2.5 2.5 0 1 1-2.5 2.5"/><path d="M4 15h6"/></svg>`,
  drop: `<svg viewBox="0 0 20 20"><path fill="currentColor" d="M10 2.5c2.6 3.6 5 6.6 5 9.4a5 5 0 0 1-10 0c0-2.8 2.4-5.8 5-9.4z"/></svg>`,
  arrowUp: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 17V4M4.5 9.5 10 4l5.5 5.5"/></svg>`,
  // "Be prepared" suggestion glyphs
  layers: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M9 3.5 5 5.5 2.5 10l2.5 1.5L6.5 9v11.5h11V9l1.5 2.5 2.5-1.5L19 5.5l-4-2a3 3 0 0 1-6 0z"/></svg>`,
  umbrella: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12a9.5 9.5 0 0 1 19 0c-1.2-1-2.6-1-3.8 0-1.2-1-2.6-1-3.8 0-1.2-1-2.6-1-3.8 0-1.2-1-2.6-1-3.8 0-1.2-1-2.6-1-3.8 0z"/><path d="M12 2.5v1M12 12v6.5a2 2 0 0 1-4 0"/></svg>`,
  sunscreen: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="6.5" y="8" width="8" height="13" rx="2.5"/><path d="M8.5 8V5.5h4V8M9.5 5.5V3h2v2.5"/><circle cx="10.5" cy="14.5" r="2"/><path d="M18.5 4v1.6M18.5 10.4V12M15.3 8h-1.1M22.8 8h-1.6M16.2 5.7l1 1M20.8 10.3l-1-1M20.8 5.7l-1 1"/></svg>`,
  // Filled warning triangle with the "!" cut out (official alert banner title).
  alertFill: `<svg viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="M10.3 3.4a2 2 0 0 1 3.4 0l8.4 14.6a2 2 0 0 1-1.7 3H3.6a2 2 0 0 1-1.7-3zM12 8.2a1.3 1.3 0 0 0-1.3 1.4l.4 4.9a.9.9 0 0 0 1.8 0l.4-4.9A1.3 1.3 0 0 0 12 8.2zm0 8.3a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5z"/></svg>`,
  close: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>`,
  chevron: `<svg viewBox="0 0 10 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l5 5-5 5"/></svg>`,
  sparkle: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M7 1.5c.4 2.8 1.7 4.1 4.5 4.5C8.7 6.4 7.4 7.7 7 10.5 6.6 7.7 5.3 6.4 2.5 6 5.3 5.6 6.6 4.3 7 1.5z"/><path d="M12.5 9.5c.2 1.4.9 2.1 2.3 2.3-1.4.2-2.1.9-2.3 2.3-.2-1.4-.9-2.1-2.3-2.3 1.4-.2 2.1-.9 2.3-2.3z"/></svg>`,
  // section label glyphs
  aqi: `<svg viewBox="0 0 16 16" fill="currentColor">${[3, 6.3, 9.7, 13].map((x) => [3, 6.3, 9.7, 13].map((y) => `<circle cx="${x}" cy="${y}" r="${(x === 3 || x === 13) && (y === 3 || y === 13) ? 0.6 : 1}"/>`).join('')).join('')}</svg>`,
  wind: `<svg viewBox="0 0 22 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 8h11a2.5 2.5 0 1 0-2.5-2.5"/><path d="M2 11.5h15a2.5 2.5 0 1 1-2.5 2.5"/><path d="M4 15h6"/></svg>`,
  moon: `<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.7a6.3 6.3 0 0 0 0 12.6z" fill="currentColor"/></svg>`,
  sunset: `<svg viewBox="0 0 18 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M5 11a4 4 0 0 1 8 0"/><path d="M1.5 11h15M3.5 14h11M9 2.5v2.5M3.2 5.2l1.6 1.6M14.8 5.2l-1.6 1.6"/></svg>`,
  uv: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="3"/><path d="M8 1v1.6M8 13.4V15M1 8h1.6M13.4 8H15M3 3l1.1 1.1M11.9 11.9 13 13M3 13l1.1-1.1M11.9 4.1 13 3"/></svg>`,
  thermo: `<svg viewBox="0 0 12 18" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 11.2V3a2 2 0 1 1 4 0v8.2a3.5 3.5 0 1 1-4 0z"/><path d="M6 7v6" stroke-linecap="round"/></svg>`,
  chart: `<svg viewBox="0 0 18 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 1.5v13h15"/><path d="M4 11l3.5-4 3 2.5L15.5 4"/></svg>`,
  eye: `<svg viewBox="0 0 18 14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M1 7s3-5.5 8-5.5S17 7 17 7s-3 5.5-8 5.5S1 7 1 7z"/><circle cx="9" cy="7" r="2.4" fill="currentColor"/></svg>`,
  humidity: `<svg viewBox="0 0 18 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M1 4c2-1.5 4-1.5 6 0s4 1.5 6 0M1 8c2-1.5 4-1.5 6 0s4 1.5 6 0M1 12c2-1.5 4-1.5 6 0"/><path d="M14.5 9c1.2 1.6 2 2.8 2 3.8a2 2 0 0 1-4 0c0-1 .8-2.2 2-3.8z" fill="currentColor" stroke="none"/></svg>`,
  gauge: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="8" cy="8" r="6.3"/><path d="M8 8 10.5 4.5M5 10.5h6"/></svg>`,
};

// Be Prepared tile icons, keyed by the preset `icon` field in lib/presets.js.
// Reuses existing glyphs where they fit; the rest are simple original 24×24 line icons.
const S24 = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const PREP_ICONS = {
  alert: S24('<path d="M12 3.5 2.8 19.5h18.4z"/><path d="M12 9.5v4.5"/><circle cx="12" cy="16.8" r=".9" fill="currentColor" stroke="none"/>'),
  sun: UI_ICONS.sunscreen,
  heat: S24('<path d="M9 14.6V5a2.5 2.5 0 0 1 5 0v9.6a4.2 4.2 0 1 1-5 0z"/><path d="M11.5 9v8"/><path d="M18 4.5v1.5M20.5 7h1.5M19.8 4.7l-1 1"/>'),
  cold: S24('<path d="M9 14.6V5a2.5 2.5 0 0 1 5 0v9.6a4.2 4.2 0 1 1-5 0z"/><path d="M11.5 15v2"/><path d="M18 5.5h4"/>'),
  snow: S24('<path d="M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5"/><path d="M9.5 4 12 6l2.5-2M9.5 20 12 18l2.5 2"/>'),
  ice: S24('<path d="M3 4.5h18"/><path d="M5 4.5 6.5 13 8 4.5M10.5 4.5 12 17l1.5-12.5M16 4.5l1.5 8 1.5-8"/><path d="M4 20.5h16"/>'),
  layers: UI_ICONS.layers,
  rain: UI_ICONS.umbrella,
  wind: UI_ICONS.wind,
  water: S24('<path d="M9 2.5h6M9.5 2.5v3L7 9v10.5a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V9l-2.5-3.5v-3"/><path d="M7 13h10"/>'),
  air: UI_ICONS.aqi,
  sparkles: UI_ICONS.sparkle,
};
