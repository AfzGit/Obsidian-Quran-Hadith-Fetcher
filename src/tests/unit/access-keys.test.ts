import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACCESS_KEY_RESERVED,
  accessKeyLetter,
  isAccessKeyModifier,
  selectAccessKey,
  type AccessKeyEvent,
} from '../../core/access-keys.js';

const event = (overrides: Partial<AccessKeyEvent> = {}): AccessKeyEvent => ({
  key: 'b',
  code: 'KeyB',
  ctrlKey: false,
  altKey: true,
  metaKey: false,
  shiftKey: false,
  ...overrides,
});

test('a bare Alt press reveals access keys and other modifiers do not',()=>{
  assert.equal(isAccessKeyModifier(event({ key: 'Alt', altKey: true })), true);
  assert.equal(isAccessKeyModifier(event({ key: 'Alt', ctrlKey: true })), false);
  assert.equal(isAccessKeyModifier(event({ key: 'Alt', shiftKey: true })), false);
  assert.equal(isAccessKeyModifier(event({ key: 'b' })), false);
});

test('Alt+letter picks the letter and rejects AltGr, Shift, and Command combinations',()=>{
  assert.equal(accessKeyLetter(event()), 'b');
  assert.equal(accessKeyLetter(event({ key: '∆', code: 'KeyB' })), 'b');
  assert.equal(accessKeyLetter(event({ ctrlKey: true })), undefined);
  assert.equal(accessKeyLetter(event({ shiftKey: true })), undefined);
  assert.equal(accessKeyLetter(event({ metaKey: true })), undefined);
  assert.equal(accessKeyLetter(event({ altKey: false })), undefined);
  assert.equal(accessKeyLetter(event({ isComposing: true })), undefined);
  assert.equal(accessKeyLetter(event({ key: '1', code: 'Digit1' })), undefined);
});

test('Alt+J and Alt+K stay reserved for list navigation',()=>{
  assert.equal(accessKeyLetter(event({ key: 'j', code: 'KeyJ' })), undefined);
  assert.equal(accessKeyLetter(event({ key: 'k', code: 'KeyK' })), undefined);
  assert.equal(ACCESS_KEY_RESERVED.has('j'), true);
  assert.equal(ACCESS_KEY_RESERVED.has('k'), true);
});

test('access-key letters start from the label and skip used or reserved letters',()=>{
  assert.equal(selectAccessKey('Back', new Set()), 'b');
  assert.equal(selectAccessKey('Back', new Set(['b'])), 'a');
  assert.equal(selectAccessKey('Cancel', new Set(['c', 'a'])), 'n');
  assert.equal(selectAccessKey('Jami', new Set()), 'a');
  assert.equal(selectAccessKey('J K', new Set()), undefined);
});
