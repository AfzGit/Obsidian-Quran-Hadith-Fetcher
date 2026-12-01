/**
 * Keep the preview's raw Markdown and rendered view at the same relative scroll
 * position when the user toggles between them.
 *
 * The two views have different content heights, so a normalized ratio is used
 * instead of copying pixel offsets. The DOM measurements stay in `PreviewModal`;
 * these deterministic helpers are unit tested without Obsidian.
 */

/** Normalized scroll position in the range 0–1. */
export function scrollRatio(scrollTop: number, scrollHeight: number, clientHeight: number): number {
  const max = scrollHeight - clientHeight;
  if (!Number.isFinite(max) || max <= 0) return 0;
  return Math.min(1, Math.max(0, scrollTop / max));
}

/** Convert a normalized scroll position back into a pixel offset for another view. */
export function scrollTopForRatio(ratio: number, scrollHeight: number, clientHeight: number): number {
  const max = scrollHeight - clientHeight;
  if (!Number.isFinite(max) || max <= 0) return 0;
  return Math.min(1, Math.max(0, ratio)) * max;
}
