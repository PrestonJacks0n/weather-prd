// Mock weather data. Swap this file for a real API adapter later —
// app.js only reads the shape produced by makeCity().

function rng(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TODAY_INDEX = new Date().getDay(); // real weekday, so the 10-day list matches the calendar

// Sky + card tint per look. Values are interpolated via @property in CSS.
const THEMES = {
  cloudy: { top: '#3a64ad', mid: '#4f7cc4', bot: '#8fb0dd', card: 'rgba(28,84,190,0.36)', wisp: 0.85, sun: 1 },
  clear:  { top: '#2a6bd0', mid: '#3f88e0', bot: '#86c0f2', card: 'rgba(24,96,205,0.34)', wisp: 0.25, sun: 1 },
  rain:   { top: '#3b4a5d', mid: '#56677c', bot: '#7d8a9a', card: 'rgba(40,56,78,0.45)', wisp: 0.9, sun: 0 },
  night:  { top: '#0b1430', mid: '#18264a', bot: '#2c3e68', card: 'rgba(20,32,70,0.45)', wisp: 0.25, sun: 0 },
};

function fmtRain(n) {
  if (n < 0.01) return '0″';
  return (n >= 1 ? n.toFixed(2) : n.toFixed(2).replace(/^0/, '')).replace(/0+$/, '').replace(/\.$/, '') + '″';
}

function baseIcon(kind, night, r) {
  if (kind === 'rain') return r() < 0.25 ? 'cloud' : 'rain';
  if (kind === 'clear') return night ? 'moon' : r() < 0.15 ? 'partly' : 'sun';
  return night ? (r() < 0.5 ? 'moon-cloud' : 'cloud') : r() < 0.35 ? 'partly' : 'cloud';
}

function makeCity(o) {
  const r = rng(o.seed || 7);
  const sunriseH = o.sunriseH ?? 7;
  const sunsetH = o.sunsetH ?? 17;
  const curve = (h) => (1 - Math.cos(((h - 3) / 24) * 2 * Math.PI)) / 2;

  const hourly = [];
  for (let i = 0; i < 24; i++) {
    const h = (o.nowHour + i) % 24;
    const night = h < sunriseH || h >= sunsetH;
    const temp = o.hourlyTemps ? o.hourlyTemps[i]
      : i === 0 ? o.temp : Math.round(o.lo + (o.hi - o.lo) * curve(h) + (r() - 0.5) * 1.5);
    const icon = (o.hourlyIcons && o.hourlyIcons[i]) || baseIcon(o.kind, night, r);
    const pop = o.hourlyPops ? o.hourlyPops[i] : icon === 'rain' ? 30 + Math.round(r() * 6) * 10 : 0;
    const wind = o.hourlyWind ? o.hourlyWind[i] : Math.max(1, Math.round(o.wind + (r() - 0.5) * 4));
    hourly.push({
      label: i === 0 ? 'Now' : String(h),
      hour: h, temp, icon, pop, wind,
      gust: wind + 1 + Math.round(r() * 3),
    });
  }

  const daily = [];
  for (let k = 0; k < 10; k++) {
    let d;
    if (o.daily) {
      const [lo, hi, icon, pop, rain, wmin, wmax] = o.daily[k];
      d = { lo, hi, icon, pop, rain, wmin, wmax };
    } else {
      const lo = k === 0 ? o.lo : o.lo + Math.round((r() - 0.5) * 8);
      const hi = k === 0 ? o.hi : lo + 7 + Math.round(r() * 10);
      const icon = baseIcon(o.kind, false, r);
      const pop = icon === 'rain' ? 30 + Math.round(r() * 7) * 10 : r() < 0.3 ? 10 : 0;
      const amt = icon === 'rain' ? r() * 0.8 : 0;
      const wmin = Math.max(1, o.wind - 2 + Math.round(r() * 2));
      d = { lo, hi, icon, pop, rain: fmtRain(amt), wmin, wmax: wmin + 2 + Math.round(r() * 5) };
    }
    d.label = k === 0 ? 'Today' : DAY_NAMES[(TODAY_INDEX + k) % 7];
    // 12 two-hour precipitation buckets (0..1 intensity)
    d.rainBars = Array.from({ length: 12 }, () =>
      d.pop > 0 && d.rain !== '0″' ? Math.min(1, r() * (d.pop / 100) * (parseFloat('0' + d.rain) + 0.3) * 0.75) : 0);
    // 24 hourly wind samples between wmin..wmax, smooth-ish
    const ph = r() * 6;
    d.windSeries = Array.from({ length: 24 }, (_, i) => {
      const f = (Math.sin(i / 3.2 + ph) + Math.sin(i / 7 + ph * 2) + 2) / 4;
      return d.wmin + (d.wmax - d.wmin) * f;
    });
    d.gustSeries = d.windSeries.map((v, i) => v + 1.5 + Math.abs(Math.sin(i / 2 + ph)) * 2);
    daily.push(d);
  }

  return {
    name: o.name,
    theme: o.theme || o.kind,
    temp: o.temp, condition: o.condition, hi: o.hi, lo: o.lo,
    nowHour: o.nowHour, nowMinute: o.nowMinute ?? 35,
    hourly, daily,
    alerts: o.alerts || [], // official alerts from the feed, e.g. [{ type: 'Heat Advisory', source, until, text, url? }]
    // When the feed was fetched (ISO). Mock data: today at the city's "now". Older than 3 h → stale.
    fetchedAt: o.fetchedAt || (() => { const t = new Date(); t.setHours(o.nowHour, o.nowMinute ?? 35, 0, 0); return t.toISOString(); })(),
    prep: o.prep || DEFAULT_PREP,
    details: Object.assign({
      aqi: { value: 42, label: 'Good', desc: 'Air quality index is 42, which is similar to yesterday at about this time.' },
      wind: { speed: o.wind, gusts: o.wind + 3, deg: 230, dir: 'SW' },
      moon: { phase: 'Waning Gibbous', illumination: 67, moonset: '11:26', nextFull: 24 },
      sun: { sunset: `${sunsetH - 1}:43`, sunrise: `0${sunriseH - 1}:39` },
      uv: { value: 2, label: 'Low', desc: 'Low for the rest of the day.' },
      feels: { value: o.temp - 2, desc: 'Wind is making it feel cooler.' },
      averages: { diff: o.hi - 60, today: o.hi, avg: 60 },
      precip: { value: daily[0].rain, desc: `${daily[1].rain} expected tomorrow.` },
      visibility: { value: '10 mi', desc: 'Perfectly clear view.' },
      humidity: { value: 55, dew: o.temp - 12 },
      pressure: { value: 30.02, trend: 'up' },
    }, o.details || {}),
  };
}

// Placeholder copy for the "Be prepared" card — replace with generated advice later.
const DEFAULT_PREP = {
  headline: 'Placeholder: a one-line summary of how to prepare for today.',
  items: [
    { icon: 'layers', title: 'Wear layers', detail: 'Placeholder detail' },
    { icon: 'umbrella', title: 'Bring umbrella', detail: 'Placeholder detail' },
    { icon: 'sunscreen', title: 'Sunscreen', detail: 'Placeholder detail' },
  ],
};

const CITIES = [
  makeCity({
    name: 'Los Angeles', kind: 'cloudy', seed: 11,
    temp: 62, condition: 'Mostly Cloudy', hi: 72, lo: 54, nowHour: 9, nowMinute: 35, wind: 2,
    sunriseH: 7, sunsetH: 17,
    hourlyTemps: [62, 63, 66, 69, 71, 72, 69, 67, 64, 62, 60, 59, 58, 57, 57, 56, 56, 55, 55, 54, 54, 55, 57, 59],
    hourlyIcons: ['cloud', 'cloud', 'cloud', 'cloud', 'partly', 'partly', 'partly', 'partly',
      'moon-cloud', 'moon-cloud', 'cloud', 'cloud', 'cloud', 'cloud', 'cloud', 'cloud',
      'rain', 'rain', 'rain', 'rain', 'rain', 'rain', 'cloud', 'cloud'],
    hourlyPops: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 40, 55, 70, 65, 50, 40, 0, 0],
    hourlyWind: [2, 1, 2, 2, 3, 4, 3, 3, 2, 2, 2, 1, 1, 2, 2, 2, 3, 3, 4, 4, 3, 3, 2, 2],
    daily: [
      [54, 72, 'cloud', 0, '0″', 1, 4],
      [59, 66, 'rain', 95, '.45″', 2, 5],
      [57, 61, 'rain', 100, '3.55″', 3, 9],
      [55, 69, 'rain', 85, '.1″', 2, 4],
      [55, 68, 'rain', 35, '.05″', 1, 3],
      [53, 63, 'rain', 80, '.6″', 1, 5],
      [51, 64, 'rain', 60, '.05″', 1, 4],
      [52, 66, 'rain', 45, '.1″', 1, 3],
      [53, 68, 'partly', 10, '0″', 2, 5],
      [54, 70, 'sun', 0, '0″', 2, 6],
    ],
    details: {
      aqi: { value: 64, label: 'Moderate', desc: 'Air quality index is 64, which is similar to yesterday at about this time.' },
      wind: { speed: 2, gusts: 5, deg: 71, dir: 'ENE' },
      moon: { phase: 'Waning Gibbous', illumination: 67, moonset: '11:26', nextFull: 24 },
      sun: { sunset: '16:43', sunrise: '06:39' },
      uv: { value: 2, label: 'Low', desc: 'Use sun protection 11:00-14:00.' },
      feels: { value: 62, desc: 'Similar to the actual temperature.' },
      averages: { diff: 6, today: 72, avg: 66 },
      precip: { value: '0″', desc: '.45″ expected tomorrow.' },
      visibility: { value: '22 mi', desc: 'Perfectly clear view.' },
      humidity: { value: 60, dew: 48 },
      pressure: { value: 29.98, trend: 'up' },
    },
  }),
  // Midday showers, so an event "in Cupertino" (ambiguous scenario) gets a rain tile naming the city.
  makeCity({ name: 'Cupertino', kind: 'cloudy', seed: 3, temp: 58, condition: 'Mostly Cloudy', hi: 66, lo: 44, nowHour: 9, wind: 4,
    hourlyIcons: [null, null, 'rain', 'rain', 'rain', 'rain'], hourlyPops: [10, 20, 50, 60, 60, 40, 20, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }),
  makeCity({ name: 'Honolulu', kind: 'clear', seed: 5, temp: 74, condition: 'Mostly Sunny', hi: 81, lo: 70, nowHour: 7, wind: 9, sunriseH: 7, sunsetH: 18 }),
  makeCity({ name: 'New York', kind: 'rain', seed: 21, temp: 41, condition: 'Light Rain', hi: 44, lo: 36, nowHour: 12, wind: 11 }),
  makeCity({ name: 'London', kind: 'cloudy', theme: 'night', seed: 8, temp: 46, condition: 'Mostly Cloudy', hi: 48, lo: 41, nowHour: 17, wind: 8, sunriseH: 8, sunsetH: 16 }),
  makeCity({ name: 'Paris', kind: 'clear', theme: 'night', seed: 13, temp: 39, condition: 'Clear', hi: 45, lo: 34, nowHour: 18, wind: 5, sunriseH: 8, sunsetH: 17 }),
  makeCity({ name: 'Tokyo', kind: 'clear', theme: 'night', seed: 17, temp: 47, condition: 'Clear', hi: 57, lo: 44, nowHour: 2, wind: 3 }),
];

// Places the forecast feed covers that aren't saved city pages, like looking up any town in the real
// app. An event whose `city` names one of these uses its forecast (see eventCity in lib/context.js).
const FORECAST_PLACES = [
  // Coastal: mild afternoon, onshore breeze, cools fast around sunset (typical LA day's pier walk, 16:00–17:00).
  makeCity({
    name: 'Santa Barbara', kind: 'clear', seed: 29,
    temp: 57, condition: 'Sunny', hi: 66, lo: 46, nowHour: 9, nowMinute: 35, wind: 6,
    sunriseH: 7, sunsetH: 17,
    //            9  10  11  12  13  14  15  16  17  18  19  20  21  22  23   0   1   2   3   4   5   6   7   8
    hourlyTemps: [57, 60, 63, 65, 66, 66, 64, 62, 58, 55, 53, 52, 51, 50, 49, 48, 47, 47, 46, 46, 46, 47, 49, 53],
    hourlyWind:  [4, 5, 6, 8, 10, 11, 12, 12, 9, 6, 5, 4, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4],
    hourlyPops: Array(24).fill(0),
    details: {
      aqi: { value: 28, label: 'Good', desc: 'Air quality index is 28, which is similar to yesterday at about this time.' },
      wind: { speed: 4, gusts: 7, deg: 260, dir: 'W' },
      sun: { sunset: '16:53', sunrise: '06:52' },
      uv: { value: 2, label: 'Low', desc: 'Low for the rest of the day.' },
      feels: { value: 56, desc: 'Breeze off the water makes it feel cooler.' },
      humidity: { value: 68, dew: 46 },
    },
  }),
];
