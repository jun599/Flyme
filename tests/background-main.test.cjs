'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const {PLATFORMS,assertAccountPlatformAvailable}=require('../src/core.cjs');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
function section(first,last){const a=source.indexOf(first),b=source.indexOf(last,a+first.length);assert.ok(a>=0&&b>a);return source.slice(a,b);}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
function harness(platform='custom'){
  const proxy=deferred(),events=[],loads=[],records=[],account={id:'public-account',platform,name:'Public',url:'https://public-fixture.invalid/',proxy:{enabled:false},zoomLevel:100,isOff:false};
  const effects={fromPartition:0,registerPreloadScript:0,configureProxy:0,constructView:0,loadURL:0,clearStorageData:0,close:0,release:0};
  const ses={setPermissionCheckHandler(){},setPermissionRequestHandler(){},registerPreloadScript(input){effects.registerPreloadScript++;return input.id;},clearStorageData(){effects.clearStorageData++;return Promise.resolve();},on(){}};
  class Contents extends EventEmitter{constructor(){super();this.destroyed=false;}isDestroyed(){return this.destroyed;}close(){effects.close++;this.destroyed=true;events.push('closed');this.emit('destroyed');}setAudioMuted(){}setUserAgent(){}getUserAgent(){return'Public browser';}setWindowOpenHandler(){}setZoomFactor(){}isLoading(){return false;}loadURL(url){effects.loadURL++;loads.push(url);return Promise.resolve();}}
  const scope={ViewPermissions:require('../src/permissions.cjs').ViewPermissions,quitting:false,performance,messageJobMetrics:{record(){}},win:{isDestroyed:()=>false},views:new Map(),viewPromises:new Map(),viewOperations:new Map(),viewErrorScopes:new WeakMap(),reportedViewErrors:new WeakSet(),viewOperationSerial:0,viewCreationErrors:new Map(),nativeUnread:new Map(),backgroundViews:null,currentView:null,bounds:null,dismissMessageNotice(){},
    store:{state:{accounts:[account],settings:{spellcheck:false}}},accountById:id=>{assert.equal(id,account.id);return account;},session:{fromPartition:()=>{effects.fromPartition++;return ses;}},WebContentsView:class{constructor(options){effects.constructView++;this.options=options;this.webContents=new Contents();records.push(this);}setBounds(){}},
    path:require('node:path'),__dirname:'public-source',PLATFORMS,assertAccountPlatformAvailable,configureProxy:()=>{effects.configureProxy++;return proxy.promise;},reportView(){},showError:error=>events.push({error:error.message}),sendState:()=>events.push({state:true,open:scope.views.has(account.id),error:scope.viewCreationErrors.get(account.id)||''}),
    recordDiagnostic:(level,event,id,code)=>events.push({level,event,id,code}),diagnosticErrorCode:e=>e.code||'UNAVAILABLE',nativeSubmits:{releaseView(){},pending:()=>false},chatBridge:{drop(){}},contactBridge:null,contactExportBridge:null,activityBridge:null,voiceBridge:null,messageJobs:null,mediaLocalSync:null,telegramLocalization:null,
    proxyRouter:{isCurrent:(_session,configured)=>configured===account.proxy,release:async()=>{effects.release++;}},detachView(){},require,DEMO:'file:///public-demo',IP_URL:'https://public-ip.invalid/',allowNavigation:()=>true};
  vm.runInNewContext(section('async function createView(','async function activate(')+section('function destroyView(','function beginShutdown(')+section('function reportBackgroundError(','function state(')+section('async function messageJobBinding(','function diagnosticErrorCode(')+'\nthis.api={createView,getView,reportBackgroundError,messageJobBinding,destroyView};',scope);
  vm.runInNewContext('this.api.navigate=({'+section('  navigate:async (','  checkProxyAvailable:')+'}).navigate;',scope);
  const controller=new AbortController(),creationScope={signal:controller.signal,isCurrent:()=>!controller.signal.aborted};
  return{scope,account,proxy,events,loads,records,effects,controller,creationScope};
}

for(const command of ['home','ip','back','forward'])test('账号导航 '+command+' 等待原视图代理就绪，未就绪不调用原生导航',async()=>{
  const h=harness('whatsapp');h.account.proxy={enabled:true,server:'socks5://public.invalid:1080',username:'public',passwordEncrypted:'public'};
  const opening=h.scope.api.getView(h.account.id),record=h.scope.views.get(h.account.id),history=[];
  record.view.webContents.navigationHistory={canGoBack:()=>true,canGoForward:()=>true,goBack:()=>history.push('back'),goForward:()=>history.push('forward')};
  const navigation=h.scope.api.navigate({accountId:h.account.id,command});
  await new Promise(setImmediate);assert.deepEqual(h.loads,[]);assert.deepEqual(history,[]);
  h.proxy.resolve(h.account.proxy);await opening;await navigation;
  if(command==='home'||command==='ip')assert.deepEqual(h.loads,[h.account.url,command==='home'?h.account.url:h.scope.IP_URL]);
  else assert.deepEqual(history,[command]);
});

for(const change of ['closed','replaced','off','quitting','proxy-not-current'])test('代理等待期间 '+change+' 不导航旧账号窗口',async()=>{
  const h=harness('whatsapp'),opening=h.scope.api.getView(h.account.id),record=h.scope.views.get(h.account.id);
  const navigation=h.scope.api.navigate({accountId:h.account.id,command:'home'}),rejected=assert.rejects(navigation,/已变化|未就绪/);
  if(change==='closed')h.scope.api.destroyView(h.account.id);
  else if(change==='replaced')h.scope.views.set(h.account.id,{id:h.account.id,view:{webContents:{isDestroyed:()=>false}}});
  else if(change==='off')h.account.isOff=true;
  else if(change==='quitting')h.scope.quitting=true;
  else h.scope.proxyRouter.isCurrent=()=>false;
  h.proxy.resolve(h.account.proxy);await opening;await rejected;
  assert.equal(h.loads.length,change==='proxy-not-current'?1:0); // only normal initial navigation after configure
  assert.equal(record.view.webContents.isDestroyed(),change==='closed'||change==='off'||change==='quitting');
});

test('代理配置失败不回退导航，已就绪视图不新增等待',async()=>{
  const h=harness('whatsapp'),opening=h.scope.api.getView(h.account.id),failure=Error('PUBLIC_PROXY_FAILURE');
  const first=assert.rejects(opening,/PUBLIC_PROXY_FAILURE/),second=assert.rejects(h.scope.api.navigate({accountId:h.account.id,command:'home'}),/PUBLIC_PROXY_FAILURE/);
  h.proxy.reject(failure);await first;await second;assert.deepEqual(h.loads,[]);
  const ready=harness('whatsapp'),task=ready.scope.api.getView(ready.account.id);ready.proxy.resolve(ready.account.proxy);await task;
  const nav=ready.scope.api.navigate({accountId:ready.account.id,command:'home'});
  assert.equal(ready.loads.length,2);await nav;
});
test('销毁账号视图通知任务生命周期，准备中断失败明确记录但不阻止释放网页',async()=>{
  for(const failure of [null,'async','sync']){
    const h=harness(),calls=[];h.scope.messageJobs={accountUnavailable(id){calls.push(id);if(failure==='sync')throw Object.assign(Error('Public disk failure'),{code:'ENOSPC'});return failure==='async'?Promise.reject(Object.assign(Error('Public disk failure'),{code:'ENOSPC'})):Promise.resolve(true);}};
    const task=h.scope.api.getView(h.account.id,h.creationScope);h.proxy.resolve(h.account.proxy);const record=await task;assert.deepEqual(calls,[]);
    h.scope.api.destroyView(h.account.id);await new Promise(setImmediate);
    assert.deepEqual(calls,[h.account.id]);assert.equal(record.view.webContents.isDestroyed(),true);assert.equal(h.scope.views.size,0);assert.equal(h.effects.release,1);
    const errors=h.events.filter(value=>value?.event==='message-jobs-close-failed');assert.equal(errors.length,failure?1:0);if(failure)assert.equal(errors[0].code,'ENOSPC');
  }
});

test('普通平台guest采用原后台节流配置，同时保留隔离session、preload和安全偏好',async()=>{
  const platforms=PLATFORMS.filter(platform=>platform.available!==false&&!['custom','demo'].includes(platform.id));
  assert.equal(platforms.length,19,'当前有原普通网页分支对应的19个支持平台');
  for(const platform of platforms){
    const h=harness(platform.id);h.scope.store.state.settings.spellcheck=platform.id==='whatsapp';
    const work=h.scope.api.getView(h.account.id,h.creationScope);h.proxy.resolve(h.account.proxy);const record=await work;
    const preferences=record.view.options.webPreferences;
    assert.equal(preferences.backgroundThrottling,false,platform.id);
    assert.equal(preferences.session,record.session,platform.id);
    assert.equal(preferences.preload,h.scope.path.join(h.scope.__dirname,'chat-preload.cjs'),platform.id);
    assert.equal(preferences.nodeIntegration,false,platform.id);
    assert.equal(preferences.contextIsolation,true,platform.id);
    assert.equal(preferences.sandbox,true,platform.id);
    assert.equal(preferences.spellcheck,h.scope.store.state.settings.spellcheck,platform.id);
  }
});
test('custom与新增demo仍能创建guest，且不强设普通平台后台节流配置',async()=>{
  for(const id of ['custom','demo']){
    const h=harness(id),work=h.scope.api.getView(h.account.id,h.creationScope);h.proxy.resolve(h.account.proxy);const record=await work;
    assert.ok(record,id);
    assert.equal(Object.hasOwn(record.view.options.webPreferences,'backgroundThrottling'),false,id);
    assert.equal(h.effects.constructView,1,id);
    assert.deepEqual(h.loads,[id==='demo'?h.scope.DEMO:h.account.url],id);
  }
});
test('旧signal与line账号在create/get入口拒绝，无session、网页、代理或数据清理副作用，缓存不能绕过',async()=>{
  for(const id of ['signal','line']){
    const platform=PLATFORMS.find(platform=>platform.id===id);assert.equal(platform.available,false,id);
    for(const method of ['createView','getView'])for(const cache of ['none','record','pending','record-and-pending']){
      const h=harness(id),label=id+'/'+method+'/'+cache;h.account.url='';
      const oldRecord={id:h.account.id,directClaimed:false,view:{webContents:{id:77,isDestroyed:()=>false,close:()=>{h.effects.close++;}}}};
      const pending=Promise.resolve(oldRecord);
      if(cache.includes('record'))h.scope.views.set(h.account.id,oldRecord);
      if(cache.includes('pending'))h.scope.viewPromises.set(h.account.id,pending);
      await assert.rejects(h.scope.api[method](h.account.id),error=>{
        assert.equal(error.code,'PLATFORM_UNAVAILABLE',label);assert.ok(error.message.includes(platform.name),label);assert.ok(error.message.includes(platform.reason),label);return true;
      });
      for(const [effect,count]of Object.entries(h.effects))assert.equal(count,0,label+'/'+effect);
      assert.deepEqual(h.records,[],label);assert.deepEqual(h.loads,[],label);
      assert.equal(h.scope.views.get(h.account.id),cache.includes('record')?oldRecord:undefined,label);
      assert.equal(h.scope.viewPromises.get(h.account.id),cache.includes('pending')?pending:undefined,label);
      assert.equal(oldRecord.directClaimed,false,label);
      vm.runInNewContext(section('function orderedBackgroundAccounts(','function schedulePlatformBackground(')+'\nthis.ordered=orderedBackgroundAccounts;',h.scope);
      assert.equal(h.scope.ordered(id).length,0,label+' remains excluded from background creation');
    }
  }
});
test('过期后台proxy回执不能执行旧导航；销毁后宿主立即收到实际closed状态',async()=>{
  const h=harness(),work=h.scope.api.getView(h.account.id,h.creationScope);assert.equal(h.records.length,1);
  h.controller.abort();h.proxy.resolve(h.account.proxy);assert.equal(await work,null);assert.deepEqual(h.loads,[]);assert.equal(h.scope.views.size,0);assert.ok(h.records[0].webContents.isDestroyed());
  assert.ok(h.events.some(e=>e.state&&e.open===false&&e.error.includes('取消')));
});
test('前台接管同一pending创建；后台scope超时不销毁共享view或重复创建',async()=>{
  const h=harness(),background=h.scope.api.getView(h.account.id,h.creationScope),direct=h.scope.api.getView(h.account.id);
  assert.equal(background,direct);assert.equal(h.records.length,1);h.controller.abort();h.proxy.resolve(h.account.proxy);
  const record=await direct;assert.ok(record.directClaimed);assert.equal(record.view.webContents.isDestroyed(),false);assert.deepEqual(h.loads,[h.account.url]);assert.equal(await background,record);
});
test('任务接管已有starting view，即使中途取消也不把它当无人使用的后台创建销毁',async()=>{
  const h=harness(),background=h.scope.api.getView(h.account.id,h.creationScope),job=new AbortController();job.abort();
  const result=await h.scope.api.messageJobBinding(h.account.id,{signal:job.signal});assert.equal(result.ready,false);assert.equal(h.scope.views.get(h.account.id).directClaimed,true);
  h.controller.abort();h.proxy.resolve(h.account.proxy);assert.ok(await background);assert.equal(h.records[0].webContents.isDestroyed(),false);
});
test('失效scope不会触碰替换record；关闭项或已取消候选不创建session/view',async()=>{
  const h=harness(),work=h.scope.api.getView(h.account.id,h.creationScope),replacement={id:h.account.id,view:{webContents:{isDestroyed:()=>false,close:()=>assert.fail('replacement destroyed')}}};
  h.scope.views.set(h.account.id,replacement);h.controller.abort();h.proxy.resolve(h.account.proxy);assert.equal(await work,null);assert.equal(h.scope.views.get(h.account.id),replacement);assert.deepEqual(h.loads,[]);
  const off=harness();off.account.isOff=true;assert.equal(await off.scope.api.getView(off.account.id,off.creationScope),null);assert.equal(off.records.length,0);
  const aborted=harness();aborted.controller.abort();assert.equal(await aborted.scope.api.getView(aborted.account.id,aborted.creationScope),null);assert.equal(aborted.records.length,0);
});
test('后台超时显示可恢复错误；真实加载完成清除该错误，不抹掉其他页面失败',async()=>{
  const h=harness(),work=h.scope.api.getView(h.account.id,h.creationScope);h.proxy.resolve(h.account.proxy);const record=await work;
  h.scope.api.reportBackgroundError(Object.assign(Error('Public timeout'),{code:'BACKGROUND_VIEW_TIMEOUT'}),{id:h.account.id});assert.match(record.error,/超时/);assert.ok(h.events.some(e=>e.event==='background-view-failed'));
  record.view.webContents.emit('did-finish-load');assert.equal(record.error,'');
  h.scope.api.reportBackgroundError(Object.assign(Error('Public timeout'),{code:'BACKGROUND_VIEW_TIMEOUT'}),{id:h.account.id});record.error='Other actual page error';record.view.webContents.emit('did-finish-load');assert.equal(record.error,'Other actual page error');
});

test('当前文档尚未加载完成也立即安排目录预热，关闭项不触发且同record不重复排队',()=>{
  const visits=[],record={id:'public-account',initialLoadTask:new Promise(()=>{})},account={id:record.id,platform:'custom',isOff:false};
  const scope={quitting:false,views:new Map([[record.id,record]]),store:{state:{accounts:[account]}},backgroundViews:{visit:platform=>visits.push(platform)}};
  vm.runInNewContext(section('function schedulePlatformBackground(','function reportBackgroundError(')+'\nthis.schedule=schedulePlatformBackground;',scope);
  scope.schedule(record);scope.schedule(record);assert.deepEqual(visits,['custom']);
  const off={id:'closed'};scope.views.set(off.id,off);scope.store.state.accounts.push({id:off.id,platform:'telegram-k',isOff:true});scope.schedule(off);assert.deepEqual(visits,['custom']);
});
