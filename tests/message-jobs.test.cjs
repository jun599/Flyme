'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {MessageJobs,normalizeTargets,distributeTargets}=require('../src/message-jobs.cjs');
const clone=value=>structuredClone(value),flush=()=>new Promise(setImmediate);
const deferred=()=>{let resolve,reject;const promise=new Promise((done,fail)=>{resolve=done;reject=fail;});return{promise,resolve,reject};};
const activeScope=(manager,accountId)=>[...manager.active.values()].find(scope=>scope.accountId===accountId);
const tgBinding=accountId=>({accountId,platform:'telegram-k',ownerId:'public-owner',ready:true});
const createStarted=(h,input)=>{const job=h.manager.create(input);h.manager.resume(job.id);return job;};
const input=(extra={})=>({accountId:'a',platform:'whatsapp',ownerId:'public-owner',targets:['one','two'],messageList:['Public A','Public B'],...extra});
function harness({initial={version:1,jobs:[]},execute=async()=>({submitted:true}),binding,random=()=>0,now=1000,supportsMedia=false}={}) {
  const h={saved:clone(initial),writes:[],calls:[],notifications:[],clock:now,fail:false,timers:new Map(),nextTimer:0};
  h.storage={load:()=>clone(h.saved),save:state=>{if(h.fail)throw Error('public disk failure');h.saved=clone(state);h.writes.push(clone(state));}};
  h.manager=new MessageJobs({storage:h.storage,execute:execute===null?undefined:async request=>{h.calls.push(request);return execute(request,h);},getBinding:binding||((accountId)=>({accountId,platform:'whatsapp',ownerId:'public-owner',ready:true})),now:()=>h.clock,random,supportsMedia,setTimer:(fn,ms)=>{const id=++h.nextTimer;h.timers.set(id,{fn,ms});return id;},clearTimer:id=>h.timers.delete(id),onChange:value=>h.notifications.push(value)});
  h.job=id=>h.manager.snapshot().jobs.find(job=>job.id===id);
  return h;
}
function asyncStorageHarness(options={}){
  const {execute,...extra}=options;
  const h={saved:{version:1,jobs:[]},held:[],hold:false,closed:false,calls:0};
  h.storage={load:()=>clone(h.saved),save:state=>{
    const snapshot=clone(state);
    if(!h.hold){h.saved=snapshot;return Promise.resolve();}
    const gate=deferred();h.held.push({state:snapshot,resolve:()=>{h.saved=snapshot;gate.resolve();},reject:gate.reject});return gate.promise;
  },close:()=>{h.closed=true;}};
  h.manager=new MessageJobs({storage:h.storage,execute:async request=>{h.calls++;return execute?execute(request,h):{submitted:true};},getBinding:accountId=>({accountId,platform:'whatsapp',ownerId:'public-owner',ready:true}),setTimer:()=>({unref(){}}),clearTimer(){},...extra});return h;
}
function localSyncFixture({memberStatus='complete',localState='pending',attemptId='public-sync-attempt-123'}={}){
  const seed=harness(),created=seed.manager.create(input({platform:'telegram-k',targets:['menu_456'],mediaList:[{id:'public-item',assetId:'public-asset'}]})),initial=clone(seed.saved);seed.manager.close();
  const job=initial.jobs[0],member=job.members[0];job.status=memberStatus==='complete'?'complete':memberStatus==='uncertain'?'blocked':'paused';job.progressUids=[];Object.assign(member,{status:memberStatus,submitted:memberStatus==='complete'?true:null,attemptId,mediaResults:[{index:0,assetId:'public-asset',status:'submitted',messageId:'public-known-ACK',localUpdateState:localState,localUpdateId:attemptId+':0'}]});
  const h=harness({initial,binding:tgBinding}),request={jobId:created.id,accountId:'a',ownerId:'public-owner',uid:'menu_456',attemptId,index:0,assetId:'public-asset',localUpdateId:attemptId+':0',state:'applied'};
  return{h,request};
}

test('账号视图失效在preparing即耐久暂停并及时释放，不等待原生准备Promise或执行超时',async t=>{
  const gate=deferred(),h=harness({execute:request=>{assert.equal(request.markPreparing(),true);return gate.promise;}}),job=createStarted(h,input({targets:['one']}));
  t.after(()=>{gate.resolve({submitted:false});h.manager.close();});const work=h.manager.tick();await flush();assert.equal(h.calls.length,1);
  const changed=await h.manager.accountUnavailable('a');assert.equal(changed,true);await work;
  assert.equal(h.calls[0].signal.aborted,true);assert.equal(h.manager.active.size,0);assert.equal(h.job(job.id).status,'paused');assert.equal(h.job(job.id).reasonCode,'account-view-unavailable');assert.equal(h.job(job.id).members[0].status,'waiting');assert.equal(h.job(job.id).members[0].submitted,false);assert.deepEqual(h.saved.jobs,h.manager.state.jobs);
});

test('账号视图失效在binding等待即可暂停，只释放本账号，不改变另账号和无active账号',async t=>{
  const binding=deferred(),other=deferred(),h=harness({binding:id=>id==='a'?binding.promise:{accountId:id,platform:'whatsapp',ownerId:'public-owner',ready:true},execute:request=>{assert.equal(request.markPreparing(),true);return other.promise;}}),a=createStarted(h,input({targets:['one']})),b=createStarted(h,input({accountId:'b',targets:['two']}));
  t.after(()=>{binding.resolve({accountId:'a',platform:'whatsapp',ownerId:'public-owner',ready:true});other.resolve({submitted:false});h.manager.close();});
  const work=h.manager.tick();await flush();assert.equal(h.calls.length,1);assert.equal(h.calls[0].accountId,'b');
  assert.equal(await h.manager.accountUnavailable('a'),true);await flush();assert.equal(!!activeScope(h.manager,'a'),false);assert.equal(!!activeScope(h.manager,'b'),true);assert.equal(h.calls[0].signal.aborted,false);assert.equal(h.job(a.id).status,'paused');assert.equal(h.job(a.id).members[0].submitted,false);assert.equal(h.job(b.id).status,'waitSending');
  const writes=h.writes.length;assert.equal(await h.manager.accountUnavailable('missing'),false);assert.equal(h.writes.length,writes);
  binding.resolve({accountId:'a',platform:'whatsapp',ownerId:'public-owner',ready:true});other.resolve({submitted:false});await work;assert.equal(h.calls.length,1);
});

for(const native of ['explicit','legacy'])test('账号视图失效在'+native+'原生handoff后保留未明、已知与迟到媒体ACK，不自动重发',async t=>{
  const gate=deferred(),media=native==='explicit'?[{assetId:'public-one'},{assetId:'public-two'}]:[],h=harness({supportsMedia:true,execute:request=>{if(native==='explicit'){assert.equal(request.markPreparing(),true);assert.equal(request.beginSubmit(),true);assert.equal(request.recordMediaProgress({index:0,assetId:media[0].assetId,status:'submitted',messageId:'public-known-one'}),true);}return gate.promise;}}),job=createStarted(h,input({targets:['one'],mediaList:media}));
  t.after(()=>{gate.resolve({submitted:true});h.manager.close();});const work=h.manager.tick();await flush();
  if(native==='legacy'){assert.equal(activeScope(h.manager,'a').called,true);assert.equal(activeScope(h.manager,'a').nativeCalled,undefined);}
  await h.manager.accountUnavailable('a');await work;const state=h.job(job.id);assert.equal(state.status,'paused');assert.equal(state.reasonCode,'account-view-unavailable');assert.equal(state.members[0].status,'uncertain');assert.equal(state.members[0].submitted,null);assert.equal(state.members[0].reasonCode,'account-view-unavailable');assert.equal(h.manager.active.size,0);
  await h.manager.tick();assert.equal(h.calls.length,1);assert.equal(h.manager.accountBusy('a'),true);assert.throws(()=>h.manager.resume(job.id),/未明|尚未结束/);
  if(native==='explicit'){assert.equal(state.members[0].mediaResults[0].messageId,'public-known-one');assert.equal(h.calls[0].recordMediaProgress({index:1,assetId:media[1].assetId,status:'submitted',messageId:'public-late-two'}),true);assert.deepEqual(h.job(job.id).members[0].mediaResults.map(value=>value.messageId),['public-known-one','public-late-two']);assert.equal(h.job(job.id).members[0].status,'complete');assert.throws(()=>h.manager.resolveUncertain(job.id,'one','not-submitted'),/未明|尚未结束/);}
  gate.resolve({submitted:true,mediaSubmitted:media.length});await flush();assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.job(job.id).status,'paused');assert.equal(h.job(job.id).reasonCode,'account-view-unavailable');assert.equal(h.manager.accountBusy('a'),false);await h.manager.tick();assert.equal(h.calls.length,1);
});

for(const intent of ['stopped','blocked'])test('账号视图失效保留已有'+intent+'意图，不能被准备取消恢复waiting',async t=>{
  const gate=deferred(),h=harness({execute:request=>{request.markPreparing();return gate.promise;}}),job=createStarted(h,input({targets:['one']}));
  t.after(()=>{gate.resolve({submitted:false});h.manager.close();});const work=h.manager.tick();await flush();h.manager.mutate(state=>{state.jobs[0].status=intent;state.jobs[0].reasonCode='public-existing-intent';});
  await h.manager.accountUnavailable('a');await work;assert.equal(h.job(job.id).status,intent);assert.equal(h.job(job.id).reasonCode,'public-existing-intent');assert.equal(h.job(job.id).members[0].status,'waiting');assert.equal(h.job(job.id).members[0].submitted,false);await h.manager.tick();assert.equal(h.calls.length,1);
});

test('账号视图失效先等待暂停意图耐久，prepare在保存期间明确未提交仍保持waiting',async t=>{
  const gate=deferred();let request;const h=asyncStorageHarness({execute:value=>{request=value;assert.equal(request.markPreparing(),true);return gate.promise;}}),job=await h.manager.create(input({targets:['one']}));await h.manager.resume(job.id);
  t.after(()=>{h.hold=false;for(const item of h.held)item.resolve();gate.resolve({submitted:false});return h.manager.close();});const work=h.manager.tick();await flush();h.hold=true;
  const closing=h.manager.accountUnavailable('a');await flush();assert.equal(h.held.length,1);assert.equal(h.held[0].state.jobs[0].status,'paused');assert.equal(request.signal.aborted,false);assert.equal(h.saved.jobs[0].status,'waitSending');
  gate.resolve({submitted:false,code:'public-prepare-not-submitted'});await flush();assert.equal(request.signal.aborted,false);h.hold=false;h.held[0].resolve();assert.equal(await closing,true);await work;
  const current=h.manager.find(job.id);assert.equal(current.status,'paused');assert.equal(current.reasonCode,'account-view-unavailable');assert.equal(current.members[0].status,'waiting');assert.equal(current.members[0].submitted,false);assert.equal(h.manager.active.size,0);assert.equal(h.calls,1);
});

test('账号视图失效早于旧pendingCommit解锁时，先排队的beginSubmit也不能越过关闭意图',async t=>{
  const preparation=deferred();let request;const h=asyncStorageHarness({execute:value=>{request=value;assert.equal(request.markPreparing(),true);return preparation.promise;}}),job=await h.manager.create(input({targets:['one']}));await h.manager.resume(job.id);
  t.after(()=>{h.hold=false;for(const item of h.held)item.resolve();preparation.resolve({submitted:false});return h.manager.close();});const work=h.manager.tick();await flush();h.hold=true;
  const prior=h.manager.mutate(state=>{state.jobs[0].updatedAt++;return true;});assert.equal(h.held.length,1);
  const handoff=request.beginSubmit(),closing=h.manager.accountUnavailable('a');h.hold=false;h.held[0].resolve();await prior;
  const allowed=await handoff;await closing;await work;assert.equal(allowed,false);assert.equal(h.manager.active.size,0);const current=h.manager.find(job.id);assert.equal(current.status,'paused');assert.equal(current.members[0].status,'waiting');assert.equal(current.members[0].submitted,false);assert.equal(current.reasonCode,'account-view-unavailable');assert.equal(h.calls,1);
});

test('账号视图失效等待旧pendingCommit时scope已更替，不能暂停或abort后来scope',async t=>{
  const gate=deferred();let request;const h=asyncStorageHarness({execute:value=>{request=value;request.markPreparing();return gate.promise;}}),job=await h.manager.create(input({targets:['one']}));await h.manager.resume(job.id);
  t.after(()=>{h.hold=false;for(const item of h.held)item.resolve();gate.resolve({submitted:false});return h.manager.close();});const work=h.manager.tick();await flush();const original=activeScope(h.manager,'a');h.hold=true;
  const saving=h.manager.mutate(state=>{state.jobs[0].title='Public prior commit';}),closing=h.manager.accountUnavailable('a'),replacement={...original,controller:new AbortController(),called:false};h.manager.active.set(original.id,replacement);
  h.hold=false;h.held[0].resolve();await saving;assert.equal(await closing,false);assert.equal(replacement.controller.signal.aborted,false);assert.equal(request.signal.aborted,false);assert.equal(h.manager.find(job.id).status,'waitSending');assert.equal(h.held.length,1);
  h.manager.active.set(original.id,original);gate.resolve({submitted:false});await work;
});

for(const alreadyHalted of [false,true])test('账号视图失效遇'+(alreadyHalted?'已有halt':'暂停持久化失败')+'仍释放原scope并上抛，保留halt/pendingState',async t=>{
  const gate=deferred(),h=harness({execute:request=>{request.markPreparing();return gate.promise;}}),job=createStarted(h,input({targets:['one']}));
  t.after(()=>{gate.resolve({submitted:false});h.manager.close();});const work=h.manager.tick();await flush();h.fail=true;if(alreadyHalted)assert.throws(()=>h.manager.pause(job.id),/disk failure/);
  await assert.rejects(h.manager.accountUnavailable('a'),alreadyHalted?/持久化失败/:/disk failure/);await work;assert.equal(h.calls[0].signal.aborted,true);assert.equal(h.manager.active.size,0);assert.equal(h.manager.halted,true);assert.equal(h.manager.storageError,'persistence-failed');assert.ok(h.manager.pendingState);assert.equal(h.manager.pendingState.jobs[0].status,'paused');assert.equal(h.manager.pendingState.jobs[0].members[0].status,'waiting');assert.equal(h.calls.length,1);
});

test('账号视图失效的异步暂停写入reject仍abort原scope，上抛原错且不丢待恢复意图',async t=>{
  const gate=deferred();let request;const h=asyncStorageHarness({execute:value=>{request=value;request.markPreparing();return gate.promise;}}),job=await h.manager.create(input({targets:['one']}));await h.manager.resume(job.id);
  t.after(()=>{h.hold=false;for(const item of h.held)item.resolve();gate.resolve({submitted:false});return h.manager.close();});const work=h.manager.tick();await flush();h.hold=true;
  const closing=h.manager.accountUnavailable('a'),rejected=assert.rejects(closing,/public asynchronous pause disk failure/);await flush();assert.equal(request.signal.aborted,false);h.hold=false;h.held[0].reject(Error('public asynchronous pause disk failure'));await rejected;await work;
  assert.equal(request.signal.aborted,true);assert.equal(h.manager.active.size,0);assert.equal(h.manager.halted,true);assert.equal(h.manager.pendingState.jobs[0].status,'paused');assert.equal(h.manager.pendingState.jobs[0].members[0].status,'waiting');assert.equal(h.saved.jobs[0].status,'waitSending');
});

test('TG相册逐项groupedId随耐久ACK保存和恢复，未明项不能以相册字段冒认提交',async()=>{
 const media=[{assetId:'public-photo'},{assetId:'public-video'}],h=harness({binding:tgBinding,supportsMedia:true,execute:async request=>{
  request.markPreparing();assert.equal(request.beginSubmit(),true);
  for(const index of [0,1])assert.equal(request.recordMediaProgress({index,assetId:media[index].assetId,status:'submitted',messageId:'public-message-'+index,groupedId:'90001',localUpdateState:'pending',localUpdateId:request.attemptId+':'+index}),true);
  return{submitted:true,mediaSubmitted:2};
 }}),job=createStarted(h,input({platform:'telegram-k',targets:['menu_456'],mediaList:media}));
 await h.manager.tick();const received=h.job(job.id).members[0].mediaResults;assert.deepEqual(received.map(value=>value.groupedId),['90001','90001']);assert.deepEqual(h.saved.jobs[0].members[0].mediaResults,received);
 const restored=harness({initial:h.saved,binding:tgBinding});assert.deepEqual(restored.job(job.id).members[0].mediaResults,received);await restored.manager.tick();assert.equal(restored.calls.length,0);restored.manager.close();
 for(const groupedId of ['0','invalid',3]){const invalid=clone(h.saved);invalid.jobs[0].members[0].mediaResults[0].groupedId=groupedId;assert.throws(()=>harness({initial:invalid,binding:tgBinding}),/回执无效/);}
 const invalid=clone(h.saved);Object.assign(invalid.jobs[0].members[0].mediaResults[0],{status:'uncertain'});assert.throws(()=>harness({initial:invalid,binding:tgBinding}),/回执无效/);h.manager.close();
});

test('启动只清理全确认的一次性成功历史；未来计划、暂停停止、失败未明及媒体待处理均保留，只读不写',()=>{
  const seed=harness(),created=seed.manager.create(input({targets:['one']})),base=clone(seed.saved.jobs[0]);seed.manager.close();
  base.status='complete';base.progressUids=[];base.members=[{uid:'one',status:'complete',submitted:true}];
  const make=(id,extra={})=>({...clone(base),id,...extra});
  const daily=make('daily',{kind:'cron',sendType:'scheduled',dailySend:'everyDay',membersRecord:[{members:clone(base.members)},{members:[{uid:'one',status:'fail',submitted:false}]}]});
  const jobs=[make('success-broadcast'),make('success-cron',{kind:'cron',sendType:'scheduled'}),daily,make('paused',{status:'paused'}),make('stopped',{status:'stopped'}),make('future',{kind:'cron',sendType:'scheduled',status:'waiting',execTime:3000,outTime:9000,members:[{uid:'one',status:'waiting'}]}),make('failed',{members:[{uid:'one',status:'fail',submitted:false}]}),make('uncertain',{status:'blocked',members:[{uid:'one',status:'uncertain',submitted:null}]}),make('legacy-no-confirmation',{members:[{uid:'one',status:'complete'}]})];
  for(const state of ['pending','failed','blocked'])jobs.push(make('media-'+state,{mediaList:[{assetId:'public-asset'}],members:[{uid:'one',status:'complete',submitted:true,mediaResults:[{index:0,assetId:'public-asset',status:'submitted',messageId:'public-ack',localUpdateState:state,localUpdateId:'public-attempt:0'}]}]}));
  const initial={version:1,jobs},h=harness({initial});assert.deepEqual(h.manager.snapshot().jobs.map(job=>job.id),jobs.slice(2).map(job=>job.id));assert.equal(h.job('daily').membersRecord.length,1);assert.equal(h.job('daily').membersRecord[0].members[0].status,'fail');assert.equal(h.writes.length,1);assert.equal(h.calls.length,0);
  let writes=0;const read=new MessageJobs({readOnly:true,storage:{load:()=>clone(initial),save:()=>writes++}});assert.deepEqual(read.snapshot().jobs,initial.jobs);assert.equal(writes,0);read.close();h.manager.close();
});

test('开始与提交中保留意图和回执，最后活动释放后才清理一次性全成功任务，后续tick不重发',async()=>{
  const gate=deferred(),h=harness({execute:()=>gate.promise}),job=createStarted(h,input({targets:['one'],stepMin:0,stepMax:0}));
  const work=h.manager.tick();await flush();assert.equal(h.job(job.id).members[0].status,'sending');assert.equal(!!activeScope(h.manager,'a'),true);assert.equal(h.calls.length,1);
  gate.resolve({submitted:true});await work;assert.equal(h.job(job.id),undefined);assert.equal(h.manager.active.size,0);
  assert.ok(h.notifications.some(snapshot=>snapshot.jobs.some(value=>value.id===job.id&&value.status==='complete'&&value.members[0].submitted===true)&&snapshot.runtime.activeAccountIds.includes('a')));
  assert.deepEqual(h.notifications.at(-1).jobs,[]);assert.deepEqual(h.notifications.at(-1).runtime.activeAccountIds,[]);assert.equal(h.notifications.filter(snapshot=>snapshot.jobs.length===0).length,1,'清理commit已经通知，不再额外发同一空列表');await h.manager.tick();assert.equal(h.calls.length,1);h.manager.close();
});

test('最终失败、暂停和未明在active释放后推送一次真实runtime，不能永远显示提交中',async()=>{
  for(const outcome of ['fail','paused','uncertain']){
    const gate=deferred(),h=harness({execute:()=>gate.promise}),job=createStarted(h,input({targets:['one'],stepMin:0,stepMax:0}));h.manager.start();
    const work=h.manager.tick();await flush();if(outcome==='paused')h.manager.pause(job.id);
    gate.resolve(outcome==='uncertain'?{uncertain:true,code:'native-submit-result-uncertain'}:{submitted:false,code:'native-preparation-failed'});await work;
    const final=h.notifications.at(-1);assert.deepEqual(final.runtime.activeAccountIds,[]);assert.equal(final.runtime.halted,false);assert.equal(final.jobs[0].id,job.id);assert.equal(final.jobs[0].status,outcome==='uncertain'?'blocked':outcome==='paused'?'paused':'complete');assert.equal(final.jobs[0].members[0].status,outcome==='uncertain'?'uncertain':'fail');
    assert.equal(h.notifications.at(-2).runtime.activeAccountIds.includes('a'),true);assert.equal(h.manager.active.size,0);assert.equal(h.calls.length,1);assert.equal(h.timers.size,1,'释放后正常安排调度，而非因通知跳过wake');
    const writes=h.writes.length,notifications=h.notifications.length;await h.manager.tick();assert.equal(h.calls.length,1);assert.equal(h.writes.length,writes);assert.equal(h.notifications.length,notifications);h.manager.close();
  }
});

test('存储失败后的最终active通知保持halt和已落盘sending，不把释放解释为可安全重试',async()=>{
  const h=harness({execute:async()=>{h.fail=true;return{submitted:false};}}),job=createStarted(h,input({targets:['one']}));h.manager.start();await assert.rejects(h.manager.tick(),/disk failure/);
  const final=h.notifications.at(-1);assert.deepEqual(final.runtime.activeAccountIds,[]);assert.equal(final.runtime.halted,true);assert.equal(final.runtime.storageError,'persistence-failed');assert.equal(final.jobs[0].id,job.id);assert.equal(final.jobs[0].members[0].status,'sending');assert.equal(h.manager.active.size,0);assert.equal(h.timers.size,0);assert.throws(()=>h.manager.resume(job.id),/持久化失败/);assert.equal(h.calls.length,1);h.manager.close();
});

test('成功历史清理落盘失败保留原确认记录并halt，恢复只删除历史，不提交第二次',async()=>{
  const h=harness(),job=createStarted(h,input({targets:['one']})),save=h.storage.save;let rejectCleanup=true;
  h.storage.save=state=>{if(!state.jobs.length&&rejectCleanup)throw Error('public cleanup disk failure');return save(state);};
  await assert.rejects(h.manager.tick(),/cleanup disk failure/);assert.equal(h.manager.halted,true);assert.equal(h.manager.active.size,0);assert.equal(h.job(job.id).members[0].submitted,true);assert.deepEqual(h.manager.pendingState.jobs,[]);assert.equal(h.calls.length,1);
  rejectCleanup=false;h.manager.retryPersistence();assert.deepEqual(h.manager.snapshot().jobs,[]);await h.manager.tick();assert.equal(h.calls.length,1);h.manager.close();
});

test('每日任务连续成功保留未来计划但不累计成功周期，媒体同步待处理归档仍保留且不阻止后续计划',async()=>{
  const at=new Date(2026,10,5,10).getTime(),h=harness({now:at+1}),job=createStarted(h,input({kind:'cron',sendType:'scheduled',dailySend:'everyDay',execTime:at,outTime:at+3600000,targets:['one']}));
  for(let day=0;day<30;day++){h.clock=at+day*86400000+1;await h.manager.tick();assert.equal(h.job(job.id).status,'complete');assert.equal(h.job(job.id).membersRecord.length,0);}assert.equal(h.calls.length,30);h.manager.close();
  for(const state of ['pending','failed','blocked']){
    const pending=harness({now:at+1,supportsMedia:true,execute:async request=>({submitted:true,mediaSubmitted:1,receipts:[{index:0,assetId:'public-asset',status:'submitted',messageId:'public-ack',localUpdateState:state,localUpdateId:request.attemptId+':0'}]})}),daily=createStarted(pending,input({kind:'cron',sendType:'scheduled',dailySend:'everyDay',execTime:at,outTime:at+3600000,targets:['one'],mediaList:[{assetId:'public-asset'}]}));
    await pending.manager.tick();pending.clock=at+86400000+1;await pending.manager.tick();assert.equal(pending.calls.length,2);assert.ok(pending.job(daily.id).membersRecord.some(record=>record.members[0].mediaResults[0].localUpdateState===state));pending.manager.close();
  }
});

test('最后一个目标结果未明保留前面已确认提交与完整任务，不清理或自动再发',async()=>{
  const h=harness({execute:async request=>request.uid==='one'?{submitted:true}:{uncertain:true}}),job=createStarted(h,input({stepMin:0,stepMax:0}));
  await h.manager.tick();await h.manager.tick();assert.deepEqual(h.job(job.id).members.map(member=>member.status),['complete','uncertain']);assert.equal(h.job(job.id).members[0].submitted,true);assert.equal(h.job(job.id).status,'blocked');await h.manager.tick();assert.equal(h.calls.length,2);h.manager.close();
});

test('TG本地同步applied后清理已全确认一次性任务，failed仍保留且不唤醒调度',()=>{
 for(const state of ['applied','failed']){const {h,request}=localSyncFixture();h.manager.started=true;const expected=h.manager.snapshot(),writes=h.writes.length,notifications=h.notifications.length,timers=h.timers.size;expected.jobs[0].members[0].mediaResults[0].localUpdateState=state;
  if(state==='applied')expected.jobs=[];
  assert.equal(h.manager.updateMediaLocalState({...request,state}).updated,true);assert.deepEqual(h.manager.snapshot(),expected);assert.equal(h.writes.length,writes+1);assert.equal(h.notifications.length,notifications+1);assert.equal(h.timers.size,timers);assert.equal(h.calls.length,0);h.manager.close();
 }
});

test('迟到TG本地同步可更新同attempt未明成员，不将其解锁、恢复或重发',()=>{
 const {h,request}=localSyncFixture({memberStatus:'uncertain'}),before=h.job(request.jobId);assert.equal(h.manager.updateMediaLocalState(request).updated,true);const after=h.job(request.jobId);assert.equal(after.status,'blocked');assert.equal(after.members[0].status,'uncertain');assert.equal(after.members[0].submitted,null);assert.equal(after.members[0].mediaResults[0].messageId,before.members[0].mediaResults[0].messageId);assert.equal(after.members[0].mediaResults[0].localUpdateState,'applied');assert.equal(h.calls.length,0);assert.throws(()=>h.manager.resolveUncertain(request.jobId,request.uid,'not-submitted'),/已有媒体明确提交/);h.manager.close();
});

test('TG本地同步严格匹配job/account/owner/member/attempt/asset/index/id，旧结果与删除任务均不写盘',()=>{
 const patches=[{jobId:'different-job'},{accountId:'b'},{ownerId:'different-owner'},{uid:'menu_777'},{attemptId:'public-different-attempt',localUpdateId:'public-different-attempt:0'},{assetId:'different-asset'},{index:1,localUpdateId:'public-sync-attempt-123:1'}];
 for(const patch of patches){const {h,request}=localSyncFixture(),before=h.manager.snapshot(),writes=h.writes.length;assert.equal(h.manager.updateMediaLocalState({...request,...patch}).updated,false);assert.deepEqual(h.manager.snapshot(),before);assert.equal(h.writes.length,writes);h.manager.close();}
 const {h,request}=localSyncFixture();h.manager.remove(request.jobId);const writes=h.writes.length;assert.equal(h.manager.updateMediaLocalState(request).updated,false);assert.equal(h.writes.length,writes);assert.deepEqual(h.manager.snapshot().jobs,[]);h.manager.close();
 for(const memberStatus of ['waiting','fail']){const {h,request}=localSyncFixture({memberStatus}),before=h.manager.snapshot();before.jobs[0].members[0].mediaResults[0].localUpdateState='applied';assert.equal(h.manager.updateMediaLocalState(request).updated,true);assert.deepEqual(h.manager.snapshot(),before);assert.equal(h.calls.length,0);h.manager.close();}
});

test('TG本地同步终态幂等且拒绝冲突/降级，缺失或未明ACK不接受本地成功',()=>{
 const {h,request}=localSyncFixture({memberStatus:'uncertain'});assert.equal(h.manager.updateMediaLocalState(request).updated,true);const writes=h.writes.length;assert.deepEqual(h.manager.updateMediaLocalState(request),{updated:false,code:'already-settled'});assert.deepEqual(h.manager.updateMediaLocalState({...request,state:'failed'}),{updated:false,code:'terminal-media-sync'});assert.equal(h.writes.length,writes);assert.throws(()=>h.manager.updateMediaLocalState({...request,state:'pending'}),/作用域/);h.manager.close();
 const fixture=localSyncFixture();fixture.h.manager.state.jobs[0].members[0].mediaResults[0].status='uncertain';delete fixture.h.manager.state.jobs[0].members[0].mediaResults[0].messageId;const before=fixture.h.manager.snapshot();assert.equal(fixture.h.manager.updateMediaLocalState(fixture.request).updated,false);assert.deepEqual(fixture.h.manager.snapshot(),before);fixture.h.manager.close();
});

test('TG本地同步拒绝畸形字段/accessor和只读/关闭状态，不调用getter或改存储',()=>{
 const {h,request}=localSyncFixture(),writes=h.writes.length;let getterCalls=0;const accessor={...request};Object.defineProperty(accessor,'ownerId',{enumerable:true,get(){getterCalls++;return'public-owner';}});
 for(const value of [null,[],{...request,extra:true},{...request,localUpdateId:'different-operation:0'},{...request,index:-1},{...request,state:'pending'},accessor,Object.assign(Object.create(null),request)])assert.throws(()=>h.manager.updateMediaLocalState(value),/作用域/);assert.equal(getterCalls,0);assert.equal(h.writes.length,writes);h.manager.close();assert.throws(()=>h.manager.updateMediaLocalState(request),/关闭/);
 let writesReadOnly=0;const readonly=new MessageJobs({readOnly:true,storage:{load:()=>clone(h.saved),save:()=>writesReadOnly++}});assert.throws(()=>readonly.updateMediaLocalState(request),/只读/);assert.equal(writesReadOnly,0);readonly.close();
});

test('TG本地同步持久失败仍halt并保留待恢复终态和已知ACK，不触发消息重发',()=>{
 const {h,request}=localSyncFixture();h.fail=true;assert.throws(()=>h.manager.updateMediaLocalState(request),/disk failure/);assert.equal(h.manager.halted,true);assert.equal(h.job(request.jobId).members[0].mediaResults[0].localUpdateState,'pending');assert.deepEqual(h.manager.pendingState.jobs,[]);assert.equal(h.job(request.jobId).members[0].mediaResults[0].messageId,'public-known-ACK');assert.throws(()=>h.manager.updateMediaLocalState({...request,state:'failed'}),/持久化失败/);h.fail=false;h.manager.retryPersistence();assert.equal(h.job(request.jobId),undefined);assert.equal(h.calls.length,0);h.manager.close();
});

test('编辑定时时刻重新计算执行和默认过期时间，不被旧execTime覆盖且保持暂停',()=>{
  const h=harness(),created=h.manager.create(input({kind:'cron',execTime:5000}));
  const changed=h.manager.update(created.id,{targets:['one'],specifiedDate:'2030-01-02',hours:14,minutes:35});
  assert.equal(changed.execTime,new Date('2030-01-02T14:35:00').getTime());assert.equal(changed.outTime,changed.execTime+15000+1800000);assert.equal(changed.id,created.id);assert.equal(changed.status,'paused');assert.equal(h.calls.length,0);h.manager.close();
});

test('只读结构检查不恢复写入sending记录、不启动调度或改写待发意图',()=>{
  const h=harness(),job=h.manager.create(input({targets:['one']})),saved=clone(h.saved);saved.jobs[0].status='waitSending';saved.jobs[0].running=true;saved.jobs[0].members[0].status='sending';let writes=0,calls=0;
  const read=new MessageJobs({readOnly:true,storage:{load:()=>clone(saved),save:()=>writes++},execute:async()=>{calls++;return{submitted:true};}});
  assert.deepEqual(read.snapshot().jobs,saved.jobs);assert.equal(writes,0);assert.throws(()=>read.start(),/只读/);assert.throws(()=>read.resume(job.id),/只读/);read.close();assert.equal(writes,0);assert.equal(calls,0);h.manager.close();
});

test('已settled未明对象不导致同账号空转，其他任务可以立即唤醒',async()=>{
  const h=harness({execute:async()=>({uncertain:true})}),first=createStarted(h,input({targets:['one']}));await h.manager.tick();
  const second=h.manager.create(input({targets:['two']}));h.manager.start(second.id);assert.deepEqual([...h.timers.values()].map(timer=>timer.ms),[0]);
  await h.manager.tick();assert.deepEqual(h.calls.map(value=>value.uid),['one','two']);assert.equal(h.job(first.id).members[0].status,'uncertain');assert.equal(h.job(second.id).members[0].status,'uncertain');assert.deepEqual([...h.timers.values()].map(timer=>timer.ms),[5000]);h.manager.close();
});

test('一个账号原生调用挂起不拖住另一个账号后续目标的定时唤醒',async()=>{
  let release;const h=harness({execute:request=>request.accountId==='a'?new Promise(resolve=>release=()=>resolve({submitted:true})):Promise.resolve({submitted:true})});
  h.manager.create(input({accountId:'a',targets:['one'],stepMin:0,stepMax:0}));const second=h.manager.create(input({accountId:'b',targets:['two','three'],stepMin:0,stepMax:0}));
  for(const job of h.manager.snapshot().jobs)h.manager.resume(job.id);h.manager.start();const pending=h.manager.tick();await flush();await flush();
  const wake=[...h.timers].find(([,timer])=>timer.ms===0);assert.ok(wake,'空闲账号的下一目标应立即唤醒');h.timers.delete(wake[0]);wake[1].fn();await flush();await flush();
  assert.equal(h.job(second.id),undefined);assert.equal(h.calls.filter(request=>request.accountId==='b').length,2);assert.equal(!!activeScope(h.manager,'a'),true);release();await pending;h.manager.close();
});
test('模型按原平台和字段默认，固定/去重目标与随机文本，调用者修改不能改变已保存意图',()=>{
  const h=harness({random:()=>0.9}),original=input({targets:[' one ','one','two']});const created=h.manager.create(original);original.targets.push('three');original.messageList[1]='Changed';created.members[0].text='Changed';
  const job=h.job(created.id);assert.deepEqual(job.members.map(member=>member.uid),['one','two']);assert.deepEqual(job.members.map(member=>member.text),['Public B','Public B']);assert.equal(job.stepMin,10);assert.equal(job.stepMax,20);assert.equal(job.kind,'broadcast');assert.equal(job.status,'paused');assert.equal(job.outTime,1000+40000+1800000);assert.deepEqual(job.progressUids,['one','two']);
  const cron=h.manager.create(input({kind:'cron',execTime:5000}));assert.equal(cron.sendType,'scheduled');assert.equal(cron.stepMin,5);assert.equal(cron.stepMax,15);
  for(const patch of [{platform:'whatsapp-pure'},{platform:'custom'},{targets:[]},{stepMin:5,stepMax:4},{outTime:0},{messageList:[],mediaList:[]}])assert.throws(()=>h.manager.create(input(patch)));
  h.manager.close();
});
test('多实例按原尾部分片、不改输入，仅同平台ready实例；零实例及重复实例显式拒绝',()=>{
  const targets=['1','2','3','4','5'],accounts=[{id:'a',ownerId:'owner-a',platform:'whatsapp',batSendStatus:true},{id:'closed',ownerId:'x',platform:'whatsapp',batSendStatus:true,isOff:true},{id:'b',ownerId:'owner-b',platform:'whatsapp',batSendStatus:true},{id:'other',ownerId:'x',platform:'telegram-k',batSendStatus:true}];
  assert.deepEqual(distributeTargets({platform:'whatsapp',targets,accounts}).map(value=>value.targets),[['4','5'],['1','2','3']]);assert.deepEqual(targets,['1','2','3','4','5']);
  assert.deepEqual(distributeTargets({platform:'whatsapp',targets:['1'],accounts}).map(value=>value.targets),[['1'],[]]);
  assert.throws(()=>distributeTargets({platform:'whatsapp',targets,accounts:[]}),/没有可用/);assert.throws(()=>distributeTargets({platform:'whatsapp',targets,accounts:[accounts[0],accounts[0]]}),/重复/);assert.deepEqual(normalizeTargets(['1',' 1 ','2']),['1','2']);
});
test('engine已运行也只保存paused意图，重启不自动发，明确start(id)后才授权waiting',async()=>{
  const h=harness();h.manager.start();const saved=h.manager.create(input({targets:['one']}));assert.equal(saved.status,'paused');await h.manager.tick();assert.equal(h.calls.length,0);
  const restarted=harness({initial:h.saved});restarted.manager.start();await restarted.manager.tick();assert.equal(restarted.calls.length,0);assert.equal(restarted.job(saved.id).status,'paused');restarted.manager.start(saved.id);await restarted.manager.tick();assert.equal(restarted.calls.length,1);assert.equal(restarted.job(saved.id),undefined);assert.ok(restarted.writes.some(state=>state.jobs.some(job=>job.id===saved.id&&job.members[0].submitted===true)));restarted.manager.close();h.manager.close();
});
test('平台调用前sending已落盘，两次async原生绑定校验，明确未提交失败不重试而推进',async()=>{
  let h;let checks=0;h=harness({binding:async accountId=>{checks++;return{accountId,platform:'whatsapp',ownerId:'public-owner',ready:true};},execute:async request=>{assert.equal(h.saved.jobs[0].members.find(member=>member.uid===request.uid).status,'sending');assert.ok(request.attemptId);assert.equal(request.signal.aborted,false);return request.uid==='one'?{submitted:false,code:'platform-rejected'}:{submitted:true};}});
  const job=createStarted(h,input());await h.manager.tick();assert.equal(checks,2);assert.equal(h.job(job.id).members[0].status,'fail');assert.equal(h.calls.length,1);await h.manager.tick();assert.equal(h.calls.length,1);h.clock=11000;await h.manager.tick();assert.equal(h.calls.length,2);assert.equal(h.job(job.id).status,'complete');assert.deepEqual(h.job(job.id).members.map(member=>member.status),['fail','complete']);assert.equal(h.job(job.id).membersRecord.length,1);await h.manager.tick();assert.equal(h.calls.length,2);h.manager.close();
});
test('持久化失败阻止真实执行，故障恢复先补保存，不能吞错继续发送',async()=>{
  const h=harness(),job=createStarted(h,input());h.fail=true;await assert.rejects(h.manager.tick(),/disk failure/);assert.equal(h.calls.length,0);assert.equal(h.manager.snapshot().runtime.halted,true);await h.manager.tick();assert.equal(h.calls.length,0);assert.throws(()=>h.manager.resume(job.id),/持久化失败/);
  h.fail=false;h.manager.retryPersistence();assert.equal(h.saved.jobs[0].members[0].status,'waiting');assert.equal(h.saved.jobs[0].status,'paused');
  assert.equal(h.calls.length,0);await h.manager.tick();assert.equal(h.calls.length,0);h.manager.resume(job.id);await h.manager.tick();assert.equal(h.calls.length,1);h.manager.close();
});
test('提交后持久化失败保留sending证据；重启将其置uncertain且不自动重发',async()=>{
  const h=harness({execute:async(request,h)=>{h.fail=true;return{submitted:true};}}),job=createStarted(h,input());await assert.rejects(h.manager.tick(),/disk failure/);assert.equal(h.calls.length,1);assert.equal(h.saved.jobs[0].members[0].status,'sending');
  const recovered=harness({initial:h.saved});assert.equal(recovered.job(job.id).status,'blocked');assert.equal(recovered.job(job.id).members[0].status,'uncertain');assert.equal(recovered.job(job.id).members[0].submitted,null);await recovered.manager.tick();assert.equal(recovered.calls.length,0);
  recovered.manager.resume(job.id);await recovered.manager.tick();assert.deepEqual(recovered.calls.map(value=>value.uid),['two']);assert.equal(recovered.job(job.id).members[0].status,'uncertain');assert.equal(recovered.job(job.id).members[1].status,'complete');assert.throws(()=>recovered.manager.resume(job.id),/核对/);recovered.manager.close();h.manager.close();
});
test('已settled未知Promise结果或异常不当成功，隔离该成员并继续未触及对象',async()=>{
  for(const execute of [async()=>undefined,async()=>{throw Error('private text must not be persisted');},async()=>({submitted:true,mediaSubmitted:0})]){
    const media=execute.toString().includes('mediaSubmitted');const h=harness({execute,supportsMedia:media}),job=createStarted(h,input({...media?{mediaList:[{id:'public-file'}]}:{},stepMin:0,stepMax:0}));await h.manager.tick();assert.equal(h.job(job.id).members[0].status,'uncertain');assert.equal(h.job(job.id).status,'waiting');assert.equal(JSON.stringify(h.saved).includes('private text'),false);await h.manager.tick();assert.deepEqual(h.calls.map(value=>value.uid),['one','two']);assert.ok(h.job(job.id).members.every(value=>value.status==='uncertain'));assert.equal(h.job(job.id).status,'blocked');h.manager.resolveUncertain(job.id,'one','not-submitted');assert.equal(h.job(job.id).members[0].status,'waiting');assert.equal(h.job(job.id).status,'paused');h.manager.close();
  }
});
test('执行器/owner/平台不匹配明确block，不发送；sending后换owner仍拒绝提交',async()=>{
  for(const options of [{execute:null},{binding:()=>({accountId:'a',platform:'whatsapp',ownerId:'other',ready:true})},{binding:()=>({accountId:'a',platform:'telegram-k',ownerId:'public-owner',ready:true})}]){const h=harness(options),job=createStarted(h,input());await h.manager.tick();assert.equal(h.calls.length,0);assert.equal(h.job(job.id).status,'blocked');h.manager.close();}
  let reads=0;const h=harness({binding:async accountId=>({accountId,platform:'whatsapp',ownerId:++reads===1?'public-owner':'changed',ready:true})}),job=createStarted(h,input());await h.manager.tick();assert.equal(h.calls.length,0);assert.equal(h.job(job.id).members[0].status,'fail');assert.equal(h.job(job.id).members[0].submitted,false);h.manager.close();
});
test('媒体未支持时不静默跳过；只有完整媒体提交回执才计作submitted而非送达',async()=>{
  const unsupported=harness(),u=unsupported.manager.create(input({mediaList:[{id:'file'}]})),before=unsupported.manager.snapshot(),writes=unsupported.writes.length;
  for(const command of ['resume','start'])assert.throws(()=>unsupported.manager[command](u.id),/附件格式.*原文件仍保留.*PNG\/JPEG\/GIF\/WebP/);
  assert.deepEqual(unsupported.manager.snapshot(),before);assert.equal(unsupported.writes.length,writes);assert.equal(unsupported.calls.length,0);
  const old=clone(unsupported.saved);old.jobs[0].status='waiting';const restored=harness({initial:old});await restored.manager.tick();assert.equal(restored.calls.length,0);assert.equal(restored.job(u.id).reasonCode,'media-unsupported');assert.deepEqual(restored.job(u.id).mediaList,[{id:'file'}]);restored.manager.close();unsupported.manager.close();
  const h=harness({supportsMedia:true,execute:async request=>{assert.deepEqual(request.mediaList,[{id:'file',assetId:'public-asset'}]);return{submitted:true,mediaSubmitted:1,receipts:[{index:0,assetId:'public-asset',status:'submitted',messageId:'public-ACK'}]};}}),job=createStarted(h,input({targets:['one'],mediaList:[{id:'file',assetId:'public-asset'}]}));await h.manager.tick();const completed=h.writes.flatMap(state=>state.jobs).find(value=>value.id===job.id&&value.members[0].status==='complete');assert.equal(completed.members[0].reasonCode,'platform-submitted');assert.equal(completed.members[0].submitted,true);assert.equal(h.job(job.id),undefined);h.manager.close();
});

test('媒体部分提交的逐项回执持久化，重启保留未明与已提交项，不自动重放',async()=>{
 const media=[{id:'item-1',assetId:'asset-1'},{id:'item-2',assetId:'asset-2'}],h=harness({supportsMedia:true,execute:async()=>({submitted:false,uncertain:true,mediaSubmitted:1,code:'native-media-result-uncertain',receipts:[{index:0,assetId:'asset-1',status:'submitted',messageId:'public-message-1'},{index:1,assetId:'asset-2',status:'uncertain'}]})}),job=createStarted(h,input({targets:['one'],mediaList:media}));await h.manager.tick();
 assert.equal(h.job(job.id).members[0].status,'uncertain');assert.equal(h.job(job.id).members[0].mediaResults[0].messageId,'public-message-1');const restored=harness({initial:h.saved});assert.deepEqual(restored.job(job.id).members[0].mediaResults,h.job(job.id).members[0].mediaResults);await restored.manager.tick();assert.equal(restored.calls.length,0);assert.throws(()=>restored.manager.resume(job.id),/核对/);assert.throws(()=>restored.manager.resolveUncertain(job.id,'one','not-submitted'),/已有媒体明确提交/);assert.equal(restored.job(job.id).members[0].status,'uncertain');h.manager.close();restored.manager.close();
});

test('伪造悬空媒体回执不提升完成，WA canonical号码来源拒绝跨对象和getter',async()=>{
 const h=harness({supportsMedia:true,execute:async()=>({submitted:true,mediaSubmitted:1,receipts:[{index:0,assetId:'wrong-asset',status:'submitted',messageId:'public-id'}]})}),job=createStarted(h,input({targets:['one'],mediaList:[{id:'item',assetId:'asset'}]}));await h.manager.tick();assert.equal(h.job(job.id).members[0].status,'uncertain');h.manager.close();
 const saved=harness(),j=saved.manager.create(input({targets:['900@lid'],targetReferences:{'900@lid':'1234'}}));assert.deepEqual(j.targetReferences,{'900@lid':'1234'});assert.throws(()=>saved.manager.create(input({targets:['900@lid'],targetReferences:{'901@lid':'1234'}})),/引用/);let called=0;const refs={};Object.defineProperty(refs,'900@lid',{enumerable:true,get(){called++;return'1234';}});assert.throws(()=>saved.manager.create(input({targets:['900@lid'],targetReferences:refs})),/引用/);assert.equal(called,0);saved.manager.close();
});

test('首媒体ACK先落盘，超时后完整晚ACK且原执行结束才恢复后续对象，不重发已提交项',async()=>{
 let release,entered;const ready=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve),media=[{id:'one',assetId:'asset-one'},{id:'two',assetId:'asset-two'}];
 const h=harness({supportsMedia:true,execute:async request=>{assert.equal(request.markPreparing(),true);assert.equal(request.beginSubmit(),true);assert.equal(request.recordMediaProgress({index:0,assetId:'asset-one',status:'uncertain'}),true);assert.equal(request.recordMediaProgress({index:0,assetId:'asset-one',status:'submitted',messageId:'public-ACK-1'}),true);assert.equal(request.recordMediaProgress({index:1,assetId:'asset-two',status:'uncertain'}),true);entered();await gate;assert.equal(request.recordMediaProgress({index:1,assetId:'asset-two',status:'submitted',messageId:'public-ACK-2'}),true);return{submitted:true,mediaSubmitted:2};}}),job=createStarted(h,input({mediaList:media}));
 const running=h.manager.tick();await ready;assert.equal(h.saved.jobs[0].members[0].mediaResults[0].status,'submitted');const timeout=[...h.timers.values()].find(value=>value.ms===60000);assert.ok(timeout);timeout.fn();await running;assert.equal(h.job(job.id).members[0].status,'uncertain');assert.equal(h.job(job.id).members[0].mediaResults[0].messageId,'public-ACK-1');assert.throws(()=>h.manager.resolveUncertain(job.id,'one','not-submitted'),/未明|尚未结束/);release();await flush();assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.job(job.id).members[0].mediaResults[1].messageId,'public-ACK-2');assert.equal(h.job(job.id).status,'waiting');assert.deepEqual(h.job(job.id).progressUids,['two']);assert.equal(h.calls.length,1);assert.equal(h.manager.lateExecutions.size,0);h.manager.close();
});

const executionTimer=h=>{const timer=[...h.timers.entries()].find(([,value])=>value.ms===60000);assert.ok(timer,'execution deadline exists');return timer;};
const fireExecutionTimeout=h=>{const [id,timer]=executionTimer(h);h.timers.delete(id);timer.fn();};

test('文字任务34/41后超时，原执行确认结束后只继续剩余目标',async t=>{
  const held=deferred(),targets=Array.from({length:41},(_,index)=>'public-target-'+index);
  const h=harness({execute:request=>request.uid===targets[34]?held.promise:{submitted:true}}),job=createStarted(h,input({targets,stepMin:1,stepMax:1}));t.after(()=>{held.resolve({submitted:true});h.manager.close();});
  for(let index=0;index<34;index++){await h.manager.tick();h.clock+=1000;}
  const running=h.manager.tick();await flush();fireExecutionTimeout(h);await running;
  assert.equal(h.job(job.id).members.filter(member=>member.status==='complete').length,34);assert.equal(h.job(job.id).members[34].status,'uncertain');assert.equal(h.job(job.id).status,'waiting');await h.manager.tick();assert.equal(h.calls.length,35);
  held.resolve({submitted:true});await flush();assert.equal(h.job(job.id).members[34].status,'complete');assert.equal(h.job(job.id).status,'waiting');
  for(let index=35;index<41;index++){h.clock+=1000;await h.manager.tick();}
  assert.deepEqual(h.calls.map(request=>request.uid),targets);assert.equal(h.job(job.id),undefined);assert.equal(h.manager.lateExecutions.size,0);
});

test('全部附件晚ACK可确认成员完成，但同目标占用保留至原execute完整返回',async t=>{
  const held=deferred(),media=[{assetId:'public-one'},{assetId:'public-two'}];let request;
  const h=harness({supportsMedia:true,execute:value=>{request=value;request.markPreparing();request.beginSubmit();return held.promise;}}),job=createStarted(h,input({mediaList:media}));t.after(()=>{held.resolve({submitted:true,mediaSubmitted:2});h.manager.close();});
  const running=h.manager.tick();await flush();fireExecutionTimeout(h);await running;
  for(let index=0;index<2;index++)request.recordMediaProgress({index,assetId:media[index].assetId,status:'submitted',messageId:'public-late-'+index});
  await h.manager.tick();assert.equal(h.job(job.id).status,'waiting');assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.manager.memberBusy(job.id,'one'),true);assert.equal(h.manager.targetBusy('a','one'),true);assert.equal(h.calls.length,1);
  held.resolve({submitted:true,mediaSubmitted:2});await flush();assert.equal(h.job(job.id).status,'waiting');assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.calls.length,1);
});

for(const variant of ['count-only','partial','wrong-asset','duplicate-index','conflicting-id','uncertain','inconsistent','rejected'])test('迟到媒体结果'+variant+'保留该对象未明，原执行结束后其他对象继续',async t=>{
  const held=deferred(),media=[{assetId:'public-one'},{assetId:'public-two'}];let request;
  const h=harness({supportsMedia:true,execute:value=>{request=value;request.markPreparing();request.beginSubmit();return held.promise;}}),job=createStarted(h,input({mediaList:media}));t.after(()=>{held.resolve({submitted:false});h.manager.close();});
  const running=h.manager.tick();await flush();fireExecutionTimeout(h);await running;
  const receipts=media.map((item,index)=>({index,assetId:item.assetId,status:'submitted',messageId:'public-'+index}));let result={submitted:true,mediaSubmitted:2,receipts};
  if(variant==='count-only')delete result.receipts;
  if(variant==='partial')result.receipts=receipts.slice(0,1);
  if(variant==='wrong-asset')receipts[1].assetId='public-other';
  if(variant==='duplicate-index')result.receipts=[receipts[0],receipts[0]];
  if(variant==='conflicting-id'){request.recordMediaProgress(receipts[0]);receipts[0]={...receipts[0],messageId:'public-conflict'};}
  if(variant==='uncertain')result.uncertain=true;
  if(variant==='inconsistent')result.state='not-submitted';
  if(variant==='rejected')held.reject(Error('public native failure'));else held.resolve(result);
  await flush();assert.equal(h.job(job.id).status,'waiting');assert.equal(h.job(job.id).members[0].status,'uncertain');assert.equal(h.calls.length,1);assert.equal(h.manager.lateExecutions.size,0);
  h.clock=h.job(job.id).nextRunAt;await h.manager.tick();assert.deepEqual(h.calls.map(value=>value.uid),['one','two']);assert.equal(h.job(job.id).members[0].status,'uncertain');
});

for(const action of ['pause','stop','accountUnavailable','close'])for(const timing of ['before-timeout','after-timeout'])test(action+' '+timing+'撤销晚确认自动恢复',async t=>{
  const held=deferred(),h=harness({execute:()=>held.promise}),job=createStarted(h,input());t.after(()=>{held.resolve({submitted:true});h.manager.close();});
  const running=h.manager.tick();await flush();
  const act=async()=>{if(action==='accountUnavailable')await h.manager.accountUnavailable('a');else if(action==='close')await h.manager.close();else h.manager[action](job.id);};
  if(timing==='before-timeout')await act();
  if(!h.calls[0].signal.aborted)fireExecutionTimeout(h);await running;
  if(timing==='after-timeout')await act();
  held.resolve({submitted:true});await flush();if(!h.manager.closed)await h.manager.tick();
  assert.equal(h.calls.length,1);assert.notEqual(h.job(job.id)?.status,'waiting');assert.equal(h.manager.lateExecutions.size,0);
});

test('新来信等普通状态通知不续期；beginSubmit和不同附件首次耐久ACK才续期',async t=>{
  const held=deferred(),media=[{assetId:'public-one'},{assetId:'public-two'}];let request;
  const h=harness({supportsMedia:true,execute:value=>{request=value;request.markPreparing();return held.promise;}}),job=createStarted(h,input({mediaList:media}));t.after(()=>{held.resolve({submitted:false});h.manager.close();});
  const running=h.manager.tick();await flush();const initial=executionTimer(h)[0];
  h.clock+=59000;assert.equal(request.beginSubmit(),true);const native=executionTimer(h)[0];assert.notEqual(native,initial);assert.equal(request.beginSubmit(),true);assert.equal(executionTimer(h)[0],native);
  h.clock+=59000;const receipt={index:0,assetId:'public-one',status:'submitted',messageId:'public-first'};assert.equal(request.recordMediaProgress(receipt),true);const firstAck=executionTimer(h)[0];assert.notEqual(firstAck,native);
  for(let index=0;index<25;index++){h.clock+=1000;h.manager.notify();h.manager.wake();assert.equal(request.recordMediaProgress(receipt),true);assert.equal(request.recordMediaProgress({index:1,assetId:'public-two',status:'uncertain'}),true);assert.equal(executionTimer(h)[0],firstAck);}
  h.clock+=34000;request.recordMediaProgress({index:1,assetId:'public-two',status:'submitted',messageId:'public-second'});assert.notEqual(executionTimer(h)[0],firstAck);assert.equal(h.calls.length,1);assert.equal(request.signal.aborted,false);
  held.resolve({submitted:true,mediaSubmitted:2});await running;assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.job(job.id).status,'waiting');assert.equal(h.manager.lateExecutions.size,0);
});

test('只有本次有效媒体阶段首次推进才续期，普通来信、重复阶段与非法阶段不续期',async t=>{
  const held=deferred(),media=[{assetId:'public-first'},{assetId:'public-second'}];let request;
  const h=harness({supportsMedia:true,execute:value=>{request=value;request.markPreparing();return held.promise;}}),job=createStarted(h,input({targets:['one'],mediaList:media}));t.after(()=>{held.resolve({submitted:false});h.manager.close();});
  const running=h.manager.tick();await flush();let prior=executionTimer(h)[0];
  for(const phase of ['read-verify','media-transfer','native-prepare','durable-intent']){
    request.markMediaPhase({phase,index:0});const current=executionTimer(h)[0];assert.notEqual(current,prior);request.markMediaPhase({phase,index:0});assert.equal(executionTimer(h)[0],current);h.manager.notify();assert.equal(executionTimer(h)[0],current);prior=current;
  }
  assert.throws(()=>request.markMediaPhase({phase:'incoming-message',index:0}),/阶段/);assert.throws(()=>request.markMediaPhase({phase:'media-transfer',index:2}),/阶段/);assert.equal(executionTimer(h)[0],prior);
  request.markMediaPhase({phase:'media-transfer',index:1});assert.notEqual(executionTimer(h)[0],prior);assert.equal(request.beginSubmit(),true);request.markMediaPhase({phase:'native-submit',index:1});fireExecutionTimeout(h);await running;
  const member=h.job(job.id).members[0];assert.equal(member.reasonCode,'execution-timeout');assert.equal(member.executionPhase,'native-submit');assert.equal(member.status,'uncertain');assert.equal(h.calls.length,1);
});

test('晚结果只更新成员事实，不能清除已存在的非uncertain阻塞原因',async t=>{
  const held=deferred(),h=harness({execute:()=>held.promise}),job=createStarted(h,input());t.after(()=>{held.resolve({submitted:true});h.manager.close();});
  const running=h.manager.tick();await flush();fireExecutionTimeout(h);await running;
  h.manager.mutate(state=>{const job=state.jobs[0];job.status='blocked';job.reasonCode='binding-changed';});held.resolve({submitted:true});await flush();
  assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.job(job.id).status,'blocked');assert.equal(h.job(job.id).reasonCode,'binding-changed');assert.equal(h.manager.accountBusy('a'),false);await h.manager.tick();assert.equal(h.calls.length,1);
});

test('ACK落盘失败不续期、不接收晚成功自动恢复；恢复存储仍保留未明',async t=>{
  const held=deferred();let request;const h=harness({supportsMedia:true,execute:value=>{request=value;request.markPreparing();request.beginSubmit();return held.promise;}}),job=createStarted(h,input({mediaList:[{assetId:'public-one'}]}));t.after(()=>{held.resolve({submitted:true,mediaSubmitted:1});h.manager.close();});
  const running=h.manager.tick();await flush();const deadline=executionTimer(h)[0];h.fail=true;
  assert.throws(()=>request.recordMediaProgress({index:0,assetId:'public-one',status:'submitted',messageId:'public-durable'}),/disk failure/);assert.equal(executionTimer(h)[0],deadline);assert.equal(h.manager.halted,true);
  fireExecutionTimeout(h);await running;held.resolve({submitted:true,mediaSubmitted:1});await flush();h.fail=false;h.manager.retryPersistence();await h.manager.tick();assert.equal(h.job(job.id).status,'blocked');assert.equal(h.job(job.id).members[0].status,'uncertain');assert.equal(h.calls.length,1);assert.equal(h.manager.lateExecutions.size,0);
});

test('迟到完整ACK恢复写盘失败会halt，保存已确认事实但恢复存储前不继续发送',async t=>{
  const held=deferred(),h=harness({execute:()=>held.promise}),job=createStarted(h,input());t.after(()=>{held.resolve({submitted:true});h.manager.close();});
  const running=h.manager.tick();await flush();fireExecutionTimeout(h);await running;h.fail=true;held.resolve({submitted:true});await flush();
  assert.equal(h.manager.halted,true);assert.equal(h.manager.storageError,'persistence-failed');assert.equal(h.job(job.id).members[0].status,'uncertain');assert.equal(h.manager.pendingState.jobs[0].members[0].status,'complete');await h.manager.tick();assert.equal(h.calls.length,1);
  h.fail=false;h.manager.retryPersistence();assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.manager.lateExecutions.size,0);
});

test('原执行未settled不许人工核对；settled后旧attempt回调不得污染新attempt',async t=>{
  const first=deferred(),second=deferred(),h=harness({supportsMedia:true,execute:request=>{request.markPreparing();request.beginSubmit();return h.calls.length===1?first.promise:second.promise;}}),job=createStarted(h,input({mediaList:[{assetId:'public-one'}]}));t.after(()=>{first.resolve({uncertain:true});second.resolve({submitted:false});h.manager.close();});
  const oldRun=h.manager.tick();await flush();fireExecutionTimeout(h);await oldRun;const oldAttempt=h.job(job.id).members[0].attemptId;
  assert.throws(()=>h.manager.resolveUncertain(job.id,'one','not-submitted'),/未明|尚未结束/);first.resolve({uncertain:true});await flush();assert.equal(h.manager.accountBusy('a'),false);
  h.manager.resolveUncertain(job.id,'one','not-submitted');h.manager.resume(job.id);const newRun=h.manager.tick();await flush();const newAttempt=h.job(job.id).members[0].attemptId;assert.notEqual(newAttempt,oldAttempt);
  assert.equal(h.calls[0].recordMediaProgress({index:0,assetId:'public-one',status:'submitted',messageId:'public-stale'}),false);assert.equal(h.calls[0].beginSubmit(),false);assert.equal(h.job(job.id).members[0].attemptId,newAttempt);assert.equal(h.job(job.id).members[0].status,'sending');assert.equal(h.calls.length,2);
  second.resolve({submitted:false});await newRun;assert.equal(h.job(job.id).members[0].status,'fail');
});

test('晚媒体成功不得把已applied的TG本地同步状态回退为pending',async t=>{
  const held=deferred();let request;const h=harness({binding:tgBinding,supportsMedia:true,execute:value=>{request=value;request.markPreparing();request.beginSubmit();return held.promise;}}),job=createStarted(h,input({platform:'telegram-k',targets:['menu_1','menu_2'],mediaList:[{assetId:'public-one'}]}));t.after(()=>{held.resolve({submitted:false});h.manager.close();});
  const running=h.manager.tick();await flush();fireExecutionTimeout(h);await running;
  const receipt={index:0,assetId:'public-one',status:'submitted',messageId:'public-server-id',localUpdateState:'pending',localUpdateId:request.attemptId+':0'};
  request.recordMediaProgress(receipt);h.manager.updateMediaLocalState({jobId:job.id,accountId:'a',ownerId:'public-owner',uid:'menu_1',attemptId:request.attemptId,index:0,assetId:'public-one',localUpdateId:receipt.localUpdateId,state:'applied'});
  held.resolve({submitted:true,mediaSubmitted:1,receipts:[receipt]});await flush();assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.job(job.id).members[0].mediaResults[0].localUpdateState,'applied');
});

test('异步ACK只有耐久保存成功后续期，暂停写盘排队时也撤销晚恢复',async t=>{
  const timers=new Map();let nextTimer=0,request;const held=deferred(),h=asyncStorageHarness({supportsMedia:true,execute:value=>{request=value;request.markPreparing();return held.promise;},setTimer:(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,ms});return id;},clearTimer:id=>timers.delete(id)});h.timers=timers;
  const job=await h.manager.create(input({mediaList:[{assetId:'public-one'}]}));await h.manager.resume(job.id);t.after(()=>{h.hold=false;for(const item of h.held)item.resolve();held.resolve({submitted:false});return h.manager.close();});
  const running=h.manager.tick();await flush();await request.beginSubmit();const before=executionTimer(h)[0];h.hold=true;
  const saving=request.recordMediaProgress({index:0,assetId:'public-one',status:'submitted',messageId:'public-first'});await flush();assert.equal(executionTimer(h)[0],before);h.hold=false;h.held[0].resolve();await saving;assert.notEqual(executionTimer(h)[0],before);
  fireExecutionTimeout(h);await running;h.hold=true;const prior=h.manager.mutate(state=>{state.jobs[0].title='Public edit';});await flush();const pausing=h.manager.pause(job.id);held.resolve({submitted:true,mediaSubmitted:1});
  h.hold=false;h.held[1].resolve();await prior;await pausing;await flush();assert.equal(h.manager.find(job.id).status,'paused');assert.equal(h.manager.find(job.id).members[0].status,'complete');assert.equal(h.manager.find(job.id).members[0].mediaResults[0].messageId,'public-first');assert.equal(h.calls,1);assert.equal(h.manager.lateExecutions.size,0);
});

test('媒体ACK持久失败冻结pendingState，恢复保留ACK；旧attempt回调不能写入已人工复位成员',async()=>{
 const media=[{id:'one',assetId:'asset-one'}];let callback;
 const h=harness({supportsMedia:true,execute:async(request,h)=>{request.markPreparing();request.beginSubmit();h.fail=true;request.recordMediaProgress({index:0,assetId:'asset-one',status:'submitted',messageId:'public-durable-ACK'});return{submitted:true,mediaSubmitted:1};}}),job=createStarted(h,input({targets:['one'],mediaList:media}));await h.manager.tick();assert.equal(h.manager.halted,true);assert.equal(h.manager.pendingState.jobs[0].members[0].mediaResults[0].messageId,'public-durable-ACK');h.fail=false;h.manager.retryPersistence();assert.equal(h.job(job.id).members[0].mediaResults[0].messageId,'public-durable-ACK');assert.throws(()=>h.manager.resolveUncertain(job.id,'one','not-submitted'),/已有媒体明确提交/);h.manager.close();
 const old=harness({supportsMedia:true,execute:async request=>{request.markPreparing();request.beginSubmit();callback=request.recordMediaProgress;return{uncertain:true,code:'public-unknown'};}}),other=createStarted(old,input({targets:['one'],mediaList:media}));await old.manager.tick();old.manager.resolveUncertain(other.id,'one','not-submitted');assert.equal(callback({index:0,assetId:'asset-one',status:'submitted',messageId:'public-late-old-ACK'}),false);assert.equal(old.job(other.id).members[0].mediaResults,undefined);old.manager.close();
});
test('暂停与停止保留在途结果且禁止下一个目标；运行中不能修改目标或移除记录',async()=>{
  let release;const h=harness({execute:()=>new Promise(resolve=>release=resolve)}),job=createStarted(h,input());const first=h.manager.tick();await flush();assert.ok(release);assert.throws(()=>h.manager.update(job.id,{targets:['wrong']}),/不可改写/);assert.throws(()=>h.manager.remove(job.id),/尚未结束/);h.manager.pause(job.id);release({submitted:true});await first;assert.equal(h.job(job.id).status,'paused');h.clock+=60000;await h.manager.tick();assert.equal(h.calls.length,1);
  h.manager.resume(job.id);const second=h.manager.tick();await flush();h.manager.stop(job.id);release({submitted:true});await second;assert.equal(h.job(job.id).status,'stopped');assert.equal(h.calls.length,2);assert.throws(()=>h.manager.resume(job.id),/已结束/);h.manager.remove(job.id);assert.equal(h.manager.snapshot().jobs.length,0);h.manager.close();
});
test('同账号同目标串行、其他账号可并行；重复tick不重复提交',async()=>{
  const releases=[];const h=harness({execute:()=>new Promise(resolve=>releases.push(resolve))});createStarted(h,input({targets:['shared']}));createStarted(h,input({targets:['shared']}));createStarted(h,input({accountId:'b',targets:['shared']}));const first=h.manager.tick();await flush();assert.equal(h.calls.length,2);await h.manager.tick();assert.equal(h.calls.length,2);for(const resolve of releases)resolve({submitted:true});await first;h.manager.close();
});

test('同账号独立目标每任务每轮选一个，新旧任务都能取得下一个目标',async t=>{
  const h=harness();t.after(()=>h.manager.close());
  const first=createStarted(h,input({targets:['first-1','first-2','first-3'],stepMin:0,stepMax:0}));
  const second=createStarted(h,input({targets:['second-1','second-2','second-3'],stepMin:0,stepMax:0}));
  await h.manager.tick();assert.deepEqual(h.calls.map(request=>request.jobId),[first.id,second.id]);
  const third=createStarted(h,input({targets:['third-1','third-2','third-3'],stepMin:0,stepMax:0}));
  await h.manager.tick();assert.deepEqual(h.calls.slice(2).map(request=>request.jobId),[third.id,first.id,second.id]);
  for(let index=0;index<2;index++)await h.manager.tick();
  for(const [job,prefix]of [[first,'first'],[second,'second'],[third,'third']])assert.deepEqual(h.calls.filter(request=>request.jobId===job.id).map(request=>request.uid),[1,2,3].map(index=>prefix+'-'+index));
});

test('持续创建同账号新任务时，已有到期任务仍在有界轮次内取得下个目标',async t=>{
  const h=harness();t.after(()=>h.manager.close());
  const old=createStarted(h,input({targets:['old-1','old-2','old-3'],stepMin:0,stepMax:0}));
  await h.manager.tick();
  for(let index=0;index<6;index++){
    createStarted(h,input({targets:['new-'+index],stepMin:0,stepMax:0}));
    await h.manager.tick();
  }
  assert.deepEqual(h.calls.filter(request=>request.jobId===old.id).map(request=>request.uid),['old-1','old-2','old-3']);
  assert.deepEqual(h.calls.map(request=>request.uid),['old-1','new-0','old-2','new-1','old-3','new-2','new-3','new-4','new-5']);
});

test('公平轮转保留每任务间隔、定时窗口和暂停停止阻塞条件',async t=>{
  const h=harness();t.after(()=>h.manager.close());
  const due=createStarted(h,input({targets:['due-1','due-2','due-3'],stepMin:10,stepMax:10}));
  await h.manager.tick();assert.equal(h.job(due.id).nextRunAt,11000);
  const scheduled=createStarted(h,input({kind:'cron',execTime:2000,outTime:5000,targets:['scheduled'],stepMin:0,stepMax:0}));
  const expired=createStarted(h,input({kind:'cron',execTime:0,outTime:1500,targets:['expired'],stepMin:0,stepMax:0}));
  const paused=h.manager.create(input({targets:['paused'],stepMin:0,stepMax:0}));
  const stopped=createStarted(h,input({targets:['stopped'],stepMin:0,stepMax:0}));h.manager.stop(stopped.id);
  const blocked=createStarted(h,input({accountId:'blocked-account',targets:['blocked'],stepMin:0,stepMax:0}));
  h.manager.state.jobs.find(job=>job.id===blocked.id).status='blocked';
  h.clock=2000;await h.manager.tick();assert.equal(h.calls.length,1);assert.equal(h.job(expired.id).status,'outTime');
  h.clock=2001;await h.manager.tick();assert.deepEqual(h.calls.map(request=>request.uid),['due-1','scheduled']);
  h.clock=11000;await h.manager.tick();assert.deepEqual(h.calls.map(request=>request.uid),['due-1','scheduled','due-2']);
  assert.equal(h.job(paused.id).status,'paused');assert.equal(h.job(stopped.id).status,'stopped');assert.equal(h.job(blocked.id).status,'blocked');
});

test('公平队列清理被移除任务，同账号不同目标与跨账号均独立在途',async t=>{
  const gates=[],h=harness({execute:()=>{const gate=deferred();gates.push(gate);return gate.promise;}});t.after(()=>{for(const gate of gates)gate.resolve({submitted:true});h.manager.close();});
  const removed=h.manager.create(input({targets:['removed'],stepMin:0,stepMax:0}));await h.manager.tick();h.manager.remove(removed.id);
  const a=createStarted(h,input({targets:['a-1','a-2'],stepMin:0,stepMax:0}));
  const aNew=createStarted(h,input({targets:['a-new-1','a-new-2'],stepMin:0,stepMax:0}));
  const b=createStarted(h,input({accountId:'b',targets:['b-1','b-2'],stepMin:0,stepMax:0}));
  const first=h.manager.tick();await flush();assert.equal(h.calls.length,3);assert.deepEqual(new Set(h.calls.map(request=>request.accountId)),new Set(['a','b']));
  const second=h.manager.tick();await flush();assert.equal(h.calls.length,6);await h.manager.tick();assert.equal(h.calls.length,6);
  assert.equal(h.manager.runtime().pendingMembers.length,6);assert.ok(!h.manager.dispatchQueue(h.clock).order.includes(removed.id));
  for(const job of [a,aNew,b])assert.equal(h.calls.filter(request=>request.jobId===job.id).length,2);
  for(const gate of gates)gate.resolve({submitted:true});await Promise.all([first,second]);
});

test('重试失败成员不能在同账号其他成员仍提交时改变任务或取消当前成员',async()=>{
 const gate=deferred(),h=harness({execute:async request=>{if(request.uid==='one')return{submitted:false,code:'public-not-submitted'};request.markPreparing();await gate.promise;return{submitted:false,code:'public-not-submitted'};}}),job=createStarted(h,input({stepMin:0,stepMax:0}));let pending;
 try{await h.manager.tick();assert.equal(h.job(job.id).members[0].status,'fail');pending=h.manager.tick();await flush();assert.equal(h.calls.length,2);assert.equal(!!activeScope(h.manager,'a'),true);const before=h.manager.snapshot(),writes=h.writes.length;assert.throws(()=>h.manager.retryFailed(job.id,'one'),/当前提交尚未结束/);assert.deepEqual(h.manager.snapshot(),before);assert.equal(h.writes.length,writes);assert.equal(h.calls[1].signal.aborted,false);}
 finally{gate.resolve();if(pending)await pending;h.manager.close();}
});

test('有已提交媒体回执的失败旧成员不能用重试整批再次提交',()=>{
 const h=harness({supportsMedia:true}),job=h.manager.create(input({targets:['one'],mediaList:[{assetId:'public-asset'}]}));
 try{h.manager.mutate(state=>{const current=h.manager.find(job.id,state);current.status='complete';Object.assign(current.members[0],{status:'fail',submitted:false,attemptId:'public-known-ACK-attempt',mediaResults:[{index:0,assetId:'public-asset',status:'submitted',messageId:'public-known-ACK'}]});return current;});const before=h.manager.snapshot(),writes=h.writes.length;assert.throws(()=>h.manager.retryFailed(job.id,'one'),/只有明确未提交/);assert.deepEqual(h.manager.snapshot(),before);assert.equal(h.writes.length,writes);assert.equal(h.calls.length,0);}
 finally{h.manager.close();}
});

test('媒体前项已提交、尾项明确失败时只重试剩余项并保留attempt和TG本地同步关联',async t=>{
  const media=[{assetId:'public-first'},{assetId:'public-tail'}],native=[];
  const h=harness({binding:tgBinding,supportsMedia:true,execute:request=>{
    request.markPreparing();request.beginSubmit();
    const previous=request.mediaResults||[];
    if(!previous.length){native.push(0);return{submitted:false,code:'public-tail-rejected',receipts:[{index:0,assetId:media[0].assetId,status:'submitted',messageId:'public-first-created',localUpdateState:'pending',localUpdateId:request.attemptId+':0'},{index:1,assetId:media[1].assetId,status:'not-submitted'}]};}
    assert.equal(previous[0].messageId,'public-first-created');assert.equal(previous[0].localUpdateState,'applied');native.push(1);
    return{submitted:true,receipts:[...previous.filter(value=>value.status==='submitted'),{index:1,assetId:media[1].assetId,status:'submitted',messageId:'public-tail-created'}]};
  }}),job=createStarted(h,input({platform:'telegram-k',targets:['menu_456'],mediaList:media,stepMin:0,stepMax:0}));t.after(()=>h.manager.close());
  await h.manager.tick();let member=h.job(job.id).members[0];const attemptId=member.attemptId;assert.equal(member.status,'fail');assert.equal(member.submitted,null);
  h.manager.retryFailed(job.id,'menu_456');member=h.job(job.id).members[0];assert.equal(member.status,'waiting');assert.equal(member.attemptId,attemptId);assert.equal(member.mediaResults[0].messageId,'public-first-created');
  assert.equal(h.manager.updateMediaLocalState({jobId:job.id,accountId:'a',ownerId:'public-owner',uid:'menu_456',attemptId,index:0,assetId:media[0].assetId,localUpdateId:attemptId+':0',state:'applied'}).updated,true);
  h.manager.resume(job.id);await h.manager.tick();assert.deepEqual(native,[0,1]);assert.equal(h.calls.length,2);assert.equal(h.calls[1].attemptId,attemptId);assert.equal(h.job(job.id),undefined);
});

test('暂停保留前项已提交事实，明确取消尾项后resume不重发前项',async t=>{
  const gate=deferred(),media=[{assetId:'public-first'},{assetId:'public-tail'}],native=[];let request;
  const h=harness({supportsMedia:true,execute:async value=>{
    request=value;request.markPreparing();request.beginSubmit();
    if(!request.mediaResults?.some(value=>value.status==='submitted')){
      native.push(0);await request.recordMediaProgress({index:0,assetId:media[0].assetId,status:'submitted',messageId:'public-first-created'});
      await request.recordMediaProgress({index:1,assetId:media[1].assetId,status:'uncertain'});await gate.promise;
      assert.equal(request.beginSubmit(),false);await request.recordMediaProgress({index:1,assetId:media[1].assetId,status:'not-submitted'});
      return{submitted:false,code:'cancelled-before-submit'};
    }
    assert.equal(request.mediaResults[0].messageId,'public-first-created');native.push(1);await request.recordMediaProgress({index:1,assetId:media[1].assetId,status:'submitted',messageId:'public-tail-created'});return{submitted:true};
  }}),job=createStarted(h,input({targets:['one'],mediaList:media,stepMin:0,stepMax:0}));t.after(()=>{gate.resolve();h.manager.close();});
  const running=h.manager.tick();await flush();const attemptId=request.attemptId;h.manager.pause(job.id);assert.equal(h.job(job.id).status,'paused');gate.resolve();await running;
  const paused=h.job(job.id);assert.equal(paused.status,'paused');assert.equal(paused.members[0].status,'waiting');assert.equal(paused.members[0].mediaResults[0].messageId,'public-first-created');assert.equal(paused.members[0].mediaResults[1].status,'not-submitted');await h.manager.tick();assert.deepEqual(native,[0]);
  h.manager.resume(job.id);await h.manager.tick();assert.deepEqual(native,[0,1]);assert.equal(h.calls[1].attemptId,attemptId);assert.equal(h.job(job.id),undefined);
});

test('持久化原生意图可回滚为明确未提交，不残留unknown或凭空计成功',async t=>{
  const h=harness({supportsMedia:true,execute:async request=>{
    request.markPreparing();request.beginSubmit();await request.recordMediaProgress({index:0,assetId:'public-asset',status:'uncertain'});
    assert.equal(h.saved.jobs[0].members[0].mediaResults[0].status,'uncertain');await request.recordMediaProgress({index:0,assetId:'public-asset',status:'not-submitted'});return{submitted:false,code:'public-native-precheck-rejected'};
  }}),job=createStarted(h,input({targets:['one'],mediaList:[{assetId:'public-asset'}]}));t.after(()=>h.manager.close());
  await h.manager.tick();const member=h.job(job.id).members[0];assert.equal(member.status,'fail');assert.equal(member.submitted,false);assert.deepEqual(member.mediaResults,[{index:0,assetId:'public-asset',status:'not-submitted'}]);
  h.manager.retryFailed(job.id,'one');assert.equal(h.job(job.id).status,'paused');assert.equal(h.job(job.id).members[0].status,'waiting');assert.equal(h.calls.length,1);
});

test('恢复持久化后唤醒原已授权waiting任务，但失败操作的paused任务不自动开始',async()=>{
 const h=harness({execute:async request=>request.accountId==='u'?{uncertain:true,code:'public-uncertain'}:{submitted:true}}),uncertain=createStarted(h,input({accountId:'u',targets:['old']}));await h.manager.tick();const paused=createStarted(h,input({accountId:'a',targets:['one']})),waiting=createStarted(h,input({accountId:'b',targets:['two']}));h.manager.start();
 try{h.fail=true;assert.throws(()=>h.manager.pause(paused.id),/disk failure/);assert.equal(h.manager.halted,true);assert.equal(h.timers.size,0);h.fail=false;h.manager.retryPersistence();assert.equal(h.job(paused.id).status,'paused');assert.equal(h.job(waiting.id).status,'waiting');const entry=[...h.timers].find(([,timer])=>timer.ms===0);assert.ok(entry,'storage recovery must rearm the scheduler for previously authorized work');h.timers.delete(entry[0]);entry[1].fn();await flush();await flush();assert.deepEqual(h.calls.map(request=>request.accountId),['u','b']);assert.equal(h.job(paused.id).status,'paused');assert.equal(h.job(uncertain.id).status,'blocked');assert.equal(h.job(uncertain.id).members[0].status,'uncertain');}
 finally{h.manager.close();}
});

test('异步恢复持久化必须耐久ACK后才重新挂调度计时器',async()=>{
 const timers=new Map();let timerId=0;const h=asyncStorageHarness({setTimer:(fn,ms)=>{const id=++timerId;timers.set(id,{fn,ms});return id;},clearTimer:id=>timers.delete(id)}),paused=await h.manager.create(input({accountId:'a',targets:['one']})),waiting=await h.manager.create(input({accountId:'b',targets:['two']}));await h.manager.resume(paused.id);await h.manager.resume(waiting.id);h.manager.start();
 try{h.hold=true;const failed=h.manager.pause(paused.id);h.held[0].reject(Error('public disk failure'));await assert.rejects(failed,/disk failure/);assert.equal(timers.size,0);const restoring=h.manager.retryPersistence();assert.equal(h.held.length,2);assert.equal(h.manager.halted,true);assert.equal(timers.size,0);assert.equal(h.calls,0);h.hold=false;h.held[1].resolve();await restoring;assert.equal(h.manager.halted,false);assert.ok([...timers.values()].some(timer=>timer.ms===0));assert.equal(h.saved.jobs.find(job=>job.id===paused.id).status,'paused');assert.equal(h.saved.jobs.find(job=>job.id===waiting.id).status,'waiting');assert.equal(h.calls,0);}
 finally{h.hold=false;for(const gate of h.held)gate.resolve();await h.manager.close();}
});
test('立即开始每日按首次计划时刻滚动，提前不发且错过多天不补发',async t=>{
  const at=new Date(2026,9,27,10,0,0).getTime(),dayAt=days=>{const value=new Date(at);value.setDate(value.getDate()+days);return value.getTime();},h=harness({now:at}),job=createStarted(h,input({kind:'cron',sendType:'immediately',dailySend:'everyDay',targets:['one']}));t.after(()=>h.manager.close());
  await h.manager.tick();assert.equal(h.calls.length,1);assert.equal(h.job(job.id).status,'complete');
  h.clock=dayAt(1)-1;await h.manager.tick();assert.equal(h.calls.length,1);assert.equal(h.job(job.id).execTime,dayAt(1));
  h.clock=dayAt(1);await h.manager.tick();assert.equal(h.calls.length,2);assert.notEqual(h.calls[0].attemptId,h.calls[1].attemptId);
  h.clock=dayAt(5)+1000;await h.manager.tick();assert.equal(h.calls.length,3);assert.equal(h.job(job.id).execTime,dayAt(5));await h.manager.tick();assert.equal(h.calls.length,3);
});
for(const intent of ['pause','stop'])test('立即开始每日保留'+intent+'意图，恢复暂停后仍按原时刻跨日',async t=>{
  const at=new Date(2026,9,27,10,0,0).getTime(),day=86400000,h=harness({now:at}),job=createStarted(h,input({kind:'cron',sendType:'immediately',dailySend:'everyDay',targets:['one']}));t.after(()=>h.manager.close());
  h.manager[intent](job.id);h.clock=at+3*day+1000;await h.manager.tick();assert.equal(h.calls.length,0);assert.equal(h.job(job.id).execTime,at);assert.equal(h.job(job.id).status,intent==='pause'?'paused':'stopped');
  if(intent==='pause'){h.manager.resume(job.id);await h.manager.tick();assert.equal(h.calls.length,1);assert.equal(h.job(job.id).execTime,at+3*day);}
});
test('立即开始每日的未明发送跨日仍保留attempt，不能滚动后再次发送',async t=>{
  const at=new Date(2026,9,27,10,0,0).getTime(),h=harness({now:at,execute:async()=>({uncertain:true})}),job=createStarted(h,input({kind:'cron',sendType:'immediately',dailySend:'everyDay',targets:['one']}));t.after(()=>h.manager.close());
  await h.manager.tick();const attempt=h.job(job.id).members[0].attemptId;h.clock=at+3*86400000;await h.manager.tick();assert.equal(h.calls.length,1);assert.equal(h.job(job.id).status,'blocked');assert.equal(h.job(job.id).execTime,at);assert.equal(h.job(job.id).members[0].attemptId,attempt);
});
test('指定日期严格执行边界、过期不补发，每日完成后下一天重新冻结待发成员',async()=>{
  const h=harness(),scheduled=createStarted(h,input({kind:'cron',sendType:'scheduled',execTime:2000,outTime:5000,targets:['one'],dailySend:'once'}));h.clock=2000;await h.manager.tick();assert.equal(h.calls.length,0);h.clock=2001;await h.manager.tick();assert.equal(h.calls.length,1);assert.equal(h.job(scheduled.id),undefined);
  const expired=createStarted(h,input({kind:'cron',sendType:'scheduled',execTime:3000,outTime:5000}));h.clock=5000;await h.manager.tick();assert.equal(h.job(expired.id).status,'outTime');assert.equal(h.calls.length,1);h.manager.close();
  const at=new Date(2026,9,27,10,0,0).getTime(),daily=harness({now:at+1}),job=createStarted(daily,input({kind:'cron',sendType:'scheduled',dailySend:'everyDay',execTime:at,outTime:at+3600000,targets:['one']}));await daily.manager.tick();assert.equal(daily.job(job.id).status,'complete');daily.clock=at+86400000+1;await daily.manager.tick();assert.equal(daily.calls.length,2);assert.equal(daily.job(job.id).membersRecord.length,0);assert.ok(daily.calls[1].attemptId!==daily.calls[0].attemptId);daily.manager.close();
});
for(const targets of [['one'],['one','two']])test('每日任务过期不滚动未决原生提交，结算后归档完整旧周期 '+targets.length+'成员',async t=>{
  const gate=deferred(),entered=deferred(),media=[{id:'public-item',assetId:'public-asset'}];
  const h=harness({now:2001,supportsMedia:true,execute:async request=>{
    assert.equal(request.markPreparing(),true);assert.equal(request.beginSubmit(),true);
    assert.equal(request.recordMediaProgress({index:0,assetId:'public-asset',status:'submitted',messageId:'public-ack-before-expiry'}),true);
    entered.resolve();await gate.promise;return{submitted:true,mediaSubmitted:1};
  }}),job=createStarted(h,input({kind:'cron',dailySend:'everyDay',execTime:2000,outTime:3000,targets,mediaList:media,stepMin:0,stepMax:0}));
  t.after(()=>{gate.resolve();h.manager.close();});const work=h.manager.tick();await entered.promise;
  const attempt=h.job(job.id).members[0].attemptId;h.clock=3001;await h.manager.tick();
  assert.equal(h.job(job.id).execTime,2000);assert.equal(h.job(job.id).members[0].attemptId,attempt);assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.manager.jobBusy(job.id),true);
  gate.resolve();await work;assert.equal(h.job(job.id).members[0].submitted,true);
  const completed=h.job(job.id);assert.equal(completed.members[0].attemptId,attempt);assert.equal(completed.members[0].mediaResults[0].messageId,'public-ack-before-expiry');
  await h.manager.tick();const rolled=h.job(job.id);assert.ok(rolled.execTime>h.clock);assert.equal(h.calls.length,1);assert.equal(rolled.membersRecord.length,targets.length>1?1:0);
  if(targets.length>1){const old=rolled.membersRecord[0];assert.equal(old.execTime,2000);assert.equal(old.members[0].attemptId,attempt);assert.equal(old.members[0].mediaResults[0].messageId,'public-ack-before-expiry');assert.equal(old.members[0].submitted,true);assert.equal(old.members[1].status,'waiting');}
  assert.ok(rolled.members.every(member=>member.status==='waiting'&&member.attemptId===undefined));
  await h.manager.tick();assert.equal(h.job(job.id).membersRecord.length,targets.length>1?1:0);assert.equal(h.calls.length,1);
});
test('每日原生提交过期后未明仍阻塞，禁止滚到次日删除attempt或已知媒体ACK',async t=>{
  const gate=deferred(),entered=deferred(),h=harness({now:2001,supportsMedia:true,execute:async request=>{
    request.markPreparing();request.beginSubmit();request.recordMediaProgress({index:0,assetId:'public-asset',status:'submitted',messageId:'public-partial-ack'});entered.resolve();await gate.promise;return{uncertain:true,mediaSubmitted:1};
  }}),job=createStarted(h,input({kind:'cron',dailySend:'everyDay',execTime:2000,outTime:3000,targets:['one'],mediaList:[{id:'public-item',assetId:'public-asset'},{id:'public-pending',assetId:'public-pending-asset'}]}));
  t.after(()=>{gate.resolve();h.manager.close();});const work=h.manager.tick();await entered.promise;const attempt=h.job(job.id).members[0].attemptId;h.clock=3001;await h.manager.tick();gate.resolve();await work;
  h.clock+=86400000;await h.manager.tick();const kept=h.job(job.id);assert.equal(kept.execTime,2000);assert.equal(kept.status,'blocked');assert.equal(kept.members[0].attemptId,attempt);assert.equal(kept.members[0].mediaResults[0].messageId,'public-partial-ack');assert.equal(h.calls.length,1);
});
test('明确失败记录保留至用户重试成功；一次性任务全部确认后清理，不重复提交',async()=>{
  let fail=true;const h=harness({execute:async()=>({submitted:!fail})}),job=createStarted(h,input({targets:['one'],stepMin:0,stepMax:0}));await h.manager.tick();assert.equal(h.job(job.id).membersRecord.length,1);
  const oldAttempt=h.job(job.id).members[0].attemptId;fail=false;h.manager.retryFailed(job.id,'one');h.manager.resume(job.id);await h.manager.tick();
  assert.equal(h.job(job.id),undefined);assert.equal(h.calls.length,2);assert.notEqual(h.calls[1].attemptId,oldAttempt);assert.ok(h.writes.some(state=>state.jobs.some(value=>value.members[0].status==='complete'&&value.membersRecord[0].members[0].attemptId===oldAttempt)));await h.manager.tick();assert.equal(h.calls.length,2);h.manager.close();
});
for(const stage of ['first-binding','second-binding','preparing'])test('定时窗口在'+stage+'等待时过期，不能开始新的原生提交',async t=>{
  const gate=deferred(),entered=deferred();let bindings=0,native=0;
  const h=harness({now:2001,binding:async accountId=>{bindings++;if(stage==='first-binding'&&bindings===1||stage==='second-binding'&&bindings===2){entered.resolve();await gate.promise;}return{accountId,platform:'whatsapp',ownerId:'public-owner',ready:true};},execute:async request=>{
    assert.equal(request.markPreparing(),true);if(stage==='preparing'){entered.resolve();await gate.promise;}
    if(!request.beginSubmit())return{submitted:false,code:'cancelled-before-submit'};native++;return{submitted:true};
  }}),job=createStarted(h,input({kind:'cron',dailySend:'everyDay',execTime:2000,outTime:3000,targets:['one']}));
  t.after(()=>{gate.resolve();h.manager.close();});const work=h.manager.tick();await entered.promise;h.clock=3001;await h.manager.tick();assert.equal(h.job(job.id).execTime,2000);gate.resolve();await work;
  assert.equal(native,0);assert.equal(h.calls.length,stage==='preparing'?1:0);await h.manager.tick();assert.ok(h.job(job.id).execTime>h.clock);
});
test('关闭中断在途执行为uncertain，晚到回执不覆盖；重启不自动发送',async()=>{
  let release;const h=harness({execute:()=>new Promise(resolve=>release=resolve)}),job=createStarted(h,input());const work=h.manager.tick();await flush();h.manager.close();await work;assert.equal(h.saved.jobs[0].members[0].status,'uncertain');assert.equal(h.calls[0].signal.aborted,true);release({submitted:true});await flush();assert.equal(h.saved.jobs[0].members[0].status,'uncertain');const again=harness({initial:h.saved});await again.manager.tick();assert.equal(again.calls.length,0);again.manager.close();
});
test('owner读取挂起也可关闭或超时释放，不能永久卡住活跃账号',async()=>{
  const h=harness({binding:()=>new Promise(()=>{})});createStarted(h,input());const work=h.manager.tick();await flush();assert.equal(h.calls.length,0);h.manager.close();await work;assert.equal(h.manager.snapshot().runtime.activeAccountIds.length,0);
  const timed=harness({binding:()=>new Promise(()=>{})}),job=createStarted(timed,input());const second=timed.manager.tick();await flush();for(const timer of [...timed.timers.values()])timer.fn();await second;assert.equal(timed.job(job.id).status,'blocked');assert.equal(timed.calls.length,0);timed.manager.close();
});
test('矛盾或明确uncertain回执不能提升为已提交，部分媒体不能当明确未提交',async()=>{
  for(const result of [{submitted:true,uncertain:true},{submitted:true,state:'not-submitted'},{submitted:false,mediaSubmitted:1}]){const h=harness({execute:async()=>result}),job=createStarted(h,input());await h.manager.tick();assert.equal(h.job(job.id).members[0].status,'uncertain');assert.equal(h.job(job.id).members[0].submitted,null);h.manager.close();}
});
test('启动使用精确下一步间隔而非固定5秒取整，start(id)显式开启指定任务',async()=>{
  const h=harness(),job=createStarted(h,input({stepMin:13,stepMax:13}));h.manager.pause(job.id);h.manager.start(job.id);assert.equal(h.manager.snapshot().runtime.started,true);assert.equal(Math.min(...[...h.timers.values()].map(timer=>timer.ms)),0);await h.manager.tick();h.clock=12000;h.manager.wake();assert.equal([...h.timers.values()].some(timer=>timer.ms===2000),true);h.manager.close();
});
test('真实隔离文件原子保存/重读，损坏原件不被空列表覆盖',async t=>{
  const root=path.resolve(__dirname,'../output/tests');fs.mkdirSync(root,{recursive:true});const directory=fs.mkdtempSync(path.join(root,'message-jobs-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const file=path.join(directory,'jobs.json'),manager=new MessageJobs({file});const job=await manager.create(input());await manager.close();const restored=new MessageJobs({file});assert.equal(restored.snapshot().jobs[0].id,job.id);await restored.close();fs.writeFileSync(file,'{broken');assert.throws(()=>new MessageJobs({file}),/损坏/);assert.equal(fs.readFileSync(file,'utf8'),'{broken');
});

test('原执行超时仍pending只锁同目标，其他群继续；settled未知允许同目标明确后继任务',async t=>{
  const held=deferred(),h=harness({execute:request=>request.uid==='first'&&h.calls.filter(value=>value.uid==='first').length===1?held.promise:{submitted:true}});t.after(()=>{held.resolve({uncertain:true});h.manager.close();});
  const first=createStarted(h,input({targets:['first'],stepMin:0,stepMax:0})),running=h.manager.tick();await flush();fireExecutionTimeout(h);await running;
  const later=createStarted(h,input({targets:['first'],stepMin:0,stepMax:0})),other=createStarted(h,input({targets:['other'],stepMin:0,stepMax:0}));
  await h.manager.tick();assert.deepEqual(h.calls.map(value=>value.uid),['first','other']);assert.equal(h.job(other.id),undefined);assert.equal(h.manager.lateExecutions.size,1);
  assert.equal(h.manager.jobBusy(first.id),true);assert.equal(h.manager.memberBusy(first.id,'first'),true);assert.equal(h.manager.targetBusy('a','first'),true);assert.equal(h.manager.jobBusy(later.id),false);
  const snapshot=h.manager.snapshot();assert.throws(()=>h.manager.resolveUncertain(first.id,'first','not-submitted'));assert.throws(()=>h.manager.remove(first.id));assert.throws(()=>h.manager.retryFailed(first.id,'first'));assert.deepEqual(h.manager.snapshot(),snapshot);
  held.resolve({uncertain:true});await flush();assert.equal(h.manager.accountBusy('a'),false);assert.equal(h.job(first.id).members[0].status,'uncertain');
  await h.manager.tick();assert.deepEqual(h.calls.map(value=>value.uid),['first','other','first']);assert.equal(h.job(later.id),undefined);assert.equal(h.job(first.id).members[0].status,'uncertain');
});

test('多实例任务一次持久化且默认暂停，任一输入无效不得留部分任务',()=>{
 const h=harness();assert.throws(()=>h.manager.createMany([input(),input({targets:[]})]));assert.equal(h.manager.snapshot().jobs.length,0);const before=h.writes.length;const saved=h.manager.createMany([input({accountId:'a'}),input({accountId:'b'})]);assert.equal(h.writes.length,before+1);assert.equal(saved.length,2);assert.ok(saved.every(job=>job.status==='paused'));h.manager.close();
});

test('等待原生绑定时暂停或停止不会被迟到的绑定失败覆盖',async()=>{
 for(const action of ['pause','stop']){let release;const h=harness({binding:()=>new Promise(resolve=>release=resolve)}),job=createStarted(h,input());const pending=h.manager.tick();await flush();h.manager[action](job.id);release(null);await pending;assert.equal(h.job(job.id).status,action==='pause'?'paused':'stopped');assert.equal(h.calls.length,0);h.manager.close();}
});

test('可信preparing阶段pause/stop只在持久成功后abort，零native且目标保留waiting',async()=>{
  for(const action of ['pause','stop']){
    const gate=deferred();let native=0;
    const h=harness({binding:tgBinding,execute:async request=>{assert.equal(request.markPreparing(),true);assert.equal(request.markPreparing(),false);await gate.promise;if(!request.beginSubmit())return{submitted:false,state:'not-submitted'};native++;return{submitted:true};}});
    const job=createStarted(h,input({platform:'telegram-k',targets:['menu_456']})),work=h.manager.tick();await flush();
    assert.equal(activeScope(h.manager,'a').phase,'preparing');assert.equal(h.calls[0].signal.aborted,false);
    h.manager[action](job.id);assert.equal(h.saved.jobs[0].status,action==='pause'?'paused':'stopped');assert.equal(h.calls[0].signal.aborted,true);await work;
    const member=h.job(job.id).members[0];assert.equal(member.status,'waiting');assert.equal(member.submitted,false);assert.equal(member.reasonCode,'cancelled-before-submit');assert.deepEqual(h.job(job.id).progressUids,['menu_456']);assert.equal(native,0);
    const saved=clone(h.saved);gate.resolve();await flush();assert.equal(native,0);assert.deepEqual(h.saved,saved);assert.equal(h.calls[0].beginSubmit(),false);await h.manager.tick();assert.equal(h.calls.length,1);h.manager.close();
  }
});

test('preparing暂停后可先resume，但原目标settled前不重入且新attempt拒绝旧回调',async()=>{
  const gates=[];let native=0;
  const h=harness({binding:tgBinding,execute:request=>{assert.equal(request.markPreparing(),true);const gate=deferred();gates.push(gate);return gate.promise;}});
  const job=createStarted(h,input({platform:'telegram-k',targets:['menu_456'],stepMin:0,stepMax:0})),first=h.manager.tick();await flush();const old=h.calls[0];h.manager.pause(job.id);await first;
  assert.equal(h.manager.accountBusy('a'),true);h.manager.resume(job.id);await h.manager.tick();assert.equal(h.calls.length,1);assert.deepEqual(h.manager.snapshot().runtime.pendingJobIds,[job.id]);assert.equal(old.beginSubmit(),false);gates[0].resolve({submitted:false,code:'cancelled-before-submit'});await flush();assert.equal(h.manager.accountBusy('a'),false);
  h.manager.resume(job.id);const second=h.manager.tick();await flush();const current=h.calls[1];assert.notEqual(current.attemptId,old.attemptId);assert.equal(h.job(job.id).members[0].attemptId,current.attemptId);
  assert.equal(old.markPreparing(),false);assert.equal(old.beginSubmit(),false);assert.equal(h.job(job.id).members[0].status,'sending');assert.equal(h.job(job.id).members[0].attemptId,current.attemptId);
  if(current.beginSubmit())native++;assert.equal(native,1);const deadline=executionTimer(h)[0];assert.equal(current.beginSubmit(),true);assert.equal(executionTimer(h)[0],deadline);gates[1].resolve({submitted:true});await second;
  assert.equal(h.job(job.id),undefined);assert.ok(h.writes.some(state=>state.jobs.some(job=>job.members[0].status==='complete'&&job.members[0].attemptId===current.attemptId)));h.manager.close();
});

test('markPreparing只允许execute同步入口一次，未声明阶段的legacy保持可能已原生',async()=>{
  let request;const gate=deferred();
  const h=harness({execute:value=>{request=value;assert.equal(request.beginSubmit(),false);return gate.promise;}}),job=createStarted(h,input({targets:['one']})),work=h.manager.tick();await flush();
  assert.equal(request.markPreparing(),false);assert.equal(request.beginSubmit(),false);assert.equal(activeScope(h.manager,'a').called,true);
  h.manager.pause(job.id);assert.equal(request.signal.aborted,false);h.manager.close();await work;assert.equal(h.saved.jobs[0].members[0].status,'uncertain');gate.resolve({submitted:true});await flush();assert.equal(h.saved.jobs[0].members[0].status,'uncertain');
});

test('beginSubmit同步核当前attempt和任务状态；native开始后pause/stop不abort或自动再发',async()=>{
  for(const action of ['pause','stop'])for(const reject of [false,true]){
    const gate=deferred();let native=0;
    const h=harness({binding:tgBinding,execute:async request=>{assert.equal(request.markPreparing(),true);assert.equal(request.beginSubmit(),true);native++;const deadline=executionTimer(h)[0];assert.equal(request.beginSubmit(),true);assert.equal(executionTimer(h)[0],deadline);return gate.promise;}});
    const job=createStarted(h,input({platform:'telegram-k',targets:['menu_456']})),work=h.manager.tick();await flush();h.manager[action](job.id);
    assert.equal(h.calls[0].signal.aborted,false);assert.equal(!!activeScope(h.manager,'a'),true);await h.manager.tick();assert.equal(native,1);
    if(reject)gate.reject(Error('Public native rejection'));else gate.resolve({submitted:true});await work;
    assert.equal(h.job(job.id).members[0].status,reject?'uncertain':'complete');assert.equal(h.job(job.id).members[0].submitted,reject?null:true);assert.equal(h.job(job.id).status,action==='pause'?'paused':'stopped');await h.manager.tick();assert.equal(native,1);h.manager.close();
  }
  const gate=deferred(),h=harness({binding:tgBinding,execute:request=>{assert.equal(request.markPreparing(),true);return gate.promise;}}),job=createStarted(h,input({platform:'telegram-k',targets:['menu_456']})),work=h.manager.tick();await flush();
  h.manager.mutate(state=>{state.jobs[0].members[0].attemptId='different-attempt';});assert.equal(h.calls[0].beginSubmit(),false);gate.resolve({submitted:false});await work;assert.equal(h.job(job.id).members[0].attemptId,'different-attempt');assert.equal(h.job(job.id).members[0].status,'sending');h.manager.close();
});

test('preparing超时明确未提交且不自动重试该成员，close恢复waiting/paused不虚标已原生',async()=>{
  for(const action of ['timeout','close']){
    const gate=deferred(),h=harness({binding:tgBinding,execute:request=>{assert.equal(request.markPreparing(),true);return gate.promise;}}),job=createStarted(h,input({platform:'telegram-k',targets:['menu_456']})),work=h.manager.tick();await flush();
    if(action==='close')h.manager.close();else{const timeout=[...h.timers.values()].find(timer=>timer.ms===60000);assert.ok(timeout);timeout.fn();}await work;
    const member=h.saved.jobs[0].members[0];assert.equal(member.submitted,false);assert.equal(member.status,action==='close'?'waiting':'fail');assert.equal(member.reasonCode,action==='close'?'shutdown-before-submit':'execution-timeout');assert.equal(h.calls[0].beginSubmit(),false);
    const saved=clone(h.saved);gate.resolve({submitted:true});await flush();assert.deepEqual(h.saved,saved);
    const restarted=harness({initial:saved,binding:tgBinding});await restarted.manager.tick();assert.equal(restarted.calls.length,0);if(action==='close')assert.equal(restarted.job(job.id).status,'paused');restarted.manager.close();h.manager.close();
  }
});

test('preparing持久失败暂停提交能力，恢复按nativeCalled区分且旧结果不改写恢复记录',async()=>{
  for(const begin of [false,true]){
    const gate=deferred(),h=harness({binding:tgBinding,execute:request=>{assert.equal(request.markPreparing(),true);if(begin)assert.equal(request.beginSubmit(),true);return gate.promise;}}),job=createStarted(h,input({platform:'telegram-k',targets:['menu_456']})),work=h.manager.tick();await flush();
    h.fail=true;assert.throws(()=>h.manager.pause(job.id),/disk failure/);assert.equal(h.calls[0].signal.aborted,false,'失败保存不能假装暂停已完成');assert.equal(h.calls[0].beginSubmit(),false);
    h.fail=false;h.manager.retryPersistence();assert.equal(h.saved.jobs[0].members[0].status,begin?'uncertain':'waiting');assert.equal(h.saved.jobs[0].members[0].submitted,begin?null:false);assert.equal(h.saved.jobs[0].status,begin?'blocked':'paused');
    const saved=clone(h.saved);gate.resolve({submitted:true});await work;assert.deepEqual(h.saved,saved);assert.equal(h.calls[0].beginSubmit(),false);h.manager.close();
  }
});

test('preparing未调用beginSubmit不得把伪submitted提升为完成，普通未提交失败仍可记录',async()=>{
  const h=harness({binding:tgBinding,execute:request=>{assert.equal(request.markPreparing(),true);return{submitted:true};}}),job=createStarted(h,input({platform:'telegram-k',targets:['menu_456']}));await h.manager.tick();assert.equal(h.job(job.id).members[0].status,'uncertain');assert.equal(h.job(job.id).members[0].reasonCode,'submission-phase-unconfirmed');h.manager.close();
});

test('持久失败时冻结阶段事实；执行器在halted期间落定后也不能把native任务恢复为waiting',async()=>{
  for(const begin of [false,true]){
    const gate=deferred(),h=harness({binding:tgBinding,execute:request=>{assert.equal(request.markPreparing(),true);if(begin)assert.equal(request.beginSubmit(),true);return gate.promise;}}),job=createStarted(h,input({platform:'telegram-k',targets:['menu_456']})),work=h.manager.tick();await flush();
    h.fail=true;assert.throws(()=>h.manager.pause(job.id),/disk failure/);gate.resolve({submitted:true});await work;assert.equal(h.manager.active.size,0);
    h.fail=false;h.manager.retryPersistence();assert.equal(h.saved.jobs[0].members[0].status,begin?'uncertain':'waiting');assert.equal(h.saved.jobs[0].members[0].submitted,begin?null:false);assert.equal(h.saved.jobs[0].status,begin?'blocked':'paused');assert.equal(h.calls[0].beginSubmit(),false);h.manager.close();
  }
});

test('TG号码引用随去重canonical目标保存和create复制；执行器只收到当前成员referencePhone',async()=>{
  const h=harness({binding:tgBinding}),refs={'menu_456':'12345','menu_789':'67890'},job=createStarted(h,input({platform:'telegram-k',targets:[' menu_456 ','menu_456','menu_789'],targetReferences:refs,stepMin:0,stepMax:0}));refs.menu_456='999';
  assert.deepEqual(h.job(job.id).members.map(x=>x.uid),['menu_456','menu_789']);assert.deepEqual(h.job(job.id).targetReferences,{'menu_456':'12345','menu_789':'67890'});
  const copy=h.manager.create({...h.job(job.id),targets:['menu_456','menu_789']});assert.deepEqual(copy.targetReferences,{'menu_456':'12345','menu_789':'67890'});assert.equal(copy.status,'paused');
  await h.manager.tick();await h.manager.tick();assert.deepEqual(h.calls.map(x=>x.referencePhone),['12345','67890']);assert.ok(h.calls.every(x=>!Object.hasOwn(x,'targetReferences')));assert.ok(h.calls.every(x=>!JSON.stringify(x).includes('access_hash')));h.manager.close();
});

test('号码引用拒绝非TG/悬空key/非canonical/非纯号码/prototype与accessor，不调用getter',()=>{
  let reads=0;const accessor={};Object.defineProperty(accessor,'menu_456',{enumerable:true,get(){reads++;throw Error('must not read');}});
  for(const refs of [[],null,{'menu_789':'123'}, {'456':'123'}, {'menu_0':'123'}, {'menu_9007199254740992':'123'}, {'menu_456':''}, {'menu_456':'+123'}, {'menu_456':'1'.repeat(101)}, {'menu_456':123},Object.create({'menu_456':'123'}),JSON.parse('{"__proto__":"123"}'),accessor,{[Symbol('reference')]:'123'}]){
    const h=harness();assert.throws(()=>h.manager.create(input({platform:'telegram-k',targets:['menu_456'],targetReferences:refs})),/号码引用/);assert.equal(h.saved.jobs.length,0);h.manager.close();
  }
  const h=harness();assert.throws(()=>h.manager.create(input({targets:['menu_456'],targetReferences:{'menu_456':'123'}})),/号码引用/);
  assert.throws(()=>h.manager.create(input({platform:'telegram-k',targets:['menu_-789'],targetReferences:{'menu_-789':'123'}})),/号码引用/);
  assert.equal(h.manager.create(input({platform:'telegram-k',targets:['menu_-789']})).members[0].uid,'menu_-789','普通群目标仍可保存，但不得绑定电话号码恢复');assert.equal(reads,0);h.manager.close();
});

test('旧磁盘无号码引用兼容，非法refs原件不覆盖，合法refs重读后仅按显式开始执行',async t=>{
  const base=path.resolve(__dirname,'../output/tests');fs.mkdirSync(base,{recursive:true});const directory=fs.mkdtempSync(path.join(base,'message-references-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const file=path.join(directory,'jobs.json');
  const h=harness(),old=h.manager.create(input());assert.equal(Object.hasOwn(old,'targetReferences'),false);const legacy=harness({initial:h.saved});assert.equal(Object.hasOwn(legacy.job(old.id),'targetReferences'),false);legacy.manager.close();h.manager.close();
  const manager=new MessageJobs({file}),job=await manager.create(input({platform:'telegram-k',targets:['menu_456'],targetReferences:{'menu_456':'12345'}}));await manager.close();const good=fs.readFileSync(file),again=new MessageJobs({file});assert.deepEqual(again.snapshot().jobs[0].targetReferences,{'menu_456':'12345'});await again.close();
  const corrupted=JSON.parse(good);corrupted.jobs[0].targetReferences={'menu_789':'123'};fs.writeFileSync(file,JSON.stringify(corrupted));const before=fs.readFileSync(file);assert.throws(()=>new MessageJobs({file}),/号码引用/);assert.deepEqual(fs.readFileSync(file),before);assert.equal(corrupted.jobs[0].id,job.id);
});

test('异步持久化只发布已确认状态，连续创建串行保存且不丢后一个意图',async()=>{
  const h=asyncStorageHarness();h.hold=true;
  const first=h.manager.create(input({title:'Public first'})),second=h.manager.create(input({title:'Public second'}));
  assert.equal(h.manager.snapshot().jobs.length,0);assert.equal(h.held.length,1);
  h.held[0].resolve();const a=await first;await flush();assert.equal(h.manager.snapshot().jobs[0].id,a.id);assert.equal(h.held.length,2);
  h.held[1].resolve();const b=await second;assert.deepEqual(h.manager.snapshot().jobs.map(x=>x.id),[b.id,a.id]);assert.equal(h.calls,0);await h.manager.close();
});

test('已保存通知清除本次pending，观察者重入的新保存不会被旧回执清掉',async()=>{
  const h=asyncStorageHarness();h.hold=true;let second,seen=0;
  h.manager.onChange=snapshot=>{seen++;assert.equal(h.manager.pendingCommit,null);assert.deepEqual(snapshot.jobs,h.saved.jobs);if(seen===1)second=h.manager.create(input({title:'Public observer next'}));};
  const first=h.manager.create(input({title:'Public observer first'}));h.held[0].resolve();await first;await flush();assert.ok(h.manager.pendingCommit);assert.equal(h.held.length,2);
  let flushed=false;const work=h.manager.flush().then(()=>{flushed=true;});await flush();assert.equal(flushed,false);h.held[1].resolve();await second;await work;assert.equal(seen,2);assert.equal(h.manager.snapshot().jobs.length,2);await h.manager.close();
});

test('轻量观察者只在持久成功后获得manager，不隐式生成快照且保留重入保存',async()=>{
  let seen=0,snapshots=0,second;
  const h=asyncStorageHarness({onStateChange:manager=>{
    seen++;assert.equal(manager,h.manager);assert.equal(manager.pendingCommit,null);assert.deepEqual(manager.state.jobs,h.saved.jobs);assert.deepEqual(manager.runtime().activeAccountIds,[]);
    if(seen===1)second=manager.create(input({title:'Public light observer next'}));
  }});
  const snapshot=h.manager.snapshot.bind(h.manager);h.manager.snapshot=()=>{snapshots++;return snapshot();};h.hold=true;
  const first=h.manager.create(input({title:'Public light observer first'}));assert.equal(seen,0);h.held[0].resolve();await first;await flush();
  assert.equal(seen,1);assert.equal(snapshots,0);assert.ok(h.manager.pendingCommit);assert.equal(h.held.length,2);
  h.hold=false;h.held[1].resolve();await second;await h.manager.flush();assert.equal(seen,2);assert.equal(snapshots,0);
  assert.equal(h.manager.snapshot().jobs.length,2);await h.manager.close();
});

test('旧onChange仍提供隔离快照，轻量观察者异常同样标记observer-failed',()=>{
  const h=harness();h.manager.onChange=snapshot=>{snapshot.jobs[0].members[0].uid='observer-write';snapshot.runtime.activeAccountIds.push('observer-write');};
  const created=h.manager.create(input());assert.equal(h.job(created.id).members[0].uid,'one');assert.deepEqual([...h.manager.active.keys()],[]);h.manager.close();
  const light=harness();light.manager.onStateChange=()=>{throw Error('private observer details');};
  const saved=light.manager.create(input());assert.equal(light.job(saved.id).status,'paused');assert.equal(light.manager.observerError,'observer-failed');assert.equal(JSON.stringify(light.saved).includes('private observer details'),false);light.manager.close();
});

test('sending落盘等待时暂停，在暂停也落盘前不调用执行器，成员保持waiting可继续',async()=>{
  const h=asyncStorageHarness(),job=await h.manager.create(input({targets:['one']}));await h.manager.resume(job.id);h.hold=true;
  const work=h.manager.tick();await flush();assert.equal(h.held.length,1);assert.equal(h.calls,0);assert.equal(h.manager.find(job.id).members[0].status,'waiting');
  const paused=h.manager.pause(job.id);h.held[0].resolve();await flush();assert.equal(h.calls,0);assert.equal(h.held.length,2);
  h.hold=false;h.held[1].resolve();await paused;await work;assert.equal(h.calls,0);assert.equal(h.manager.find(job.id).status,'paused');assert.equal(h.manager.find(job.id).members[0].status,'waiting');await h.manager.close();
});

test('异步sending保存失败时halt且零执行，恢复先确认暂停意图再允许明确继续',async()=>{
  const h=asyncStorageHarness(),job=await h.manager.create(input({targets:['one']}));await h.manager.resume(job.id);h.hold=true;
  const work=h.manager.tick();await flush();h.held[0].reject(Error('public async disk failure'));await assert.rejects(work,/async disk failure/);
  assert.equal(h.calls,0);assert.equal(h.manager.halted,true);assert.equal(h.manager.pendingState.jobs[0].members[0].status,'waiting');assert.equal(h.manager.pendingState.jobs[0].status,'paused');
  h.hold=false;await h.manager.retryPersistence();await h.manager.tick();assert.equal(h.calls,0);await h.manager.resume(job.id);await h.manager.tick();assert.equal(h.calls,1);await h.manager.close();
});

test('关闭等待在途落盘后保存未提交状态，再关闭writer；晚完成不触发发送',async()=>{
  const h=asyncStorageHarness(),job=await h.manager.create(input({targets:['one']}));await h.manager.resume(job.id);h.hold=true;
  const work=h.manager.tick();await flush();const closing=h.manager.close();assert.equal(h.manager.closed,true);assert.equal(h.closed,false);assert.equal(h.calls,0);
  h.held[0].resolve();await flush();assert.equal(h.held.length,2);assert.equal(h.closed,false);h.hold=false;h.held[1].resolve();await closing;await work;
  assert.equal(h.calls,0);assert.equal(h.closed,true);assert.equal(h.saved.jobs[0].status,'paused');assert.equal(h.saved.jobs[0].members[0].status,'waiting');
});

test('媒体ACK回调返回的Promise必须等持久成功，下一媒体不能越过回执写入',async()=>{
  let continued=0;const h=asyncStorageHarness({supportsMedia:true,execute:async(request,h)=>{
    assert.equal(request.markPreparing(),true);assert.equal(await request.beginSubmit(),true);h.hold=true;
    assert.equal(await request.recordMediaProgress({index:0,assetId:'public-asset',status:'submitted',messageId:'public-ack'}),true);continued++;
    return{submitted:true,mediaSubmitted:1};
  }}),job=await h.manager.create(input({targets:['one'],mediaList:[{assetId:'public-asset'}]}));await h.manager.resume(job.id);
  const work=h.manager.tick();await flush();assert.equal(h.held.length,1);assert.equal(continued,0);assert.equal(h.saved.jobs[0].members[0].mediaResults,undefined);
  h.hold=false;h.held[0].resolve();await work;assert.equal(continued,1);assert.equal(h.manager.snapshot().jobs.length,0);await h.manager.close();
});

test('归档媒体同步按同attempt更新全部一致镜像，编辑新周期不丢旧记录或误改新成员',()=>{
  const {h,request}=localSyncFixture(),job=h.manager.state.jobs[0],old=clone(job.members[0]);job.status='paused';job.kind='cron';job.dailySend='everyDay';job.sendType='scheduled';job.members=[{uid:old.uid,status:'waiting'}];job.membersRecord=[{members:[old],mediaList:clone(job.mediaList)},{members:[clone(old)],mediaList:clone(job.mediaList)}];
  h.saved=clone(h.manager.state);h.manager.update(job.id,{targets:[old.uid],mediaList:[{assetId:'public-new-asset'}]});assert.equal(h.job(job.id).membersRecord.length,2);
  const result=h.manager.updateMediaLocalState(request);assert.equal(result.updated,true);assert.equal(h.job(job.id).members[0].status,'waiting');assert.equal(h.job(job.id).members[0].mediaResults,undefined);assert.equal(h.job(job.id).membersRecord.length,0,'两个全确认旧镜像均可清理');h.manager.close();
});

for(const scenario of [
  {kind:'broadcast',interval:1000,expectedGap:1000,expectedWait:330,label:'普通群发1秒间隔扣除首次身份核对和完整处理耗时'},
  {kind:'broadcast',interval:0,expectedGap:670,expectedWait:0,label:'普通群发处理已超过间隔时不追加隐藏等待'},
  {kind:'cron',interval:1000,expectedGap:1660,expectedWait:990,label:'定时任务保持处理结束后等待完整设定间隔'}
])test(scenario.label,async t=>{
  let clock=0,measure=false,bindingCalls=0,saveCalls=0;const executeStarts=[];
  const manager=new MessageJobs({
    storage:{load:()=>({version:1,jobs:[]}),save:()=>{if(measure){saveCalls++;clock+=10;}}},
    now:()=>clock,random:()=>0,setTimer:()=>({unref(){}}),clearTimer(){},onStateChange(){},
    getBinding:accountId=>{bindingCalls++;clock+=300;return{accountId,platform:'whatsapp',ownerId:'public-owner',ready:true};},
    execute:async()=>{executeStarts.push(clock);clock+=50;return{submitted:true};}
  });
  t.after(()=>manager.close());
  const job=await manager.create(input({kind:scenario.kind,sendType:'immediately',targets:['one','two','three'],stepMin:scenario.interval/1000,stepMax:scenario.interval/1000}));
  await manager.resume(job.id);measure=true;
  await manager.tick();assert.equal(clock,670);assert.equal(bindingCalls,2);assert.equal(saveCalls,2);
  const remaining=Math.max(0,manager.find(job.id).nextRunAt-clock);assert.equal(remaining,scenario.expectedWait);
  clock+=remaining;await manager.tick();
  assert.equal(executeStarts[1]-executeStarts[0],scenario.expectedGap);
  assert.equal(bindingCalls,4,'每个对象仍在发送状态耐久保存前后分别核对登录身份');
  assert.equal(saveCalls,4,'每个对象仍保存sending状态与最终提交结果');
});

test('普通群发按启动间隔并行不同群，乱序完成不能倒退或延长下一启动时间',async t=>{
  const gates=new Map(),runs=[],h=harness({execute:request=>{const gate=deferred();gates.set(request.uid,gate);return gate.promise;}});
  t.after(async()=>{for(const gate of gates.values())gate.resolve({submitted:true});await Promise.allSettled(runs);await h.manager.close();});
  const job=createStarted(h,input({targets:['group-a','group-b','group-c'],stepMin:1,stepMax:1}));
  runs.push(h.manager.tick());await flush();assert.equal(h.calls.length,1);assert.equal(h.job(job.id).nextRunAt,2000);
  h.clock=1999;await h.manager.tick();assert.equal(h.calls.length,1);
  h.clock=2000;runs.push(h.manager.tick());await flush();assert.deepEqual(h.calls.map(value=>value.uid),['group-a','group-b']);assert.equal(h.manager.runtime().pendingMembers.length,2);
  assert.equal(h.job(job.id).nextRunAt,3000);
  h.clock=2500;gates.get('group-b').resolve({submitted:true});await runs[1];assert.equal(h.job(job.id).running,true);assert.equal(h.job(job.id).status,'waitSending');assert.equal(h.job(job.id).nextRunAt,3000);
  h.clock=4500;gates.get('group-a').resolve({submitted:true});await runs[0];assert.equal(h.job(job.id).nextRunAt,3000);
  runs.push(h.manager.tick());await flush();assert.deepEqual(h.calls.map(value=>value.uid),['group-a','group-b','group-c']);assert.equal(new Set(h.calls.map(value=>value.attemptId)).size,3);
});

test('同群跨任务按开始授权顺序等待，首waiting被占用不阻塞另一群',async t=>{
  const gates=[],runs=[],h=harness({execute:request=>{const gate=deferred();gates.push({request,...gate});return gate.promise;}});
  t.after(async()=>{for(const gate of gates)gate.resolve({submitted:true});await Promise.allSettled(runs);await h.manager.close();});
  const first=createStarted(h,input({targets:['shared'],stepMin:0,stepMax:0}));
  const second=createStarted(h,input({targets:['shared','independent'],stepMin:0,stepMax:0}));
  runs.push(h.manager.tick());await flush();assert.deepEqual(h.calls.map(value=>[value.jobId,value.uid]),[[first.id,'shared'],[second.id,'independent']]);
  const third=createStarted(h,input({targets:['shared'],stepMin:0,stepMax:0}));await h.manager.tick();assert.equal(h.calls.length,2);
  gates[0].resolve({submitted:true});await flush();runs.push(h.manager.tick());await flush();assert.deepEqual(h.calls.slice(2).map(value=>[value.jobId,value.uid]),[[second.id,'shared']]);
  await h.manager.tick();assert.equal(h.calls.length,3);gates.find(value=>value.request.jobId===second.id&&value.request.uid==='shared').resolve({submitted:true});await flush();
  runs.push(h.manager.tick());await flush();assert.equal(h.calls[3].jobId,third.id);assert.equal(h.calls[3].uid,'shared');
});

test('每账号20个原生容量只背压且无零延迟忙循环，不限制其他账号',async t=>{
  const gates=[],runs=[],h=harness({execute:request=>{const gate=deferred();gates.push({request,...gate});return gate.promise;}});
  t.after(async()=>{for(const gate of gates)gate.resolve({submitted:true});await Promise.allSettled(runs);await h.manager.close();});
  createStarted(h,input({targets:Array.from({length:22},(_,index)=>'group-'+index),stepMin:0,stepMax:0}));h.manager.start();
  for(let index=0;index<20;index++){runs.push(h.manager.tick());await flush();}
  assert.equal(h.calls.length,20);assert.equal(h.manager.runtime().pendingMembers.length,20);
  assert.equal((await h.manager.tick()).started,0);h.manager.wake();assert.ok(![...h.timers.values()].some(timer=>timer.ms===0));assert.equal(h.manager.halted,false);
  createStarted(h,input({accountId:'b',targets:['other-account'],stepMin:0,stepMax:0}));runs.push(h.manager.tick());await flush();assert.equal(h.calls.length,21);assert.equal(h.calls[20].accountId,'b');
  gates[0].resolve({submitted:true});await runs[0];h.manager.wake();assert.ok([...h.timers.values()].some(timer=>timer.ms===0));
  runs.push(h.manager.tick());await flush();assert.equal(h.calls.length,22);assert.equal(h.calls[21].uid,'group-20');assert.equal(h.manager.runtime().pendingMembers.filter(value=>value.accountId==='a').length,20);
});

test('cron任务内保留完成后间隔和顺序，其他任务独立群仍可并行',async t=>{
  const gates=new Map(),runs=[],h=harness({execute:request=>{const gate=deferred();gates.set(request.uid,gate);return gate.promise;}});
  t.after(async()=>{for(const gate of gates.values())gate.resolve({submitted:true});await Promise.allSettled(runs);await h.manager.close();});
  const job=createStarted(h,input({kind:'cron',sendType:'immediately',targets:['cron-a','cron-b'],stepMin:1,stepMax:1}));
  runs.push(h.manager.tick());await flush();h.clock=5000;await h.manager.tick();assert.equal(h.calls.length,1);
  createStarted(h,input({kind:'cron',sendType:'immediately',targets:['other-cron'],stepMin:0,stepMax:0}));runs.push(h.manager.tick());await flush();assert.deepEqual(h.calls.map(value=>value.uid),['cron-a','other-cron']);
  gates.get('cron-a').resolve({submitted:true});await flush();assert.equal(h.job(job.id).nextRunAt,6000);
  h.clock=5999;await h.manager.tick();assert.equal(h.calls.length,2);h.clock=6000;runs.push(h.manager.tick());await flush();assert.equal(h.calls[2].uid,'cron-b');
});

test('同任务暂停所有准备scope但保留原生在途，继续可处理其余群且不重入旧目标',async t=>{
  const gates=new Map(),runs=[],h=harness({execute:request=>{request.markPreparing();if(request.uid==='native')request.beginSubmit();const gate=deferred();gates.set(request.uid,gate);return gate.promise;}});
  t.after(async()=>{for(const gate of gates.values())gate.resolve({submitted:false});await Promise.allSettled(runs);await h.manager.close();});
  const job=createStarted(h,input({targets:['native','preparing','later'],stepMin:0,stepMax:0}));
  runs.push(h.manager.tick());await flush();runs.push(h.manager.tick());await flush();assert.equal(h.calls.length,2);
  h.manager.pause(job.id);await runs[1];assert.equal(h.calls[0].signal.aborted,false);assert.equal(h.calls[1].signal.aborted,true);assert.equal(h.job(job.id).status,'paused');assert.equal(h.job(job.id).running,true);
  h.manager.resume(job.id);runs.push(h.manager.tick());await flush();assert.deepEqual(h.calls.map(value=>value.uid),['native','preparing','later']);assert.equal(h.manager.memberBusy(job.id,'preparing'),true);
  assert.deepEqual(new Set(h.manager.runtime().pendingMembers.map(value=>value.uid)),new Set(['native','preparing','later']));
  gates.get('native').resolve({submitted:true});await runs[0];assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.job(job.id).running,true);
});

test('并行成员持久化失败按各自attempt分类，已原生与纯准备不可混为一项',async t=>{
  const gates=new Map(),runs=[],h=harness({execute:request=>{request.markPreparing();if(request.uid!=='preparing')request.beginSubmit();const gate=deferred();gates.set(request.uid,gate);return gate.promise;}});
  t.after(async()=>{for(const gate of gates.values())gate.resolve({submitted:false});await Promise.allSettled(runs);await h.manager.close();});
  const job=createStarted(h,input({targets:['native-a','preparing','native-b'],stepMin:0,stepMax:0}));
  for(let index=0;index<3;index++){runs.push(h.manager.tick());await flush();}
  h.fail=true;assert.throws(()=>h.manager.pause(job.id),/disk failure/);assert.equal(h.manager.halted,true);
  const pending=h.manager.pendingState.jobs.find(value=>value.id===job.id);assert.deepEqual(pending.members.map(value=>value.status),['uncertain','waiting','uncertain']);assert.equal(pending.status,'blocked');assert.equal(pending.running,false);
  assert.deepEqual(pending.members.map(value=>value.attemptId),h.calls.map(value=>value.attemptId));assert.equal((await h.manager.tick()).started,0);
});

test('完整耐久媒体ACK先确认完成，原生drain超时仍占同群且不能降为未明或重发',async t=>{
  const gate=deferred(),runs=[];let original;
  const h=harness({supportsMedia:true,execute:request=>{request.markPreparing();request.beginSubmit();if(!original){original=request;request.recordMediaProgress({index:0,assetId:'public-asset',status:'submitted',messageId:'public-accepted'});return gate.promise;}return{submitted:true};}});
  t.after(async()=>{gate.resolve({uncertain:true});await Promise.allSettled(runs);await h.manager.close();});
  const first=createStarted(h,input({targets:['shared'],mediaList:[{assetId:'public-asset'}],stepMin:0,stepMax:0}));runs.push(h.manager.tick());await flush();
  assert.equal(h.job(first.id).members[0].status,'complete');assert.equal(h.job(first.id).status,'complete');assert.equal(h.manager.targetBusy('a','shared'),true);
  fireExecutionTimeout(h);await runs[0];assert.equal(original.signal.aborted,false);assert.equal(h.job(first.id).members[0].status,'complete');assert.equal(h.manager.lateExecutions.size,1);
  const later=createStarted(h,input({targets:['shared'],stepMin:0,stepMax:0})),other=createStarted(h,input({targets:['other'],stepMin:0,stepMax:0}));await h.manager.tick();assert.deepEqual(h.calls.map(value=>value.uid),['shared','other']);assert.equal(h.job(other.id),undefined);
  assert.equal(h.manager.targetBusy('a','shared'),true);gate.resolve({uncertain:true});await flush();assert.equal(h.manager.targetBusy('a','shared'),false);assert.equal(h.job(first.id),undefined);
  await h.manager.tick();assert.deepEqual(h.calls.map(value=>value.uid),['shared','other','shared']);assert.equal(h.job(later.id),undefined);
});

test('关闭并行scope逐成员保存，重启所有已开始项不自动重发',async t=>{
  const gates=[],runs=[],h=harness({execute:request=>{request.markPreparing();if(request.uid==='native')request.beginSubmit();const gate=deferred();gates.push(gate);return gate.promise;}});
  t.after(async()=>{for(const gate of gates)gate.resolve({submitted:false});await Promise.allSettled(runs);await h.manager.close();});
  const job=createStarted(h,input({targets:['native','preparing','untouched'],stepMin:0,stepMax:0}));runs.push(h.manager.tick());await flush();runs.push(h.manager.tick());await flush();
  await h.manager.close();await Promise.all(runs);assert.deepEqual(h.job(job.id).members.map(value=>value.status),['uncertain','waiting','waiting']);assert.equal(h.job(job.id).status,'blocked');
  const restored=harness({initial:h.saved});t.after(()=>restored.manager.close());await restored.manager.tick();assert.equal(restored.calls.length,0);assert.equal(restored.job(job.id).members[0].status,'uncertain');
});

for(const action of ['pause','stop'])test('最终状态检查等待落盘后重读，不覆盖排队中的'+action+'意图',async t=>{
  const h=asyncStorageHarness(),job=await h.manager.create(input({targets:['one']}));
  t.after(()=>{h.hold=false;for(const write of h.held)write.resolve();return h.manager.close();});
  await h.manager.resume(job.id);
  await h.manager.mutate(state=>{const current=state.jobs[0];current.members[0].status='fail';current.members[0].submitted=false;current.progressUids=[];});
  h.hold=true;const prior=h.manager.mutate(state=>{state.jobs[0].updatedAt++;});
  const intent=h.manager[action](job.id),finishing=h.manager.finishJob(job.id);
  h.held[0].resolve();await prior;await flush();assert.equal(h.held.length,2);
  h.hold=false;h.held[1].resolve();await intent;await finishing;
  assert.equal(h.manager.find(job.id).status,action==='pause'?'paused':'stopped');
  assert.equal(h.manager.find(job.id).membersRecord.length,0);
});

test('最终成员已落盘而任务终态未保存时，重启只收尾不会停留waiting或再次执行',async t=>{
  const seed=harness(),created=seed.manager.create(input({targets:['one']}));
  const initial=clone(seed.saved);seed.manager.close();const job=initial.jobs[0];
  job.status='waiting';job.progressUids=[];job.members[0]={uid:'one',status:'complete',submitted:true,attemptId:'public-completed-attempt'};
  const h=harness({initial});t.after(()=>h.manager.close());await h.manager.tick();
  assert.equal(h.calls.length,0);assert.equal(h.job(created.id),undefined);
});

test('同任务两个超时scope独立接收乱序迟到结果，单成员核对不覆盖另一在途成员',async t=>{
  const gates=new Map(),runs=[],h=harness({execute:request=>{const gate=deferred();gates.set(request.uid,gate);return gate.promise;}});
  t.after(async()=>{for(const gate of gates.values())gate.resolve({uncertain:true});await Promise.allSettled(runs);await h.manager.close();});
  const job=createStarted(h,input({targets:['one','two','three'],stepMin:0,stepMax:0}));
  runs.push(h.manager.tick());await flush();fireExecutionTimeout(h);await runs[0];
  runs.push(h.manager.tick());await flush();fireExecutionTimeout(h);await runs[1];
  runs.push(h.manager.tick());await flush();assert.equal(h.manager.runtime().pendingMembers.length,3);
  gates.get('two').resolve({submitted:true});await flush();
  assert.deepEqual(h.job(job.id).members.map(member=>member.status),['uncertain','complete','sending']);assert.equal(h.job(job.id).running,true);
  gates.get('one').resolve({uncertain:true});await flush();
  h.manager.resolveUncertain(job.id,'one','submitted');assert.equal(h.job(job.id).running,true);assert.equal(h.manager.memberBusy(job.id,'three'),true);
  assert.deepEqual(h.manager.runtime().pendingMembers.map(member=>member.uid),['three']);
  gates.get('three').resolve({submitted:true});await runs[2];assert.equal(h.job(job.id).status,'paused');assert.ok(h.job(job.id).members.every(member=>member.status==='complete'));
});

test('多目标任务按开始顺序占同群优先权，前任务间隔未到仍不被后任务越过',async t=>{
  const h=harness();t.after(()=>h.manager.close());
  const first=createStarted(h,input({targets:['x','y'],messageList:['first'],stepMin:1,stepMax:1}));
  const second=createStarted(h,input({targets:['y','z'],messageList:['second'],stepMin:0,stepMax:0}));h.manager.start();
  await h.manager.tick();assert.deepEqual(h.calls.map(value=>[value.uid,value.text]),[['x','first'],['z','second']]);
  h.clock=1999;assert.equal((await h.manager.tick()).started,0);h.manager.wake();assert.ok(![...h.timers.values()].some(timer=>timer.ms===0));
  h.clock=2000;await h.manager.tick();assert.deepEqual(h.calls.map(value=>[value.uid,value.text]),[['x','first'],['z','second'],['y','first']]);
  await h.manager.tick();assert.deepEqual(h.calls.filter(value=>value.uid==='y').map(value=>value.text),['first','second']);assert.equal(h.job(first.id),undefined);assert.equal(h.job(second.id),undefined);
});

test('暂停让出未开始群的优先权，恢复进入队尾但不释放原生在途目标',async t=>{
  const gate=deferred(),runs=[],h=harness({execute:request=>request.uid==='x'?gate.promise:{submitted:true}});
  t.after(async()=>{gate.resolve({submitted:true});await Promise.allSettled(runs);await h.manager.close();});
  const first=createStarted(h,input({targets:['x','y'],messageList:['first'],stepMin:0,stepMax:0}));
  const second=createStarted(h,input({targets:['y','z'],messageList:['second'],stepMin:0,stepMax:0}));
  runs.push(h.manager.tick());await flush();h.manager.pause(first.id);assert.equal(h.manager.targetBusy('a','x'),true);
  await h.manager.tick();assert.deepEqual(h.calls.filter(value=>value.uid==='y').map(value=>value.text),['second']);assert.equal(h.job(second.id),undefined);
  createStarted(h,input({targets:['y'],messageList:['third'],stepMin:0,stepMax:0}));h.manager.resume(first.id);
  await h.manager.tick();assert.deepEqual(h.calls.filter(value=>value.uid==='y').map(value=>value.text),['second','third']);assert.equal(h.manager.targetBusy('a','x'),true);
  await h.manager.tick();assert.deepEqual(h.calls.filter(value=>value.uid==='y').map(value=>value.text),['second','third','first']);assert.equal(h.calls.filter(value=>value.uid==='x').length,1);
});

test('多目标前任务同群执行超时后仍等真实Promise，settled未知才放行明确后继任务',async t=>{
  const gate=deferred(),runs=[],h=harness({execute:request=>request.text==='first'&&request.uid==='y'?gate.promise:{submitted:true}});
  t.after(async()=>{gate.resolve({uncertain:true});await Promise.allSettled(runs);await h.manager.close();});
  const first=createStarted(h,input({targets:['x','y'],messageList:['first'],stepMin:0,stepMax:0}));createStarted(h,input({targets:['y','z'],messageList:['second'],stepMin:0,stepMax:0}));
  await h.manager.tick();runs.push(h.manager.tick());await flush();fireExecutionTimeout(h);await runs[0];
  assert.equal(h.job(first.id).members.find(value=>value.uid==='y').status,'uncertain');await h.manager.tick();assert.equal(h.calls.filter(value=>value.uid==='y').length,1);
  createStarted(h,input({targets:['independent'],stepMin:0,stepMax:0}));await h.manager.tick();assert.equal(h.calls.at(-1).uid,'independent');
  gate.resolve({uncertain:true});await flush();await h.manager.tick();assert.deepEqual(h.calls.filter(value=>value.uid==='y').map(value=>value.text),['first','second']);assert.equal(h.job(first.id).members.find(value=>value.uid==='y').status,'uncertain');
});

test('20槽满载后释放的槽轮流给独立任务，队首大任务不能永久抢占',async t=>{
  const gates=[],runs=[],h=harness({execute:request=>{const gate=deferred();gates.push({request,...gate});return gate.promise;}});
  t.after(async()=>{for(const gate of gates)gate.resolve({submitted:true});await Promise.allSettled(runs);await h.manager.close();});
  const first=createStarted(h,input({targets:Array.from({length:23},(_,index)=>'first-'+index),stepMin:0,stepMax:0}));
  for(let index=0;index<20;index++){runs.push(h.manager.tick());await flush();}
  const second=createStarted(h,input({targets:['second'],stepMin:0,stepMax:0})),third=createStarted(h,input({targets:['third'],stepMin:0,stepMax:0}));
  assert.equal((await h.manager.tick()).started,0);gates[0].resolve({submitted:true});await runs[0];runs.push(h.manager.tick());await flush();assert.equal(h.calls.at(-1).jobId,second.id);
  gates[1].resolve({submitted:true});await runs[1];runs.push(h.manager.tick());await flush();assert.equal(h.calls.at(-1).jobId,third.id);
  gates[2].resolve({submitted:true});await runs[2];runs.push(h.manager.tick());await flush();assert.equal(h.calls.at(-1).jobId,first.id);assert.equal(h.calls.at(-1).uid,'first-20');assert.equal(h.manager.runtime().pendingMembers.length,20);
});

for(const state of ['future','expired','stopped'])test(state+'前任务不占尚未开始同群的优先权',async t=>{
  const h=harness();t.after(()=>h.manager.close());
  const early=createStarted(h,input({kind:state==='stopped'?'broadcast':'cron',targets:['shared'],stepMin:0,stepMax:0,...(state==='future'?{execTime:2000,outTime:5000}:state==='expired'?{execTime:0,outTime:500}:{})}));
  if(state==='stopped')h.manager.stop(early.id);
  const later=createStarted(h,input({targets:['shared'],stepMin:0,stepMax:0}));await h.manager.tick();assert.deepEqual(h.calls.map(value=>value.jobId),[later.id]);
});

for(const sameCreatedAt of [false,true])test('重启保留显式开始顺序，不以创建时间'+(sameCreatedAt?'同毫秒':'先后')+'改写同群优先权',async t=>{
  const seed=harness(),older=seed.manager.create(input({targets:['y','z'],messageList:['second'],stepMin:0,stepMax:0}));
  if(!sameCreatedAt)seed.clock++;
  const newer=seed.manager.create(input({targets:['x','y'],messageList:['first'],stepMin:0,stepMax:0}));
  seed.manager.resume(newer.id);seed.manager.resume(older.id);const saved=clone(seed.saved);seed.manager.close();
  assert.ok(saved.jobs.find(value=>value.id===newer.id).queueOrder<saved.jobs.find(value=>value.id===older.id).queueOrder);
  const h=harness({initial:saved,now:1001});t.after(()=>h.manager.close());
  await h.manager.tick();assert.deepEqual(h.calls.map(value=>[value.uid,value.text]),[['x','first'],['z','second']]);
  await h.manager.tick();await h.manager.tick();assert.deepEqual(h.calls.filter(value=>value.uid==='y').map(value=>value.text),['first','second']);
});

test('旧已授权任务稳定迁移调度顺序，非法或重复顺序拒绝载入而非覆盖',async t=>{
  const seed=harness(),first=createStarted(seed,input({targets:['shared'],messageList:['first'],stepMin:0,stepMax:0})),second=createStarted(seed,input({targets:['shared'],messageList:['second'],stepMin:0,stepMax:0}));
  const saved=clone(seed.saved);seed.manager.close();for(const job of saved.jobs)delete job.queueOrder;
  const h=harness({initial:saved});t.after(()=>h.manager.close());assert.ok(h.job(first.id).queueOrder<h.job(second.id).queueOrder);assert.equal(h.writes.length,1);
  await h.manager.tick();await h.manager.tick();assert.deepEqual(h.calls.map(value=>value.text),['first','second']);
  for(const bad of [0,-1,1.5,Number.MAX_SAFE_INTEGER+1,null,'1']){const corrupt=clone(saved);corrupt.jobs[0].queueOrder=bad;assert.throws(()=>harness({initial:corrupt}),/调度顺序无效/);}
  const duplicate=clone(saved);for(const job of duplicate.jobs)job.queueOrder=1;assert.throws(()=>harness({initial:duplicate}),/调度顺序无效/);
});

test('旧每日任务完成周期无queueOrder时仍迁移并按原授权进入下一周期',async t=>{
  const seed=harness(),job=createStarted(seed,input({kind:'cron',dailySend:'everyDay',execTime:2000,outTime:3000,targets:['group'],stepMin:0,stepMax:0})),initial=clone(seed.saved);seed.manager.close();
  const stored=initial.jobs[0];delete stored.queueOrder;stored.status='complete';stored.progressUids=[];stored.members[0].status='complete';stored.members[0].submitted=true;
  const h=harness({initial,now:3001});t.after(()=>h.manager.close());assert.ok(Number.isSafeInteger(h.job(job.id).queueOrder));
  await h.manager.tick();h.clock=h.job(job.id).execTime+1;await h.manager.tick();assert.equal(h.calls.length,1);assert.equal(h.calls[0].uid,'group');
});

test('另一账号持续可执行不能重置满槽账号的公平游标',async t=>{
  const gates=[],runs=[],h=harness({execute:request=>{if(request.accountId==='b')return{submitted:true};const gate=deferred();gates.push({request,...gate});return gate.promise;}});
  t.after(async()=>{for(const gate of gates)gate.resolve({submitted:true});await Promise.allSettled(runs);await h.manager.close();});
  const first=createStarted(h,input({targets:Array.from({length:23},(_,index)=>'first-'+index),stepMin:0,stepMax:0}));
  for(let index=0;index<20;index++){runs.push(h.manager.tick());await flush();}
  const second=createStarted(h,input({targets:['second'],stepMin:0,stepMax:0}));createStarted(h,input({accountId:'b',targets:['b-1','b-2','b-3'],stepMin:0,stepMax:0}));
  await h.manager.tick();assert.equal(h.calls.at(-1).accountId,'b');
  gates[0].resolve({submitted:true});await runs[0];runs.push(h.manager.tick());await flush();
  assert.equal(h.calls.filter(value=>value.accountId==='a').at(-1).jobId,second.id,'另一账号的调用不能使first继续抢占second的下一个空槽');
  assert.equal(h.calls.filter(value=>value.jobId===first.id).length,20);
});

test('未来定时窗口唤醒不被当前同群优先权挡住，到窗口再重新比较授权顺序',async t=>{
  const h=harness();t.after(()=>h.manager.close());
  const early=createStarted(h,input({kind:'cron',targets:['shared'],messageList:['scheduled'],execTime:2000,outTime:3000,stepMin:0,stepMax:0}));
  createStarted(h,input({targets:['x','shared'],messageList:['broadcast'],stepMin:100,stepMax:100}));h.manager.start();
  await h.manager.tick();assert.deepEqual(h.calls.map(value=>value.uid),['x']);
  const timer=h.timers.get(h.manager.timer);assert.equal(timer.ms,1001,'应在execTime+1重算，不能等5秒错过整个短窗口');
  h.clock=2001;timer.fn();await flush();assert.equal(h.job(early.id),undefined);assert.deepEqual(h.calls.filter(value=>value.uid==='shared').map(value=>value.text),['scheduled']);
  h.clock=101000;await h.manager.tick();assert.deepEqual(h.calls.filter(value=>value.uid==='shared').map(value=>value.text),['scheduled','broadcast']);
});

for(const state of ['paused','stopped','expired'])test('未来窗口计时不会唤醒'+state+'任务',async t=>{
  const h=harness();t.after(()=>h.manager.close());const job=createStarted(h,input({kind:'cron',targets:['shared'],execTime:state==='expired'?0:2000,outTime:state==='expired'?500:3000,stepMin:0,stepMax:0}));
  if(state==='paused')h.manager.pause(job.id);if(state==='stopped')h.manager.stop(job.id);h.manager.start();
  assert.equal(h.timers.get(h.manager.timer).ms,5000);await h.manager.tick();assert.equal(h.calls.length,0);assert.equal(h.timers.get(h.manager.timer).ms,5000);
});

test('高优先定时任务等待间隔超过窗口时，到期及时释放同群给后任务',async t=>{
  const h=harness({now:2001});t.after(()=>h.manager.close());
  const early=createStarted(h,input({kind:'cron',targets:['x','shared'],messageList:['scheduled'],execTime:2000,outTime:3000,stepMin:100,stepMax:100}));
  createStarted(h,input({targets:['shared'],messageList:['broadcast'],stepMin:0,stepMax:0}));h.manager.start();await h.manager.tick();
  assert.deepEqual(h.calls.map(value=>value.uid),['x']);const timer=h.timers.get(h.manager.timer);assert.equal(timer.ms,999);
  h.clock=3000;timer.fn();await flush();assert.equal(h.job(early.id).status,'outTime');assert.deepEqual(h.calls.filter(value=>value.uid==='shared').map(value=>value.text),['broadcast']);assert.ok(![...h.timers.values()].some(value=>value.ms===0));
});

for(const action of ['pause','stop'])test('原生超时保留late后close不能覆盖已耐久'+action+'意图，重启仍不重发',async t=>{
  const gate=deferred(),h=harness({execute:()=>gate.promise});t.after(()=>{gate.resolve({submitted:true});return h.manager.close();});
  const original=createStarted(h,input({targets:['shared'],stepMin:0,stepMax:0})),work=h.manager.tick();await flush();h.manager[action](original.id);fireExecutionTimeout(h);await work;
  assert.equal(h.job(original.id).status,action==='pause'?'paused':'stopped');assert.equal(h.manager.lateExecutions.size,1);
  const later=createStarted(h,input({targets:['shared'],stepMin:0,stepMax:0}));await h.manager.tick();assert.equal(h.calls.length,1);
  await h.manager.close();assert.equal(h.job(original.id).status,action==='pause'?'paused':'stopped');assert.equal(h.job(original.id).members[0].status,'uncertain');
  const restored=harness({initial:h.saved});t.after(()=>restored.manager.close());await restored.manager.tick();assert.deepEqual(restored.calls.map(value=>value.jobId),[later.id]);assert.equal(restored.job(original.id).status,action==='pause'?'paused':'stopped');
});

test('按账号的公平游标随已结束清理的任务删除，不积累移除账号',async t=>{
  const h=harness();t.after(()=>h.manager.close());
  createStarted(h,input({accountId:'a',targets:['a'],stepMin:0,stepMax:0}));createStarted(h,input({accountId:'b',targets:['b'],stepMin:0,stepMax:0}));h.manager.start();
  await h.manager.tick();assert.equal(h.manager.state.jobs.length,0);assert.equal(h.manager.lastDispatchedByAccount.size,0);
  const next=createStarted(h,input({accountId:'a',targets:['next'],stepMin:0,stepMax:0}));await h.manager.tick();assert.equal(h.calls.at(-1).jobId,next.id);assert.equal(h.manager.lastDispatchedByAccount.size,0);
});

test('首次binding期间窗口已过期，close保留outTime且不提交原生',async t=>{
  const gate=deferred(),h=harness({binding:()=>gate.promise});t.after(()=>{gate.resolve(null);return h.manager.close();});
  const job=createStarted(h,input({kind:'cron',execTime:0,outTime:2000,targets:['group'],stepMin:0,stepMax:0})),work=h.manager.tick();await flush();
  h.clock=2001;await h.manager.tick();assert.equal(h.job(job.id).status,'outTime');
  await h.manager.close();await work;assert.equal(h.job(job.id).status,'outTime');assert.equal(h.job(job.id).members[0].status,'waiting');assert.equal(h.calls.length,0);
});

test('Telegram A 不同群并行且同群保序，长ID及显式开始顺序保持',async t=>{
  const gates=[],runs=[],h=harness({binding:id=>({accountId:id,platform:'telegram-z',ownerId:'public-owner',ready:true}),execute:request=>{const gate=deferred();gates.push({request,...gate});return gate.promise;}});
  t.after(async()=>{for(const gate of gates)gate.resolve({submitted:true});await Promise.allSettled(runs);await h.manager.close();});
  const shared='menu_-10012345678901234567',other='menu_-10012345678901234568',platform='telegram-z';
  const first=createStarted(h,input({platform,targets:[shared],stepMin:0,stepMax:0}));
  const second=createStarted(h,input({platform,targets:[shared,other],stepMin:0,stepMax:0}));
  runs.push(h.manager.tick());await flush();assert.deepEqual(h.calls.map(value=>[value.jobId,value.uid]),[[first.id,shared],[second.id,other]]);
  assert.ok(h.calls.every(value=>value.platform===platform));await h.manager.tick();assert.equal(h.calls.length,2);
  gates[0].resolve({submitted:true});await flush();runs.push(h.manager.tick());await flush();assert.deepEqual(h.calls.slice(2).map(value=>[value.jobId,value.uid]),[[second.id,shared]]);
});

test('Telegram A 号码引用只属于正用户ID，长ID不经过Number且群不可带号码引用',()=>{
  const h=harness(),uid='menu_12345678901234567890';
  const saved=h.manager.create(input({platform:'telegram-z',targets:[uid],targetReferences:{[uid]:'15550101'}}));
  assert.deepEqual(saved.targetReferences,{[uid]:'15550101'});
  assert.throws(()=>h.manager.create(input({platform:'telegram-z',targets:['menu_-10012345678901234567'],targetReferences:{'menu_-10012345678901234567':'15550101'}})),/号码引用/);h.manager.close();
});

const textSubmission=request=>({submitted:true,state:'submitted',ownerId:request.ownerId,targetUid:request.uid,messageId:'public-local-'+request.attemptId});
const telegramABinding=accountId=>({accountId,platform:'telegram-z',ownerId:'public-owner',ready:true});
test('Telegram A文字耐久ACK先完成，drain超时保留同群锁且迟到异常不能回退或重发',async t=>{
  const gate=deferred(),runs=[];let original;
  const h=harness({binding:telegramABinding,execute:request=>{request.markPreparing();request.beginSubmit();if(!original){original=request;assert.equal(request.recordTextSubmission(textSubmission(request)),true);return gate.promise;}return{submitted:true};}});
  t.after(async()=>{gate.resolve({uncertain:true});await Promise.allSettled(runs);await h.manager.close();});
  const platform='telegram-z',shared='menu_-10012345678901234567',first=createStarted(h,input({platform,targets:[shared],stepMin:0,stepMax:0}));runs.push(h.manager.tick());await flush();
  assert.equal(h.job(first.id).members[0].status,'complete');assert.equal(h.job(first.id).members[0].submitted,true);assert.equal(h.job(first.id).members[0].textReceipt.messageId,textSubmission(original).messageId);assert.equal(h.job(first.id).status,'complete');
  const writes=h.writes.length;assert.equal(original.recordTextSubmission(textSubmission(original)),true);assert.equal(h.writes.length,writes,'重复同回执不写盘');assert.throws(()=>original.recordTextSubmission({...textSubmission(original),messageId:'conflicting-id'}),/冲突/);
  fireExecutionTimeout(h);await runs[0];assert.equal(original.signal.aborted,false);assert.equal(h.manager.lateExecutions.size,1);assert.equal(h.job(first.id).members[0].status,'complete');
  const later=createStarted(h,input({platform,targets:[shared],stepMin:0,stepMax:0})),other=createStarted(h,input({platform,targets:['menu_-1002'],stepMin:0,stepMax:0}));await h.manager.tick();assert.deepEqual(h.calls.map(value=>value.uid),[shared,'menu_-1002']);assert.equal(h.job(other.id),undefined);assert.equal(h.manager.memberBusy(first.id,shared),true);
  assert.throws(()=>h.manager.remove(first.id),/尚未结束/);gate.reject(Error('public late native failure'));await flush();assert.equal(h.manager.targetBusy('a',shared),false);assert.equal(h.job(first.id),undefined);
  await h.manager.tick();assert.deepEqual(h.calls.map(value=>value.jobId),[first.id,other.id,later.id]);assert.equal(original.recordTextSubmission(textSubmission(original)),false);
});

for(const intent of ['close','pause','stop'])test('文字耐久ACK后'+intent+'保留完成证据，重启不能重发已提交成员',async t=>{
  const gate=deferred();let request;
  const h=harness({execute:value=>{request=value;request.markPreparing();request.beginSubmit();request.recordTextSubmission(textSubmission(request));return gate.promise;}});
  t.after(()=>{gate.resolve({submitted:false});return h.manager.close();});
  const job=createStarted(h,input({stepMin:0,stepMax:0})),work=h.manager.tick();await flush();
  if(intent!=='close')h.manager[intent](job.id);await h.manager.close();await work;
  assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.job(job.id).members[0].textReceipt.messageId,textSubmission(request).messageId);assert.equal(h.job(job.id).status,intent==='stop'?'stopped':'paused');
  const restored=harness({initial:h.saved});t.after(()=>restored.manager.close());await restored.manager.tick();assert.equal(restored.calls.length,0);assert.equal(restored.job(job.id).members[0].status,'complete');
  if(intent!=='stop'){restored.manager.resume(job.id);await restored.manager.tick();assert.deepEqual(restored.calls.map(value=>value.uid),['two']);}
});

test('文字ACK仅接纳真实native阶段当前attempt同owner同target，错误字段显式拒绝',async t=>{
  const gate=deferred();let request;
  const h=harness({execute:value=>{request=value;request.markPreparing();return gate.promise;}}),job=createStarted(h,input({targets:['one']}));
  t.after(()=>{gate.resolve({submitted:false});return h.manager.close();});const work=h.manager.tick();await flush();
  const receipt=textSubmission(request);assert.equal(request.recordTextSubmission(receipt),false);assert.equal(request.beginSubmit(),true);
  for(const patch of [{submitted:false},{ownerId:'other-owner'},{targetUid:'other-target'},{uncertain:true},{state:'not-submitted'},{messageId:''},{messageId:'x\ny'},{messageId:'x'.repeat(513)}])assert.throws(()=>request.recordTextSubmission({...receipt,...patch}),/文字提交回执/);
  const attempt=h.manager.state.jobs[0].members[0].attemptId;h.manager.state.jobs[0].members[0].attemptId='other-attempt';assert.equal(request.recordTextSubmission(receipt),false);h.manager.state.jobs[0].members[0].attemptId=attempt;
  assert.equal(h.job(job.id).members[0].textReceipt,undefined);assert.equal(request.recordTextSubmission(receipt),true);gate.resolve({submitted:false});await work;assert.equal(h.job(job.id),undefined);
});

test('文字ACK异步持久成功前不发布完成、不允许executor继续drain后返回',async t=>{
  const gate=deferred();let request,continued=false;
  const h=asyncStorageHarness({execute:async value=>{request=value;request.markPreparing();await request.beginSubmit();h.hold=true;assert.equal(await request.recordTextSubmission(textSubmission(request)),true);continued=true;return gate.promise;}}),job=await h.manager.create(input({targets:['one']}));await h.manager.resume(job.id);
  t.after(()=>{h.hold=false;for(const item of h.held)item.resolve();gate.resolve({uncertain:true});return h.manager.close();});const work=h.manager.tick();await flush();assert.equal(h.held.length,1);assert.equal(continued,false);assert.equal(h.saved.jobs[0].members[0].status,'sending');assert.equal(h.saved.jobs[0].members[0].textReceipt,undefined);
  h.hold=false;h.held[0].resolve();await flush();assert.equal(continued,true);assert.equal(h.saved.jobs[0].members[0].status,'complete');assert.equal(h.manager.targetBusy('a','one'),true);gate.resolve({uncertain:true});await work;assert.equal(h.manager.snapshot().jobs.length,0);
});

test('文字ACK持久失败halt并保留回执，恢复后禁止将已知提交改成未提交重发',async t=>{
  const gate=deferred();let request;
  const h=asyncStorageHarness({execute:value=>{request=value;request.markPreparing();request.beginSubmit();return gate.promise;}}),job=await h.manager.create(input({targets:['one']}));await h.manager.resume(job.id);
  t.after(()=>{h.hold=false;for(const item of h.held)item.resolve();gate.resolve({uncertain:true});return h.manager.close();});const work=h.manager.tick();await flush();h.hold=true;
  const saving=request.recordTextSubmission(textSubmission(request));h.held[0].reject(Error('public text ACK disk failure'));await assert.rejects(saving,/text ACK disk failure/);
  assert.equal(h.manager.halted,true);assert.equal(h.saved.jobs[0].members[0].textReceipt,undefined);assert.equal(h.manager.pendingState.jobs[0].members[0].textReceipt.messageId,textSubmission(request).messageId);assert.equal(h.manager.pendingState.jobs[0].members[0].status,'uncertain');
  h.hold=false;gate.resolve({uncertain:true});await work;await h.manager.retryPersistence();assert.equal(h.manager.find(job.id).members[0].textReceipt.messageId,textSubmission(request).messageId);
  assert.throws(()=>h.manager.resolveUncertain(job.id,'one','not-submitted'),/已有文字明确提交/);await h.manager.tick();assert.equal(h.calls,1);
  const restarted=harness({initial:h.saved});t.after(()=>restarted.manager.close());await restarted.manager.tick();assert.equal(restarted.calls.length,0);assert.equal(restarted.job(job.id).members[0].textReceipt.messageId,textSubmission(request).messageId);
});

test('文字耐久回执存储验证拒绝非法ID、媒体混用及无attempt，旧无回执文件兼容',()=>{
  const seed=harness(),job=seed.manager.create(input({targets:['one']})),saved=clone(seed.saved);seed.manager.close();
  const unchanged=harness({initial:saved});assert.equal(unchanged.job(job.id).members[0].textReceipt,undefined);unchanged.manager.close();
  for(const receipt of [null,[],{}, {messageId:''},{messageId:'x\ny'},{messageId:'x'.repeat(513)},{messageId:123},{messageId:'valid',extra:true}]){
    const state=clone(saved),member=state.jobs[0].members[0];Object.assign(member,{status:'complete',submitted:true,attemptId:'public-attempt',textReceipt:receipt});assert.throws(()=>harness({initial:state}),/文字提交回执/);
  }
  for(const change of [member=>{delete member.attemptId;},member=>{member.status='waiting';},(member,current)=>{current.mediaList=[{assetId:'public-media'}];}]){
    const state=clone(saved),current=state.jobs[0],member=current.members[0];Object.assign(member,{status:'complete',submitted:true,attemptId:'public-attempt',textReceipt:{messageId:'public-valid'}});change(member,current);assert.throws(()=>harness({initial:state}),/文字提交回执状态/);
  }
});

test('文字timeout后同attempt迟到ACK可耐久确认，但保留暂停和真实drain占用',async t=>{
  const gate=deferred();let request;
  const h=harness({execute:value=>{request=value;request.markPreparing();request.beginSubmit();return gate.promise;}}),job=createStarted(h,input({targets:['one']}));
  t.after(()=>{gate.resolve({uncertain:true});return h.manager.close();});const work=h.manager.tick();await flush();h.manager.pause(job.id);fireExecutionTimeout(h);await work;
  assert.equal(h.job(job.id).members[0].status,'uncertain');assert.equal(request.signal.aborted,true);assert.equal(h.manager.memberBusy(job.id,'one'),true);
  assert.equal(request.recordTextSubmission(textSubmission(request)),true);assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.job(job.id).status,'paused');assert.equal(h.manager.memberBusy(job.id,'one'),true);
  gate.resolve({submitted:false,state:'not-submitted'});await flush();assert.equal(h.job(job.id).members[0].status,'complete');assert.equal(h.job(job.id).status,'paused');assert.equal(h.manager.memberBusy(job.id,'one'),false);await h.manager.tick();assert.equal(h.calls.length,1);
});
