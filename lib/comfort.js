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

  /**
   * Personal comfort offset in °F, added to the forecast feels-like.
   * Positive = user runs warm (feels hotter than average).
   * Always computed from scratch from prefs + the feedback log — never patched incrementally.
   *
   *   base     = calibration: too_hot +4, just_right 0, too_cold -4
   *   feedback = sum over last 10 entries (too_hot +1.5, too_cold -1.5, others 0), clamped to ±6
   *   offset   = clamp(base + feedback, ±10), rounded to 1 decimal
   *
   * @param {{calibration?: string}|null} prefs
   * @param {Array<{rating: string}>|null} feedbackLog  oldest → newest (append order)
   * @returns {number}
   */
  function computeOffset(prefs, feedbackLog) {
    const base = (prefs && CALIBRATION_BASE_F[prefs.calibration]) || 0;
    const recent = Array.isArray(feedbackLog) ? feedbackLog.slice(-FEEDBACK_WINDOW) : [];
    const sum = recent.reduce((acc, e) => acc + ((e && FEEDBACK_STEP_F[e.rating]) || 0), 0);
    const adjustment = clamp(sum, -FEEDBACK_CLAMP_F, FEEDBACK_CLAMP_F);
    return round1(clamp(base + adjustment, -OFFSET_CLAMP_F, OFFSET_CLAMP_F));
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
    deriveSunSensitive,
    getSunThreshold,
    applyOffset,
    FEEDBACK_WINDOW,
    SUN_THRESHOLD_DEFAULT,
    SUN_THRESHOLD_SENSITIVE,
  };
});
