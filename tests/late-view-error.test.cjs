'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const {resolveAccountStatus}=require('../src/account-status.cjs');
const {PLATFORMS,assertAccountPlatformAvailable,Store}=require('../src/core.cjs');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
const A='fixture-a',B='fixture-b';
function section(first,last){const start=source.indexOf(first),end=source.indexOf(last,start+first.length);assert.ok(start>=0&&end>start,`Missing production section: ${first}`);return source.slice(start,end);}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
function rejected(promise){return promise.then(()=>assert.fail('The production promise must reject'),error=>error);}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

// Execute production creation, activation, reporting, state and navigation code.
// Only native Electron/session/proxy effects are fixed in-memory fixtures.
function harness(){
  const events=[],guestEvents=[],diagnostics=[],loads=[],records=[],sessions=new Map(),proxies=new Map(),releases=new Map(),attached=new Set();
  const accounts=[A,B].map(id=>({id,name:id,platform:'custom',url:'https://public-fixture.invalid/'+id,proxy:{enabled:false},muted:false,zoomLevel:100,isOff:false}));
  const queue=(map,id,value)=>{const values=map.get(id)||[];values.push(value);map.set(id,values);return value;};
  let nextContentsId=1;
  class Contents extends EventEmitter{
    constructor(id){super();this.accountId=id;this.id=nextContentsId++;this.destroyed=false;this.url='about:blank';this.navigationHistory={canGoBack:()=>false,canGoForward:()=>false};}
    isDestroyed(){return this.destroyed;}
    close(){this.destroyed=true;attached.delete(this.id);this.emit('destroyed');}
    isLoading(){return false;}
    getURL(){return this.url;}
    getTitle(){return this.accountId;}
    send(channel,payload){guestEvents.push({id:this.accountId,channel,payload:JSON.parse(JSON.stringify(payload))});}
    getUserAgent(){return'Public fixture browser';}
    setAudioMuted(){} setUserAgent(){} setWindowOpenHandler(){} setZoomFactor(){}
    loadURL(url){this.url=url;loads.push({id:this.accountId,url});return Promise.resolve();}
  }
  const scope={ViewPermissions:require('../src/permissions.cjs').ViewPermissions,quitting:false,performance,messageJobMetrics:{record(){}},shown:true,bounds:null,currentView:null,nativeModalDepth:0,activationTicket:0,signalClients:null,dismissMessageNotice(){},
    views:new Map(),viewPromises:new Map(),viewOperations:new Map(),viewErrorScopes:new WeakMap(),reportedViewErrors:new WeakSet(),viewOperationSerial:0,viewCreationErrors:new Map(),nativeUnread:new Map(),translationAttempts:new Map(),
    store:{state:{selectedId:A,accounts,settings:{spellcheck:false}},public(){return structuredClone(this.state);},effectiveTranslation:()=>({})},
    session:{fromPartition(partition){const id=partition.replace('persist:free-rebuild-','');if(!sessions.has(id)){const ses=new EventEmitter();ses.accountId=id;ses.setPermissionCheckHandler=()=>{};ses.setPermissionRequestHandler=()=>{};sessions.set(id,ses);}return sessions.get(id);}},
    WebContentsView:class{constructor({webPreferences}){const id=webPreferences.session.accountId;if(scope.constructorFailure)throw scope.constructorFailure;this.webContents=new Contents(id);records.push(this);}setBounds(){}},
    win:{isDestroyed:()=>false,isVisible:()=>true,isMinimized:()=>false,getContentSize:()=>[1000,800],webContents:{send(channel,payload){events.push({channel,payload:JSON.parse(JSON.stringify(payload))});}},contentView:{addChildView(view){if(scope.attachFailure)throw scope.attachFailure;attached.add(view.webContents.id);},removeChildView(view){attached.delete(view.webContents.id);}}},
    configureProxy:(_ses,account)=>proxies.get(account.id)?.shift()?.promise||Promise.resolve(account.proxy),
    proxyRouter:{release:ses=>releases.get(ses.accountId)?.shift()?.promise||Promise.resolve()},
    nativeSubmits:{releaseView(){},pending:()=>false},chatBridge:{drop(){},beginNavigation(){}},contactBridge:null,contactExportBridge:null,activityBridge:null,voiceBridge:null,mediaLocalSync:null,telegramLocalization:null,backgroundViews:{reset(){},visit(){}},
    path,__dirname:'public-source',PLATFORMS,assertAccountPlatformAvailable,DEMO:'file:///public-demo',allowNavigation:()=>true,requestNativeUnread(){},clearTaskMediaCache(){},resolveAccountStatus,
    process:{versions:{node:'fixture'}},app:{getVersion:()=> 'fixture'},dataDir:'public-isolated-fixture',readOnlyInspection:false,tray:null,appUpdate:null,signalUpdate:null,notificationFailure:null,translationCacheWarning:'',windowPresentation:{},loginStartupStatus:{},diagnostics:{directory:'public-isolated-fixture',healthy:true,observeWhatsApp(){}},
    recordDiagnostic:(level,event,id,code,owner)=>diagnostics.push({level,event,id,code,...owner}),require,
  };
  const code=section('function accountState(','function schedulePlatformBackground(')+section('function schedulePlatformBackground(','function state(')+section('function state(','async function captureCurrentView(')+section('async function createView(','function beginShutdown(')+section('async function messageJobBinding(','function applyTheme(')+
    section('async function refreshAccountView(','const actions={')+'\nconst actions={'+section('  showView:async input=>{','  copyText:')+'};\nglobalThis.api={getView,activate,destroyView,showError,reportBackgroundError,messageJobBinding,state,orderedBackgroundAccounts,...actions};';
  scope.selectionRevision=0;
  vm.runInNewContext(code,scope);
  return{scope,events,guestEvents,diagnostics,loads,records,accounts,attached,api:scope.api,
    proxy:id=>queue(proxies,id,deferred()),release:id=>queue(releases,id,deferred()),
    errors:()=>events.filter(event=>event.channel==='free:view'&&event.payload.error),
    states:()=>events.filter(event=>event.channel==='free:state').map(event=>event.payload),
  };
}

test('没有背景截图的恢复菜单仍按当前账号校验，旧菜单不得隐藏后来账号',async()=>{
  const h=harness();await h.api.activate(A);const a=h.scope.currentView;
  await assert.rejects(h.api.showView({visible:false,menuAccountId:B}),/账号已变化/);assert.equal(h.scope.currentView,a);
  await h.api.showView({visible:false,menuAccountId:A});assert.equal(h.scope.currentView,null);
  h.scope.shown=true;h.scope.store.state.selectedId=B;await h.api.activate(B);const b=h.scope.currentView;
  await assert.rejects(h.api.showView({visible:false,menuAccountId:A}),/账号已变化/);assert.equal(h.scope.currentView,b);
});

test('Signal 窗口组件已故障且子进程已退出时，仍能从 WhatsApp 切到 Telegram',async()=>{
  const {SignalClients}=require('../src/signal-client.cjs');
  const h=harness();
  h.accounts[0].platform='whatsapp';h.accounts[1].platform='telegram-z';
  for(const account of h.accounts)h.scope.session.fromPartition('persist:free-rebuild-'+account.id).registerPreloadScript=({id})=>id;
  await h.api.activate(A);
  const first=h.scope.currentView;
  Object.assign(h.scope,{signalClients:new SignalClients({}),signalViewReports:new Map(),signalReportedSelection:A});
  h.scope.signalClients.presenterError=Error('public native component failed');
  assert.deepEqual(h.scope.signalClients.openAccountIds(),[]);
  h.scope.store.state.selectedId=B;
  await h.api.activate(B);
  assert.equal(h.scope.currentView.id,B);
  assert.equal(h.scope.views.get(A),first);
  assert.equal(h.attached.has(first.view.webContents.id),false);
  assert.equal(h.attached.has(h.scope.currentView.view.webContents.id),true);
  assert.equal(h.errors().length,0);
});

test('共享后台/前台A迟到失败只更新有效A，B保持健康，多重catch只报告一次',async()=>{
  const h=harness(),proxy=h.proxy(A),controller=new AbortController(),creationScope={signal:controller.signal,isCurrent:()=>!controller.signal.aborted};
  const background=h.api.getView(A,creationScope),outcome=rejected(background);
  assert.equal(h.api.getView(A),background);
  const first=h.api.activate(A).catch(h.api.showError),second=h.api.activate(A).catch(h.api.showError);
  controller.abort();h.scope.store.state.selectedId=B;await h.api.activate(B);
  const b=h.scope.views.get(B),raw=Object.assign(new Error('Public A proxy failure'),{code:'PUBLIC_PROXY_FAILURE'});
  proxy.reject(raw);const failure=await outcome;await Promise.all([first,second]);
  assert.equal(failure.cause,raw);assert.equal(failure.code,'PUBLIC_PROXY_FAILURE');
  assert.equal(h.scope.currentView,b);assert.equal(h.scope.views.has(A),false);assert.equal(h.loads.some(value=>value.id===A),false);
  assert.equal(h.errors().length,1);assert.equal(h.errors()[0].payload.accountId,A);assert.equal(h.errors()[0].payload.accountState.state,'error');
  const last=h.states().at(-1);assert.equal(last.runtime.accountStates[A].state,'error');assert.notEqual(last.runtime.accountStates[B].state,'error');
  const failures=h.diagnostics.filter(value=>value.event==='app-operation-failed');assert.equal(failures.length,1);assert.equal(failures[0].id,A);assert.ok(failures[0].operationId>0);assert.ok(failures[0].viewId>0);
});

test('后台超时后的迟到rejection保留原timeout；前台接管仍报告有效失败',async t=>{
  for(const claimed of [false,true])await t.test(claimed?'foreground claimed':'background only',async()=>{
    const h=harness(),proxy=h.proxy(A),controller=new AbortController(),creationScope={signal:controller.signal,isCurrent:()=>!controller.signal.aborted};
    const pending=h.api.getView(A,creationScope),outcome=rejected(pending),record=h.scope.views.get(A);
    if(claimed)assert.equal(h.api.getView(A),pending);
    controller.abort();h.api.reportBackgroundError(Object.assign(new Error('Public background timeout'),{code:'BACKGROUND_VIEW_TIMEOUT'}),{id:A});
    const timeout=record.error,errorCount=h.errors().length;
    if(!claimed)assert.match(timeout,/超时/);
    const raw=new Error('Public late background proxy failure');proxy.reject(raw);assert.equal((await outcome).cause,raw);
    assert.equal(h.scope.views.has(A),false);assert.deepEqual(h.loads,[]);
    assert.equal(h.scope.viewCreationErrors.get(A),claimed?raw.message:timeout);
    assert.equal(h.api.state().runtime.accountStates[A].state,'error');assert.equal(h.states().at(-1).runtime.accountStates[A].state,'error');
    assert.equal(h.errors().length,errorCount+(claimed?1:0));
    const diagnostic=h.diagnostics.at(-1);assert.equal(diagnostic.id,A);assert.equal(diagnostic.event,claimed?'app-operation-failed':'app-operation-stale-failure');
  });
});

test('仍选中A时真实创建失败继续reject并同步状态，显式激活能够重新创建',async()=>{
  const h=harness(),proxy=h.proxy(A),pending=h.api.getView(A),outcome=rejected(pending),raw=new Error('Public current A failure');
  proxy.reject(raw);const failure=await outcome;h.api.showError(failure);h.api.showError(failure);
  assert.equal(failure.cause,raw);assert.equal(h.errors().length,1);assert.equal(h.scope.views.size,0);assert.equal(h.scope.viewCreationErrors.get(A),raw.message);
  assert.equal(h.states().at(-1).runtime.accountStates[A].state,'error');assert.equal(h.scope.viewPromises.has(A),false);
  const created=h.records.length;await h.api.activate(A);assert.equal(h.records.length,created+1);assert.equal(h.scope.currentView.id,A);assert.equal(h.scope.viewCreationErrors.has(A),false);
});

test('删除或关闭A后旧拒绝仍传给调用方，但不恢复A错误也不污染B',async t=>{
  for(const action of ['delete','suspend'])await t.test(action,async()=>{
    const h=harness(),proxy=h.proxy(A),outcome=rejected(h.api.getView(A));
    if(action==='delete')h.accounts.splice(h.accounts.findIndex(account=>account.id===A),1);else h.accounts.find(account=>account.id===A).isOff=true;
    h.api.destroyView(A);h.scope.store.state.selectedId=B;await h.api.activate(B);
    const raw=new Error('Public removed A failure');proxy.reject(raw);assert.equal((await outcome).cause,raw);
    assert.equal(h.errors().length,0);assert.equal(h.scope.viewCreationErrors.has(A),false);assert.equal(h.scope.currentView.id,B);
    const stale=h.diagnostics.filter(value=>value.event==='app-operation-stale-failure');assert.equal(stale.length,1);assert.equal(stale[0].id,A);
  });
});

test('同ID重建成功后旧Promise失败不能改动新record或重新写入创建错误',async()=>{
  const h=harness(),oldProxy=h.proxy(A),oldOutcome=rejected(h.api.getView(A)),oldRecord=h.scope.views.get(A);
  h.api.destroyView(A);const replacementProxy=h.proxy(A),replacement=h.api.activate(A);replacementProxy.resolve(h.accounts[0].proxy);await replacement;
  const current=h.scope.currentView;assert.notEqual(current,oldRecord);assert.equal(current.view.webContents.isDestroyed(),false);
  oldProxy.reject(new Error('Public superseded A failure'));await oldOutcome;
  assert.equal(h.errors().length,0);assert.equal(h.scope.currentView,current);assert.equal(current.error,'');assert.equal(h.scope.viewCreationErrors.has(A),false);
  assert.equal(h.diagnostics.at(-1).event,'app-operation-stale-failure');
});

test('同一个rawError跨账号操作复用不会覆盖各自错误作用域',async()=>{
  const h=harness(),a=h.proxy(A),b=h.proxy(B),outcomeA=rejected(h.api.getView(A)),outcomeB=rejected(h.api.getView(B));
  const raw=Object.freeze(Object.assign(new Error('Public reused native error'),{code:'PUBLIC_SHARED_FAILURE'}));a.reject(raw);b.reject(raw);
  const [errorA,errorB]=await Promise.all([outcomeA,outcomeB]);assert.notEqual(errorA,errorB);assert.equal(errorA.cause,raw);assert.equal(errorB.cause,raw);
  assert.equal(h.scope.viewErrorScopes.get(errorA).accountId,A);assert.equal(h.scope.viewErrorScopes.get(errorB).accountId,B);
  assert.deepEqual(h.errors().map(value=>value.payload.accountId).sort(),[A,B]);
  assert.deepEqual(h.diagnostics.filter(value=>value.event==='app-operation-failed').map(value=>value.id).sort(),[A,B]);
});

test('primitive、冻结Error和普通对象rejection统一包装且保留拒绝语义',async t=>{
  const cases=[['string','Public string failure','Public string failure'],['null',null,'本地网页操作失败'],['undefined',undefined,'本地网页操作失败'],['number',17,'本地网页操作失败'],['frozen Error',Object.freeze(new Error('Public frozen failure')),'Public frozen failure'],['frozen object',Object.freeze({message:'Public object failure',code:'PUBLIC_OBJECT_FAILURE'}),'Public object failure']];
  for(const [name,raw,message]of cases)await t.test(name,async()=>{
    const h=harness(),proxy=h.proxy(A),outcome=rejected(h.api.getView(A));proxy.reject(raw);const failure=await outcome;
    assert.equal(failure.cause,raw);assert.equal(failure.message,message);assert.equal(h.errors().length,1);assert.equal(h.errors()[0].payload.accountId,A);
    if(raw?.code)assert.equal(failure.code,raw.code);
  });
});

test('record建立前的native失败仍归属A；无record时显式关闭也会失效旧操作',async t=>{
  for(const close of [false,true])await t.test(close?'closed before rejection handler':'valid early failure',async()=>{
    const h=harness(),raw=new Error('Public constructor failure');h.scope.constructorFailure=raw;
    const outcome=rejected(h.api.getView(A));assert.equal(h.scope.views.has(A),false);
    if(close)h.api.destroyView(A);const failure=await outcome;assert.equal(failure.cause,raw);
    assert.equal(h.errors().length,close?0:1);assert.equal(h.scope.viewCreationErrors.has(A),!close);
    assert.equal(h.diagnostics.at(-1).event,close?'app-operation-stale-failure':'app-operation-failed');
  });
});

test('清理遗留destroyed record不会误废正在建立的新错误scope',async()=>{
  const h=harness(),old=await h.api.getView(A);old.view.webContents.close();assert.equal(h.scope.views.get(A),old);
  const proxy=h.proxy(A),outcome=rejected(h.api.getView(A)),replacement=h.scope.views.get(A),owner=h.scope.viewOperations.get(A);
  assert.notEqual(replacement,old);assert.equal(owner.record,replacement);proxy.reject(new Error('Public replacement failure'));await outcome;
  assert.equal(h.scope.viewOperations.get(A),owner);assert.equal(h.errors().length,1);assert.equal(h.errors()[0].payload.accountId,A);assert.equal(h.states().at(-1).runtime.accountStates[A].state,'error');
});

test('遗留destroyed record的release诊断固定归属旧view和旧operation',async()=>{
  const h=harness(),old=await h.api.getView(A),oldOwner=h.scope.viewOperations.get(A),oldViewId=old.view.webContents.id;old.view.webContents.close();
  const release=h.release(A),replacement=await h.api.getView(A),newOwner=h.scope.viewOperations.get(A);
  assert.notEqual(replacement.view.webContents.id,oldViewId);assert.notEqual(newOwner.operationId,oldOwner.operationId);
  release.reject(new Error('Public old destroyed-view cleanup failure'));await settle();
  const cleanup=h.diagnostics.filter(value=>value.event==='proxy-cleanup-failed');assert.equal(cleanup.length,1);assert.equal(cleanup[0].id,A);
  assert.equal(cleanup[0].operationId,oldOwner.operationId);assert.equal(cleanup[0].viewId,oldViewId);assert.notEqual(cleanup[0].operationId,newOwner.operationId);assert.notEqual(cleanup[0].viewId,replacement.view.webContents.id);
  assert.equal(replacement.error,'');assert.equal(h.errors().length,0);
});

test('A代理release迟到失败只记录A清理诊断，不改变当前B或新A网页状态',async()=>{
  const h=harness(),old=await h.api.getView(A),owner=h.scope.viewOperations.get(A),release=h.release(A);h.api.destroyView(A);
  h.scope.store.state.selectedId=B;await h.api.activate(B);const b=h.scope.currentView;
  const newA=await h.api.getView(A);assert.notEqual(newA,old);
  release.reject(Object.assign(new Error('Public release failure'),{code:'PUBLIC_RELEASE_FAILURE'}));await settle();
  assert.equal(h.scope.currentView,b);assert.equal(b.error,'');assert.equal(newA.error,'');assert.equal(h.errors().length,0);assert.equal(h.scope.viewCreationErrors.size,0);
  const cleanup=h.diagnostics.filter(value=>value.event==='proxy-cleanup-failed');assert.equal(cleanup.length,1);assert.equal(cleanup[0].id,A);assert.equal(cleanup[0].operationId,owner.operationId);assert.equal(cleanup[0].viewId,old.view.webContents.id);assert.equal(cleanup[0].code,'PUBLIC_RELEASE_FAILURE');
});

test('activate在getView之后发生native失败，外层真实catch仍按A报告',async()=>{
  const h=harness(),raw=new Error('Public attach failure');h.scope.attachFailure=raw;
  await h.api.activate(A).catch(h.api.showError);
  assert.equal(h.errors().length,1);assert.equal(h.errors()[0].payload.accountId,A);assert.equal(h.scope.views.get(A).error,raw.message);assert.equal(h.diagnostics.at(-1).id,A);
});

test('无账号scope的应用失败通过全局notice报告，不写当前账号错误',async()=>{
  const h=harness();h.scope.store.state.selectedId=B;await h.api.activate(B);h.api.showError(new Error('Public app failure'));
  assert.equal(h.errors().length,0);assert.equal(h.scope.viewCreationErrors.size,0);assert.equal(h.scope.views.get(B).error,'');
  assert.equal(h.diagnostics.at(-1).id,'');assert.equal(h.events.at(-1).channel,'free:notice');assert.equal(h.events.at(-1).payload.type,'app-error');
});

test('pending showView的A创建失败返回明确A结果，切换B后不形成renderer拒绝提示',async t=>{
  for(const switched of [false,true])await t.test(switched?'switched to B':'A remains current',async()=>{
    const h=harness(),proxy=h.proxy(A);
    const visibility=h.api.showView({visible:true,bounds:{x:0,y:0,width:600,height:400}}).then(value=>({fulfilled:true,value}),error=>({fulfilled:false,error}));
    const underlying=rejected(h.api.getView(A));let b;
    if(switched){h.scope.store.state.selectedId=B;assert.equal((await h.api.showView({visible:true})).ok,true);b=h.scope.currentView;}
    const raw=new Error('Public visibility A creation failure');proxy.reject(raw);
    const result=await visibility;assert.equal(result.fulfilled,true,'Visibility synchronization must not reject to renderer.scheduleView.catch');
    assert.equal(result.value.ok,false);assert.equal(result.value.reason,'view-creation-failed');assert.equal(result.value.accountId,A);
    assert.equal((await underlying).cause,raw,'The underlying creation promise must still reject');
    assert.equal(h.errors().length,1);assert.equal(h.errors()[0].payload.accountId,A);assert.equal(h.errors()[0].payload.error,raw.message);
    assert.equal(h.events.some(event=>event.channel==='free:notice'),false);assert.equal(h.scope.viewCreationErrors.get(A),raw.message);
    const failures=h.diagnostics.filter(value=>value.event==='app-operation-failed');assert.equal(failures.length,1);assert.equal(failures[0].id,A);
    if(switched){assert.equal(h.scope.currentView,b);assert.equal(b.id,B);assert.equal(b.error,'');assert.equal(h.attached.has(b.view.webContents.id),true);assert.notEqual(h.api.state().runtime.accountStates[B].state,'error');}
    else{assert.equal(h.scope.store.state.selectedId,A);assert.equal(h.api.state().runtime.accountStates[A].state,'error');}
  });
});

test('showView非法bounds继续reject，不被创建失败结果吞掉',async()=>{
  const h=harness();
  for(const bounds of [{x:0,y:0,width:NaN,height:100},{x:30001,y:0,width:100,height:100},{x:0,y:0,width:100}])await assert.rejects(h.api.showView({visible:true,bounds}),/网页区域尺寸无效/);
  assert.equal(h.records.length,0);assert.equal(h.errors().length,0);assert.equal(h.events.some(event=>event.channel==='free:notice'),false);
});

test('任务绑定和刷新调用方继续收到真实创建rejection，自动showView不重复重试',async t=>{
  for(const caller of ['messageJobBinding','navigate'])await t.test(caller,async()=>{
    const h=harness(),proxy=h.proxy(A),work=caller==='messageJobBinding'?h.api.messageJobBinding(A):h.api.navigate({command:'reload',accountId:A}),outcome=rejected(work),raw=new Error('Public caller creation failure');
    proxy.reject(raw);const failure=await outcome;assert.equal(failure.cause,raw);assert.equal(h.errors().length,1);
    const created=h.records.length,result=await h.api.showView({visible:true});assert.equal(result.ok,false);assert.equal(result.reason,'view-creation-failed');assert.equal(h.records.length,created);
    await h.api.activate(A);assert.equal(h.records.length,created+1);assert.equal(h.scope.currentView.id,A);
  });
});

test('旧不可用账号启动时已有平台原因，后台跳过且创建失败始终归属自身',async()=>{
  for(const platformId of ['signal','line']){
    const h=harness(),account=h.accounts[0],platform=PLATFORMS.find(item=>item.id===platformId);
    account.platform=platformId;account.url='';
    const before=JSON.stringify(h.accounts);
    h.scope.session.fromPartition=()=>assert.fail('unavailable platform must not create a session');
    h.scope.configureProxy=()=>assert.fail('unavailable platform must not configure a proxy');
    const initial=h.api.state().runtime.accountStates[A];
    assert.equal(initial.state,'error');assert.equal(initial.reasonCode,'platform-unavailable');assert.ok(initial.label.includes(platform.reason));
    assert.deepEqual(Array.from(h.api.orderedBackgroundAccounts(platformId)),[]);
    const failure=await rejected(h.api.getView(A));
    assert.equal(failure.code,'PLATFORM_UNAVAILABLE');assert.ok(failure.message.includes(platform.reason));
    h.api.showError(failure);
    assert.equal(h.errors().length,1);assert.equal(h.errors()[0].payload.accountId,A);
    assert.equal(h.records.length,0);assert.deepEqual(h.loads,[]);assert.equal(JSON.stringify(h.accounts),before);
    assert.equal(h.events.some(event=>event.channel==='free:notice'),false);
  }
});

test('不可用旧view不能借activate或showView的已挂载快捷路径复用，不清登录session',async()=>{
  for(const platformId of ['signal','line'])for(const entry of ['activate','showView']){
    const h=harness();await h.api.activate(A);const record=h.scope.currentView,id=record.view.webContents.id;
    h.accounts[0].platform=platformId;h.accounts[0].url='';
    const created=h.records.length,loads=h.loads.length;
    h.scope.fitView=()=>assert.fail('unavailable view must not reach the mounted fast path');
    h.scope.session.fromPartition=()=>assert.fail('old unavailable view must not create a session');
    h.scope.configureProxy=()=>assert.fail('old unavailable view must not configure a proxy');
    if(entry==='activate'){
      const failure=await rejected(h.api.activate(A));assert.equal(failure.code,'PLATFORM_UNAVAILABLE');h.api.showError(failure);
    }else{
      const response=await h.api.showView({visible:true});assert.equal(response.ok,false);assert.equal(response.accountId,A);
    }
    assert.equal(h.scope.currentView,null);assert.equal(h.attached.has(id),false);
    assert.equal(h.scope.views.get(A),record);assert.equal(record.view.webContents.isDestroyed(),false);
    assert.equal(h.records.length,created);assert.equal(h.loads.length,loads);
    assert.equal(h.api.state().runtime.openAccountIds.includes(A),false);
    assert.equal(h.errors().length,1);assert.equal(h.errors()[0].payload.accountId,A);
  }
});

test('不可用A的显式激活失败不移除或污染仍选中的健康B',async()=>{
  for(const platformId of ['signal','line']){
    const h=harness();h.scope.store.state.selectedId=B;await h.api.activate(B);const current=h.scope.currentView;
    h.accounts[0].platform=platformId;h.accounts[0].url='';
    const created=h.records.length,loads=h.loads.length,failure=await rejected(h.api.activate(A));
    h.api.showError(failure);
    assert.equal(failure.code,'PLATFORM_UNAVAILABLE');assert.equal(h.scope.currentView,current);assert.equal(h.attached.has(current.view.webContents.id),true);
    assert.equal(current.error,'');assert.notEqual(h.api.state().runtime.accountStates[B].state,'error');
    assert.equal(h.records.length,created);assert.equal(h.loads.length,loads);
    assert.equal(h.errors().length,1);assert.equal(h.errors()[0].payload.accountId,A);
  }
});

test('关闭账号即使有旧缓存也不重用或重新显示；支持平台的关闭语义保持',async()=>{
  for(const platformId of ['custom','demo','signal','line']){
    const h=harness();await h.api.activate(A);const record=h.scope.currentView;
    h.accounts[0].platform=platformId;h.accounts[0].isOff=true;h.scope.viewPromises.set(A,Promise.resolve(record));
    h.scope.fitView=()=>assert.fail('closed view must not reach the mounted fast path');
    assert.equal(await h.api.getView(A),null);await h.api.activate(A);
    assert.equal(h.scope.currentView,null);assert.equal(record.view.webContents.isDestroyed(),false);
    assert.equal(h.api.state().runtime.accountStates[A].state,'closed');
  }
});

test('公共open/resume在旧平台拒绝前不取消B草稿确认、不改磁盘或触碰会话目录',t=>{
  const base=path.resolve(__dirname,'../output/tests');fs.mkdirSync(base,{recursive:true});
  const directory=fs.mkdtempSync(path.join(base,'unavailable-actions-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const file=path.join(directory,'state.json'),seed=new Store(file);
  seed.saveAccount({platform:'demo',name:'Public current account'});const selected=seed.state.selectedId;
  const legacy=JSON.parse(fs.readFileSync(file,'utf8')),template=legacy.accounts[0];
  for(const platform of ['signal','line'])legacy.accounts.push({...template,id:'legacy-'+platform,platform,name:'Public '+platform,url:'legacy://preserved',isOff:true});
  fs.writeFileSync(file,JSON.stringify(legacy));
  const store=new Store(file),before=fs.readFileSync(file),initialState=store.state,calls=[];
  const marker=path.join(directory,'browser/Partitions/free-rebuild-legacy-signal/session-marker');fs.mkdirSync(path.dirname(marker),{recursive:true});fs.writeFileSync(marker,'public preserved session');
  const markerBytes=fs.readFileSync(marker);
  const scope={actions:{},store,assertAccountPlatformAvailable,accountById:id=>{const account=store.state.accounts.find(item=>item.id===id);if(!account)throw Error('账号不存在');return account;},chatBridge:{invalidate:()=>calls.push('invalidate')},backgroundViews:{reset:()=>calls.push('background-reset')},sendState:()=>calls.push('state'),activate:()=>{calls.push('activate');return Promise.resolve();},showError:()=>calls.push('error')};
  const start=source.indexOf("for (const action of ['resumeAccount','openAccount'])"),end=source.indexOf("\napp.on('before-quit'",start);
  assert.ok(start>0&&end>start);vm.runInNewContext(source.slice(start,end),scope);
  for(const id of ['legacy-signal','legacy-line'])for(const action of ['openAccount','resumeAccount']){
    assert.throws(()=>scope.actions[action]({id}),error=>error.code==='PLATFORM_UNAVAILABLE');
    assert.equal(store.state,initialState);assert.equal(store.state.selectedId,selected);assert.deepEqual(fs.readFileSync(file),before);assert.deepEqual(fs.readFileSync(marker),markerBytes);assert.deepEqual(calls,[]);
  }
  scope.actions.openAccount({id:selected});
  assert.deepEqual(calls,['invalidate','background-reset','state','activate']);
  assert.deepEqual(fs.readFileSync(marker),markerBytes);
});

function navigationActions(store){
  const calls=[],scope={store,quitting:false,currentView:{id:A},actions:{},signalClients:null,
    accountById:id=>{if(![A,B].includes(id))throw Error('账号不存在');return{id};},
    chatBridge:{invalidate:id=>calls.push(['invalidate',id])},voiceBridge:{cancelManual:id=>calls.push(['voice',id])},
    state:()=>({selectedId:store.state.selectedId}),sendState:()=>{calls.push(['state',store.state.selectedId]);return{selectedId:store.state.selectedId};},
    activate:id=>{calls.push(['activate',id]);return Promise.resolve();},showError:error=>calls.push(['error',error])};
  vm.runInNewContext('actions={'+section('  selectAccount:async input=>{','  deleteAccount:')+'};'+section('actions.selectPlatform=async input=>{',"for (const action of ['resumeAccount','openAccount'])"),scope);
  return{scope,calls};
}

test('Signal 隐藏回执延迟时按点击顺序保存导航并显示最后选择的账号',async t=>{
  const directory=fs.mkdtempSync(path.join(__dirname,'../output/signal-navigation-')),file=path.join(directory,'state.json');
  const store=new Store(file,String,{platforms:PLATFORMS.map(p=>p.id==='signal'?{...p,available:true}:p)});
  t.after(async()=>{await store.closeNavigation();fs.rmSync(directory,{recursive:true,force:true});});
  const first=store.saveAccount({platform:'whatsapp',name:'WA'}).selectedId,last=store.saveAccount({platform:'telegram-z',name:'TG'}).selectedId;
  const signal=store.saveAccount({platform:'signal',name:'Signal'}).selectedId;
  const {scope,calls}=navigationActions(store),hidden=deferred(),entered=deferred();
  scope.accountById=id=>store.state.accounts.find(account=>account.id===id);
  scope.signalClients={presentation:signal,setPresentation(){this.presentation=null;entered.resolve();return hidden.promise;}};
  const wa=scope.actions.selectAccount({id:first});
  await entered.promise;
  const telegram=scope.actions.selectAccount({id:last});
  hidden.resolve();
  await Promise.all([wa,telegram]);
  assert.equal(store.state.selectedId,last);
  assert.equal(new Store(file).state.selectedId,last);
  assert.deepEqual(calls.filter(([kind])=>kind==='activate').at(-1),['activate',last]);
});

test('生产账号及平台选择等待异步导航成功，当前账号点击也进入同一队列',async()=>{
  const gate=deferred(),requests=[],store={state:{selectedId:A},selectNavigationAsync:(action,input)=>{requests.push([action,input]);return gate.promise;}};
  const h=navigationActions(store),switching=h.scope.actions.selectAccount({id:B}),same=h.scope.actions.selectAccount({id:A});
  await settle();assert.deepEqual(requests.map(([action,input])=>[action,input.id]),[['selectAccount',B],['selectAccount',A]]);
  assert.equal(h.calls.some(([kind])=>kind==='activate'),false);assert.equal(store.state.selectedId,A);
  store.state.selectedId=B;gate.resolve();await switching;await same;
  const platformGate=deferred();store.selectNavigationAsync=(action,input)=>{assert.equal(action,'selectPlatform');assert.equal(input.platform,'demo');return platformGate.promise;};
  const start=h.calls.length,platform=h.scope.actions.selectPlatform({platform:'demo'});await settle();assert.equal(h.calls.slice(start).some(([kind])=>kind==='activate'),false);
  store.state.selectedId=A;platformGate.resolve();await platform;assert.deepEqual(h.calls.at(-1),['activate',A]);
});

test('异步导航失败原样报错且不发布成功或激活；退出时已完成的回执不重开页面',async()=>{
  const failure=Error('public navigation disk failure'),store={state:{selectedId:A},selectNavigationAsync:()=>Promise.reject(failure)},h=navigationActions(store);
  await assert.rejects(h.scope.actions.selectAccount({id:B}),error=>error===failure);
  await assert.rejects(h.scope.actions.selectPlatform({platform:'demo'}),error=>error===failure);
  assert.equal(h.calls.some(([kind])=>['state','activate','unread'].includes(kind)),false);
  const gate=deferred();store.selectNavigationAsync=()=>gate.promise;const request=h.scope.actions.selectAccount({id:B});h.scope.quitting=true;store.state.selectedId=B;gate.resolve();assert.equal((await request).selectedId,B);assert.equal(h.calls.some(([kind])=>kind==='activate'),false);
});

test('退出同时等待导航、文字及语音缓存、任务与代理；任一保存失败留诊断且不提前退出',async()=>{
  for(const fail of['none','navigation','cache']){
    const gate=deferred(),cacheGate=deferred(),jobsGate=deferred(),voiceGate=deferred(),events=[],scope={telegramModules:{close:()=>events.push('telegram-discovery-close')},messageJobsShutdownTask:jobsGate.promise,voiceShutdownTask:voiceGate.promise,proxyShutdownComplete:false,proxyShutdownTask:null,signalClients:null,signalUpdate:null,store:{closeNavigation:()=>{events.push('navigation');return gate.promise;}},chatBridge:{closeCaches:()=>{events.push('cache');return cacheGate.promise;}},proxyRouter:{closeAll:async()=>{events.push('proxy');}},beginShutdown:()=>events.push('shutdown'),diagnosticErrorCode:()=> 'EIO',recordDiagnostic:(_level,event)=>events.push(event),app:{on:(_name,handler)=>scope.handler=handler,quit:()=>events.push('quit')}};
    const closeSignal=source.includes('async function closeSignalClientsForQuit(')?section('async function closeSignalClientsForQuit(','function recordDiagnostic('):'';
    vm.runInNewContext(closeSignal+section("app.on('before-quit',event=>{","app.on('window-all-closed'"),scope);
    scope.handler({preventDefault:()=>events.push('prevent')});await settle();assert.equal(events.includes('quit'),false);assert.equal(events.filter(x=>x==='navigation').length,1);
    if(fail==='navigation')gate.reject(Error('public pending navigation failure'));else gate.resolve();await settle();assert.equal(events.includes('quit'),false);
    if(fail==='cache')cacheGate.reject(Error('public pending cache failure'));else cacheGate.resolve();await settle();assert.equal(events.includes('quit'),false);jobsGate.resolve();await settle();assert.equal(events.includes('quit'),false);voiceGate.resolve();await scope.proxyShutdownTask;
    assert.equal(events.filter(x=>x==='quit').length,1);assert.equal(events.includes('navigation-save-failed'),fail==='navigation');assert.equal(events.includes('translation-cache-save-failed'),fail==='cache');assert.equal(scope.proxyShutdownComplete,true);
    scope.handler({preventDefault:()=>assert.fail('Completed shutdown must not block again')});assert.equal(events.filter(x=>x==='navigation').length,1);
  }
});

test('清除译文缓存必须等待持久化完成才清网页，失败不回报成功',async()=>{
  for(const fail of[false,true]){
    const gate=deferred(),calls=[],scope={voiceBridge:{clearCache:async()=>calls.push('voice')},chatBridge:{clearCache:()=>{calls.push('cache');return gate.promise;},clearPageTranslations:async()=>{calls.push('pages');return{pendingPageCount:2};}},signalClients:null,clearInactiveSignalCaches:async()=>{},path,dataDir:'isolated-fixture',translationCacheErrors:new Map()};
    const action=section('  clearTranslationCache:async()=>{','  accountAction:');
    vm.runInNewContext('globalThis.action=({'+action+'}).clearTranslationCache',scope);
    const result=scope.action();await settle();assert.deepEqual(calls,['voice','cache']);
    if(fail){const error=Error('public cache clear failure');gate.reject(error);await assert.rejects(result,x=>x===error);assert.deepEqual(calls,['voice','cache']);}
    else{gate.resolve();const cleared=await result;assert.equal(cleared.ok,true);assert.equal(cleared.pendingPageCount,2);assert.deepEqual(calls,['voice','cache','pages']);}
  }
});



test('未读仅属于当前文档：同文档切换保留，新文档和renderer退出清除旧数值',async()=>{
  const h=harness();await h.api.activate(A);const record=h.scope.views.get(A),contents=record.view.webContents;
  const snapshot={source:'whatsapp-native',state:'ready',count:7};
  h.scope.nativeUnread.set(A,snapshot);
  contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:true,url:'https://public-fixture.invalid/'+A+'#peer'});
  assert.equal(h.scope.nativeUnread.get(A),snapshot);
  contents.emit('did-start-navigation',{isMainFrame:false,isSameDocument:false,url:'https://public-fixture.invalid/frame'});
  assert.equal(h.scope.nativeUnread.get(A),snapshot,'子frame不能清除账号未读');
  contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false,url:'https://public-fixture.invalid/'+A});
  assert.equal(h.scope.nativeUnread.has(A),false);assert.equal(h.events.filter(event=>event.channel==='free:view').at(-1).payload.nativeUnread,null);
  h.scope.nativeUnread.set(A,snapshot);
  contents.emit('render-process-gone',{}, {reason:'crashed'});
  assert.equal(h.scope.nativeUnread.has(A),false);assert.match(h.errors().at(-1).payload.error,/网页进程已退出/);
});

for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])test(platform+' 崩溃后恢复原网页一次，持续崩溃不会刷新循环',async()=>{
  const h=harness();h.accounts[0].platform=platform;h.scope.session.fromPartition('persist:free-rebuild-'+A).registerPreloadScript=({id})=>id;
  await h.api.activate(A);const record=h.scope.views.get(A),contents=record.view.webContents;
  let reloads=0;contents.reload=()=>{reloads++;};
  contents.emit('render-process-gone',{}, {reason:'crashed'});assert.equal(reloads,1);assert.equal(h.scope.views.get(A),record);
  contents.emit('render-process-gone',{}, {reason:'crashed'});assert.equal(reloads,1);assert.match(record.error,/请刷新/);
});
