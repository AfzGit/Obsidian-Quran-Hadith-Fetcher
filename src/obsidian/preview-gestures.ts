import { previewScrollAction, previewScrollAllowed, type PreviewScrollDirection, type PreviewScrollNavigationLike } from '../core/preview-scroll';
type PreviewScrollable = HTMLTextAreaElement | HTMLElement;
interface PreviewTouchGesture {
  identifier: number; startX: number; startY: number; lastY: number;
  startAtTop: boolean; startAtBottom: boolean;
  armed: PreviewScrollDirection | null; armY: number; ready: PreviewScrollDirection | null; horizontal: boolean;
}
const PREVIEW_WHEEL_BURST_MS = 220;
function previewScrollAtBottom(element: PreviewScrollable): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= 4;
}
export interface PreviewGestureControllerOptions {
  navigation: () => PreviewScrollNavigationLike;
  /** Called before a gesture navigation action so the host can jump to top/bottom. */
  onNavigate?: (direction: PreviewScrollDirection) => void;
}
/**
 * Edge wheel/touch gestures shared by the preview modal and the All-in-one view.
 * A wheel burst only fetches when it begins at the edge, and swipe actions run
 * only when the finger is released.
 */
export class PreviewGestureController {
  private elements: PreviewScrollable[] = [];
  private wheelBurstTimer: number | null = null;
  private wheelBurstActive = false;
  private wheelBurstAllowed: PreviewScrollDirection | null = null;
  private wheelBurstDirection: PreviewScrollDirection | null = null;
  private touchGesture: PreviewTouchGesture | null = null;
  constructor(private readonly options: PreviewGestureControllerOptions) {}
  attach(textarea: HTMLTextAreaElement, renderedEl: HTMLElement): void {
    this.detach();
    this.elements = [textarea, renderedEl];
    for (const element of this.elements) {
      element.addEventListener('wheel', this.handleWheel as EventListener, { passive: false });
      element.addEventListener('touchstart', this.handleTouchStart as EventListener, { passive: true });
      element.addEventListener('touchmove', this.handleTouchMove as EventListener, { passive: false });
      element.addEventListener('touchend', this.handleTouchEnd as EventListener, { passive: true });
      element.addEventListener('touchcancel', this.handleTouchEnd as EventListener, { passive: true });
    }
  }
  detach(): void {
    this.endWheelBurst();
    this.touchGesture = null;
    for (const element of this.elements) {
      element.removeEventListener('wheel', this.handleWheel as EventListener);
      element.removeEventListener('touchstart', this.handleTouchStart as EventListener);
      element.removeEventListener('touchmove', this.handleTouchMove as EventListener);
      element.removeEventListener('touchend', this.handleTouchEnd as EventListener);
      element.removeEventListener('touchcancel', this.handleTouchEnd as EventListener);
    }
    this.elements = [];
  }
  private previewScrollable(target: EventTarget | null): PreviewScrollable | null {
    if (!target) return null;
    return this.elements.find(element => element === target) ?? null;
  }
  private runScrollNavigation(direction: PreviewScrollDirection): void {
    const navigation = this.options.navigation();
    if (!previewScrollAllowed(navigation, direction)) return;
    const action = previewScrollAction(navigation, direction);
    if (!action) return;
    this.options.onNavigate?.(direction);
    action();
  }
  private endWheelBurst(): void {
    if (this.wheelBurstTimer !== null) {
      window.clearTimeout(this.wheelBurstTimer);
      this.wheelBurstTimer = null;
    }
    this.wheelBurstActive = false;
    this.wheelBurstAllowed = null;
    this.wheelBurstDirection = null;
  }
  private scheduleWheelBurstEnd(): void {
    if (this.wheelBurstTimer !== null) window.clearTimeout(this.wheelBurstTimer);
    this.wheelBurstTimer = window.setTimeout(() => {
      this.wheelBurstTimer = null;
      this.wheelBurstActive = false;
      this.wheelBurstAllowed = null;
      this.wheelBurstDirection = null;
    }, PREVIEW_WHEEL_BURST_MS);
  }
  private readonly handleWheel = (event: WheelEvent): void => {
    const target = this.previewScrollable(event.currentTarget);
    if (!target || event.deltaY === 0) return;
    const direction: PreviewScrollDirection = event.deltaY < 0 ? 'previous' : 'next';
    const atEdge = direction === 'previous' ? target.scrollTop <= 1 : previewScrollAtBottom(target);
    const navigation = this.options.navigation();
    const action = previewScrollAllowed(navigation, direction) && Boolean(previewScrollAction(navigation, direction));
    if (!this.wheelBurstActive) {
      this.wheelBurstActive = true;
      this.wheelBurstDirection = direction;
      // Only a wheel burst that begins at the edge may fetch. A burst that starts
      // before the edge and continues into it must pause first so reaching 100%
      // during ordinary scrolling cannot immediately fetch the next item.
      this.wheelBurstAllowed = atEdge && action ? direction : null;
    } else if (this.wheelBurstDirection !== direction) {
      // Reversing direction is a fresh gesture, not a continuation of the burst
      // that already consumed its single fetch.
      this.wheelBurstDirection = direction;
      this.wheelBurstAllowed = atEdge && action ? direction : null;
    }
    this.scheduleWheelBurstEnd();
    if (!atEdge || !action) return;
    event.preventDefault();
    if (this.wheelBurstAllowed === direction) {
      // One wheel burst may fire at most one fetch. Consume the allowance before
      // navigating so the remaining events in the same burst are ignored.
      this.wheelBurstAllowed = null;
      this.runScrollNavigation(direction);
    }
  };
  private readonly handleTouchStart = (event: TouchEvent): void => {
    const enabled = this.options.navigation().scrollGestures?.();
    if ((!enabled?.top && !enabled?.bottom) || event.touches.length !== 1) {
      this.touchGesture = null;
      return;
    }
    const touch = event.touches[0]!, target = this.previewScrollable(event.currentTarget);
    if (!target) {
      this.touchGesture = null;
      return;
    }
    this.touchGesture = {
      identifier: touch.identifier, startX: touch.clientX, startY: touch.clientY, lastY: touch.clientY,
      startAtTop: target.scrollTop <= 1, startAtBottom: previewScrollAtBottom(target),
      armed: null, armY: touch.clientY, ready: null, horizontal: false,
    };
  };
  private readonly handleTouchMove = (event: TouchEvent): void => {
    const gesture = this.touchGesture;
    if (!gesture) return;
    const touch = Array.from(event.touches).find(item => item.identifier === gesture.identifier);
    if (!touch) return;
    const target = this.previewScrollable(event.currentTarget);
    if (!target) return;
    const dx = touch.clientX - gesture.startX, dy = touch.clientY - gesture.startY;
    if (!gesture.horizontal && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
      gesture.horizontal = true;
      gesture.armed = null;
      gesture.ready = null;
      return;
    }
    if (gesture.horizontal) return;
    const atTop = target.scrollTop <= 1, atBottom = previewScrollAtBottom(target);
    if (!atTop) gesture.startAtTop = false;
    if (!atBottom) gesture.startAtBottom = false;
    const step = touch.clientY - gesture.lastY;
    gesture.lastY = touch.clientY;
    const direction: PreviewScrollDirection | null = step > 0 ? 'previous' : step < 0 ? 'next' : null;
    let armed: PreviewScrollDirection | null = null;
    const navigation = this.options.navigation();
    if (direction === 'previous' && atTop && gesture.startAtTop && previewScrollAllowed(navigation, 'previous') && previewScrollAction(navigation, 'previous')) armed = 'previous';
    else if (direction === 'next' && atBottom && gesture.startAtBottom && previewScrollAllowed(navigation, 'next') && previewScrollAction(navigation, 'next')) armed = 'next';
    if (!armed) {
      if (gesture.armed && (direction !== gesture.armed || (gesture.armed === 'previous' ? !atTop : !atBottom))) {
        gesture.armed = null;
        gesture.ready = null;
      }
      return;
    }
    if (gesture.armed !== armed) {
      gesture.armed = armed;
      gesture.armY = (armed === 'previous' ? gesture.startAtTop : gesture.startAtBottom) ? gesture.startY : touch.clientY;
      gesture.ready = null;
    }
    const distance = armed === 'previous' ? touch.clientY - gesture.armY : gesture.armY - touch.clientY;
    if (distance <= 0) {
      gesture.armY = touch.clientY;
      gesture.ready = null;
      return;
    }
    if (event.cancelable) event.preventDefault();
    gesture.ready = distance >= 48 ? armed : null;
  };
  private readonly handleTouchEnd = (event: TouchEvent): void => {
    const gesture = this.touchGesture;
    if (!gesture) return;
    const ended = event.type === 'touchend' && Array.from(event.changedTouches).some(touch => touch.identifier === gesture.identifier);
    if (event.type === 'touchcancel' || ended || !Array.from(event.touches).some(touch => touch.identifier === gesture.identifier)) {
      this.touchGesture = null;
      if (ended && gesture.ready) this.runScrollNavigation(gesture.ready);
    }
  };
}
