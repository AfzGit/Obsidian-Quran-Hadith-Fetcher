import assert from 'node:assert/strict';
import test from 'node:test';
import { CoalescingRenderQueue } from '../../obsidian/render-queue.js';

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
