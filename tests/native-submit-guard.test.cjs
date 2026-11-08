'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {NativeSubmitGuard}=require('../src/native-submit-guard.cjs');
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}

test('timeout/abort race只停止等待，真实原生Promise未settle时同账号仍被锁定',async()=>{
  const guard=new NativeSubmitGuard(),view={},native=deferred();let calls=0;
  const tracked=guard.run('account-a',view,()=>{calls++;return native.promise;});assert.equal(tracked,native.promise);
  const timeout=deferred(),aborted=deferred();const waiting=Promise.race([tracked,timeout.promise,aborted.promise]);timeout.resolve({uncertain:true});assert.deepEqual(await waiting,{uncertain:true});
  assert.equal(guard.pending('account-a'),true);assert.throws(()=>guard.run('account-a',view,()=>{calls++;return Promise.resolve();}),error=>error.code==='NATIVE_SUBMIT_PENDING');assert.equal(calls,1);
  // The resolver for uncertain state can consult this same account-level flag.
  aborted.resolve({aborted:true});await Promise.resolve();assert.equal(guard.pending('account-a'),true);
  native.resolve({submitted:true,proof:'native-result'});assert.deepEqual(await tracked,{submitted:true,proof:'native-result'});assert.equal(guard.pending('account-a'),false);
});

test('不同账号独立，原生resolve和reject都释放，保留原始返回值和错误',async()=>{
  const guard=new NativeSubmitGuard(),first=deferred(),second=deferred(),error=new Error('native failure');
  const a=guard.run('account-a',{},()=>first.promise),b=guard.run('account-b',{},()=>second.promise);
  assert.equal(guard.pending('account-a'),true);assert.equal(guard.pending('account-b'),true);
  first.resolve(false);assert.equal(await a,false);assert.equal(guard.pending('account-a'),false);assert.equal(guard.pending('account-b'),true);
  second.reject(error);await assert.rejects(b,value=>value===error);assert.equal(guard.pending('account-b'),false);
  assert.equal(await guard.run('account-a',{},()=>Promise.resolve('next')),'next');assert.equal(guard.pending('account-a'),false);
});

test('只有确切旧view可提前释放；旧原生resolve/reject不得清除新entry',async()=>{
  for(const rejectOld of [false,true]) {
    const guard=new NativeSubmitGuard(),oldView={},newView={},old=deferred(),next=deferred();
    const oldPromise=guard.run('account-a',oldView,()=>old.promise);
    assert.equal(guard.releaseView('account-a',newView),false);assert.equal(guard.pending('account-a'),true);
    assert.equal(guard.releaseView('account-a',oldView),true);assert.equal(guard.pending('account-a'),false);
    const nextPromise=guard.run('account-a',newView,()=>next.promise);
    if(rejectOld){old.reject(new Error('old-view-rejection'));await assert.rejects(oldPromise,/old-view-rejection/);}else{old.resolve('old-view-result');await oldPromise;}
    assert.equal(guard.pending('account-a'),true);assert.equal(guard.releaseView('account-a',oldView),false);assert.equal(guard.pending('account-a'),true);
    assert.throws(()=>guard.run('account-a',newView,()=>Promise.resolve()),error=>error.code==='NATIVE_SUBMIT_PENDING');
    next.resolve('new-view-result');assert.equal(await nextPromise,'new-view-result');assert.equal(guard.pending('account-a'),false);
  }
});

test('同步callee抛错不留死锁，同步重入也不能调用第二个原生提交',async()=>{
  const guard=new NativeSubmitGuard(),view={},failure=new Error('synchronous-native-failure');
  assert.throws(()=>guard.run('account-a',view,()=>{assert.equal(guard.pending('account-a'),true);throw failure;}),error=>error===failure);assert.equal(guard.pending('account-a'),false);
  let reentered=false;
  const result=guard.run('account-a',view,()=>{
    assert.throws(()=>guard.run('account-a',view,()=>{reentered=true;return 'must-not-run';}),error=>error.code==='NATIVE_SUBMIT_PENDING');
    return 'synchronous-result';
  });
  assert.equal(await result,'synchronous-result');assert.equal(reentered,false);assert.equal(guard.pending('account-a'),false);
});

test('校验不启动callee；同一view释放后重建条目也不受旧finally影响',async()=>{
  const guard=new NativeSubmitGuard(),view={};let calls=0;
  for(const args of [['',view,()=>calls++],['a',null,()=>calls++],['a',view,null]])assert.throws(()=>guard.run(...args),TypeError);assert.equal(calls,0);
  assert.equal(guard.releaseView('missing',view),false);assert.equal(guard.releaseView('missing'),false);
  const old=deferred(),next=deferred(),oldPromise=guard.run('account-a',view,()=>old.promise);guard.releaseView('account-a',view);const nextPromise=guard.run('account-a',view,()=>next.promise);
  old.resolve();await oldPromise;assert.equal(guard.pending('account-a'),true);next.resolve();await nextPromise;assert.equal(guard.pending('account-a'),false);
});
