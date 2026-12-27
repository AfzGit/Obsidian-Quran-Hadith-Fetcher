import assert from 'node:assert/strict';
import test from 'node:test';
import type { PreviewScrollNavigationLike } from '../../core/preview-scroll.js';
import { PreviewGestureController } from '../../obsidian/preview-gestures.js';

// The gesture controller uses window timers; point them at Node's global timers.
if (typeof globalThis.window === 'undefined') {
  (globalThis as unknown as { window: typeof globalThis }).window = globalThis;
}

interface FakeWheelEvent {
  deltaY: number;
  currentTarget: FakeElement;
  preventDefault: () => void;
}

class FakeElement {
  scrollTop = 0;
  scrollHeight = 100;
  clientHeight = 50;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();
  addEventListener(type: string, listener: (event: unknown) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  dispatchWheel(deltaY: number): boolean {
    let prevented = false;
    const event: FakeWheelEvent = {
      deltaY,
      currentTarget: this,
      preventDefault: () => { prevented = true; },
    };
    for (const listener of [...(this.listeners.get('wheel') ?? [])]) listener(event);
    return prevented;
  }
}

function setup() {
  const actions: string[] = [];
  const scroll = new FakeElement();
  const rendered = new FakeElement();
  const navigation: PreviewScrollNavigationLike = {
    scrollGestures: () => ({ top: true, bottom: true }),
    onNext: () => actions.push('next'),
    onPrevious: () => actions.push('previous'),
  };
  const controller = new PreviewGestureController({ navigation: () => navigation });
  controller.attach(scroll as unknown as HTMLTextAreaElement, rendered as unknown as HTMLElement);
  return { actions, scroll, rendered, controller };
}

test('wheel events in one burst at the bottom keep navigating', () => {
  const { actions, scroll, controller } = setup();
  scroll.scrollTop = 50;
  for (let index = 0; index < 5; index++) {
    assert.equal(scroll.dispatchWheel(20), true);
  }
  assert.deepEqual(actions, ['next', 'next', 'next', 'next', 'next']);
  controller.detach();
});

test('a wheel burst that starts before the bottom cannot fetch after reaching the edge', () => {
  const { actions, scroll, controller } = setup();
  scroll.scrollTop = 0;
  assert.equal(scroll.dispatchWheel(20), false);
  scroll.scrollTop = 50;
  assert.equal(scroll.dispatchWheel(20), true);
  assert.deepEqual(actions, []);
  controller.detach();
});

test('reversing wheel direction during the same burst does not immediately fetch in the new direction', () => {
  const { actions, scroll, controller } = setup();
  scroll.scrollTop = 50;
  scroll.dispatchWheel(20);
  scroll.dispatchWheel(20);
  assert.deepEqual(actions, ['next', 'next']);
  scroll.scrollTop = 0;
  scroll.dispatchWheel(-20);
  scroll.dispatchWheel(-20);
  assert.deepEqual(actions, ['next', 'next']);
  controller.detach();
});

test('detaching the gesture controller cancels the wheel burst timer', () => {
  const { actions, scroll, controller } = setup();
  scroll.scrollTop = 50;
  scroll.dispatchWheel(20);
  controller.detach();
  scroll.dispatchWheel(20);
  assert.deepEqual(actions, ['next']);
});
