'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const {MessageJobs}=require('../src/message-jobs.cjs');
const {MessageJobProgress}=require('../src/message-job-progress.cjs');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
function section(first,last){const begin=source.indexOf(first),end=source.indexOf(last,begin+first.length);assert.ok(begin>=0&&end>begin,first);return source.slice(begin,end);}
const observerSource=source.match(/onStateChange:(manager=>\{[^\n]+\})\}\);/)?.[1];assert.ok(observerSource,'Production lazy task observer must exist');
const publisherSource=source.split(/\r?\n/).find(line=>line.includes('messageJobProgress=new MessageJobProgress('));assert.ok(publisherSource);
const mediaRef=()=>({id:'public-ref',assetId:'public-asset',name:'public.png',type:'image/png',size:67,sha256:'a'.repeat(64)});
const mediaJob=(extra={})=>({id:'public-job',accountId:'a',platform:'whatsapp',ownerId:'public-owner',mediaList:[mediaRef()],members:[{uid:'456@c.us',status:'waiting'}],...extra});

function actionsHarness(){
  let timerId=0,runtimeReads=0,syncStarts=0,metricReads=0,handler;
  const timers=new Map(),sent=[],runtime={halted:false,activeAccountIds:[]},manager={state:{version:1,jobs:[mediaJob()]},runtime(){runtimeReads++;return {...runtime};},snapshot:()=>assert.fail('Main progress must not deep-clone task state')};
  const frame={url:'file:///public-desktop/index.html'},contents={mainFrame:frame,send:(channel,value)=>sent.push({channel,value:structuredClone(value)})};
  class Progress extends MessageJobProgress{constructor(options){super({...options,setTimer:callback=>{timers.set(++timerId,callback);return timerId;},clearTimer:id=>timers.delete(id)});}}
  const scope={messageJobs:manager,messageJobProgress:null,MessageJobProgress:Progress,mediaLocalSync:{start:()=>syncStarts++},messageJobMetrics:{snapshot:()=>{metricReads++;return {stages:{binding:{count:1,totalMs:4}},active:false};}},win:{webContents:contents,isDestroyed:()=>false},ipcMain:{handle(channel,callback){assert.equal(channel,'free:invoke');handler=callback;}},readOnlyInspection:false,isDesktopURL:url=>url==='file:///public-desktop/index.html'};
  const context=vm.createContext(scope);vm.runInContext(publisherSource+'\nthis.actions={'+section('  getMessageJobs:','  openTaskMediaDraft:')+'};\n'+section("  ipcMain.handle('free:invoke'",'  // Only the isolated desktop preload'),context);
  const invoke=(action,input,event={sender:contents,senderFrame:frame})=>handler(event,action,input);
  const flush=()=>{for(const [id,callback]of [...timers]){timers.delete(id);callback();}};
  return {scope,manager,contents,frame,timers,sent,invoke,flush,get progress(){return scope.messageJobProgress;},get runtimeReads(){return runtimeReads;},get syncStarts(){return syncStarts;},get metricReads(){return metricReads;}};
}

test('实际main任务读取先订阅完整快照，随后只推增量；精确退订不影响新工具，关闭无快照工作',async()=>{
  const h=actionsHarness(),before=h.runtimeReads;h.progress.publish();assert.equal(h.runtimeReads,before);assert.equal(h.timers.size,0);assert.deepEqual(h.sent,[]);
  const first=await h.invoke('getMessageJobs',{subscriptionId:'public-old'});assert.equal(first.jobs,h.manager.state.jobs);assert.equal(first.subscriptionId,'public-old');assert.equal(first.revision,1);
  const second=mediaJob({id:'public-other',accountId:'b'});h.manager.state={...h.manager.state,jobs:[{...first.jobs[0],members:[{uid:'456@c.us',status:'sending'}]},second]};h.progress.publish();h.flush();
  assert.equal(h.sent.length,1);assert.equal(h.sent[0].channel,'free:message-jobs');assert.equal(h.sent[0].value.jobs.length,2);assert.deepEqual(h.sent[0].value.removed,[]);assert.equal(h.sent[0].value.subscriptionId,'public-old');
  await h.invoke('getMessageJobs',{subscriptionId:'public-new'});assert.deepEqual(await h.invoke('unsubscribeMessageJobs',{subscriptionId:'public-old'}),{unsubscribed:false});
  h.manager.state={...h.manager.state,jobs:[second]};h.progress.publish();
  const current=await h.invoke('getMessageJobs');assert.equal(current.revision,h.progress.revision);assert.equal(h.timers.size,0,'a full read flushes pending progress before exposing its baseline');assert.deepEqual(h.sent.at(-1).value.removed,['public-job']);assert.equal(h.sent.at(-1).value.subscriptionId,'public-new');
  assert.deepEqual(await h.invoke('unsubscribeMessageJobs',{subscriptionId:'public-new'}),{unsubscribed:true});
  const reads=h.runtimeReads,count=h.sent.length;h.progress.publish();h.flush();assert.equal(h.runtimeReads,reads);assert.equal(h.sent.length,count);assert.ok(h.syncStarts>=3);
});

test('实际main任务/计时IPC保留可信桌面校验，非法token、未知字段、错误payload均拒绝',async()=>{
  const h=actionsHarness();await h.invoke('getMessageJobs',{subscriptionId:'public-current'});
  for(const action of ['getMessageJobs','unsubscribeMessageJobs','getMessageJobMetrics']){
    for(const event of [{sender:{},senderFrame:h.frame},{sender:h.contents,senderFrame:{url:h.frame.url}},{sender:h.contents,senderFrame:{url:'https://public.invalid'}}])await assert.rejects(h.invoke(action,{},event),/无权调用桌面接口/);
    for(const input of [null,[],1,'public-invalid'])await assert.rejects(h.invoke(action,input),/接口参数无效/);
  }
  for(const input of [{accountId:'a'},{subscriptionId:'public-other',extra:true}])await assert.rejects(h.invoke('getMessageJobs',input),/任务读取参数无效/);
  for(const input of [{},{subscriptionId:'public-current',extra:true}])await assert.rejects(h.invoke('unsubscribeMessageJobs',input),/任务进度退订参数无效/);
  for(const id of [undefined,null,0,{},'', 'public invalid','a'.repeat(101)])for(const action of ['getMessageJobs','unsubscribeMessageJobs'])await assert.rejects(h.invoke(action,{subscriptionId:id}),/任务进度订阅无效/);
  assert.equal(h.progress.subscriptionId,'public-current','invalid requests cannot replace or cancel the current subscription');
  assert.deepEqual(await h.invoke('getMessageJobMetrics'),{stages:{binding:{count:1,totalMs:4}},active:false});assert.equal(h.metricReads,1);await assert.rejects(h.invoke('getMessageJobMetrics',{reset:true}),/任务计时读取参数无效/);assert.equal(h.metricReads,1);
  h.scope.readOnlyInspection=true;await assert.rejects(h.invoke('getMessageJobs'),/只读结构检查/);h.progress.close();
});

test('实际onStateChange保留state引用而不深clone成员，外层结束但媒体Promise未结算时继续资源采样',()=>{
  const publications=[],active=[],sync=[],retains=[],scope={messageJobCount:0,quitting:false,mediaTransferTurns:new Map(),messageJobProgress:{publish:()=>publications.push(true)},messageJobMetrics:{setActive:value=>active.push(value)},mediaLocalSync:{start:value=>sync.push(value)},retainTaskMediaCaches:value=>retains.push(value),taskMediaBridge:{collect:()=>assert.fail('No task was removed')},structuredClone:()=>assert.fail('Main observer must not clone state')};
  const observe=vm.runInNewContext('('+observerSource+')',scope),manager=new MessageJobs({readOnly:true,storage:{load:()=>({version:1,jobs:[]}),save:()=>assert.fail('Read-only observer fixture must not write')},onChange:()=>assert.fail('Production callback must use the lazy-state path'),onStateChange:observe});
  let memberReads=0;const job=mediaJob({mediaList:[]});Object.defineProperty(job,'members',{get(){memberReads++;return [{uid:'public-unread',status:'waiting'}];}});manager.state={version:1,jobs:[job]};manager.snapshot=()=>assert.fail('Observer must not call MessageJobs.snapshot');
  manager.notify();manager.active.set('a',{});manager.notify();manager.active.clear();scope.mediaTransferTurns.set('a',Promise.resolve());manager.notify();scope.quitting=true;manager.notify();
  assert.equal(manager.observerError,'');assert.equal(memberReads,0);assert.equal(publications.length,4);assert.ok(sync.every(value=>value===manager.state));assert.ok(retains.every(value=>value===manager));assert.deepEqual(active,[false,true,true,false]);
});

function cacheHarness(){
  const requests=[],diagnostics=[],accounts=new Map([['a',{id:'a',platform:'whatsapp'}],['b',{id:'b',platform:'telegram-k'}]]),views=new Map();
  function runTaskMediaPlatform(){}
  const prefix='('+runTaskMediaPlatform.toString()+')(';
  const record=id=>{const value={id,navigationRevision:1,taskMediaCacheReferences:null,view:{webContents:{destroyed:false,isDestroyed(){return this.destroyed;},executeJavaScript(program){assert.ok(program.startsWith(prefix));const payload=JSON.parse(program.slice(prefix.length,-1));requests.push({id,revision:value.navigationRevision,payload});return Promise.resolve({ready:true});}}}};views.set(id,value);return value;};
  const a=record('a'),b=record('b'),scope={views,quitting:false,runTaskMediaPlatform,accountById:id=>accounts.get(id),recordDiagnostic:(...values)=>diagnostics.push(values),diagnosticErrorCode:()=> 'PUBLIC_CACHE_FAILURE'};
  const context=vm.createContext(scope);vm.runInContext(section('function taskMediaCacheCommand(','async function messagePlatform('),context);
  const settle=()=>Promise.all([...views.values()].map(value=>value.taskMediaCacheTask));
  return {scope,context,a,b,requests,diagnostics,settle};
}

test('实际main媒体cache retain只随任务/owner/资产元数据签名变化发送，普通成员进度不重发',async()=>{
  const h=cacheHarness(),job=mediaJob(),manager={state:{jobs:[job]}};h.scope.retainTaskMediaCaches(manager);await h.settle();assert.equal(h.requests.length,1);assert.equal(h.requests[0].id,'a');assert.equal(h.requests[0].payload.action,'retain-cache');
  assert.deepEqual(Object.keys(h.requests[0].payload.references[0]),['jobId','ownerId','mediaList']);assert.deepEqual(h.requests[0].payload.references[0].mediaList,[mediaRef()]);
  manager.state={jobs:[{...structuredClone(job),title:'Public edited title',messageList:['Public private draft'],members:[{uid:'456@c.us',status:'sending',attemptId:'public-attempt'}]}]};h.scope.retainTaskMediaCaches(manager);await h.settle();assert.equal(h.requests.length,1,'member/title/message updates do not change reusable media metadata');
  manager.state.jobs[0].ownerId='public-other-owner';h.scope.retainTaskMediaCaches(manager);await h.settle();assert.equal(h.requests.length,2);assert.equal(h.requests.at(-1).payload.references[0].ownerId,'public-other-owner');
  manager.state.jobs[0].mediaList[0].sha256='b'.repeat(64);h.scope.retainTaskMediaCaches(manager);await h.settle();assert.equal(h.requests.length,3);assert.equal(h.requests.at(-1).payload.references[0].mediaList[0].sha256,'b'.repeat(64));
  manager.state.jobs=[];h.scope.retainTaskMediaCaches(manager);await h.settle();assert.equal(h.requests.length,4);assert.deepEqual(h.requests.at(-1).payload.references,[]);
  h.scope.retainTaskMediaCaches(manager);await h.settle();assert.equal(h.requests.length,4,'unchanged empty references are sent only once');assert.deepEqual(h.diagnostics,[]);
});

test('真实did-start-navigation先递增revision再排clear-cache，旧排队retain失效而新clear确实执行',async()=>{
  const h=cacheHarness(),contents=new EventEmitter(),navigations=[];
  const wc=h.a.view.webContents;wc.getURL=()=> 'https://web.whatsapp.com/';
  h.a.permissions=new (require('../src/permissions.cjs').ViewPermissions)(wc,()=>true);
  h.a.permissions.grant(h.a.permissions.scope(wc,'media',{mediaTypes:['audio']}));
  Object.assign(h.scope,{contents,record:h.a,id:'a',navigationEpoch:1,clipboardWriteGesture:{public:true},viewCreationErrors:new Map([['a','public-old-error']]),chatBridge:{beginNavigation:record=>navigations.push(record.navigationRevision)},reportView(){}});
  vm.runInContext(section("  contents.on('did-start-navigation'","  contents.on('render-process-gone'"),h.context);
  h.scope.retainTaskMediaCaches({state:{jobs:[mediaJob()]}});
  contents.emit('did-start-navigation',{isMainFrame:false,isSameDocument:false});assert.equal(h.a.navigationRevision,1);assert.notEqual(h.a.taskMediaCacheReferences,null);
  contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false,url:wc.getURL()});await h.settle();
  assert.equal(h.a.navigationRevision,2);assert.equal(h.a.taskMediaCacheReferences,null);assert.deepEqual(h.requests,[{id:'a',revision:2,payload:{action:'clear-cache',platform:'whatsapp'}}],'the stale revision-1 retain is skipped; revision-2 clear must reach the current page');assert.deepEqual(navigations,[2]);assert.equal(h.a.permissions.microphone().allowed,true,'same-origin consent survives without retaining stale media cache or clipboard gestures');assert.equal(h.scope.clipboardWriteGesture,null);
  contents.emit('did-start-navigation',{},'https://web.whatsapp.com/',false,true);await h.settle();assert.equal(h.a.navigationRevision,3);assert.equal(h.requests.at(-1).revision,3);assert.equal(h.requests.at(-1).payload.action,'clear-cache');
  h.scope.clearTaskMediaCache(h.a);h.a.navigationRevision++;await h.settle();assert.equal(h.requests.length,2,'a later navigation invalidates queued work from the prior page');assert.deepEqual(h.diagnostics,[]);
});
