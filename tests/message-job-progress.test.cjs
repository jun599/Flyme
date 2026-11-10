'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {MessageJobProgress}=require('../src/message-job-progress.cjs');

function harness(){
  let snapshot={version:1,jobs:[{id:'a',status:'waiting',members:[{uid:'public-a',status:'waiting'}]},{id:'b',status:'paused',members:[]}],runtime:{halted:false,activeAccountIds:[]}},reads=0,sequence=0;
  const sent=[],timers=new Map(),progress=new MessageJobProgress({getSnapshot:()=>{reads++;return snapshot;},send:value=>sent.push(structuredClone(value)),setTimer:callback=>{timers.set(++sequence,callback);return sequence;},clearTimer:id=>timers.delete(id)});
  const change=fn=>{snapshot=structuredClone(snapshot);fn(snapshot);progress.publish();};
  const flush=()=>{for(const [id,callback]of [...timers]){timers.delete(id);callback();}};
  return {progress,sent,timers,change,flush,get reads(){return reads;},get snapshot(){return snapshot;}};
}

test('关闭工具的任务变化不读取/序列化快照、不安排计时器，后台状态仍可读取',()=>{
  const h=harness();h.snapshot.jobs[0].toJSON=()=>{throw Error('closed progress serialized task');};
  for(let index=0;index<100;index++)h.progress.publish();
  assert.equal(h.reads,0);assert.equal(h.timers.size,0);assert.deepEqual(h.sent,[]);assert.equal(h.progress.read().revision,100);assert.equal(h.reads,1);
});

test('订阅先返回完整快照，突发变化合并为变更任务/删除ID/最新runtime',()=>{
  const h=harness(),first=h.progress.subscribe('public-first');assert.equal(first.jobs.length,2);assert.equal(first.subscriptionId,'public-first');assert.equal(first.revision,0);
  h.change(value=>{value.jobs[0].members[0].status='sending';});
  h.change(value=>{value.jobs[0].members[0].status='complete';});
  h.change(value=>{value.jobs=value.jobs.filter(job=>job.id!=='b');value.runtime.activeAccountIds=['public-account'];});
  assert.equal(h.timers.size,1);assert.equal(h.sent.length,0);assert.equal(h.reads,1);
  h.flush();assert.equal(h.reads,2);assert.deepEqual(h.sent,[{subscriptionId:'public-first',revision:3,jobs:[h.snapshot.jobs[0]],removed:['b'],runtime:h.snapshot.runtime}]);
  h.progress.publish();h.flush();assert.equal(h.sent.length,1,'no state difference needs no event');
  h.change(value=>{value.runtime.halted=true;});h.flush();assert.deepEqual(h.sent.at(-1).jobs,[]);assert.deepEqual(h.sent.at(-1).removed,[]);assert.equal(h.sent.at(-1).runtime.halted,true);
});

test('待合并进度在读取时已经具有最新revision，后续delta不会倒退完整快照',()=>{
  const h=harness();h.progress.subscribe('public-read');h.change(value=>{value.jobs[0].status='blocked';});
  const read=h.progress.read();assert.equal(read.revision,1);assert.equal(read.jobs[0].status,'blocked');assert.equal(h.sent.length,1);assert.equal(h.timers.size,0);
  h.flush();assert.equal(h.sent[0].revision,read.revision);
  h.change(value=>{value.jobs[0].status='paused';});h.flush();assert.ok(h.sent.at(-1).revision>read.revision);
});

test('完整读取过的短命任务被删除仍发布removed，读取过的瞬态恢复原值仍发布最新值',()=>{
  const h=harness();h.progress.subscribe('public-read-baseline');
  h.change(value=>{value.jobs.unshift({id:'short-lived',status:'paused',members:[]});});
  assert.ok(h.progress.read().jobs.some(job=>job.id==='short-lived'));
  h.change(value=>{value.jobs=value.jobs.filter(job=>job.id!=='short-lived');});h.flush();
  assert.deepEqual(h.sent.at(-1).removed,['short-lived']);
  h.change(value=>{value.jobs[0].status='blocked';});assert.equal(h.progress.read().jobs[0].status,'blocked');
  h.change(value=>{value.jobs[0].status='waiting';});h.flush();assert.equal(h.sent.at(-1).jobs[0].status,'waiting');
});

test('关闭精确取消计时器；旧工具退订不会取消后打开的订阅',()=>{
  const h=harness();h.progress.subscribe('public-old');h.progress.publish();assert.equal(h.timers.size,1);
  const next=h.progress.subscribe('public-new');assert.equal(next.revision,1);assert.equal(h.timers.size,0);
  assert.deepEqual(h.progress.unsubscribe('public-old'),{unsubscribed:false});h.change(value=>{value.jobs[0].status='blocked';});h.flush();assert.equal(h.sent[0].subscriptionId,'public-new');
  h.progress.publish();assert.equal(h.timers.size,1);assert.deepEqual(h.progress.unsubscribe('public-new'),{unsubscribed:true});assert.equal(h.timers.size,0);
  const reads=h.reads;h.progress.publish();h.flush();assert.equal(h.reads,reads);assert.equal(h.sent.length,1);
  h.progress.subscribe('public-reopen');h.progress.publish();h.progress.close();assert.equal(h.timers.size,0);assert.equal(h.progress.subscriptionId,null);
});

test('订阅边界拒绝无效token且不取消已有订阅，空闲close可重复',()=>{
  const h=harness();h.progress.close();h.progress.subscribe('public-valid');
  for(const id of [undefined,null,1,{},'', 'public invalid', 'a'.repeat(101)]){assert.throws(()=>h.progress.subscribe(id),/订阅无效/);assert.throws(()=>h.progress.unsubscribe(id),/订阅无效/);}
  assert.equal(h.progress.subscriptionId,'public-valid');h.progress.close();h.progress.close();assert.equal(h.progress.subscriptionId,null);
});
