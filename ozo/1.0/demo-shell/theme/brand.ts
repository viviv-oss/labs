/**
 * Official Ozo logos (F, "Tucked reels", picked 6 Dec 2026).
 * Copied from product `ozo/src/brand/` — mono white strokes; colour comes from the shell, not the mark.
 */

export const OZO_MARK = {
  /** Rail / header chip — 16 px master. */
  small: new URL('./brand/mark-small.svg', import.meta.url).href,
  /** Display / wordmark area. */
  display: new URL('./brand/mark-display.svg', import.meta.url).href,
  /** Tab icon. */
  favicon: new URL('./brand/favicon.svg', import.meta.url).href,
} as const;

/** Relative paths for static HTML / docs (from demo-shell/). */
export const OZO_MARK_PATHS = {
  small: 'theme/brand/mark-small.svg',
  display: 'theme/brand/mark-display.svg',
  favicon: 'theme/brand/favicon.svg',
} as const;
