'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {NativeSubmitGuard}=require('../src/native-submit-guard.cjs');
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}

test('timeout/abort只停止等待；真实Promise未settle时同目标排队，另一目标独立执行',async()=>{
  const guard=new NativeSubmitGuard(),view={},native=deferred(),next=deferred();let calls=0;
  const tracked=guard.run('account-a','group-a',view,()=>{calls++;return native.promise;});assert.equal(tracked,native.promise);
  const timeout=deferred(),aborted=deferred(),waiting=Promise.race([tracked,timeout.promise,aborted.promise]);timeout.resolve({uncertain:true});assert.deepEqual(await waiting,{uncertain:true});
  const queued=guard.run('account-a','group-a',view,()=>{calls++;return next.promise;});
  assert.equal(guard.pending('account-a'),true);assert.equal(guard.pending('account-a','group-a'),true);assert.equal(calls,1);
  assert.equal(await guard.run('account-a','group-b',view,()=>Promise.resolve('independent')),'independent');assert.equal(guard.pending('account-a','group-b'),false);
  aborted.resolve({aborted:true});await Promise.resolve();assert.equal(calls,1);
  native.resolve({submitted:true,proof:'native-result'});assert.deepEqual(await tracked,{submitted:true,proof:'native-result'});assert.equal(calls,2);assert.equal(guard.pending('account-a'),true);
  next.resolve('next-result');assert.equal(await queued,'next-result');assert.equal(guard.pending('account-a'),false);
});

test('相同目标FIFO且reject不阻塞后继；不同账号互不干扰',async()=>{
  const guard=new NativeSubmitGuard(),first=deferred(),other=deferred(),second=deferred(),calls=[],error=new Error('native failure');
  const a=guard.run('account-a','group',{},()=>{calls.push(1);return first.promise;}),b=guard.run('account-b','group',{},()=>other.promise);
  const queued=guard.run('account-a','group',{},()=>{calls.push(2);return second.promise;}),last=guard.run('account-a','group',{},()=>{calls.push(3);return 'third';});
  assert.deepEqual(calls,[1]);first.reject(error);await assert.rejects(a,value=>value===error);assert.deepEqual(calls,[1,2]);assert.equal(guard.pending('account-b'),true);
  second.resolve(false);assert.equal(await queued,false);assert.equal(await last,'third');assert.deepEqual(calls,[1,2,3]);assert.equal(guard.pending('account-a'),false);
  other.resolve('other');assert.equal(await b,'other');assert.equal(guard.pending('account-b'),false);
});

test('确切view销毁释放全部目标并拒绝其排队项；旧结果不得清新view',async()=>{
  for(const rejectOld of [false,true]){
    const guard=new NativeSubmitGuard(),oldView={},newView={},old=deferred(),oldOther=deferred(),next=deferred();let skipped=0;
    const oldPromise=guard.run('account-a','group-a',oldView,()=>old.promise),otherPromise=guard.run('account-a','group-b',oldView,()=>oldOther.promise);
    const discarded=guard.run('account-a','group-a',oldView,()=>{skipped++;}),discardedCheck=assert.rejects(discarded,error=>error.code==='NATIVE_SUBMIT_VIEW_DESTROYED');
    const nextPromise=guard.run('account-a','group-a',newView,()=>next.promise);
    assert.equal(guard.releaseView('account-a',{}),false);assert.equal(guard.releaseView('account-a',oldView),true);await discardedCheck;
    assert.equal(skipped,0);assert.equal(guard.pending('account-a','group-b'),false);assert.equal(guard.pending('account-a','group-a'),true);
    if(rejectOld){old.reject(new Error('old-view-rejection'));await assert.rejects(oldPromise,/old-view-rejection/);}else{old.resolve('old-view-result');await oldPromise;}
    oldOther.resolve();await otherPromise;assert.equal(guard.pending('account-a'),true);assert.equal(guard.releaseView('account-a',oldView),false);
    next.resolve('new-view-result');assert.equal(await nextPromise,'new-view-result');assert.equal(guard.pending('account-a'),false);
  }
});

test('同步callee抛错不留死锁；排队callee抛错仍启动后继',async()=>{
  const guard=new NativeSubmitGuard(),view={},failure=new Error('synchronous-native-failure');
  assert.throws(()=>guard.run('a','target',view,()=>{assert.equal(guard.pending('a','target'),true);throw failure;}),error=>error===failure);assert.equal(guard.pending('a'),false);
  const gate=deferred(),first=guard.run('a','target',view,()=>gate.promise);
  const queued=guard.run('a','target',view,()=>{throw failure;}),rejected=assert.rejects(queued,error=>error===failure),next=guard.run('a','target',view,()=>42);
  gate.resolve();await first;await rejected;assert.equal(await next,42);assert.equal(guard.pending('a'),false);
});

test('同步重入先占原turn，排队callee仅在原调用完成后执行',async()=>{
  const guard=new NativeSubmitGuard(),view={},calls=[];let nested;
  const first=guard.run('a','target',view,()=>{calls.push('first');nested=guard.run('a','target',view,()=>{calls.push('second');return 2;});assert.deepEqual(calls,['first']);return 1;});
  assert.equal(await first,1);assert.equal(await nested,2);assert.deepEqual(calls,['first','second']);assert.equal(guard.pending('a'),false);
});

test('校验不启动callee；同一view显式释放再入队也不受旧finally影响',async()=>{
  const guard=new NativeSubmitGuard(),view={};let calls=0;
  for(const args of [['','target',view,()=>calls++],['a','',view,()=>calls++],['a','target',null,()=>calls++],['a','target',view,null]])assert.throws(()=>guard.run(...args),TypeError);assert.equal(calls,0);
  assert.equal(guard.releaseView('missing',view),false);assert.equal(guard.releaseView('missing'),false);
  const old=deferred(),next=deferred(),oldPromise=guard.run('a','target',view,()=>old.promise);guard.releaseView('a',view);const nextPromise=guard.run('a','target',view,()=>next.promise);
  old.resolve();await oldPromise;assert.equal(guard.pending('a'),true);next.resolve();await nextPromise;assert.equal(guard.pending('a'),false);
});
