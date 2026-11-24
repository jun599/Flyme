'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {getProxyCredentials}=require('../src/proxy-auth.cjs');
const {SessionProxyRouter}=require('../src/session-proxy.cjs');

test('翻译诊断保留HTTP、内部超时和网络分类，不落盘自由错误文本',()=>{
  const input=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8'),start=input.indexOf('function diagnosticErrorCode('),end=input.indexOf('\n}',start)+2;
  assert.ok(start>0&&end>start);
  const code=failure=>vm.runInNewContext(input.slice(start,end)+'\ndiagnosticErrorCode(failure)',{failure});
  assert.equal(code(new DOMException('public-private-timeout-message','TimeoutError')),'TIMEOUT');
  assert.equal(code(new DOMException('public-private-cancel-message','AbortError')),'CANCELLED');
  assert.equal(code(Error('无法连接 Google 网页翻译，请检查网络或改用其他翻译服务')),'NETWORK_ERROR');
  assert.equal(code(Error('Google 网页翻译返回 HTTP 429，public-private-value')),'HTTP_429');
  assert.equal(code(Object.assign(Error('public-private-value'),{code:'ECONNREFUSED'})),'ECONNREFUSED');
  assert.equal(code(Error('public-private-value https://private.invalid?key=private-key')),'UNAVAILABLE');
});
test('智能回复上下文未就绪诊断用固定短码落盘，公开错误码不变且不放宽日志限制',t=>{
  const input=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8'),start=input.indexOf('function diagnosticErrorCode('),end=input.indexOf('\n}',start)+2;
  const failure={code:'SMART_REPLY_CONTEXT_UNAVAILABLE',message:'public-private-context https://private.invalid?key=private-key'};
  const code=vm.runInNewContext(input.slice(start,end)+'\ndiagnosticErrorCode(failure)',{failure});
  assert.equal(code,'SMART_REPLY_NO_CONTEXT');assert.equal(failure.code,'SMART_REPLY_CONTEXT_UNAVAILABLE');
  const path=require('node:path'),base=path.resolve(__dirname,'../output/tests');fs.mkdirSync(base,{recursive:true});
  const dir=fs.mkdtempSync(path.join(base,'smart-reply-log-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const logger=new(require('../src/diagnostics.cjs').LocalDiagnostics)(dir);
  assert.equal(logger.record('warn','smart-reply-failed','public-account',code),true);
  assert.equal(logger.recent.at(-1).code,'SMART_REPLY_NO_CONTEXT');
  assert.equal(logger.record('warn','smart-reply-failed','public-account','X'.repeat(31)),true);
  assert.equal(logger.recent.at(-1).code,'UNAVAILABLE');
  assert.doesNotMatch(fs.readFileSync(path.join(logger.directory,'main.log'),'utf8'),/public-private|private.invalid|private-key/);
});
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');

function clipboardPermissionHarness(platform='whatsapp'){
  const id='public-copy',flags={focused:true,windowFocused:true,visible:true,minimized:false,destroyed:false},listeners={},account={id,platform,isOff:false};let clock=1000,check,request;
  const contents={isDestroyed:()=>flags.destroyed,getURL:()=> 'https://web.whatsapp.com/public-chat',isFocused:()=>flags.focused,on:(name,callback)=>{listeners[name]=callback;}};
  const record={id,view:{webContents:contents}},scope={id,record,contents,account,activationTicket:0,views:new Map([[id,record]]),currentView:record,shown:true,quitting:false,store:{state:{selectedId:id,accounts:[account],settings:{messageNotice:'background'}}},performance:{now:()=>clock},
    win:{isDestroyed:()=>false,isVisible:()=>flags.visible,isMinimized:()=>flags.minimized,isFocused:()=>flags.windowFocused},
    ses:{setPermissionCheckHandler:callback=>{check=callback;},setPermissionRequestHandler:callback=>{request=callback;}},
    clipboardWriteScope:require('../src/permissions.cjs').clipboardWriteScope,reportView:()=>{},
    beginNativeModal:()=>assert.fail('Clipboard copying must not open media/notification prompt'),dialog:{}};
  record.permissions=new(require('../src/permissions.cjs').ViewPermissions)(contents,()=>!scope.quitting&&scope.views.get(id)===record&&scope.store.state.accounts.some(account=>account.id===id&&!account.isOff),platform);
  const p0=source.indexOf('  let navigationEpoch=0,clipboardWriteGesture=null;'),p1=source.indexOf("  // Free's standard web guests",p0),g0=source.indexOf('  const armClipboardWrite='),g1=source.indexOf("  contents.on('will-navigate'",g0),f0=source.indexOf('function isForegroundView('),f1=source.indexOf('function onNativeUnread(',f0);
  assert.ok(p0>0&&p1>p0&&g0>0&&g1>g0&&f0>0&&f1>f0);vm.runInNewContext(source.slice(f0,f1)+source.slice(p0,p1)+source.slice(g0,g1)+'\nglobalThis.advanceClipboardNavigation=()=>{navigationEpoch++;};globalThis.clipboardGrants=()=>record.permissions.grants.size;',scope);
  return{scope,flags,account,listeners,contents,record,setClock:value=>{clock=value;},gesture:()=>listeners['before-mouse-event']({},{type:'mouseUp',button:'left'}),request:(permission='clipboard-sanitized-write',details={isMainFrame:true,requestingUrl:contents.getURL()})=>new Promise(resolve=>request(contents,permission,resolve,details)),check:(permission='clipboard-sanitized-write')=>check(contents,permission,'https://web.whatsapp.com/',{isMainFrame:true,requestingUrl:contents.getURL()})};
}

test('网页图片复制只在原生输入后允许一次写入，不长期授权或读取剪贴板',async()=>{
  const h=clipboardPermissionHarness();assert.equal(h.check(),false);assert.equal(await h.request(),false);h.gesture();assert.equal(await h.request(),true);assert.equal(await h.request(),false);assert.equal(h.check(),false);assert.equal(h.scope.clipboardGrants(),0);h.gesture();assert.equal(await h.request('clipboard-read'),false);assert.equal(await h.request(),true);
});

test('旧宿主通知开关不阻止原生平台授权，已有同源授权仍可用',async()=>{
  const h=clipboardPermissionHarness();let prompts=0;h.scope.beginNativeModal=()=>()=>{};h.scope.dialog.showMessageBox=async()=>{prompts++;return{response:1};};
  assert.equal(h.check('notifications'),false);assert.equal(await h.request('notifications'),true);assert.equal(h.check('notifications'),true);assert.equal(prompts,1);
  h.scope.store.state.settings.messageNotice='off';assert.equal(h.check('notifications'),true);assert.equal(await h.request('notifications'),true);assert.equal(prompts,1);
  h.scope.views.clear();assert.equal(h.check('notifications'),false);assert.equal(await h.request('notifications'),false);
});

test('媒体提示只描述已校验能力，系统拒绝和读取失败明确报告且不写授权',async()=>{
  const h=clipboardPermissionHarness('custom'),prompts=[],failures=[];h.scope.beginNativeModal=()=>()=>{};
  h.scope.systemPreferences={getMediaAccessStatus:()=> 'granted'};
  h.scope.microphoneSystemMessage=require('../src/permissions.cjs').microphoneSystemMessage;
  h.scope.reportView=(_record,value)=>{if(value?.error)failures.push(value.error);};
  h.scope.dialog.showMessageBox=async(_window,value)=>{prompts.push(value.message);return {response:1};};
  assert.equal(await h.request('media',{isMainFrame:true,mediaType:'audio'}),true);
  assert.match(prompts[0],/请求麦克风权限/);assert.doesNotMatch(prompts[0],/摄像头/);
  h.record.permissions.clear();h.scope.systemPreferences.getMediaAccessStatus=()=> 'denied';
  assert.equal(await h.request('media',{isMainFrame:true,mediaTypes:['audio']}),false);
  assert.equal(h.record.permissions.microphone().allowed,false);assert.match(failures.at(-1),/Windows 已阻止/);assert.equal(prompts.length,1);
  h.scope.systemPreferences.getMediaAccessStatus=()=>{throw Error('public permission read failure');};
  assert.equal(await h.request('media',{isMainFrame:true,mediaTypes:['audio']}),false);
  assert.match(failures.at(-1),/public permission read failure/);assert.equal(prompts.length,1);
});

test('官方账号原生音频请求无需弹窗，视频组合只询问摄像头，明确停用后仍须恢复',async()=>{
  const h=clipboardPermissionHarness(),prompts=[];h.scope.beginNativeModal=()=>()=>{};
  h.scope.systemPreferences={getMediaAccessStatus:()=> 'granted'};h.scope.microphoneSystemMessage=require('../src/permissions.cjs').microphoneSystemMessage;
  h.scope.dialog.showMessageBox=async(_window,value)=>{prompts.push(value.message);return {response:0};};
  assert.equal(h.record.permissions.microphone().allowed,true);
  assert.equal(await h.request('media',{isMainFrame:true,mediaTypes:['audio']}),true);assert.equal(prompts.length,0);
  assert.equal(await h.request('media',{isMainFrame:true,mediaTypes:['audio','video']}),false);assert.match(prompts[0],/请求摄像头权限/);assert.doesNotMatch(prompts[0],/麦克风/);
  assert.equal(h.record.permissions.microphone().allowed,true);h.record.permissions.revokeMicrophone();
  assert.equal(await h.request('media',{isMainFrame:true,mediaTypes:['audio']}),false);assert.match(prompts[1],/请求麦克风权限/);
  h.scope.quitting=true;assert.equal(await h.request('media',{isMainFrame:true,mediaTypes:['audio']}),false);
});

test('剪贴板写入拒绝后台/非当前账号/旧view/失焦/跨来源/frame/关闭/刷新和过期输入',async()=>{
  const changes=[h=>{h.scope.store.state.selectedId='other';},h=>{h.scope.currentView=null;},h=>{h.scope.views.clear();},h=>{h.flags.focused=false;},h=>{h.flags.windowFocused=false;},h=>{h.flags.visible=false;},h=>{h.flags.minimized=true;},h=>{h.flags.destroyed=true;},h=>{h.account.isOff=true;},h=>{h.scope.store.state.accounts=[];},h=>{h.scope.quitting=true;},h=>{h.scope.shown=false;},h=>h.scope.advanceClipboardNavigation(),h=>h.setClock(6001)];
  for(const change of changes){const h=clipboardPermissionHarness();h.gesture();change(h);assert.equal(await h.request(),false);}
  for(const details of [{isMainFrame:false,requestingUrl:'https://web.whatsapp.com/'},{isMainFrame:true,requestingUrl:'https://other.invalid/'}]){const h=clipboardPermissionHarness();h.gesture();assert.equal(await h.request('clipboard-sanitized-write',details),false);}
  const blurred=clipboardPermissionHarness();blurred.gesture();blurred.listeners.blur();assert.equal(await blurred.request(),false);
  const returned=clipboardPermissionHarness();returned.gesture();returned.scope.store.state.selectedId='other';returned.scope.activationTicket++;returned.scope.store.state.selectedId=returned.record.id;returned.scope.activationTicket++;assert.equal(await returned.request(),false,'Returning to the same account without blur cannot revive an old input grant');
});

test('复制鼠标与键盘输入范围有限，普通输入/合成/重复不能建立写入许可',async()=>{
  for(const input of [{type:'keyDown',key:'Enter'},{type:'keyDown',key:' '},{type:'keyDown',key:'c',control:true}]){const h=clipboardPermissionHarness();h.listeners['before-input-event']({},input);assert.equal(await h.request(),true);}
  for(const input of [{type:'keyDown',key:'a'},{type:'keyUp',key:'Enter'},{type:'keyDown',key:'Enter',isAutoRepeat:true},{type:'keyDown',key:'Enter',isComposing:true}]){const h=clipboardPermissionHarness();h.listeners['before-input-event']({},input);assert.equal(await h.request(),false);}
  for(const input of [{type:'mouseMove',button:'left'},{type:'mouseUp',button:'right'}]){const h=clipboardPermissionHarness();h.listeners['before-mouse-event']({},input);assert.equal(await h.request(),false);}
});

test('状态发布与操作返回使用同一份快照，不重复读取运行中的账号状态',()=>{
  const start=source.indexOf('let publishedSelection,'),end=source.indexOf('\nfunction accountById',start);
  assert.ok(start>0&&end>start);
  for(const available of [true,false]){
    let reads=0;
    const published=[],scope={
      state:()=>({selectedId:'fixture-account',runtime:{observation:++reads}}),
      win:{isDestroyed:()=>!available,webContents:{send:(channel,payload)=>published.push({channel,payload})}}
    };
    vm.runInNewContext(source.slice(start,end)+'\nthis.publish=sendState;',scope);
    const result=scope.publish();
    assert.equal(reads,1);
    assert.equal(result.runtime.observation,1);
    assert.equal(published.length,Number(available));
    if(available){assert.equal(published[0].channel,'free:state');assert.strictEqual(published[0].payload,result);}
  }
});

test('状态快照失败按原错误传播，不发布部分状态',()=>{
  const start=source.indexOf('function sendState() {'),end=source.indexOf('\nfunction ',start+1),failure=new Error('fixture state projection failed');
  const published=[],scope={state:()=>{throw failure;},win:{isDestroyed:()=>false,webContents:{send:value=>published.push(value)}}};
  vm.runInNewContext(source.slice(start,end)+'\nthis.publish=sendState;',scope);
  assert.throws(()=>scope.publish(),error=>error===failure);
  assert.deepEqual(published,[]);
});

function messageHarness() {
  const events=[],guestEvents=[],account={id:'fixture-account',platform:'whatsapp',isOff:false};
  const flags={windowDestroyed:false,contentsDestroyed:false};
  const record={id:account.id,pageToken:'public-page-token',view:{webContents:{isDestroyed:()=>flags.contentsDestroyed,send:(channel,payload)=>guestEvents.push({channel,payload:JSON.parse(JSON.stringify(payload))})}}};
  const scope={quitting:false,views:new Map([[record.id,record]]),nativeUnread:new Map(),store:{state:{accounts:[account]}},win:{isDestroyed:()=>flags.windowDestroyed},reportView:()=>events.push('view'),recordDiagnostic:(level,event,id,code)=>events.push({level,event,id,code})};
  const start=source.indexOf('function onNativeUnread('),end=source.indexOf('function translationCacheIdentity(',start);
  vm.runInNewContext(source.slice(start,end)+'\nthis.refresh=requestNativeUnread;this.onNativeUnread=onNativeUnread;',scope);
  return {scope,record,account,flags,events,guestEvents};
}

test('真实view报告带出TG提醒状态，状态变化可到达界面、同值不重复广播',()=>{
  const events=[],account={id:'public-tg',zoomLevel:100},contents={id:8,isDestroyed:()=>false,getURL:()=> 'https://web.telegram.org/k/',getTitle:()=> 'Public fixture',isLoading:()=>false,navigationHistory:{canGoBack:()=>false,canGoForward:()=>false}};
  const record={id:account.id,view:{webContents:contents},telegramActivity:{state:'unavailable',reason:'event-contract-unavailable'}};
  const scope={win:{isDestroyed:()=>false,webContents:{send:(channel,value)=>events.push({channel,value:JSON.parse(JSON.stringify(value))})}},views:new Map([[account.id,record]]),store:{state:{accounts:[account]},effectiveTranslation:()=>({incoming:true,outgoing:true})},newMessages:new Map(),nativeUnread:new Map(),accountById:()=>account,accountState:()=>({state:'running'})};
  const start=source.indexOf('function reportView('),end=source.indexOf('\nfunction detachView(',start);assert.ok(start>=0&&end>start);vm.runInNewContext(source.slice(start,end)+'\nthis.report=reportView;',scope);
  scope.report(record);scope.report(record);assert.equal(events.length,1);assert.equal(events[0].channel,'free:view');assert.deepEqual(events[0].value.telegramActivity,record.telegramActivity);
  record.telegramActivity={state:'ready',reason:''};scope.report(record);assert.equal(events.length,2);assert.deepEqual(events[1].value.telegramActivity,record.telegramActivity);
  scope.views.clear();record.telegramActivity={state:'unavailable',reason:'native-metadata-unavailable'};scope.report(record);assert.equal(events.length,2);
});

test('WA/TG刷新提示只通知所属网页重读，不能累加未读或发布整机状态',()=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){
    const h=messageHarness();h.account.platform=platform;
    h.scope.refresh(h.record);
    assert.deepEqual(h.guestEvents,[{channel:'free:chat:refresh-unread',payload:{pageToken:'public-page-token'}}]);
    assert.equal(h.scope.nativeUnread.size,0);assert.deepEqual(h.events,[]);
  }
});
test('关闭、删除、换页或其他平台的刷新提示不跨账号执行',()=>{
  for(const change of [h=>h.account.isOff=true,h=>h.account.platform='custom',h=>h.scope.views.clear(),h=>h.scope.store.state.accounts=[],h=>h.flags.contentsDestroyed=true,h=>h.flags.windowDestroyed=true,h=>h.scope.quitting=true,h=>h.record.pageToken='',h=>h.record.pageToken=null]){
    const h=messageHarness();change(h);h.scope.refresh(h.record);assert.deepEqual(h.guestEvents,[]);assert.deepEqual(h.events,[]);
  }
});
test('刷新IPC失败只记录固定短码，不写错误正文、不伪造未读和提醒',()=>{
  const h=messageHarness();h.record.view.webContents.send=()=>{throw Error('private text');};h.scope.refresh(h.record);
  assert.deepEqual(h.events,[{level:'warn',event:'app-operation-failed',id:h.record.id,code:'UNREAD_REFRESH_FAILED'}]);assert.equal(h.scope.nativeUnread.size,0);
});
test('平台未读是唯一数值来源，支持减少及归零，未知不能伪装零',()=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){
    const h=messageHarness();h.account.platform=platform;const source=platform.startsWith('telegram')?'telegram-native':'whatsapp-native';
    for(const count of [3,5,1,0]){h.scope.onNativeUnread(h.record,{source,state:'ready',count});assert.equal(h.scope.nativeUnread.get(h.record.id).count,count);}
    h.scope.onNativeUnread(h.record,{source,state:'unavailable'});assert.equal(h.scope.nativeUnread.get(h.record.id).state,'unavailable');assert.equal(Object.hasOwn(h.scope.nativeUnread.get(h.record.id),'count'),false);
    assert.deepEqual(h.guestEvents,[]);assert.deepEqual(h.events,['view','view','view','view','view']);
  }
});
test('未读汇总拒绝旧view、其他平台及非法计数',()=>{
  for(const change of [h=>h.account.isOff=true,h=>h.account.platform='custom',h=>h.scope.views.clear(),h=>h.scope.store.state.accounts=[],h=>h.flags.contentsDestroyed=true]){const h=messageHarness();change(h);h.scope.onNativeUnread(h.record,{source:'whatsapp-native',state:'ready',count:1});assert.equal(h.scope.nativeUnread.size,0);assert.deepEqual(h.events,[]);}
  for(const platform of ['whatsapp','telegram-k','telegram-z']){
    const h=messageHarness();h.account.platform=platform;const source=platform.startsWith('telegram-')?'telegram-native':'whatsapp-native';
    for(const count of [-1,NaN,Infinity,1.5,'1',1000000001])h.scope.onNativeUnread(h.record,{source,state:'ready',count});
    h.scope.onNativeUnread(h.record,{source:source==='telegram-native'?'whatsapp-native':'telegram-native',state:'ready',count:1});assert.equal(h.scope.nativeUnread.size,0);
  }
});
test('主进程不再持有重复提醒、账本计数或通知模式操作',()=>{
  assert.doesNotMatch(source,/new Notification|message-sound|notificationFailure|messageNotices|newMessages|setMessageNotice|messageSound|messageNotice/);
  assert.match(source,/onUnreadRefresh:requestNativeUnread/);
});

function loginHarness({enabled=true,host='proxy.example.test',port=8080,current=true,closed=false,deleted=false,changed=false,configurationChanging=false,decryptionFails=false}={}) {
  const proxy={enabled,server:'http://proxy.example.test:8080',username:'fixture-user',passwordEncrypted:'fixture-ciphertext'};
  const account={id:'fixture',isOff:closed,proxy};
  const events=[],record={configuredProxy:{...proxy}},contents={isDestroyed:()=>false},ses={};
  if(changed)record.configuredProxy.passwordEncrypted='old-fixture-ciphertext';
  const proxyRouter=new SessionProxyRouter({decode:String});proxyRouter.configurations.set(ses,{current:configurationChanging?null:record.configuredProxy,bridge:null});
  const scope={id:account.id,record,contents,ses,proxyRouter,store:{state:{accounts:deleted?[]:[account]}},views:new Map(current?[[account.id,record]]:[]),quitting:false,win:{isDestroyed:()=>false},getProxyCredentials,
    decode:()=>{events.push('decode');if(decryptionFails)throw new Error('凭据无法解密，请重新输入并保存');return 'fixture-password';},reportView:()=>events.push('reported')};
  const start=source.indexOf("  contents.on('login',"),end=source.indexOf("  contents.on('context-menu',",start);
  assert.ok(start>0&&end>start);
  scope.contents.on=(event,callback)=>{scope.listener=callback;};vm.runInNewContext(source.slice(start,end),scope);
  scope.listener({preventDefault:()=>events.push('prevented')},{},{isProxy:true,host,port},(...args)=>events.push({callback:args}));
  return {scope,events,record};
}

test('实际main认证监听器只对生效代理匹配挑战解密，系统代理/错目标/旧view/配置变化都取消',()=>{
  const valid=loginHarness();assert.equal(valid.events.includes('decode'),true);assert.deepEqual(valid.events.find(event=>event.callback).callback,['fixture-user','fixture-password']);
  for(const input of [{enabled:false},{host:'system-proxy.example.test'},{port:8081},{current:false},{closed:true},{deleted:true},{changed:true},{configurationChanging:true}]){
    const h=loginHarness(input);assert.equal(h.events.includes('decode'),false,JSON.stringify(input));assert.deepEqual(h.events.find(event=>event.callback).callback,[],JSON.stringify(input));
  }
  const failure=loginHarness({decryptionFails:true});assert.deepEqual(failure.events.find(event=>event.callback).callback,[]);assert.equal(failure.events.includes('reported'),true);assert.match(failure.record.error,/无法解密/);
});

function proxyConfigurationHarness() {
  const operations=[],proxyRouter=new SessionProxyRouter({decode:String}),flags={failClear:false,failSet:false,failClose:false};
  const ses={clearAuthCache:async()=>{operations.push('clear-auth');if(flags.failClear)throw new Error('fixture clear failed');},setProxy:async config=>{operations.push({setProxy:config});if(flags.failSet)throw new Error('fixture set failed');},closeAllConnections:async()=>{operations.push('close-connections');if(flags.failClose)throw new Error('fixture close failed');}};
  const start=source.indexOf('async function configureProxy('),end=source.indexOf('async function createView(',start);
  assert.ok(start>0&&end>start);const scope={proxyRouter};vm.runInNewContext(source.slice(start,end)+'\nthis.configureProxy=configureProxy;',scope);
  return {ses,operations,proxyConfigurations:proxyRouter.configurations,flags,configure:proxy=>scope.configureProxy(ses,{proxy})};
}

test('代理配置按session保留快照：首次及四字段变化先清认证，普通同配置重建不清登录数据',async()=>{
  const h=proxyConfigurationHarness(),proxy={enabled:true,server:'http://proxy.test:8080',username:'fixture-user',passwordEncrypted:'fixture-cipher'};
  const first=await h.configure(proxy);
  assert.deepEqual(h.operations.map(operation=>typeof operation==='string'?operation:'set-proxy'),['clear-auth','set-proxy','close-connections']);
  assert.equal(h.proxyConfigurations.get(h.ses).current,first);
  h.operations.length=0;assert.equal(await h.configure({...proxy}),first);assert.deepEqual(h.operations,[],'同配置复用已确认路由，不清认证或中断连接');
  for(const patch of [{enabled:false},{server:'http://other.test:8081'},{username:'changed-user'},{passwordEncrypted:'changed-cipher'}]) {
    const changed={...proxy,...patch};h.operations.length=0;await h.configure(changed);
    assert.deepEqual(h.operations.map(operation=>typeof operation==='string'?operation:'set-proxy'),['clear-auth','set-proxy','close-connections']);
    if(patch.enabled===false)assert.equal(h.operations[1].setProxy.mode,'system');
    await h.configure(proxy);
  }
  assert.deepEqual(Object.keys(h.ses).sort(),['clearAuthCache','closeAllConnections','setProxy'],'配置路径不调用Cookies/Storage/目录清理');
});

test('清理或设置代理失败不提交可信新快照，配置期间禁止旧认证并按顺序恢复',async()=>{
  const h=proxyConfigurationHarness(),proxy={enabled:true,server:'http://proxy.test:8080',username:'fixture-user',passwordEncrypted:'fixture-cipher'};
  await h.configure(proxy);
  for(const failure of ['failClear','failSet','failClose']) {
    h.operations.length=0;h.flags[failure]=true;const changed={...proxy,username:'changed-user'};
    await assert.rejects(h.configure(changed),error=>error.message==='账号代理配置失败，请检查代理设置后重试');
    assert.equal(h.proxyConfigurations.get(h.ses).current,null,'失败不得把新配置或旧配置假标为生效');
    if(failure==='failClear')assert.deepEqual(h.operations,['clear-auth'],'清理失败不可继续setProxy');
    h.flags[failure]=false;await h.configure(proxy);assert.equal(h.proxyConfigurations.get(h.ses).current.username,proxy.username);
  }
  let release;const before=h.proxyConfigurations.get(h.ses).current;
  h.ses.clearAuthCache=()=>{h.operations.push('held-clear-auth');return new Promise(resolve=>{release=resolve;});};
  const changing=h.configure({...proxy,passwordEncrypted:'new-cipher'});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.proxyConfigurations.get(h.ses).current,null);assert.notEqual(h.proxyConfigurations.get(h.ses).current,before);
  let laterCompleted=false;const later=h.configure({...proxy,server:'http://later.test:8080'}).then(()=>{laterCompleted=true;});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(laterCompleted,false,'同session旧配置未结束前不能启动后续配置');
  h.ses.clearAuthCache=async()=>h.operations.push('later-clear-auth');release();await changing;await later;
  assert.equal(h.proxyConfigurations.get(h.ses).current.server,'http://later.test:8080');
});

test('代理配置失败销毁半建view而保留错误，不破坏后来替换的view',async()=>{
  for(const replaced of [false,true]) {
    const views=new Map(),viewPromises=new Map(),closed=[],released=[];
    const replacement={id:'fixture',view:{webContents:{isDestroyed:()=>false,close:()=>closed.push('replacement')}}};
    const account={id:'fixture',proxy:{enabled:false}},ses={setPermissionCheckHandler(){},setPermissionRequestHandler(){}};
    const scope={PLATFORMS:require('../src/core.cjs').PLATFORMS,quitting:false,win:{isDestroyed:()=>false},views,viewPromises,viewOperations:new Map(),nativeUnread:new Map(),viewCreationErrors:new Map(),backgroundViews:null,reportView(){},dismissMessageNotice(){},currentView:null,chatBridge:{drop(){}},contactBridge:{register(){}},activityBridge:null,voiceBridge:null,messageJobs:null,mediaLocalSync:null,telegramLocalization:null,contactExportBridge:{register(){}},proxyRouter:{release:async value=>released.push(value)},session:{fromPartition:()=>ses},accountById:()=>account,store:{state:{settings:{spellcheck:false}}},path:require('node:path'),__dirname:'fixture-src',detachView(){},
      ViewPermissions:require('../src/permissions.cjs').ViewPermissions,
      WebContentsView:class{constructor(){this.webContents={once(){},isDestroyed:()=>false,close:()=>closed.push('failed')};}},
      configureProxy:async()=>{if(replaced)views.set(account.id,replacement);throw new Error('fixture proxy configuration failed');}
    };
    const createStart=source.indexOf('async function createView('),createEnd=source.indexOf('function getView(',createStart),destroyStart=source.indexOf('function destroyView('),destroyEnd=source.indexOf('function beginShutdown(',destroyStart);
    assert.ok(createStart>0&&createEnd>createStart&&destroyStart>0&&destroyEnd>destroyStart);
    vm.runInNewContext(source.slice(createStart,createEnd)+source.slice(destroyStart,destroyEnd)+'\nthis.createView=createView;',scope);
    await assert.rejects(scope.createView(account.id),/fixture proxy configuration failed/);
    if(replaced){assert.equal(views.get(account.id),replacement);assert.deepEqual(closed,[]);assert.deepEqual(released,[]);}
    else{assert.equal(views.has(account.id),false);assert.deepEqual(closed,['failed']);assert.deepEqual(released,[ses]);}
  }
});
