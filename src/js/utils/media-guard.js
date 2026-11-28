/**
 * Whether a media-dependent control may act right now.
 *
 * Browser mode plays through the page's own <video>, so `engine.hasMedia` is the honest
 * answer there. Native mode has no media element at all -- the libmpv engine owns the
 * media -- so that flag is permanently false and testing it would silently disable every
 * control that relied on it. This predicate makes that distinction explicit and testable.
 *
 * Regression note (PH2-1d-R1): the audio-track menu was guarded by a bare `hasMedia` check,
 * which made it impossible to open in native mode. Routing every such guard through this
 * helper keeps the two modes from drifting apart again.
 *
 * @param {{ isNative: boolean, hasMedia: boolean }} state
 * @returns {boolean} true when the control should proceed
 */
export function canActOnMedia({ isNative, hasMedia }) {
  // Truthiness, not strict equality: callers pass isNative() straight through, and a
  // truthy non-boolean must still count as native rather than silently disabling controls.
  return Boolean(isNative) || Boolean(hasMedia);
}
