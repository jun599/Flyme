'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {MessageJobs}=require('../src/message-jobs.cjs');
const {TaskMediaStore}=require('../src/task-media-store.cjs');
const {TaskMediaBridge}=require('../src/task-media-bridge.cjs');
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8eoAAAAASUVORK5CYII=','base64');
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};};
function harness(t){
  const output=path.resolve(__dirname,'../output/task-media-cleanup-tests');fs.mkdirSync(output,{recursive:true});const directory=fs.mkdtempSync(path.join(output,'public-')),source=path.join(directory,'public.png');fs.writeFileSync(source,PNG);
  const store=new TaskMediaStore({directory:path.join(directory,'media')}),h={saved:{version:1,jobs:[]},hold:null,fail:false,collectCalls:0};let manager;
  const bridge=new TaskMediaBridge({store,getAccount:()=>({id:'a',platform:'whatsapp'}),getJobs:()=>({jobs:manager.state.jobs,runtime:{pending:!!manager.pendingCommit,halted:manager.halted,storageError:manager.storageError}}),selectFile:async()=>source});
  const collect=store.collect.bind(store);store.collect=state=>{h.collectCalls++;return collect(state);};
  // Execute the actual main-process observer and action: removing the second
  // cleanup must not rely on a test-only reimplementation of their ordering.
  const main=fs.readFileSync(path.resolve(__dirname,'../src/main.cjs'),'utf8'),start=main.indexOf('onStateChange:manager=>{const removed='),end=main.indexOf('}});',start),actionStart=main.indexOf('messageJobAction:async '),actionEnd=main.indexOf(',\n  saveAIHistory:',actionStart);
  assert.ok(start>=0&&end>start&&actionStart>=0&&actionEnd>actionStart);
  const context=vm.createContext({messageJobCount:0,quitting:false,messageJobProgress:{publish(){},read(){return manager.snapshot();}},messageJobMetrics:{setActive(){}},mediaLocalSync:{start(){}},retainTaskMediaCaches(){},taskMediaBridge:bridge,nativeSubmits:{pending:()=>false}});
  const onStateChange=vm.runInContext('('+main.slice(start+'onStateChange:'.length,end+1)+')',context);
  manager=new MessageJobs({storage:{load:()=>h.saved,save:async state=>{if(h.fail)throw Error('Public fixture write failed');if(h.hold)await h.hold.promise;h.saved=structuredClone(state);}},supportsMedia:true,onStateChange});context.messageJobs=manager;
  const action=vm.runInContext('('+main.slice(actionStart+'messageJobAction:'.length,actionEnd)+')',context);
  Object.assign(h,{manager,store,bridge,action,create:mediaList=>manager.create({accountId:'a',ownerId:'public-owner',platform:'whatsapp',targets:['public-target'],messageList:['Public caption'],mediaList,stepMin:1,stepMax:1})});
  t.after(async()=>{h.hold?.resolve();await manager.close();const resolved=path.resolve(directory);assert.ok(resolved.startsWith(output+path.sep));fs.rmSync(resolved,{recursive:true,force:true});});
  return h;
}

test('删除任务仅在耐久确认后清理一次，其他任务、草稿和提交lease引用保留',async t=>{
  const h=harness(t),draft=h.bridge.open({accountId:'a'});
  for(let index=0;index<4;index++)await h.bridge.add({draftId:draft.draftId});
  const refs=h.store.references(draft.draftId),files=refs.map(ref=>h.store.assetPath(ref.assetId)),target=await h.create(refs);
  await h.create([refs[0]]);h.store.beginDraft({accountId:'a',mediaList:[refs[1]]});h.store.submitLeases.set(refs[2].assetId,1);h.bridge.close({draftId:draft.draftId});
  h.collectCalls=0;h.hold=deferred();const pending=h.action({command:'remove',id:target.id});
  assert.equal(!!h.manager.pendingCommit,true);assert.equal(h.collectCalls,0);assert.ok(files.every(file=>fs.existsSync(file)));
  h.hold.resolve();await pending;
  assert.equal(h.collectCalls,1);assert.deepEqual(files.map(file=>fs.existsSync(file)),[true,true,true,false]);
  assert.equal(h.manager.observerError,'');
});

test('任务删除写盘失败保留附件，恢复持久化解除halted后仍执行清理',async t=>{
  const h=harness(t),draft=h.bridge.open({accountId:'a'});await h.bridge.add({draftId:draft.draftId});
  const refs=h.store.references(draft.draftId),file=h.store.assetPath(refs[0].assetId),target=await h.create(refs);h.bridge.close({draftId:draft.draftId});
  h.collectCalls=0;h.fail=true;await assert.rejects(h.action({command:'remove',id:target.id}),/write failed/);
  assert.equal(h.manager.halted,true);assert.equal(h.collectCalls,0);assert.equal(fs.existsSync(file),true);
  h.fail=false;await h.action({command:'retryPersistence'});
  assert.equal(h.manager.halted,false);assert.equal(h.collectCalls,1);assert.equal(fs.existsSync(file),false);assert.equal(h.manager.observerError,'');
});
