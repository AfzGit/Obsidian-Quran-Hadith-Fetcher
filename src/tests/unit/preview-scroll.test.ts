import assert from 'node:assert/strict';
import test from 'node:test';
import { scrollRatio, scrollTopForRatio, previewScrollAction, previewScrollAllowed } from '../../core/preview-scroll.js';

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

test('scroll helpers guard NaN and non-finite inputs',()=>{
  assert.equal(scrollRatio(Number.NaN,1000,400),0);
  assert.equal(scrollRatio(100,Number.NaN,400),0);
  assert.equal(scrollRatio(100,1000,Number.NaN),0);
  assert.equal(scrollRatio(Number.POSITIVE_INFINITY,1000,400),0);
  assert.equal(scrollRatio(100,Number.POSITIVE_INFINITY,400),0);
  assert.equal(scrollTopForRatio(Number.NaN,1000,400),0);
  assert.equal(scrollTopForRatio(0.5,Number.NaN,400),0);
  assert.equal(scrollTopForRatio(0.5,1000,Number.NaN),0);
  assert.equal(scrollTopForRatio(Number.POSITIVE_INFINITY,1000,400),0);
  assert.equal(scrollTopForRatio(0.5,Number.POSITIVE_INFINITY,400),0);
});

test('scroll gesture directions require their edge option',()=>{
  const navigation={ scrollGestures:()=>({ top:true, bottom:false }) };
  assert.equal(previewScrollAllowed(navigation,'previous'),true);
  assert.equal(previewScrollAllowed(navigation,'next'),false);
  assert.equal(previewScrollAllowed({ scrollGestures:()=>({ top:false, bottom:true }) },'next'),true);
  assert.equal(previewScrollAllowed({},'previous'),false);
});

test('scroll gestures use shift actions for maintained ranges and edge actions otherwise',()=>{
  const calls:string[]=[];
  const previous=()=>calls.push('previous'), next=()=>calls.push('next');
  const shiftPrevious=()=>calls.push('shift-previous'), shiftNext=()=>calls.push('shift-next');
  const decrementStart=()=>calls.push('decrement-start'), incrementEnd=()=>calls.push('increment-end');
  assert.equal(previewScrollAction({ onPrevious:previous, onNext:next },'previous'),previous);
  assert.equal(previewScrollAction({ onPrevious:previous, onNext:next },'next'),next);
  const rangeNavigation={
    rangeMode:true, onShiftPrevious:shiftPrevious, onShiftNext:shiftNext, onDecrementStart:decrementStart, onIncrementEnd:incrementEnd,
    scrollGestures:()=>({ top:true, bottom:true, maintainRange:false }),
  };
  previewScrollAction(rangeNavigation,'previous')?.();
  previewScrollAction(rangeNavigation,'next')?.();
  rangeNavigation.scrollGestures=()=>({ top:true, bottom:true, maintainRange:true });
  previewScrollAction(rangeNavigation,'previous')?.();
  previewScrollAction(rangeNavigation,'next')?.();
  assert.deepEqual(calls,['decrement-start','increment-end','shift-previous','shift-next']);
});
