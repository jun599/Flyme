'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {performance}=require('node:perf_hooks');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
function harness(){
  const activity=[],scope={mediaTransferTurns:new Map(),performance,messageJobs:{active:new Map()},quitting:false,messageJobMetrics:{setActive:value=>activity.push(value)}};
  const first=source.indexOf('function scheduleTaskMedia('),last=source.indexOf('function taskMediaCacheCommand(',first);assert.ok(first>0&&last>first);vm.runInNewContext(source.slice(first,last),scope);return Object.assign(scope,{activity});
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('不同账号独立进入原生，不新增跨账号数量或总字节限制',async()=>{
  const h=harness(),entered=[],release=[];
  const tasks=Array.from({length:5},(_,index)=>h.scheduleTaskMedia('public-account-'+index,null,()=>{entered.push(index);return new Promise(resolve=>release.push(resolve));}));
  await flush();assert.deepEqual(entered,[0,1,2,3,4]);assert.equal(h.mediaTransferTurns.size,5);
  release.forEach((resolve,index)=>resolve(index));assert.deepEqual(await Promise.all(tasks),[0,1,2,3,4]);assert.equal(h.mediaTransferTurns.size,0);assert.equal(h.activity.at(-1),false);
});
test('同账号串行，排队取消不进入原生；不同账号不等待它',async()=>{
  const h=harness(),calls=[],timings=[];let release;
  const first=h.scheduleTaskMedia('a',null,()=>{calls.push('first');return new Promise(resolve=>release=resolve);},value=>timings.push(value));await flush();
  const cancelled=new AbortController(),second=h.scheduleTaskMedia('a',cancelled.signal,()=>{calls.push('second');return 'unexpected';}),third=h.scheduleTaskMedia('a',null,()=>{calls.push('third');return 'third-result';});
  cancelled.abort();const independent=h.scheduleTaskMedia('b',null,()=>{calls.push('independent');return true;});assert.equal(await independent,true);await flush();assert.deepEqual(calls,['first','independent']);
  release('first-result');assert.equal(await first,'first-result');assert.equal((await second).code,'cancelled-before-submit');assert.equal(await third,'third-result');assert.deepEqual(calls,['first','independent','third']);assert.equal(h.mediaTransferTurns.size,0);
  assert.equal(timings.length,1);assert.equal(timings[0].phase,'media-queue');assert.ok(timings[0].durationMs>=0);assert.deepEqual(Object.keys(timings[0]).sort(),['durationMs','phase']);
});
test('已进原生的取消不提前释放同账号；原生失败后后项才执行',async()=>{
  const h=harness(),controller=new AbortController(),calls=[];let reject;
  const first=h.scheduleTaskMedia('a',controller.signal,()=>{calls.push('pending-native');return new Promise((_,no)=>reject=no);}),caught=assert.rejects(first,/public-native-error/);await flush();
  controller.abort();const second=h.scheduleTaskMedia('a',null,()=>{calls.push('next');return true;});await flush();assert.deepEqual(calls,['pending-native']);assert.equal(h.activity.at(-1),true);
  assert.equal(await h.scheduleTaskMedia('b',null,()=> 'other-account'),'other-account');assert.deepEqual(calls,['pending-native']);assert.equal(h.activity.at(-1),true);
  reject(Error('public-native-error'));await caught;assert.equal(await second,true);assert.deepEqual(calls,['pending-native','next']);assert.equal(h.activity.at(-1),false);
});
test('同步失败释放队列，实际Promise结算后仍有调度工作则继续采样',async()=>{
  const h=harness();await assert.rejects(h.scheduleTaskMedia('a',null,()=>{throw Error('public-sync-failure');}),/public-sync-failure/);assert.equal(h.mediaTransferTurns.size,0);
  let settle;const work=h.scheduleTaskMedia('a',null,()=>new Promise(resolve=>settle=resolve));await flush();
  h.messageJobs.active.set('a',{});settle(true);assert.equal(await work,true);assert.equal(h.activity.at(-1),true);h.messageJobs.active.clear();
});
