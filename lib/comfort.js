// Be Prepared — comfort offset + safety thresholds. PURE functions only (no storage).
//
//   browser: <script src="lib/comfort.js"></script>  → window.BP.computeOffset, ...
//   node:    const comfort = require('./lib/comfort.js')

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BP = Object.assign(root.BP || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CALIBRATION_BASE_F = { too_hot: 4, just_right: 0, too_cold: -4 };
  const FEEDBACK_STEP_F = { too_hot: 1.5, too_cold: -1.5, just_right: 0, got_burned: 0 };
  const FEEDBACK_WINDOW = 10;           // only the most recent N entries count
  const FEEDBACK_CLAMP_F = 6;           // feedback adjustment limited to ±6°F
  const OFFSET_CLAMP_F = 10;            // final offset limited to ±10°F

  const SUN_THRESHOLD_DEFAULT = 3;
  const SUN_THRESHOLD_SENSITIVE = 2;

  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const round1 = (x) => Math.round(x * 10) / 10 + 0; // "+ 0" normalizes -0 to 0

  /* ---------- clothing-aware comfort model ---------- */

  // Feels-like (°F) at which a TYPICAL person wearing each outfit is comfortable, and the
  // ± band around it that still counts as "just right". Starting values — tune here only.
  const CLOTHING_COMFORT_F = Object.freeze({ light: 72, medium: 64, heavy: 56 });
  const COMFORT_BAND_F = 6;

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const comfortOf = (clothing) => CLOTHING_COMFORT_F[clothing] ?? CLOTHING_COMFORT_F.medium;

  /** How a typical person in `clothing` would rate feels-like `t`. */
  function typicalRating(t, clothing) {
    const c = comfortOf(clothing);
    if (t > c + COMFORT_BAND_F) return 'too_hot';
    if (t < c - COMFORT_BAND_F) return 'too_cold';
    return 'just_right';
  }

  /**
   * The SMALLEST shift s (°F) such that a typical person in `clothing` at feels-like `t + s`
   * would have given `rating`. 0 when the answer is what anyone would say (hot at 95°F,
   * hot because overdressed, cold because underdressed). Positive = runs warm.
   *   hot in light clothes at 62°F → +16 · comfy in a T-shirt at 55°F → +11
   *   cold in a coat at 62°F → −12   · hot in a coat at 62°F → 0 · hot in a T-shirt at 95°F → 0
   */
  function impliedShift(rating, t, clothing) {
    if (!isNum(t)) return null;
    const c = comfortOf(clothing);
    const hi = c + COMFORT_BAND_F, lo = c - COMFORT_BAND_F;
    if (rating === 'too_hot') return Math.max(0, hi - t);
    if (rating === 'too_cold') return Math.min(0, lo - t);
    if (rating === 'just_right') return t > hi ? hi - t : t < lo ? lo - t : 0;
    return null;
  }

  /**
   * Base offset from onboarding: "felt `calibration` at `calibrationTempF` wearing `clothingWeight`".
   * Falls back to the fixed ±4 when no onboarding temperature was recorded (older saved prefs).
   */
  function baseOffset(prefs) {
    if (!prefs) return 0;
    const s = impliedShift(prefs.calibration, prefs.calibrationTempF, prefs.clothingWeight);
    if (s === null) return CALIBRATION_BASE_F[prefs.calibration] || 0;
    return clamp(s, -OFFSET_CLAMP_F, OFFSET_CLAMP_F);
  }

  /**
   * One feedback entry's nudge (±1.5 or 0), judged against the user's CURRENT model: a rating
   * only counts if it disagrees with what we'd already predict for them (base offset applied,
   * in the clothing they wore). "Too hot" on a day we already expected to feel hot adds nothing.
   * Entries without a feels-like reading use the old fixed steps.
   */
  function feedbackStep(entry, prefs, base) {
    if (!entry) return 0;
    if (!isNum(entry.feelsLikeF)) return FEEDBACK_STEP_F[entry.rating] || 0;
    const clothing = entry.clothingWeight || (prefs && prefs.clothingWeight);
    const predicted = typicalRating(entry.feelsLikeF + base, clothing);
    const step = FEEDBACK_STEP_F.too_hot; // 1.5
    switch (entry.rating) {
      case 'too_hot': return predicted === 'too_hot' ? 0 : step;
      case 'too_cold': return predicted === 'too_cold' ? 0 : -step;
      case 'just_right': return predicted === 'too_hot' ? -step : predicted === 'too_cold' ? step : 0;
      default: return 0; // got_burned: sun sensitivity, not comfort
    }
  }

  /**
   * Personal comfort offset in °F, added to the forecast feels-like.
   * Positive = user runs warm (feels hotter than average).
   * Always computed from scratch from prefs + the feedback log — never patched incrementally.
   *
   *   base     = smallest shift that explains the onboarding answer vs a typical person in the
   *              same clothing at the same feels-like (CLOTHING_COMFORT_F ± COMFORT_BAND_F), ±10
   *              (fixed ±4 if no onboarding temperature was recorded)
   *   feedback = last 10 entries, ±1.5 each ONLY when the rating disagrees with the current model,
   *              summed and clamped to ±6
   *   offset   = clamp(base + feedback, ±10), rounded to 1 decimal
   *
   * @param {{calibration?: string, calibrationTempF?: number, clothingWeight?: string}|null} prefs
   * @param {Array<{rating: string, feelsLikeF?: number, clothingWeight?: string}>|null} feedbackLog  oldest → newest
   * @returns {number}
   */
  function computeOffset(prefs, feedbackLog) {
    const base = baseOffset(prefs);
    const recent = Array.isArray(feedbackLog) ? feedbackLog.slice(-FEEDBACK_WINDOW) : [];
    const sum = recent.reduce((acc, e) => acc + feedbackStep(e, prefs, base), 0);
    const adjustment = clamp(sum, -FEEDBACK_CLAMP_F, FEEDBACK_CLAMP_F);
    return round1(clamp(base + adjustment, -OFFSET_CLAMP_F, OFFSET_CLAMP_F));
  }

  /**
   * Explain the offset for a calibration history view. Uses the same functions as computeOffset,
   * so the explanation can't drift from the real number.
   * @returns {{
   *   base: number, baseSource: 'clothing_model'|'fixed'|'none',
   *   onboarding: {calibration, calibrationTempF, clothingWeight, typical: string|null, rawShift: number|null},
   *   entries: Array<{entry, step, predicted: string|null, inWindow: boolean, offsetAfter: number, effect: string}>,
   *   rawSum: number, adjustment: number, total: number }}
   */
  function explainOffset(prefs, feedbackLog) {
    const p = prefs || {};
    const log = Array.isArray(feedbackLog) ? feedbackLog.filter(Boolean) : [];
    const base = baseOffset(p);
    const rawShift = impliedShift(p.calibration, p.calibrationTempF, p.clothingWeight);
    const firstCounted = Math.max(0, log.length - FEEDBACK_WINDOW);
    const entries = log.map((e, i) => {
      const inWindow = i >= firstCounted;
      const step = feedbackStep(e, p, base);
      const predicted = isNum(e.feelsLikeF) ? typicalRating(e.feelsLikeF + base, e.clothingWeight || p.clothingWeight) : null;
      let effect;
      if (e.rating === 'got_burned') effect = 'sun';
      else if (!inWindow) effect = 'expired';
      else if (step === 0) effect = 'expected';
      else effect = step > 0 ? 'warmer' : 'cooler';
      return { entry: e, step, predicted, inWindow, offsetAfter: computeOffset(p, log.slice(0, i + 1)), effect };
    });
    const rawSum = entries.filter((x) => x.inWindow).reduce((a, x) => a + x.step, 0);
    return {
      base,
      baseSource: rawShift !== null ? 'clothing_model' : (CALIBRATION_BASE_F[p.calibration] !== undefined ? 'fixed' : 'none'),
      onboarding: {
        calibration: p.calibration ?? null, calibrationTempF: isNum(p.calibrationTempF) ? p.calibrationTempF : null,
        clothingWeight: p.clothingWeight ?? null,
        typical: isNum(p.calibrationTempF) ? typicalRating(p.calibrationTempF, p.clothingWeight) : null,
        rawShift,
      },
      entries,
      rawSum: round1(rawSum),
      adjustment: round1(clamp(rawSum, -FEEDBACK_CLAMP_F, FEEDBACK_CLAMP_F)),
      total: computeOffset(p, log),
    };
  }

  /* ---------- layer-change threshold (comfort only) ---------- */

  // How big a swing in personal feels-like (°F) earns a "shed / add a layer" tip.
  const LAYER_THRESHOLD_DEFAULT_F = 10;
  const LAYER_THRESHOLD_MIN_F = 6;
  const LAYER_THRESHOLD_MAX_F = 14;

  /**
   * One feedback entry's effect on the layer threshold (−1, 0, +1, or null = ignored).
   *   too_cold / too_hot, layers tile NOT shown → −1 (we missed a swing: be more sensitive)
   *   too_cold / too_hot, layers tile shown     → +1 (the tip didn't match how it felt: be less eager)
   *   just_right / got_burned                   →  0
   *   no `layersShown` recorded (older entries) → null (ignored)
   */
  function layerThresholdStep(entry) {
    if (!entry || typeof entry.layersShown !== 'boolean') return null;
    if (entry.rating !== 'too_cold' && entry.rating !== 'too_hot') return 0;
    return entry.layersShown ? 1 : -1;
  }

  /**
   * Layer threshold in °F, recomputed from scratch from the last FEEDBACK_WINDOW feedback entries:
   * 10 + the sum of layerThresholdStep(), clamped to 6..14. Never stored as a running counter.
   */
  function computeLayerThreshold(feedbackLog) {
    return explainLayerThreshold(feedbackLog).total;
  }

  /** Same as computeLayerThreshold, with the counts behind it (for the presenter's one-line "why"). */
  function explainLayerThreshold(feedbackLog) {
    const recent = Array.isArray(feedbackLog) ? feedbackLog.filter(Boolean).slice(-FEEDBACK_WINDOW) : [];
    let missed = 0, mismatched = 0, matched = 0, ignored = 0;
    recent.forEach((e) => {
      const st = layerThresholdStep(e);
      if (st === null) ignored++;
      else if (st < 0) missed++;
      else if (st > 0) mismatched++;
      else if (e.rating === 'just_right' && e.layersShown) matched++;
    });
    const raw = LAYER_THRESHOLD_DEFAULT_F - missed + mismatched;
    return {
      total: clamp(raw, LAYER_THRESHOLD_MIN_F, LAYER_THRESHOLD_MAX_F),
      raw, base: LAYER_THRESHOLD_DEFAULT_F, missed, mismatched, matched, ignored,
    };
  }

  /**
   * True if the user opted in OR has ever reported "got_burned" (whole log, not just the window).
   * One-way by design: feedback can turn sun sensitivity on, never off.
   */
  function deriveSunSensitive(prefs, feedbackLog) {
    const optedIn = !!(prefs && prefs.sunSensitive === true);
    const burned = Array.isArray(feedbackLog) && feedbackLog.some((e) => e && e.rating === 'got_burned');
    return optedIn || burned;
  }

  /**
   * SAFETY GUARDRAIL — personalization may only make safety advice MORE cautious, never less.
   *
   * 1. Safety checks (alert, sun, heat, cold, snow, ice, air) use RAW forecast values
   *    (raw feels-like, raw UV, raw AQI…), never getPersonalFeelsLike(). A user who
   *    "runs warm" must still get the cold/ice warning a typical person would get.
   * 2. Personal data may only LOWER a safety threshold. The sun tile triggers at UV ≥ 3
   *    for everyone and at UV ≥ 2 for sun-sensitive users; it can never be raised above 3.
   *
   * @param {{sunSensitive?: boolean}|null} prefs
   * @returns {number} UV index at or above which the sunscreen tile should show (always ≤ 3)
   */
  function getSunThreshold(prefs) {
    const t = prefs && prefs.sunSensitive === true ? SUN_THRESHOLD_SENSITIVE : SUN_THRESHOLD_DEFAULT;
    return Math.min(SUN_THRESHOLD_DEFAULT, t);
  }

  /** feelsLikeF + offsetF, rounded to 1 decimal. For comfort/clothing advice ONLY — not safety. */
  function applyOffset(feelsLikeF, offsetF) {
    if (typeof feelsLikeF !== 'number' || !Number.isFinite(feelsLikeF)) return feelsLikeF;
    const off = typeof offsetF === 'number' && Number.isFinite(offsetF) ? offsetF : 0;
    return round1(feelsLikeF + off);
  }

  return {
    computeOffset,
    explainOffset,
    computeLayerThreshold,
    explainLayerThreshold,
    layerThresholdStep,
    LAYER_THRESHOLD_DEFAULT_F,
    LAYER_THRESHOLD_MIN_F,
    LAYER_THRESHOLD_MAX_F,
    FEEDBACK_CLAMP_F,
    OFFSET_CLAMP_F,
    baseOffset,
    impliedShift,
    typicalRating,
    CLOTHING_COMFORT_F,
    COMFORT_BAND_F,
    deriveSunSensitive,
    getSunThreshold,
    applyOffset,
    FEEDBACK_WINDOW,
    SUN_THRESHOLD_DEFAULT,
    SUN_THRESHOLD_SENSITIVE,
  };
});
