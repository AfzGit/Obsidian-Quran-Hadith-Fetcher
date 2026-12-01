import assert from 'node:assert/strict';
import test from 'node:test';
import { scrollRatio, scrollTopForRatio } from '../../core/preview-scroll.js';

test('scroll ratios are normalized and clamped',()=>{
  assert.equal(scrollRatio(0,1000,400),0);
  assert.equal(scrollRatio(300,1000,400),0.5);
  assert.equal(scrollRatio(600,1000,400),1);
  assert.equal(scrollRatio(900,1000,400),1);
  assert.equal(scrollRatio(-50,1000,400),0);
  assert.equal(scrollRatio(100,400,400),0);
});

test('a normalized scroll position converts back to a pixel offset',()=>{
  assert.equal(scrollTopForRatio(0,1000,400),0);
  assert.equal(scrollTopForRatio(0.5,1000,400),300);
  assert.equal(scrollTopForRatio(1,1000,400),600);
  assert.equal(scrollTopForRatio(2,1000,400),600);
  assert.equal(scrollTopForRatio(-1,1000,400),0);
  assert.equal(scrollTopForRatio(0.5,400,400),0);
});
