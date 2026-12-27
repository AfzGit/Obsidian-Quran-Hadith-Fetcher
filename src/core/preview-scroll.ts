export function scrollRatio(scrollTop: number, scrollHeight: number, clientHeight: number): number {
  if (!Number.isFinite(scrollTop) || !Number.isFinite(scrollHeight) || !Number.isFinite(clientHeight)) return 0;
  const max = scrollHeight - clientHeight;
  if (!Number.isFinite(max) || max <= 0) return 0;
  return Math.min(1, Math.max(0, scrollTop / max));
}
export function scrollTopForRatio(ratio: number, scrollHeight: number, clientHeight: number): number {
  if (!Number.isFinite(ratio) || !Number.isFinite(scrollHeight) || !Number.isFinite(clientHeight)) return 0;
  const max = scrollHeight - clientHeight;
  if (!Number.isFinite(max) || max <= 0) return 0;
  return Math.min(1, Math.max(0, ratio)) * max;
}
export type PreviewScrollDirection = 'previous' | 'next';
export interface PreviewScrollGestureSettings { top: boolean; bottom: boolean; maintainRange?: boolean; }
/** Navigation fields read by preview edge scrolling/swiping. */
export interface PreviewScrollNavigationLike {
  rangeMode?: boolean;
  scrollGestures?: () => PreviewScrollGestureSettings;
  onPrevious?: () => void; onNext?: () => void;
  onShiftPrevious?: () => void; onShiftNext?: () => void;
  onDecrementStart?: () => void; onIncrementEnd?: () => void;
}
export function previewScrollAllowed(navigation: PreviewScrollNavigationLike, direction: PreviewScrollDirection): boolean {
  const enabled = navigation.scrollGestures?.();
  return direction === 'previous' ? enabled?.top === true : enabled?.bottom === true;
}
export function previewScrollAction(navigation: PreviewScrollNavigationLike, direction: PreviewScrollDirection): (() => void) | undefined {
  if (!navigation.rangeMode) return direction === 'previous' ? navigation.onPrevious : navigation.onNext;
  const maintainRange = navigation.scrollGestures?.().maintainRange === true;
  return direction === 'previous'
    ? (maintainRange && navigation.onShiftPrevious ? navigation.onShiftPrevious : navigation.onDecrementStart)
    : (maintainRange && navigation.onShiftNext ? navigation.onShiftNext : navigation.onIncrementEnd);
}
