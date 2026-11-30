'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {GoogleCooldown}=require('../src/google-cooldown.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const limited=retryAfter=>Object.assign(new Error('HTTP 429'),{status:429,retryAfter});
function setup(t){
  t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.UTC(2026,10,30)});
  const changes=[];
  const gate=new GoogleCooldown({now:Date.now,onChange:active=>changes.push(active)});
  t.after(()=>gate.close());
  return {gate,changes,advance:async ms=>{t.mock.timers.tick(ms);await tick();}};
}
test('parallel refusals extend one shared deadline; a stale success cannot release the circuit and the probe must finish first',async t=>{
  const {gate,changes,advance}=setup(t),calls=[];
  const slow=Promise.withResolvers(),later=Promise.withResolvers(),probe=Promise.withResolvers();
  const stale=gate.run(()=>slow.promise);
  let count=0;
  const a=gate.run(()=>++count===1 ? later.promise : 'A');
  const b=gate.run(isProbe=>{calls.push(['B',isProbe]);if(calls.length===1)throw limited('2');return 'B';});
  await tick();
  const c=gate.run(isProbe=>{calls.push(['C',isProbe]);return probe.promise;},{priority:()=>0});
  await advance(1000);later.reject(limited(new Date(Date.now()+4000).toUTCString()));
  slow.resolve('old');await stale;await tick();
  await advance(3999);assert.equal(calls.length,1);assert.equal(count,1);
  await advance(1);assert.deepEqual(calls,[['B',false],['C',true]]);
  await advance(25000);assert.equal(count,1);assert.equal(calls.length,2);
  probe.resolve('C');assert.deepEqual(await Promise.all([a,b,c]),['A','B','C']);assert.deepEqual(changes,[true,false]);
});
test('without Retry-After, consecutive rejected probes back off; cancellations remove waiting work and close releases waiters',async t=>{
  const {gate,advance}=setup(t);
  let attempts=0;
  const original=gate.run(()=>{attempts++;throw limited(null);});
  const ended=assert.rejects(original,/429/);
  await tick();
  const cancelled=new AbortController();
  const waiter=gate.run(()=>assert.fail('cancelled waiter reached provider'),{signal:cancelled.signal});
  cancelled.abort();await assert.rejects(waiter,{name:'AbortError'});
  await advance(14999);assert.equal(attempts,1);await advance(1);assert.equal(attempts,2);
  await advance(29999);assert.equal(attempts,2);await advance(1);await ended;assert.equal(attempts,3);
  const waiting=gate.run(()=>assert.fail('closed gate called provider'));gate.close();await assert.rejects(waiting,/退出/);
});
test('unsuccessful probe response leaves the next request in cooldown',async t=>{
  const {gate,advance}=setup(t);let calls=0;
  const a=gate.run(probe=>{calls++;if(!probe)throw limited('1');throw Error('invalid JSON');});
  const failed=assert.rejects(a,/invalid JSON/);await tick();const b=gate.run(probe=>{assert.ok(probe);calls++;return 'valid';});
  await advance(1000);await failed;assert.equal(calls,2);await advance(29999);assert.equal(calls,2);await advance(1);assert.equal(await b,'valid');
});

test('Signal wait notices cover the parked request only and stop before a probe or on cancellation',async t=>{
  const {gate,advance}=setup(t);
  const events=[];
  const observer=name=>()=>{events.push(name+' waiting');return ()=>events.push(name+' done');};
  await gate.run(()=>true,{onWait:observer('healthy')});
  assert.deepEqual(events,[]);
  let attempts=0;
  const first=gate.run(()=>{
    if(++attempts===1)throw limited('70');
    events.push('probe');
    return '译文';
  },{onWait:observer('first')});
  await tick();
  const controller=new AbortController();
  const second=gate.run(()=>assert.fail('cancelled waiter reached Google'),{signal:controller.signal,onWait:observer('second')});
  controller.abort();
  await assert.rejects(second,{name:'AbortError'});
  await advance(61000);
  assert.deepEqual(events,['first waiting','second waiting','second done']);
  await advance(9000);
  assert.equal(await first,'译文');
  assert.deepEqual(events.slice(-2),['first done','probe']);
});
