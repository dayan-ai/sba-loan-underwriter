/*
 * Shared surface and heading styles for every panel (login form, upload,
 * status, result, review, trial, error).
 *
 * The card is a dark translucent "glass" over the animated background. Its
 * fill is 70% slate-950 rather than a faint white wash so that text contrast
 * does not depend on what the WebGL scene happens to render behind it:
 * slate-400 body text stays above WCAG AA 4.5:1 even over a lit part of the
 * scene (see the contrast notes in the hardening change).
 */
export const GLASS_CARD =
  "rounded-2xl border border-white/10 bg-slate-950/70 p-6 shadow-2xl shadow-black/50 backdrop-blur-md sm:p-8";

/** View headings receive focus programmatically (tabIndex={-1}); they are not controls, so no focus ring. */
export const VIEW_HEADING = "mb-4 text-lg font-semibold text-slate-50 focus:outline-none";

/** Visible keyboard focus for custom controls, offset against the dark background. */
export const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950";
