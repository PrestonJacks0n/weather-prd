// Be Prepared — tile presets (static, versioned config).
//
// Kept as a JS module rather than presets.json: the prototype runs from file://
// with classic <script> tags, where a .json file can't be loaded without fetch().
// Treat PRESETS as plain JSON data — no functions or computed values inside it.
//
// Works in both environments:
//   browser: <script src="lib/presets.js"></script>  → window.BP.PRESETS, BP.rankTiles
//   node:    const { PRESETS, rankTiles } = require('./lib/presets.js')

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BP = Object.assign(root.BP || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PRESETS = {
    version: 1,
    // Insertion order is the canonical display order for equal ranks.
    types: {
      alert:  { title: 'Weather alert',  icon: 'alert',    group: 'safety',   rank: 1 },
      sun:    { title: 'Apply sunscreen', icon: 'sun',      group: 'safety',   rank: 2 },
      heat:   { title: 'Wear light clothes', icon: 'heat',     group: 'safety',   rank: 2 },
      cold:   { title: 'Bring a jacket', icon: 'cold',     group: 'safety',   rank: 2 },
      snow:   { title: 'Wear snow boots', icon: 'snow',     group: 'safety',   rank: 2 },
      ice:    { title: 'Watch for ice',  icon: 'ice',      group: 'safety',   rank: 2 },
      layers: { title: 'Wear layers',    icon: 'layers',   group: 'clothing', rank: 3 },
      rain:   { title: 'Bring an umbrella', icon: 'rain',     group: 'gear',     rank: 4 },
      wind:   { title: 'Expect strong wind', icon: 'wind',     group: 'gear',     rank: 4 },
      water:  { title: 'Bring water',    icon: 'water',    group: 'gear',     rank: 5 },
      air:    { title: 'Poor air quality', icon: 'air',      group: 'gear',     rank: 5 },
      other:  { title: null,             icon: 'sparkles', group: 'other',    rank: 9 }, // title written by the AI
    },
  };

  // Types whose trigger checks are safety checks. These must be evaluated on RAW
  // forecast values, never the personalized feels-like (see lib/comfort.js).
  // Note: "air" is grouped as gear for display but is still a safety check.
  const SAFETY_CHECK_TYPES = Object.freeze(['alert', 'sun', 'heat', 'cold', 'snow', 'ice', 'air']);

  const MAX_TILES = 3;

  function isKnownType(type) {
    return typeof type === 'string' && Object.prototype.hasOwnProperty.call(PRESETS.types, type);
  }

  /**
   * Sort tiles by preset rank (stable: equal ranks keep their input order),
   * then keep the first 3. Unknown types are treated as "other".
   * Does not mutate the input.
   * @param {Array<{type: string, detail: string, title?: string}>} tiles
   * @returns {Array<{type: string, detail: string, title?: string}>}
   */
  function rankTiles(tiles) {
    if (!Array.isArray(tiles)) return [];
    return tiles
      .filter((t) => t && typeof t === 'object')
      .map((t, i) => ({ tile: { ...t, type: isKnownType(t.type) ? t.type : 'other' }, i }))
      .sort((a, b) => PRESETS.types[a.tile.type].rank - PRESETS.types[b.tile.type].rank || a.i - b.i)
      .slice(0, MAX_TILES)
      .map((x) => x.tile);
  }

  return { PRESETS, SAFETY_CHECK_TYPES, MAX_TILES, rankTiles };
});
