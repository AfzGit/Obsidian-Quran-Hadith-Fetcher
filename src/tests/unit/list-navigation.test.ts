import assert from 'node:assert/strict';
import test from 'node:test';
import { listNavigationDirection, type ListNavigationInput } from '../../core/list-navigation.js';

const key = (overrides: Partial<ListNavigationInput> = {}): ListNavigationInput => ({
  key: 'j',
  code: 'KeyJ',
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  shiftKey: false,
  ...overrides,
});

test('Ctrl+J/K and Alt+J/K map to down and up',()=>{
  assert.equal(listNavigationDirection(key({ ctrlKey: true })), 'down');
  assert.equal(listNavigationDirection(key({ altKey: true })), 'down');
  assert.equal(listNavigationDirection(key({ ctrlKey: true, key: 'k', code: 'KeyK' })), 'up');
  assert.equal(listNavigationDirection(key({ altKey: true, key: 'k', code: 'KeyK' })), 'up');
  assert.equal(listNavigationDirection(key({ ctrlKey: true, altKey: true })), 'down');
});

test('list navigation ignores unrelated or unsafe shortcut combinations',()=>{
  assert.equal(listNavigationDirection(key()), undefined);
  assert.equal(listNavigationDirection(key({ ctrlKey: true, metaKey: true })), undefined);
  assert.equal(listNavigationDirection(key({ ctrlKey: true, shiftKey: true })), undefined);
  assert.equal(listNavigationDirection(key({ ctrlKey: true, isComposing: true })), undefined);
  assert.equal(listNavigationDirection(key({ ctrlKey: true, key: 'x', code: 'KeyX' })), undefined);
});

test('list navigation uses physical J/K keys when Alt composes a character',()=>{
  assert.equal(listNavigationDirection(key({ altKey: true, key: '∆' })), 'down');
  assert.equal(listNavigationDirection(key({ altKey: true, key: '˚', code: 'KeyK' })), 'up');
});
