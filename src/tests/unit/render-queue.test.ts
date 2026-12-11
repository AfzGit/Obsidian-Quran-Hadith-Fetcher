import assert from 'node:assert/strict';
import test from 'node:test';
import { CoalescingRenderQueue } from '../../obsidian/render-queue.js';

// Node has no browser window. The queue uses window.setTimeout for Obsidian
// popout compatibility, so point it at the global timer during tests.
if (typeof globalThis.window === 'undefined') {
  (globalThis as unknown as { window: typeof globalThis }).window = globalThis;
}

test('runs the first request immediately and coalesces a burst', async () => {
  let runs=0;
  const queue=new CoalescingRenderQueue(async()=>{runs++;});
  const first=queue.request();
  assert.equal(runs,1);
  const second=queue.request();
  const third=queue.request();
  await Promise.all([first,second,third]);
  assert.equal(runs,2);
});

test('never overlaps renders and resolves after the follow-up render', async () => {
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  let running=0;
  let maxRunning=0;
  let runs=0;
  const queue=new CoalescingRenderQueue(async()=>{
    running++;
    maxRunning=Math.max(maxRunning,running);
    runs++;
    await gate;
    running--;
  });
  const first=queue.request();
  const second=queue.request();
  const third=queue.request();
  assert.equal(runs,1);
  assert.equal(maxRunning,1);
  release();
  await Promise.all([first,second,third]);
  assert.equal(runs,2);
  assert.equal(maxRunning,1);
});

test('a failing render does not stall later requests', async () => {
  let runs=0;
  const errors:unknown[]=[];
  const queue=new CoalescingRenderQueue(async()=>{
    runs++;
    if(runs===1) throw new Error('boom');
  },error=>errors.push(error));
  await queue.request();
  await queue.request();
  assert.equal(runs,2);
  assert.equal(errors.length,1);
  assert.equal((errors[0] as Error).message,'boom');
});

test('throttles follow-up renders and folds the burst into one final render', async () => {
  let runs=0;
  const queue=new CoalescingRenderQueue(async()=>{runs++;},undefined,50);
  await queue.request();
  assert.equal(runs,1);
  const second=queue.request();
  const third=queue.request();
  // Still inside the cooldown, so no second render yet.
  assert.equal(runs,1);
  await Promise.all([second,third]);
  assert.equal(runs,2);
});

test('throttled requests still resolve after the final queued render', async () => {
  let runs=0;
  let completed=0;
  const queue=new CoalescingRenderQueue(async()=>{runs++;await Promise.resolve();completed=runs;},undefined,20);
  const requests=[queue.request()];
  await requests[0];
  for(let index=0;index<4;index++) requests.push(queue.request());
  await Promise.all(requests);
  assert.ok(runs>=2);
  assert.equal(completed,runs);
});
