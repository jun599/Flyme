'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {TaskMediaStore}=require('../src/task-media-store.cjs');
const {TaskMediaBridge}=require('../src/task-media-bridge.cjs');
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8eoAAAAASUVORK5CYII=','base64');
function fixture(){
  const directory=fs.mkdtempSync(path.join(__dirname,'..','output','task-media-bridge-')),source=path.join(directory,'public.png');fs.writeFileSync(source,PNG);
  const store=new TaskMediaStore({directory:path.join(directory,'owned')}),accounts=new Map([['a',{id:'a',platform:'whatsapp'}],['b',{id:'b',platform:'whatsapp'}],['t',{id:'t',platform:'telegram-k'}],['u',{id:'u',platform:'custom'}]]),jobs=[];
  let chooser=async()=>source,readOnly=false,errors=0;
  const bridge=new TaskMediaBridge({store,getAccount:id=>accounts.get(id),getJobs:()=>({jobs}),selectFile:()=>chooser(),isReadOnly:()=>readOnly,onCleanupError:()=>errors++});
  return{directory,source,store,accounts,jobs,bridge,setChooser:value=>chooser=value,setReadOnly:value=>readOnly=value,get errors(){return errors;}};
}
const deferred=()=>{let resolve;const promise=new Promise(value=>resolve=value);return{promise,resolve};};

test('Telegram A媒体草稿按同平台账号分配，原生长负chatId按字符串绑定当前attempt',async()=>{
  const h=fixture();h.accounts.set('za',{id:'za',platform:'telegram-z'});h.accounts.set('zb',{id:'zb',platform:'telegram-z'});
  const draft=h.bridge.open({accountId:'za'});await h.bridge.add({draftId:draft.draftId});
  const refs=h.bridge.prepare({mediaDraftId:draft.draftId},{accountId:'zb'}).mediaList;
  assert.throws(()=>h.bridge.prepare({mediaDraftId:draft.draftId},{accountId:'t'}),/不匹配/);
  const member={uid:'menu_-10012345678901234567',attemptId:'public-telegram-a-attempt',status:'sending'},job={id:'public-a-job',accountId:'zb',platform:'telegram-z',ownerId:'123',status:'waitSending',members:[member],mediaList:refs};h.jobs.push(job);
  const input={jobId:job.id,accountId:job.accountId,ownerId:job.ownerId,uid:member.uid,attemptId:member.attemptId,mediaList:refs,mediaResults:[]};
  const iterator=h.bridge.submissionChunks(input),first=await iterator.next();assert.equal(first.value.kind,'start');assert.equal(first.value.index,0);
  const body=await iterator.next();assert.equal(body.value.kind,'chunk');assert.deepEqual(body.value.chunk,PNG);
  assert.equal((await iterator.next()).value.kind,'finish');assert.equal((await iterator.next()).done,true);
  const stale=h.bridge.submissionChunks(input);await stale.next();member.attemptId='public-new-attempt';await assert.rejects(stale.next(),/意图已变化/);
  assert.deepEqual(fs.readFileSync(h.source),PNG);
});

test('媒体导入仅使用原生选择器路径；DTO只有活动草稿预览，没有原始路径或字节',async()=>{
  const h=fixture(),draft=h.bridge.open({accountId:'a',path:'Z:/must-not-open.png'}),next=await h.bridge.add({draftId:draft.draftId,path:'Z:/must-not-open.png'}),item=next.mediaList[0];
  assert.equal(item.available,true);assert.equal(item.previewable,true);assert.notEqual(item.id,item.assetId);assert.match(item.previewUrl,new RegExp('^free-task-media://preview/'+draft.draftId+'/'));
  assert.equal(JSON.stringify(next).includes(h.directory),false);assert.equal(JSON.stringify(next).includes(PNG.toString('base64')),false);
  const result=h.bridge.prepare({mediaDraftId:draft.draftId,messageList:['Public caption']},{accountId:'a'});
  assert.equal(Object.hasOwn(result,'mediaDraftId'),false);assert.equal(result.mediaList[0].assetId,item.assetId);assert.equal(result.messageList[0],'Public caption');
  const chunks=[];for await(const chunk of h.bridge.resolvePreview(draft.draftId,item.assetId).openStream({}))chunks.push(chunk);assert.deepEqual(Buffer.concat(chunks),PNG);
  assert.deepEqual(fs.readFileSync(h.source),PNG);
});
test('取消选择保持草稿；并发选择明确拒绝，关闭后晚结果不能导入',async()=>{
  const h=fixture(),a=h.bridge.open({accountId:'a'}),b=h.bridge.open({accountId:'b'});h.setChooser(async()=>null);
  const cancelled=await h.bridge.add({draftId:a.draftId});assert.equal(cancelled.cancelled,true);assert.deepEqual(cancelled.mediaList,[]);
  const late=deferred();h.setChooser(()=>late.promise);const pending=h.bridge.add({draftId:a.draftId});await assert.rejects(h.bridge.add({draftId:b.draftId}),/选择窗口仍在处理/);
  h.bridge.close({draftId:a.draftId});late.resolve(h.source);await assert.rejects(pending,/已关闭|失效/);assert.equal(h.store.assets.size,0);assert.equal(fs.readdirSync(h.store.assetDirectory).length,0);
  assert.deepEqual(h.bridge.close({draftId:a.draftId}),{closed:true});
});
test('同平台新任务允许明确分配实例；编辑草稿只能属于原任务和账号',async()=>{
  const h=fixture(),draft=h.bridge.open({accountId:'a'});await h.bridge.add({draftId:draft.draftId});
  assert.equal(h.bridge.prepare({mediaDraftId:draft.draftId},{accountId:'b'}).mediaList.length,1);
  assert.throws(()=>h.bridge.prepare({mediaDraftId:draft.draftId},{accountId:'t'}),/不匹配/);assert.throws(()=>h.bridge.prepare({mediaDraftId:draft.draftId,mediaList:[]},{accountId:'a'}),/不能同时/);
  const refs=h.store.references(draft.draftId);h.jobs.push({id:'job-a',accountId:'a',platform:'whatsapp',mediaList:refs});const edit=h.bridge.open({accountId:'a',jobId:'job-a'});
  assert.equal(h.bridge.prepare({mediaDraftId:edit.draftId},{accountId:'a',jobId:'job-a'}).mediaList.length,1);
  for(const options of [{accountId:'b',jobId:'job-a'},{accountId:'a',jobId:'other'},{accountId:'a'}])assert.throws(()=>h.bridge.prepare({mediaDraftId:edit.draftId},options),/不匹配/);
});
test('旧媒体只保留原配置，不读取旧路径，也不接受其中预览URL',()=>{
  const h=fixture(),legacy={path:'Z:/never-read-private.png',name:'legacy.png',type:'image/png',previewUrl:'file:///Z:/never-read-private.png'};h.jobs.push({id:'old',accountId:'a',platform:'whatsapp',mediaList:[legacy]});
  const draft=h.bridge.open({accountId:'a',jobId:'old'}),item=draft.mediaList[0];assert.equal(item.legacy,true);assert.equal(item.available,false);assert.equal(item.previewUrl,undefined);assert.equal(item.path,undefined);
  assert.deepEqual(h.bridge.prepare({mediaDraftId:draft.draftId},{accountId:'a',jobId:'old'}).mediaList,[legacy]);
});
test('活动草稿、已保存任务和复制任务共同保留附件，最后引用移除才清理',async()=>{
  const h=fixture(),draft=h.bridge.open({accountId:'a'}),next=await h.bridge.add({draftId:draft.draftId}),item=next.mediaList[0],file=h.store.assetPath(item.assetId),refs=h.store.references(draft.draftId);
  h.jobs.push({id:'one',accountId:'a',platform:'whatsapp',mediaList:refs},{id:'copy',accountId:'a',platform:'whatsapp',mediaList:structuredClone(refs)});
  h.bridge.remove({draftId:draft.draftId,itemId:item.id});assert.equal(fs.existsSync(file),true);h.bridge.close({draftId:draft.draftId});assert.equal(fs.existsSync(file),true);
  h.jobs.shift();h.bridge.collect();assert.equal(fs.existsSync(file),true);h.jobs.shift();h.bridge.collect();assert.equal(fs.existsSync(file),false);assert.deepEqual(fs.readFileSync(h.source),PNG);
});

test('异步任务保存未落盘时关闭工具草稿不能GC其附件，确认落盘后按任务引用保留',async()=>{
  const {MessageJobs}=require('../src/message-jobs.cjs'),h=fixture(),draft=h.bridge.open({accountId:'a'});await h.bridge.add({draftId:draft.draftId});const refs=h.store.references(draft.draftId),file=h.store.assetPath(refs[0].assetId),gate=deferred();let saved={version:1,jobs:[]};
  const manager=new MessageJobs({storage:{load:()=>structuredClone(saved),save:state=>gate.promise.then(()=>{saved=structuredClone(state);})}});
  h.bridge.getJobs=()=>({jobs:manager.state.jobs,runtime:{pending:!!manager.pendingCommit,halted:manager.halted,storageError:manager.storageError}});
  const input=h.bridge.prepare({mediaDraftId:draft.draftId,messageList:['Public asynchronous caption']},{accountId:'a'}),saving=manager.create({...input,accountId:'a',platform:'whatsapp',ownerId:'public-owner',targets:['123']});
  assert.equal(!!manager.pendingCommit,true);h.bridge.close({draftId:draft.draftId});assert.equal(fs.existsSync(file),true);assert.equal(h.store.assets.size,1);gate.resolve();const job=await saving;assert.equal(job.mediaList[0].assetId,refs[0].assetId);assert.deepEqual(h.bridge.collect().removed,[]);assert.equal(fs.existsSync(file),true);await manager.close();
});
test('关闭草稿立即失效预览；检查/退出及来源平台变化阻止后续处理',async()=>{
  const h=fixture(),draft=h.bridge.open({accountId:'a'}),next=await h.bridge.add({draftId:draft.draftId}),asset=next.mediaList[0].assetId;
  h.setReadOnly(true);assert.throws(()=>h.bridge.open({accountId:'a'}),/检查/);assert.throws(()=>h.bridge.resolvePreview(draft.draftId,asset),/不可用/);h.setReadOnly(false);
  h.accounts.get('a').platform='telegram-k';assert.throws(()=>h.bridge.prepare({mediaDraftId:draft.draftId},{accountId:'a'}),/来源账号已变化/);h.accounts.get('a').platform='whatsapp';
  h.bridge.close({draftId:draft.draftId});assert.throws(()=>h.bridge.resolvePreview(draft.draftId,asset),/已关闭|失效/);
  const last=h.bridge.open({accountId:'a'});h.bridge.shutdown();assert.throws(()=>h.store.snapshot(last.draftId),/取消|失效/);assert.throws(()=>h.bridge.open({accountId:'a'}),/退出/);
});

test('每项预览只检查当前草稿中这一项的文件，不重复扫描其他附件',async()=>{
  const h=fixture(),draft=h.bridge.open({accountId:'a'});
  for(let index=0;index<3;index++)await h.bridge.add({draftId:draft.draftId});
  const refs=h.store.references(draft.draftId),checked=[],assetPath=h.store.assetPath.bind(h.store);
  h.store.assetPath=assetId=>{checked.push(assetId);return assetPath(assetId);};
  for(const ref of refs){const preview=h.bridge.resolvePreview(draft.draftId,ref.assetId);assert.equal(preview.type,ref.type);assert.equal(preview.size,ref.size);}
  assert.deepEqual(checked,refs.map(ref=>ref.assetId));
});

test('单项预览仍绑定草稿所有权及来源账号，并拒绝元数据和文件变化',async()=>{
  const h=fixture(),draft=h.bridge.open({accountId:'a'}),foreign=h.bridge.open({accountId:'b'});
  await h.bridge.add({draftId:draft.draftId});const ref=h.store.references(draft.draftId)[0],file=h.store.assetPath(ref.assetId),stored=h.store.assets.get(ref.assetId);
  assert.throws(()=>h.bridge.resolvePreview(foreign.draftId,ref.assetId),/预览不可用/);
  h.accounts.get('a').platform='telegram-k';assert.throws(()=>h.bridge.resolvePreview(draft.draftId,ref.assetId),/来源账号已变化/);h.accounts.get('a').platform='whatsapp';
  stored.sha256='0'.repeat(64);assert.throws(()=>h.bridge.resolvePreview(draft.draftId,ref.assetId),/预览不可用/);stored.sha256=ref.sha256;
  fs.writeFileSync(file,Buffer.alloc(1));assert.throws(()=>h.bridge.resolvePreview(draft.draftId,ref.assetId),/预览不可用/);fs.writeFileSync(file,PNG);
  assert.equal(h.bridge.resolvePreview(draft.draftId,ref.assetId).size,PNG.length);
  h.jobs.push({id:'retain-public-asset',accountId:'a',platform:'whatsapp',mediaList:[ref]});
  h.bridge.remove({draftId:draft.draftId,itemId:ref.id});assert.equal(fs.existsSync(file),true);
  assert.throws(()=>h.bridge.resolvePreview(draft.draftId,ref.assetId),/预览不可用/);
});
test('清理失败明确报告且不把已经保存/关闭的操作变成失败',async()=>{
  const h=fixture(),draft=h.bridge.open({accountId:'a'});await h.bridge.add({draftId:draft.draftId});h.store.collect=()=>{throw new Error('Public fixture disk denied');};
  assert.deepEqual(h.bridge.close({draftId:draft.draftId}),{closed:true});assert.equal(h.errors,1);assert.equal(h.store.drafts.size,0);
});

test('拖入本地文件复用原生导入与预览，不打开选择器、不返回原始路径',async()=>{
  const h=fixture(),draft=h.bridge.open({accountId:'a'});let chooserCalls=0;h.setChooser(()=>{chooserCalls++;throw new Error('Drop must not open chooser');});
  const next=await h.bridge.addDropped({draftId:draft.draftId},h.source),item=next.mediaList[0];
  assert.equal(chooserCalls,0);assert.equal(item.available,true);assert.match(item.previewUrl,new RegExp('^free-task-media://preview/'+draft.draftId+'/'));
  assert.equal(JSON.stringify(next).includes(h.directory),false);assert.deepEqual(fs.readFileSync(h.source),PNG);
  assert.deepEqual(h.store.references(draft.draftId).map(value=>value.assetId),[item.assetId]);
});

test('拖入无本地路径、伪装格式失败不丢失已添加项，失败后可以继续添加',async()=>{
  const h=fixture(),draft=h.bridge.open({accountId:'a'}),first=await h.bridge.addDropped({draftId:draft.draftId},h.source);
  const invalid=path.join(h.directory,'not-a-real-image.png');fs.writeFileSync(invalid,'public invalid image fixture');
  for(const file of ['',null,{path:h.source},'relative.png',invalid])await assert.rejects(h.bridge.addDropped({draftId:draft.draftId},file),/拖入|绝对路径|内容.*类型/);
  assert.deepEqual(h.bridge.snapshot(draft.draftId),first);assert.equal(h.bridge.selecting,false);
  const next=await h.bridge.addDropped({draftId:draft.draftId},h.source);assert.equal(next.mediaList.length,2);assert.equal(next.mediaList[0].assetId,first.mediaList[0].assetId);
});

test('选择器和拖拽都在保存前拒绝不支持格式，先前支持的附件仍完整保留',async()=>{
  const h=fixture(),draft=h.bridge.open({accountId:'a'}),first=await h.bridge.addDropped({draftId:draft.draftId},h.source),bmp=path.join(h.directory,'public.bmp');fs.writeFileSync(bmp,'BM public unsupported');h.setChooser(async()=>bmp);
  for(const add of [()=>h.bridge.add({draftId:draft.draftId}),()=>h.bridge.addDropped({draftId:draft.draftId},bmp)]){
    await assert.rejects(add(),/格式暂不支持发送.*PNG\/JPEG\/GIF\/WebP/);assert.deepEqual(h.bridge.snapshot(draft.draftId),first);assert.equal(h.bridge.selecting,false);assert.equal(h.store.assets.size,1);
  }
  assert.equal(h.bridge.prepare({mediaDraftId:draft.draftId},{accountId:'a'}).mediaList[0].assetId,first.mediaList[0].assetId);assert.deepEqual(fs.readFileSync(h.source),PNG);assert.equal(fs.readFileSync(bmp,'utf8'),'BM public unsupported');
});

test('拖入与选择器共享串行状态；草稿关闭或退出使晚到导入失效',async t=>{
  const h=fixture(),draft=h.bridge.open({accountId:'a'}),picker=deferred();h.setChooser(()=>picker.promise);
  const choosing=h.bridge.add({draftId:draft.draftId});await assert.rejects(h.bridge.addDropped({draftId:draft.draftId},h.source),/选择窗口仍在处理/);picker.resolve(null);await choosing;
  for(const close of ['close','shutdown'])await t.test(close,async()=>{
    const h=fixture(),draft=h.bridge.open({accountId:'a'}),entered=deferred(),release=deferred(),importFile=h.store.importFile.bind(h.store);
    h.store.importFile=async(...args)=>{entered.resolve();await release.promise;return importFile(...args);};
    const pending=h.bridge.addDropped({draftId:draft.draftId},h.source);await entered.promise;
    await assert.rejects(h.bridge.add({draftId:draft.draftId}),/选择窗口仍在处理/);
    if(close==='close')h.bridge.close({draftId:draft.draftId});else h.bridge.shutdown();release.resolve();
    await assert.rejects(pending,/取消|失效/);assert.equal(h.store.assets.size,0);assert.equal(h.bridge.selecting,false);
    assert.deepEqual(fs.readdirSync(h.store.assetDirectory),[]);assert.deepEqual(fs.readdirSync(h.store.tempDirectory),[]);
  });
});

test('桌面preload仅从原生File提取路径并走专用IPC，合成File和伪造path不调用IPC',async()=>{
  const nativeFile={},syntheticFile={},files=new Map([[nativeFile,'D:\\public-fixture\\image.png'],[syntheticFile,'']]),calls=[];let api;
  const electron={contextBridge:{exposeInMainWorld:(name,value)=>{assert.equal(name,'free');api=value;}},ipcRenderer:{invoke:async(...args)=>{calls.push(args);return{draftId:args[1].draftId,mediaList:[]};},on(){},removeListener(){}},webUtils:{getPathForFile:file=>{if(!files.has(file))throw new TypeError('Expected native File');return files.get(file);}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/preload.cjs'),'utf8'),{require:name=>{assert.equal(name,'electron');return electron;}});
  const result=await api.addDroppedTaskMedia('public-draft',nativeFile);
  assert.equal(calls.length,1);assert.equal(calls[0][0],'free:task-media-drop');assert.deepEqual({...calls[0][1]},{draftId:'public-draft',filePath:'D:\\public-fixture\\image.png'});
  assert.equal(JSON.stringify(result).includes('public-fixture'),false);assert.equal(api.getPathForFile,undefined);
  assert.throws(()=>api.addDroppedTaskMedia('public-draft',syntheticFile),/本地图片或视频/);
  for(const value of [{path:'D:\\private\\secret.png'},'D:\\private\\secret.png',null])assert.throws(()=>api.addDroppedTaskMedia('public-draft',value),/native File/);
  assert.equal(calls.length,1);
});

test('拖入IPC仅接受可信桌面主frame，不注册到通用action分发',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../src/main.cjs'),'utf8'),start=source.indexOf("ipcMain.handle('free:task-media-drop'"),end=source.indexOf('// Tray/taskbar',start),calls=[];assert.ok(start>=0&&end>start);
  const win={webContents:{mainFrame:{url:'file:///public/renderer/index.html'}}},event={sender:win.webContents,senderFrame:win.webContents.mainFrame};let handler,closed=false;
  vm.compileFunction(source.slice(start,end),['ipcMain','win','isDesktopURL','requireTaskMedia'])({handle:(channel,value)=>{assert.equal(channel,'free:task-media-drop');handler=value;}},win,url=>url==='file:///public/renderer/index.html',()=>({addDropped:async(input,filePath)=>{if(closed)throw new Error('检查或退出期间不能修改任务媒体');calls.push({input:{...input},filePath});return{draftId:input.draftId,mediaList:[]};}}));
  const result=await handler(event,{draftId:'public-draft',filePath:'D:\\public-fixture\\image.png'});assert.equal(result.draftId,'public-draft');assert.equal(calls.length,1);
  for(const invalid of [{...event,sender:{}},{...event,senderFrame:{url:win.webContents.mainFrame.url}}])await assert.rejects(handler(invalid,{draftId:'public-draft',filePath:'D:\\private\\secret.png'}),/无权/);
  win.webContents.mainFrame.url='https://web.whatsapp.com';await assert.rejects(handler(event,{draftId:'public-draft',filePath:'D:\\private\\secret.png'}),/无权/);win.webContents.mainFrame.url='file:///public/renderer/index.html';
  for(const input of [null,[],1,'path'])await assert.rejects(handler(event,input),/参数无效/);
  closed=true;await assert.rejects(handler(event,{draftId:'public-draft',filePath:'D:\\public-fixture\\image.png'}),/检查或退出/);assert.equal(calls.length,1);
  const actions=source.slice(source.indexOf('const actions={'),source.indexOf('app.whenReady()'));
  assert.doesNotMatch(actions,/free:task-media-drop|addDroppedTaskMedia|addDropped:/);
});

async function submissionFixture(){
  const h=fixture(),draft=h.bridge.open({accountId:'a'});await h.bridge.add({draftId:draft.draftId});const mediaList=h.store.references(draft.draftId),input={accountId:'a',jobId:'public-job',ownerId:'public-owner',uid:'public-target',attemptId:'public-attempt',mediaList,signal:new AbortController().signal};
  h.jobs.push({id:input.jobId,accountId:input.accountId,ownerId:input.ownerId,platform:'whatsapp',status:'waitSending',mediaList,members:[{uid:input.uid,status:'sending',attemptId:input.attemptId}]});return{...h,input};
}

test('已验证guest File命中时反馈跳过读盘/hash，仍复核自有文件identity且不返回路径',async()=>{
  const h=await submissionFixture();let reads=0;const chunks=h.store.submissionChunks.bind(h.store);
  h.store.submissionChunks=async function*(...args){reads++;yield* chunks(...args);};
  const first=h.bridge.submissionChunks(h.input),start=(await first.next()).value;assert.equal(start.kind,'start');assert.match(start.identity,/^[0-9a-f]{64}$/);assert.equal(JSON.stringify(start).includes(h.directory),false);
  assert.equal((await first.next({reuse:true})).value.kind,'finish');assert.equal((await first.next()).done,true);assert.equal(reads,0);assert.equal(h.store.submitLeases.size,0);
  const events=[];for await(const event of h.bridge.submissionChunks(h.input))events.push(event.kind);assert.deepEqual(events,['start','chunk','finish']);assert.equal(reads,1);assert.equal(h.store.submitLeases.size,0);
});

test('缓存反馈不能绕过文件变化、任务引用变化或取消，未再次读取字节',async()=>{
  for(const changed of ['file','references','cancel']){
    const h=await submissionFixture(),controller=new AbortController();h.input.signal=controller.signal;h.store.submissionChunks=async function*(){throw Error('Cache hit must not read bytes');};
    const events=h.bridge.submissionChunks(h.input);await events.next();
    if(changed==='file'){
      const file=h.store.assetPath(h.input.mediaList[0].assetId),before=fs.statSync(file),bytes=Buffer.from(PNG);bytes[bytes.length-1]^=1;fs.writeFileSync(file,bytes);
      // Windows may coalesce an immediate same-size rewrite into the same
      // timestamp. This case exercises the stat-identity contract explicitly.
      fs.utimesSync(file,before.atime,new Date(before.mtimeMs+1000));assert.notEqual(fs.statSync(file).mtimeMs,before.mtimeMs);
    }
    if(changed==='references')h.jobs[0].mediaList=[];
    if(changed==='cancel')controller.abort();
    await assert.rejects(events.next({reuse:true}),changed==='cancel'?{code:'cancelled-before-submit'}:/发生变化|发送意图已变化/);assert.equal(h.store.submitLeases.size,0);
  }
});

test('部分续发只按持久化逐项回执跳过已提交文件，不信任伪造的跳过列表',async()=>{
 const h=await submissionFixture(),job=h.jobs[0],member=job.members[0],first=h.input.mediaList[0];
 job.mediaList.push({...first,id:'22bd2418-1f06-4191-97de-a498fa574a51'});h.input.mediaList=job.mediaList;
 member.mediaResults=[{index:0,assetId:first.assetId,status:'submitted',messageId:'public-confirmed'}];h.input.mediaResults=structuredClone(member.mediaResults);
 const events=[];for await(const event of h.bridge.submissionChunks(h.input))events.push([event.kind,event.index]);assert.deepEqual(events,[['start',1],['chunk',1],['finish',1]]);
 h.input.mediaResults=[];await assert.rejects(async()=>{for await(const event of h.bridge.submissionChunks(h.input))assert.fail('Stale receipt must not yield media');},/逐项回执已变化/);
 member.mediaResults=[{index:0,assetId:first.assetId,status:'uncertain'}];h.input.mediaResults=structuredClone(member.mediaResults);
 await assert.rejects(async()=>{for await(const event of h.bridge.submissionChunks(h.input))assert.fail('Unknown receipt must not yield media');},/尚未确认/);
});

test('媒体流将正常暂停与存储停机分开报告',async()=>{
 const h=await submissionFixture(),events=h.bridge.submissionChunks(h.input);await events.next();h.jobs[0].status='paused';
 await assert.rejects(events.next(),{code:'cancelled-before-submit'});
 const broken=await submissionFixture();broken.bridge.getJobs=()=>({jobs:broken.jobs,runtime:{halted:true}});
 await assert.rejects(broken.bridge.submissionChunks(broken.input).next(),{code:'media-progress-storage-unavailable'});
});

test('TG本地显示状态异步落盘不使同一逐项提交回执失效，提交身份变化仍拒绝',async()=>{
 for(const localUpdateState of ['applied','failed','blocked']){
  const h=await submissionFixture(),job=h.jobs[0],member=job.members[0],first=h.input.mediaList[0];
  job.mediaList.push({...first,id:'22bd2418-1f06-4191-97de-a498fa574a51'});h.input.mediaList=job.mediaList;
  member.mediaResults=[{index:0,assetId:first.assetId,status:'submitted',messageId:'public-confirmed',groupedId:'public-group',localUpdateId:'public-attempt:0',localUpdateState:'pending'}];
  h.input.mediaResults=structuredClone(member.mediaResults);member.mediaResults[0].localUpdateState=localUpdateState;
  const events=[];for await(const event of h.bridge.submissionChunks(h.input))events.push([event.kind,event.index]);
  assert.deepEqual(events,[['start',1],['chunk',1],['finish',1]]);
 }
 for(const changed of ['index','assetId','status','messageId','groupedId','localUpdateId']){
  const h=await submissionFixture(),member=h.jobs[0].members[0];
  member.mediaResults=[{index:0,assetId:h.input.mediaList[0].assetId,status:'submitted',messageId:'public-confirmed',groupedId:'public-group',localUpdateId:'public-attempt:0',localUpdateState:'pending'}];
  h.input.mediaResults=structuredClone(member.mediaResults);member.mediaResults[0][changed]=changed==='index'?1:'changed';
  await assert.rejects(h.bridge.submissionChunks(h.input).next(),/逐项回执已变化/);
 }
});
