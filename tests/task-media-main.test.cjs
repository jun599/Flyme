'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {TaskMediaStore}=require('../src/task-media-store.cjs');
const {TaskMediaBridge}=require('../src/task-media-bridge.cjs');
const {MessageJobs,distributeTargets}=require('../src/message-jobs.cjs');
const {MessageJobProgress}=require('../src/message-job-progress.cjs');
const {normalizeMessageTargets}=require('../src/message-platform.cjs');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
const preparation=source.slice(source.indexOf('function requireTaskMedia('),source.indexOf('async function messagePlatform('));
const resolver=source.slice(source.indexOf('async function resolveJobTargets('),source.indexOf('function diagnosticErrorCode('));
const actions=source.slice(source.indexOf('  saveMessageJob:async '),source.indexOf('  saveAIHistory:'));
assert.ok(preparation.includes('prepareTaskMediaInput')&&resolver.includes('resolveJobTargets')&&actions.includes('messageJobAction'));
const dependencies=['taskMediaBridge','taskMediaError','messageJobs','messageJobProgress','messagePlatform','accountById','orderedBackgroundAccounts','views','normalizeMessageTargets','distributeTargets','nativeSubmits','quitting','require'];
// Execute the actual main handlers in the same JS realm as MessageJobs so its
// plain-object validation sees the production prototype, without booting Electron.
const compileActions=vm.compileFunction(preparation+'\n'+resolver+'\nreturn {'+actions+'};',dependencies,{filename:'src/main.cjs:task-media-actions'});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64');
const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return{promise,resolve};};
const streamBytes=async stream=>{const chunks=[];for await(const chunk of stream)chunks.push(chunk);return Buffer.concat(chunks);};
const form=(extra={})=>({accountId:'a',kind:'broadcast',targets:['menu_456','menu_789'],messageList:[],stepMin:0,stepMax:0,...extra});

function harness(t){
  const output=path.resolve(__dirname,'../output/task-media-main-tests');fs.mkdirSync(output,{recursive:true});
  const root=fs.mkdtempSync(path.join(output,'public-')),file=path.join(root,'jobs.json'),media=new TaskMediaStore({directory:path.join(root,'library')}),nativeSource=path.join(root,'public.png');fs.writeFileSync(nativeSource,png);
  const accounts=[{id:'a',platform:'telegram-k',isOff:false},{id:'b',platform:'telegram-k',isOff:false},{id:'c',platform:'whatsapp',isOff:false}];
  const views=new Map(accounts.map(account=>[account.id,{navigationRevision:1,view:{webContents:{isDestroyed:()=>false}}}]));
  const bindings=new Map(accounts.map((account,index)=>[account.id,{ready:true,ownerId:String(123+index),sessionId:account.id+':0:3'}]));
  const requests=[],writes=[],cleanupErrors=[];let intercept,fail=false;
  const jobs=new MessageJobs({file,execute:async()=>assert.fail('Media tests must never execute a native sender')});
  const progress=new MessageJobProgress({getSnapshot:()=>({...jobs.state,runtime:jobs.runtime()}),send:()=>assert.fail('A closed media-action fixture must not receive UI progress')});
  const persist=jobs.storage.save.bind(jobs.storage);jobs.storage.save=async value=>{if(fail)throw new Error('public job persistence failure');await persist(value);writes.push(structuredClone(value));};
  const accountById=id=>{const account=accounts.find(value=>value.id===id);if(!account)throw new Error('Unknown public fixture account');return account;};
  const bridge=new TaskMediaBridge({store:media,getAccount:accountById,getJobs:()=>({jobs:jobs.state.jobs,runtime:{pending:!!jobs.pendingCommit,halted:jobs.halted,storageError:jobs.storageError}}),selectFile:()=>nativeSource,onCleanupError:()=>cleanupErrors.push(true)});
  // Cleanup belongs to the production durable-state observer. The IPC action
  // must not be the fixture's only cleanup path after removing a task.
  const callback=source.match(/onStateChange:(manager=>\{[^\n]+\})\}\);/);assert.ok(callback,'Production lazy-state job observer must be present');
  jobs.onStateChange=vm.runInNewContext('('+callback[1]+')',{messageJobCount:jobs.state.jobs.length,quitting:false,messageJobProgress:progress,messageJobMetrics:{setActive(){}},mediaLocalSync:null,retainTaskMediaCaches(){},taskMediaBridge:bridge});
  const messagePlatform=async(id,action,input={})=>{
    requests.push({id,action,input:structuredClone(input)});const binding=structuredClone(bindings.get(id));let value;
    if(action==='binding')value=binding;
    else if(action==='resolve-targets')value={...binding,resolved:true,targets:[...input.targets],references:{...input.references}};
    else assert.fail('Main save/copy/remove must never invoke a native sender: '+action);
    return intercept?await intercept({id,action,input,value}):value;
  };
  const scope={taskMediaBridge:bridge,taskMediaError:'Public media unavailable',messageJobs:jobs,messageJobProgress:progress,messagePlatform,accountById,orderedBackgroundAccounts:platform=>accounts.filter(account=>account.platform===platform),views,normalizeMessageTargets,distributeTargets,nativeSubmits:{pending:()=>false},quitting:false,require};
  const handlers=compileActions(...dependencies.map(name=>scope[name]));
  t.after(async()=>{bridge.shutdown();await jobs.close();const resolved=path.resolve(root);assert.ok(resolved.startsWith(output+path.sep));fs.rmSync(resolved,{recursive:true,force:true});});
  const draft=async(accountId='a',jobId)=>{const opened=bridge.open({accountId,...(jobId?{jobId}:{})});await bridge.add({draftId:opened.draftId});return bridge.snapshot(opened.draftId);};
  return{root,file,media,jobs,progress,bridge,handlers,requests,writes,cleanupErrors,nativeSource,accounts,views,bindings,draft,setIntercept:value=>intercept=value,setFail:value=>fail=value,disk:()=>fs.existsSync(file)?fs.readFileSync(file):null};
}

async function operation(h,kind){
  if(kind==='update'){
    const initial=await h.draft(),job=await h.handlers.saveMessageJob(form({mediaDraftId:initial.draftId}));h.bridge.close({draftId:initial.draftId});
    const draft=h.bridge.open({accountId:'a',jobId:job.id});
    return{draft,run:()=>h.handlers.updateMessageJob({id:job.id,...form({mediaDraftId:draft.draftId,title:'Public edited title'})})};
  }
  const draft=await h.draft();
  return{draft,run:()=>kind==='distribute'?h.handlers.saveDistributedMessageJobs({...form({mediaDraftId:draft.draftId}),accountIds:['a','b']}):h.handlers.saveMessageJob(form({mediaDraftId:draft.draftId}))};
}

function pauseAction(h,kind,phase){
  const reached=deferred(),release=deferred(),lastAccount=kind==='distribute'?'b':'a';let held=false,bindingChecks=0;
  h.setIntercept(async({id,action,value})=>{
    if(action==='binding'&&id===lastAccount)bindingChecks++;
    if(!held&&(phase==='final-binding'?action==='binding'&&id===lastAccount&&bindingChecks===2:action===phase)){held=true;reached.resolve();await release.promise;}
    return value;
  });
  return{reached,release};
}

test('main保存/修改/分配等待绑定或目标时关闭草稿，最后同步核对拒绝写入',async t=>{
  for(const kind of ['save','update','distribute'])for(const phase of ['binding','resolve-targets','final-binding'])await t.test(kind+' / '+phase,async t=>{
    const h=harness(t),work=await operation(h,kind),before=h.jobs.snapshot().jobs,disk=h.disk(),writeCount=h.writes.length,{reached,release}=pauseAction(h,kind,phase);
    const saving=work.run();await reached.promise;h.bridge.close({draftId:work.draft.draftId});release.resolve();
    await assert.rejects(saving,/草稿已关闭或失效/);assert.equal(h.writes.length,writeCount);assert.deepEqual(h.jobs.snapshot().jobs,before);assert.deepEqual(h.disk(),disk);assert.equal(h.media.drafts.has(work.draft.draftId),false);assert.deepEqual(h.cleanupErrors,[]);
  });
});

test('main保存/修改/分配等待期间真实导入仍在途时不写，导入完成后草稿可继续使用',async t=>{
  for(const kind of ['save','update','distribute'])for(const phase of ['binding','resolve-targets','final-binding'])await t.test(kind+' / '+phase,async t=>{
    const h=harness(t),work=await operation(h,kind),before=h.jobs.snapshot().jobs,disk=h.disk(),writeCount=h.writes.length,{reached,release}=pauseAction(h,kind,phase);
    const saving=work.run();await reached.promise;
    const importing=h.bridge.add({draftId:work.draft.draftId});await Promise.resolve();assert.equal(h.bridge.snapshot(work.draft.draftId).importing,true);release.resolve();
    await assert.rejects(saving,/仍在导入/);assert.equal(h.writes.length,writeCount);assert.deepEqual(h.jobs.snapshot().jobs,before);assert.deepEqual(h.disk(),disk);
    const completed=await importing;assert.equal(completed.importing,false);assert.equal(completed.mediaList.length,work.draft.mediaList.length+1);assert.ok(h.bridge.contexts.has(work.draft.draftId));
    await work.run();assert.equal(h.writes.length,writeCount+1);assert.ok(h.jobs.snapshot().jobs.every(job=>job.status==='paused'&&job.mediaList.length===completed.mediaList.length));assert.deepEqual(h.cleanupErrors,[]);
  });
});

test('同平台创建稿可保存给另一实例或一次分配，保持独立itemId/assetId且只落盘一次',async t=>{
  for(const distributed of [false,true])await t.test(distributed?'distributed':'single instance',async t=>{
    const h=harness(t),draft=await h.draft('a'),refs=h.media.references(draft.draftId),writeCount=h.writes.length;assert.notEqual(refs[0].id,refs[0].assetId);
    const saved=distributed?await h.handlers.saveDistributedMessageJobs({...form({accountId:'b',mediaDraftId:draft.draftId}),accountIds:['a','b']}):[await h.handlers.saveMessageJob(form({accountId:'b',mediaDraftId:draft.draftId}))];
    assert.equal(h.writes.length,writeCount+1);assert.deepEqual(saved.map(job=>job.accountId).sort(),distributed?['a','b']:['b']);
    for(const job of saved){assert.equal(job.platform,'telegram-k');assert.equal(job.status,'paused');assert.deepEqual(job.messageList,[]);assert.deepEqual(job.mediaList,refs);assert.equal(Object.hasOwn(job,'mediaDraftId'),false);}
    h.bridge.close({draftId:draft.draftId});assert.ok(fs.existsSync(h.media.assetPath(refs[0].assetId)));assert.equal(JSON.stringify(h.jobs.snapshot()).includes(h.nativeSource),false);assert.deepEqual(fs.readFileSync(h.nativeSource),png);
    const restored=new MessageJobs({file:h.file});try{assert.deepEqual(restored.snapshot().jobs.map(job=>job.mediaList),saved.map(()=>refs));}finally{await restored.close();}
  });
});

test('编辑媒体draft只能用于原job/原账号，创建稿不能冒充编辑且不同平台拒绝',async t=>{
  const h=harness(t),initial=await h.draft(),first=await h.handlers.saveMessageJob(form({mediaDraftId:initial.draftId}));h.bridge.close({draftId:initial.draftId});
  const second=await h.handlers.copyMessageJob({id:first.id}),editing=h.bridge.open({accountId:'a',jobId:first.id}),creation=await h.draft('a'),before=h.jobs.snapshot().jobs,writeCount=h.writes.length,disk=h.disk();
  for(const attempt of [()=>h.handlers.saveMessageJob(form({mediaDraftId:editing.draftId})),()=>h.handlers.updateMessageJob({id:second.id,...form({mediaDraftId:editing.draftId})}),()=>h.handlers.updateMessageJob({id:first.id,...form({accountId:'b',mediaDraftId:editing.draftId})}),()=>h.handlers.updateMessageJob({id:first.id,...form({mediaDraftId:creation.draftId})}),()=>h.handlers.saveMessageJob(form({accountId:'c',targets:['456@c.us'],mediaDraftId:creation.draftId}))])await assert.rejects(attempt(),/不匹配|不能切换原账号/);
  assert.equal(h.writes.length,writeCount);assert.deepEqual(h.jobs.snapshot().jobs,before);assert.deepEqual(h.disk(),disk);
  const updated=await h.handlers.updateMessageJob({id:first.id,...form({mediaDraftId:editing.draftId,title:'Public allowed edit'})});assert.equal(updated.id,first.id);assert.equal(updated.accountId,'a');assert.deepEqual(updated.mediaList,first.mediaList);assert.equal(updated.status,'paused');
});

test('任务写失败保留draft与旧落盘，关闭草稿仍保留文件；恢复保存后引用可读且恢复GC',async t=>{
  for(const kind of ['save','update','distribute'])await t.test(kind,async t=>{
    const h=harness(t),work=await operation(h,kind),refs=h.media.references(work.draft.draftId),before=h.jobs.snapshot().jobs,disk=h.disk(),writeCount=h.writes.length,asset=h.media.assetPath(refs[0].assetId);h.setFail(true);
    await assert.rejects(work.run(),/public job persistence failure/);assert.equal(h.writes.length,writeCount);assert.deepEqual(h.jobs.snapshot().jobs,before);assert.deepEqual(h.disk(),disk);assert.equal(h.jobs.snapshot().runtime.halted,true);assert.deepEqual(h.media.references(work.draft.draftId),refs);assert.ok(h.bridge.contexts.has(work.draft.draftId));assert.deepEqual(fs.readFileSync(asset),png);assert.deepEqual(fs.readFileSync(h.nativeSource),png);
    h.bridge.close({draftId:work.draft.draftId});assert.equal(h.bridge.contexts.has(work.draft.draftId),false);assert.deepEqual(fs.readFileSync(asset),png);assert.equal(h.bridge.collect().skipped,'task-storage-unsettled');
    const orphan=await h.draft(),orphanAsset=h.media.assetPath(orphan.mediaList[0].assetId);h.bridge.close({draftId:orphan.draftId});assert.ok(fs.existsSync(orphanAsset));
    h.setFail(false);const recovered=await h.handlers.messageJobAction({command:'retryPersistence'});assert.equal(recovered.revision,h.progress.revision);assert.ok(recovered.revision>0);assert.equal(recovered.runtime.halted,false);assert.deepEqual(recovered.jobs,h.jobs.snapshot().jobs);assert.equal(h.jobs.snapshot().runtime.halted,false);assert.equal(h.writes.length,writeCount+1);assert.deepEqual(fs.readFileSync(asset),png);assert.equal(fs.existsSync(orphanAsset),false);assert.ok(h.jobs.snapshot().jobs.every(job=>job.mediaList.length===refs.length));
    const saved=h.jobs.snapshot().jobs[0],reopened=h.bridge.open({accountId:saved.accountId,jobId:saved.id}),preview=h.bridge.resolvePreview(reopened.draftId,refs[0].assetId);assert.deepEqual(await streamBytes(preview.openStream()),png);h.bridge.close({draftId:reopened.draftId});assert.deepEqual(h.cleanupErrors,[]);
  });
});

test('真实main复制共享资产引用，移除原任务/编辑draft/最后复制任务时按完整引用GC',async t=>{
  const h=harness(t),draft=await h.draft(),original=await h.handlers.saveMessageJob(form({mediaDraftId:draft.draftId})),ref=original.mediaList[0],asset=h.media.assetPath(ref.assetId);h.bridge.close({draftId:draft.draftId});
  const copy=await h.handlers.copyMessageJob({id:original.id});assert.notEqual(copy.id,original.id);assert.equal(copy.status,'paused');assert.deepEqual(copy.mediaList,original.mediaList);assert.equal(h.media.assets.size,1);
  await h.handlers.messageJobAction({command:'remove',id:original.id});assert.ok(fs.existsSync(asset));assert.equal(h.jobs.snapshot().jobs.length,1);assert.equal(h.jobs.snapshot().jobs[0].id,copy.id);
  const editing=h.bridge.open({accountId:'a',jobId:copy.id});h.bridge.remove({draftId:editing.draftId,itemId:editing.mediaList[0].id});assert.ok(fs.existsSync(asset));assert.deepEqual(h.jobs.snapshot().jobs[0].mediaList,[ref]);h.bridge.close({draftId:editing.draftId});
  await h.handlers.messageJobAction({command:'remove',id:copy.id});assert.equal(h.jobs.snapshot().jobs.length,0);assert.equal(fs.existsSync(asset),false);assert.equal(h.media.assets.size,0);assert.deepEqual(fs.readFileSync(h.nativeSource),png);assert.deepEqual(h.cleanupErrors,[]);
});

test('复制等待目标核对时源任务删除或改空附件，拒绝复制已回收的引用',async t=>{
  for(const change of ['remove source','clear source media'])await t.test(change,async t=>{
    const h=harness(t),draft=await h.draft(),original=await h.handlers.saveMessageJob(form({mediaDraftId:draft.draftId})),asset=h.media.assetPath(original.mediaList[0].assetId);h.bridge.close({draftId:draft.draftId});
    const {reached,release}=pauseAction(h,'save','resolve-targets'),copying=h.handlers.copyMessageJob({id:original.id});await reached.promise;
    if(change==='remove source')await h.handlers.messageJobAction({command:'remove',id:original.id});
    else{
      const editing=h.bridge.open({accountId:'a',jobId:original.id});h.bridge.remove({draftId:editing.draftId,itemId:editing.mediaList[0].id});
      await h.handlers.updateMessageJob({id:original.id,...form({mediaDraftId:editing.draftId,messageList:['Public replacement text']})});h.bridge.close({draftId:editing.draftId});
    }
    assert.equal(fs.existsSync(asset),false);const before=h.jobs.snapshot().jobs,disk=h.disk(),writeCount=h.writes.length;release.resolve();
    await assert.rejects(copying,/原任务或附件已变化.*复制已取消/);assert.equal(h.writes.length,writeCount);assert.deepEqual(h.jobs.snapshot().jobs,before);assert.deepEqual(h.disk(),disk);assert.ok(h.jobs.snapshot().jobs.every(job=>job.id===original.id&&job.mediaList.length===0));assert.deepEqual(h.cleanupErrors,[]);
  });
});


test('生产任务observer只在引用任务数量减少时回收资产，成员进度更新不扫描整库',()=>{
  const callback=source.match(/onStateChange:(manager=>\{[^\n]+\})\}\);/);assert.ok(callback,'Production lazy-state job observer must be present');
  const calls=[],scope={messageJobCount:0,quitting:false,messageJobProgress:{publish:()=>calls.push(['progress'])},messageJobMetrics:{setActive:value=>calls.push(['active',value])},retainTaskMediaCaches:manager=>calls.push(['retain',manager.state.jobs.length]),mediaLocalSync:{start:snapshot=>calls.push(['sync',snapshot.jobs.length])},taskMediaBridge:{collect:()=>calls.push(['gc'])}};
  const observe=vm.runInNewContext('('+callback[1]+')',scope);
  const manager=jobs=>({state:{jobs},active:new Map(),lateExecutions:new Map(),snapshot:()=>assert.fail('Observer must not clone the task state')});
  observe(manager([{},{}]));observe(manager([{},{}]));assert.equal(calls.filter(call=>call[0]==='gc').length,0);
  observe(manager([{}]));assert.equal(calls.filter(call=>call[0]==='gc').length,1);
  observe(manager([]));assert.equal(calls.filter(call=>call[0]==='gc').length,2);assert.equal(calls.filter(call=>call[0]==='progress').length,4);assert.equal(calls.filter(call=>call[0]==='retain').length,4);
});
