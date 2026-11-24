'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {Store,DEFAULT_SETTINGS,settingsConfig,PLATFORMS,assertAccountPlatformAvailable}=require('../src/core.cjs'),source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
const base=path.resolve(__dirname,'../output/tests');fs.mkdirSync(base,{recursive:true});
function storeFixture(t){const directory=fs.mkdtempSync(path.join(base,'window-modes-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return new Store(path.join(directory,'state.json'));}
test('新profile采用原任务栏/最小化两项默认，拒绝非法枚举而不改盘',t=>{
 const store=storeFixture(t);assert.equal(store.state.settings.clientShowType,1);assert.equal(store.state.settings.clientCloseType,1);assert.equal(store.state.settings.legacyCloseToTray,false);store.saveSettings({clientShowType:3,clientCloseType:2});const before=fs.readFileSync(store.file,'utf8');
 for(const patch of [{clientShowType:0},{clientShowType:'2'},{clientShowType:4},{clientCloseType:0},{clientCloseType:'1'},{clientCloseType:3}]){assert.throws(()=>store.saveSettings(patch));assert.equal(fs.readFileSync(store.file,'utf8'),before);}
});
test('旧退出和隐藏托盘的磁盘配置只读迁移，未改策略的保存与重读保留原行为',t=>{
 const store=storeFixture(t);for(const oldTray of [false,true]){const data=structuredClone(store.state);delete data.settings.clientShowType;delete data.settings.clientCloseType;delete data.settings.legacyCloseToTray;data.settings.closeToTray=oldTray;const original=JSON.stringify(data);fs.writeFileSync(store.file,original);
  const restored=new Store(store.file);assert.equal(fs.readFileSync(store.file,'utf8'),original);assert.equal(restored.state.settings.clientShowType,3);assert.equal(restored.state.settings.clientCloseType,oldTray?1:2);assert.equal(restored.state.settings.legacyCloseToTray,oldTray);restored.saveSettings({theme:'dark'});const again=new Store(store.file);assert.equal(again.state.settings.legacyCloseToTray,oldTray);assert.equal(again.state.settings.clientCloseType,oldTray?1:2);
 }
});
test('明确选择原关闭策略退出兼容模式，旧API别名继续保留旧隐藏语义',()=>{
 const legacy=settingsConfig({closeToTray:true},DEFAULT_SETTINGS);assert.equal(legacy.clientShowType,3);assert.equal(legacy.clientCloseType,1);assert.equal(legacy.legacyCloseToTray,true);assert.equal(settingsConfig({clientCloseType:1},legacy).legacyCloseToTray,false);assert.equal(settingsConfig({clientCloseType:2},legacy).closeToTray,false);assert.equal(settingsConfig({clientShowType:1},legacy).legacyCloseToTray,false);assert.equal(settingsConfig({closeToTray:false},legacy).clientCloseType,2);
});
function presentationHarness(){const trays=[],calls=[],flags={iconEmpty:false,createFails:false,skipFails:false,minimized:false};const scope={Buffer,path,__dirname:'fixture',fs:{existsSync:()=>true},nativeImage:{createFromPath:()=>({isEmpty:()=>flags.iconEmpty})},Menu:{buildFromTemplate:value=>value},app:{quit:()=>calls.push('quit')},tray:null,windowPresentation:{requestedShowType:1,effectiveShowType:1,trayAvailable:false,error:''},win:{isDestroyed:()=>false,isMinimized:()=>flags.minimized,restore:()=>{flags.minimized=false;calls.push('restore');},show:()=>calls.push('show'),focus:()=>calls.push('focus'),setSkipTaskbar:value=>{if(flags.skipFails)throw Error('window unavailable');calls.push(['skip',value]);}},Tray:class{constructor(){if(flags.createFails)throw Error('native tray unavailable');this.dead=false;this.handlers={};trays.push(this);}isDestroyed(){return this.dead;}destroy(){this.dead=true;}setToolTip(){}setContextMenu(value){this.menu=value;}on(event,handler){this.handlers[event]=handler;}}};
 const begin=source.indexOf('function createSystemTray('),end=source.indexOf('async function withCurrentService(',begin);vm.runInNewContext(source.slice(begin,end)+';this.apply=applyWindowPresentation;',scope);return{scope,trays,calls,flags};}
test('三展示模式实际调用Tray创建/复用/销毁及taskbar API，托盘恢复最小化窗口',()=>{
 const h=presentationHarness();h.scope.apply({clientShowType:1});assert.equal(h.trays.length,0);assert.deepEqual(h.calls.at(-1),['skip',false]);h.scope.apply({clientShowType:2});assert.equal(h.trays.length,1);assert.deepEqual(h.calls.at(-1),['skip',true]);h.scope.apply({clientShowType:3});assert.equal(h.trays.length,1);assert.deepEqual(h.calls.at(-1),['skip',false]);h.flags.minimized=true;h.trays[0].handlers['double-click']();assert.deepEqual(h.calls.slice(-3),['restore','show','focus']);h.trays[0].menu[1].click();assert.equal(h.calls.at(-1),'quit');h.scope.apply({clientShowType:1});assert.equal(h.trays[0].isDestroyed(),true);assert.equal(h.scope.tray,null);
});
test('无Tray启动回退到可达任务栏且不修改配置，保存时失败保留原模式',()=>{
 const h=presentationHarness();h.flags.iconEmpty=true;let persisted=0;const request={clientShowType:2};const result=h.scope.apply(request);assert.equal(result.requestedShowType,2);assert.equal(result.effectiveShowType,1);assert.match(result.error,/回退/);assert.deepEqual(request,{clientShowType:2});assert.deepEqual(h.calls.at(-1),['skip',false]);assert.throws(()=>h.scope.apply({clientShowType:3},()=>persisted++),/未保存/);assert.equal(persisted,0);assert.equal(h.scope.windowPresentation.effectiveShowType,1);
});
test('配置落盘或窗口API失败回滚native模式，不销毁仍需使用的旧Tray',()=>{
 const h=presentationHarness();h.scope.apply({clientShowType:1});assert.throws(()=>h.scope.apply({clientShowType:2},()=>{throw Error('disk failed');}),/disk failed/);assert.equal(h.trays[0].dead,true);assert.equal(h.scope.tray,null);assert.deepEqual(h.calls.at(-1),['skip',false]);h.scope.apply({clientShowType:3});const old=h.scope.tray;assert.throws(()=>h.scope.apply({clientShowType:1},()=>{throw Error('disk failed');}),/disk failed/);assert.equal(h.scope.tray,old);assert.equal(old.dead,false);h.flags.skipFails=true;assert.throws(()=>h.scope.apply({clientShowType:2},()=>assert.fail('must not commit')),/unavailable/);assert.equal(h.scope.tray,old);
});
function modalHarness(){
  const children=new Set(),events=[],presentation=[],nativeCalls=[],windowEvents=new Map(),ipcEvents=new Map(),flags={visible:true,minimized:false,destroyed:false};
  const records=new Map(['a','b'].map(id=>[id,{id,pageToken:'page-'+id+'-0',view:{webContents:{isDestroyed:()=>false,send:(channel,payload)=>presentation.push({id,channel,payload:JSON.parse(JSON.stringify(payload))})},setBounds:()=>events.push('fit-'+id)}}]));
  const initial=records.get('a');children.add(initial.view);
  const scope={nativeModalDepth:0,activationTicket:0,viewOperations:new Map(),viewErrorScopes:new WeakMap(),viewOperationSerial:0,quitting:false,shown:true,currentView:initial,bounds:{x:0,y:0,width:100,height:100},views:records,signalClients:null,
    store:{state:{selectedId:'a',accounts:[{id:'a',platform:'demo',isOff:false},{id:'b',platform:'demo',isOff:false}]}},
    win:{isDestroyed:()=>flags.destroyed,isVisible:()=>flags.visible,isMinimized:()=>flags.minimized,getContentSize:()=>[1000,800],on:(event,callback)=>windowEvents.set(event,callback),focus:()=>assert.fail('presentation must not steal window focus'),contentView:{removeChildView:view=>{nativeCalls.push('detach');children.delete(view);},addChildView:view=>{nativeCalls.push('attach');children.add(view);}}},
    ipcMain:{on:(event,callback)=>ipcEvents.set(event,callback)},chatBridge:{record:event=>event.authorized===false?null:records.get(event.accountId)},
    accountById:()=>({isOff:false}),getView:async id=>records.get(id),destroyView:()=>assert.fail('live view must not be destroyed'),reportView:()=>{},schedulePlatformBackground:()=>{},requestNativeUnread:()=>{},showError:error=>events.push(error.message),PLATFORMS,assertAccountPlatformAvailable};
  const helperStart=source.indexOf('function publishViewPresentation('),helperEnd=source.indexOf('function reportView(',helperStart);
  const start=source.indexOf('function detachView('),end=source.indexOf('function allowNavigation(',start),activateStart=source.indexOf('async function activate('),activateEnd=source.indexOf('function destroyView(',activateStart);
  const failureStart=source.indexOf('function scopedViewFailure('),failureEnd=source.indexOf('function getView(',failureStart);
  const ready=source.split(/\r?\n/).find(line=>line.trimStart().startsWith("ipcMain.on('free:chat:ready',")),visibility=source.split(/\r?\n/).find(line=>line.includes("for(const event of ['show','hide','minimize','restore'])"));
  assert.ok(helperStart>0&&helperEnd>helperStart&&failureStart>0&&failureEnd>failureStart&&ready&&visibility,'production presentation helpers and lifecycle registrations must be included');
  vm.runInNewContext(source.slice(helperStart,helperEnd)+source.slice(start,end)+source.slice(failureStart,failureEnd)+source.slice(activateStart,activateEnd)+ready+visibility+';this.begin=beginNativeModal;this.activateNow=activate;this.detachNow=detachView;this.publishPresentation=publishViewPresentation;',scope);
  return{scope,children,events,records,presentation,nativeCalls,flags,emit:event=>windowEvents.get(event)?.(),ready:(id,pageToken,authorized=true)=>ipcEvents.get('free:chat:ready')({accountId:id,authorized},{pageToken})};
}

test('native对话框深度阻止showView/activate重新挂回guest，嵌套关闭只恢复最新账号',async()=>{
 const h=modalHarness(),finish1=await h.scope.begin(),finish2=await h.scope.begin();assert.equal(h.children.size,0);assert.equal(h.scope.nativeModalDepth,2);h.scope.store.state.selectedId='b';await h.scope.activateNow('b');assert.equal(h.children.size,0);finish1();await new Promise(r=>setImmediate(r));assert.equal(h.children.size,0);finish2();await new Promise(r=>setImmediate(r));assert.equal(h.children.has(h.records.get('b').view),true);assert.equal(h.children.has(h.records.get('a').view),false);finish2();assert.equal(h.scope.nativeModalDepth,0);
});
test('导出配置等到 Signal 确认隐藏才显示系统保存框，隐藏失败也会释放弹窗状态',async()=>{
  for(const fail of [false,true]){
    const h=modalHarness();
    let resolveHide,rejectHide,opened=0;
    const hidden=new Promise((resolve,reject)=>{resolveHide=resolve;rejectHide=reject;});
    h.scope.signalClients={setPresentation:()=>hidden};
    h.scope.dialog={showSaveDialog:async()=>{opened++;return {canceled:true};}};
    vm.runInNewContext(source.slice(source.indexOf('async function exportConfiguration('),source.indexOf('async function saveContactExport('))+';this.runExport=exportConfiguration;',h.scope);
    const result=h.scope.runExport();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(opened,0);
    assert.equal(h.scope.nativeModalDepth,1);
    h.scope.shown=false;
    if(fail){rejectHide(Error('fixture hide failed'));await assert.rejects(result,/fixture hide failed/);}
    else {resolveHide();assert.equal((await result).cancelled,true);}
    assert.equal(opened,fail?0:1);
    assert.equal(h.scope.nativeModalDepth,0);
  }
});
test('native打开前的异步activate不能越过弹窗，离开workspace后不恢复旧guest',async()=>{
 const h=modalHarness();let release,started;const preparing=new Promise(resolve=>started=resolve);h.scope.getView=()=>new Promise(r=>{release=r;started();});h.scope.store.state.selectedId='b';const pending=h.scope.activateNow('b');await preparing;const finish=await h.scope.begin();release(h.records.get('b'));await pending;assert.equal(h.children.size,0);h.scope.shown=false;finish();await new Promise(r=>setImmediate(r));assert.equal(h.children.size,0);assert.equal(h.scope.nativeModalDepth,0);
});

test('重复激活已挂载当前账号直接复用，不进入异步创建或移除native视图',async()=>{const h=modalHarness();h.scope.getView=()=>assert.fail('same current view must not recreate');const before=[...h.children];await h.scope.activateNow('a');assert.deepEqual([...h.children],before);assert.equal(h.scope.currentView,h.records.get('a'));});

test('真实创建函数代理失败只清理客体不重置后台候选，显式关闭仍重置且保留Session',async()=>{
  const resets=[],closed=[],released=[],views=new Map(),ses={setPermissionCheckHandler(){},setPermissionRequestHandler(){}},account={id:'proxy-failed',platform:'custom',proxy:{enabled:true}};
  const scope={ViewPermissions:require('../src/permissions.cjs').ViewPermissions,PLATFORMS:require('../src/core.cjs').PLATFORMS,path,__dirname:'fixture',quitting:false,win:{isDestroyed:()=>false},accountById:()=>account,views,viewCreationErrors:new Map(),session:{fromPartition:()=>ses},store:{state:{settings:{spellcheck:false}}},reportView(){},dismissMessageNotice(){},contactBridge:null,contactExportBridge:null,activityBridge:null,voiceBridge:null,messageJobs:null,mediaLocalSync:null,telegramLocalization:null,configureProxy:async()=>{throw Error('public proxy setup failed');},backgroundViews:{reset:id=>resets.push(id)},nativeUnread:new Map(),chatBridge:{drop(){}},viewPromises:new Map(),viewOperations:new Map(),currentView:null,proxyRouter:{release:async session=>released.push(session)},showError:error=>assert.fail(error.message),WebContentsView:class{constructor(){let dead=false;this.webContents={once(){},isDestroyed:()=>dead,close:()=>{dead=true;closed.push(account.id);}};}}};
  const createStart=source.indexOf('async function createView('),createEnd=source.indexOf('function getView(',createStart),destroyStart=source.indexOf('function destroyView('),destroyEnd=source.indexOf('function beginShutdown(',destroyStart);
  assert.ok(createStart>0&&createEnd>createStart&&destroyEnd>destroyStart);
  vm.runInNewContext(source.slice(createStart,createEnd)+source.slice(destroyStart,destroyEnd)+';this.createNow=createView;this.destroyNow=destroyView;',scope);
  await assert.rejects(scope.createNow(account.id),/public proxy setup failed/);
  assert.deepEqual(resets,[]);assert.deepEqual(closed,[account.id]);assert.deepEqual(released,[ses]);assert.equal(views.size,0);
  scope.destroyNow(account.id);assert.deepEqual(resets,[account.id]);assert.equal(released.length,1);
});


test('guest展示状态只通知实际挂载账号：detach停UI、activate恢复，不重发翻译配置或移动焦点',async()=>{
  const h=modalHarness();h.scope.publishPresentation(h.records.get('a'));
  assert.deepEqual(h.presentation,[{id:'a',channel:'free:chat:presentation',payload:{active:true}}]);
  h.scope.detachNow();assert.equal(h.scope.currentView,null);assert.equal(h.children.size,0);assert.deepEqual(h.presentation.at(-1),{id:'a',channel:'free:chat:presentation',payload:{active:false}});
  h.scope.store.state.selectedId='b';await h.scope.activateNow('b');assert.equal(h.children.has(h.records.get('b').view),true);assert.deepEqual(h.presentation.at(-1),{id:'b',channel:'free:chat:presentation',payload:{active:true}});
  const count=h.presentation.length,nativeCalls=h.nativeCalls.slice();await h.scope.activateNow('b');assert.equal(h.presentation.length,count);assert.deepEqual(h.nativeCalls,nativeCalls);assert.ok(h.presentation.every(item=>item.channel==='free:chat:presentation'));
});

test('窗口隐藏最小化暂停UI，重新显示恢复；重复事件合并且不重新挂载native guest',()=>{
  const h=modalHarness();h.scope.publishPresentation(h.records.get('a'));h.nativeCalls.length=0;
  h.flags.minimized=true;h.emit('minimize');h.emit('minimize');assert.equal(h.presentation.length,2);assert.equal(h.presentation.at(-1).payload.active,false);
  h.flags.visible=false;h.emit('hide');h.flags.minimized=false;h.emit('restore');assert.equal(h.presentation.length,2,'restore while hidden must remain inactive');
  h.flags.visible=true;h.emit('show');assert.equal(h.presentation.length,3);assert.equal(h.presentation.at(-1).payload.active,true);
  h.emit('restore');h.emit('show');assert.equal(h.presentation.length,3);assert.deepEqual(h.nativeCalls,[]);assert.equal(h.scope.currentView,h.records.get('a'));assert.equal(h.children.has(h.records.get('a').view),true);
});

test('ready为新文档强制重送当前展示状态，拒绝旧token和未授权sender，后台页仍为false',()=>{
  const h=modalHarness();h.scope.publishPresentation(h.records.get('a'));h.scope.publishPresentation(h.records.get('b'));const before=h.presentation.length;
  h.ready('a','page-a-0',false);h.ready('a','stale-page');h.ready('unknown','page-a-0');assert.equal(h.presentation.length,before);
  h.records.get('a').pageToken='page-a-1';h.ready('a','page-a-0');assert.equal(h.presentation.length,before);h.ready('a','page-a-1');assert.equal(h.presentation.length,before+1);assert.deepEqual(h.presentation.at(-1),{id:'a',channel:'free:chat:presentation',payload:{active:true}});
  h.records.get('b').pageToken='page-b-1';h.ready('b','page-b-1');assert.deepEqual(h.presentation.at(-1),{id:'b',channel:'free:chat:presentation',payload:{active:false}});
  assert.deepEqual(h.nativeCalls,[]);assert.ok(h.presentation.every(item=>item.channel==='free:chat:presentation'));
});

test('弹窗和工作台隐藏期间ready不能恢复后台UI，失效record与已销毁窗口不发送',async()=>{
  const h=modalHarness();h.scope.publishPresentation(h.records.get('a'));const finish=await h.scope.begin();h.ready('a','page-a-0');assert.equal(h.presentation.at(-1).payload.active,false);assert.equal(h.children.size,0);
  h.scope.shown=false;finish();await new Promise(resolve=>setImmediate(resolve));h.ready('a','page-a-0');assert.equal(h.presentation.at(-1).payload.active,false);assert.equal(h.children.size,0);
  const stale=h.records.get('a');h.records.delete('a');let count=h.presentation.length;h.scope.publishPresentation(stale,true);assert.equal(h.presentation.length,count);
  const b=h.records.get('b');b.view.webContents.isDestroyed=()=>true;h.scope.publishPresentation(b,true);assert.equal(h.presentation.length,count);
  b.view.webContents.isDestroyed=()=>false;h.flags.destroyed=true;h.scope.publishPresentation(b,true);assert.equal(h.presentation.length,count);
});
