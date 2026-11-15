'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const {ChatBridge}=require('../src/chat-bridge.cjs');
const source=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8');
const begin=source.indexOf('function readWhatsAppUnreadInMainWorld('),end=source.indexOf('function publishWhatsAppUnread(',begin);
assert.ok(begin>0&&end>begin);
const reader=source.slice(begin,end);
const plain=value=>JSON.parse(JSON.stringify(value));
function chat(count,extra={}){return {__x_unreadCount:count,__x_archive:false,__x_mute:{expiration:0},...extra};}
function read(models,{origin='https://web.whatsapp.com',appears=()=>true,loader,now=2000000}={}){
  const loads=[],forbidden=[];
  for(const model of models)if(model&&typeof model==='object')for(const key of ['body','contact','formattedTitle','name','id','msgs'])Object.defineProperty(model,key,{get(){forbidden.push(key);throw Error('Must not read '+key);},configurable:true});
  const window={require:loader||function(name){loads.push(name);if(name==='WAWebChatCollection')return{ChatCollection:{_models:models}};if(name==='WAWebFrontendChatGetters')return{getShouldAppearInList:appears};throw Error('Unexpected native module');}};
  const value=vm.runInNewContext(reader+'readWhatsAppUnreadInMainWorld();',{window,location:{origin},Date:{now:()=>now}});
  return {value:plain(value),loads,forbidden};
}
test('无已打开聊天也汇总原生未读；仅固定元数据，不读联系人/正文、不发接口或修改原生模型',()=>{
  const models=[chat(0),chat(1),chat(4),chat(-1)];const before=models.map(m=>m.__x_unreadCount),result=read(models);
  assert.deepEqual(result.value,{state:'ready',count:6});assert.deepEqual(result.loads,['WAWebChatCollection','WAWebFrontendChatGetters']);assert.deepEqual(result.forbidden,[]);assert.deepEqual(models.map(m=>m.__x_unreadCount),before);
  models[0].__x_unreadCount=2;assert.equal(read(models).value.count,8);models[1].__x_unreadCount=0;assert.equal(read(models).value.count,7);
});
test('按原版过滤归档、原生列表排除、永久/当前静音和COMMUNITY，过期静音不排除',()=>{
  const models=[chat(1),chat(9,{__x_archive:true}),chat(8,{exclude:true}),chat(7,{__x_mute:{expiration:-1}}),chat(6,{__x_mute:{expiration:2100}}),chat(5,{__x_groupType:'COMMUNITY'}),chat(4,{__x_mute:{expiration:1900}})];
  const result=read(models,{appears:chat=>!chat.exclude,now:2000000});assert.deepEqual(result.value,{state:'ready',count:5});assert.deepEqual(result.forbidden,[]);
  assert.deepEqual(read([chat(1,{__x_mute:{expiration:2000}})],{now:2000000}).value,{state:'ready',count:1});
});
test('原生明确getter可读且保留receiver；异常/缺失/非整数/重复模型都报unavailable而不伪造零',()=>{
  const proto={get archive(){assert.equal(this.tag,'receiver');return false;},get mute(){assert.equal(this.tag,'receiver');return{expiration:0};},get unreadCount(){assert.equal(this.tag,'receiver');return 3;}};
  assert.deepEqual(read([Object.assign(Object.create(proto),{tag:'receiver'})]).value,{state:'ready',count:3});
  const duplicate=chat(2);for(const models of [[chat(NaN)],[chat(1.5)],[chat('1')],[chat(1,{__x_archive:'unknown'})],[chat(1,{__x_mute:{expiration:undefined}})],[duplicate,duplicate],[null]])assert.equal(read(models).value.state,'unavailable');
  assert.deepEqual(read([chat(1)],{origin:'https://untrusted.invalid'}).value,{state:'unavailable',reason:'origin-unconfirmed'});
  assert.equal(read([chat(1)],{loader:()=>{throw Error('not ready');}}).value.state,'unavailable');
});
test('真实WA多模型形状：未初始化归档及普通sentinel不使整个账号未读失效，未知对象仍拒绝',()=>{
  // Models and placeholders belong to the reader realm, as on the actual page.
  const body=reader+'readWhatsAppUnreadInMainWorld()';
  const context=vm.createContext({location:{origin:'https://web.whatsapp.com'}});
  vm.runInContext("window={require:name=>name==='WAWebChatCollection'?{ChatCollection:{_models:[{__x_unreadCount:1,__x_archive:false,__x_mute:{expiration:0}},{__x_unreadCount:{sentinel:'uninitialized'},__x_mute:{expiration:0}},{__x_unreadCount:{sentinel:'uninitialized'},__x_archive:false,__x_mute:{expiration:0}}]}}:{getShouldAppearInList:()=>true}}",context);
  assert.deepEqual(plain(vm.runInContext(body,context)),{state:'ready',count:1});
  assert.deepEqual(read([chat(1,{__x_archive:undefined})]).value,{state:'ready',count:1});
  assert.equal(read([chat(1),chat({unexpected:true})]).value.state,'unavailable');
  assert.equal(read([chat(1),chat(Object.assign(Object.create(null),{sentinel:'unknown'}))]).value.state,'unavailable');
});
function bridgeHarness({platform='whatsapp',readOnly=false,metadata=false}={}){
  const events=new EventEmitter(),handlers=new Map();events.handle=(name,handler)=>handlers.set(name,handler);
  const telegram=['telegram-k','telegram-z'].includes(platform),frame={url:telegram?'https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/':'https://web.whatsapp.com/'},contents={mainFrame:frame,isDestroyed:()=>false,send(){}},record={id:'account',pageToken:'page-token-1234',chatRevision:1,view:{webContents:contents},context:null};
  const account={id:record.id,platform,isOff:false,translation:{}},unread=[],messages=[],views=new Map([[record.id,record]]),settings={readOnlyInspection:readOnly,metadataInspection:metadata};
  const bridge=new ChatBridge({ipcMain:events,views,getAccount:()=>account,getService:()=>({provider:'none'}),getSelectedId:()=> 'other-background-account',getSettings:()=>settings,translate:()=>assert.fail('No service'),send:()=>assert.fail('No message'),report(){},onUnread:(record,payload)=>unread.push({id:record.id,payload}),onMessage:()=>messages.push('arrival')});
  const event={sender:contents,senderFrame:frame};
  return {bridge,events,views,record,account,settings,event,unread,messages,emit:(payload,source=event)=>events.emit('free:chat:unread',source,{pageToken:record.pageToken,source:telegram?'telegram-native':'whatsapp-native',...payload})};
}
test('两种WhatsApp前/后台、无context均可同步；初始/历史/增加/减少/零只更新角标、不制造新消息通知',()=>{
  for(const platform of ['whatsapp','whatsapp-pure']){
    const h=bridgeHarness({platform});for(const count of [5,5,8,1,0])h.emit({state:'ready',count});
    assert.deepEqual(h.unread.map(e=>e.payload.count),[5,8,1,0]);assert.deepEqual(h.messages,[]);
    h.emit({state:'unavailable',reason:'models-unconfirmed'});assert.equal(h.unread.at(-1).payload.state,'unavailable');assert.ok(!Object.hasOwn(h.unread.at(-1).payload,'count'));
    h.emit({state:'ready',count:1});h.bridge.beginNavigation(h.record);assert.deepEqual(h.unread.at(-1).payload,{source:'whatsapp-native',state:'unavailable',reason:'page-reloaded'});assert.equal(h.record.pageToken,'');
  }
});
test('未读IPC拒绝旧页面、子frame、非WA来源、关闭/删除/检查态和任意额外数据字段',()=>{
  const badPayloads=[{state:'ready',count:-1},{state:'ready',count:1.1},{state:'ready',count:Infinity},{state:'ready',count:1,body:'Do not forward'},{state:'ready',count:1,conversationId:'private'},{state:'ready',count:1,newIncoming:true},{state:'unavailable',reason:'private text'},{state:'unavailable',reason:'module-unavailable',count:0}];
  const h=bridgeHarness();for(const payload of badPayloads)h.emit(payload);h.emit({state:'ready',count:1,pageToken:'stale-token'});h.emit({state:'ready',count:1},{sender:h.event.sender,senderFrame:{url:h.event.senderFrame.url}});assert.deepEqual(h.unread,[]);
  for(const mutate of [h=>h.account.isOff=true,h=>h.account.platform='custom',h=>h.settings.readOnlyInspection=true,h=>h.event.senderFrame.url='https://attacker.invalid/',h=>h.views.clear()]){const h=bridgeHarness();mutate(h);h.emit({state:'ready',count:1});assert.deepEqual(h.unread,[]);}
});

test('Telegram K/Z无打开会话也接收原生未读计数；导航清除保留原平台source，不制造来信',()=>{
  for(const [platform,pathname]of [['telegram-k','/k/'],['telegram-z','/a/'],['telegram-z','/z/']]){
    const h=bridgeHarness({platform});h.event.senderFrame.url='https://web.telegram.org'+pathname;
    for(const count of [5,5,8,1,0])h.emit({state:'ready',count});
    assert.deepEqual(h.unread.map(value=>value.payload),[5,8,1,0].map(count=>({source:'telegram-native',state:'ready',count})));
    assert.deepEqual(h.messages,[]);assert.equal(h.record.context,null);
    h.emit({state:'ready',count:2});h.bridge.beginNavigation(h.record);
    assert.deepEqual(h.unread.at(-1).payload,{source:'telegram-native',state:'unavailable',reason:'page-reloaded'});assert.equal(h.record.pageToken,'');
  }
});

test('Telegram未读协议拒绝错误版本/来源、旧token/客体/子frame及非计数数据',()=>{
  const invalid=[{source:'whatsapp-native',state:'ready',count:1},{source:'telegram-native-extra',state:'ready',count:1},{state:'ready',count:-1},{state:'ready',count:1.5},{state:'ready',count:'1'},{state:'ready',count:1000000001},{state:'ready',count:NaN},{state:'ready',count:1,body:'Not metadata'},{state:'ready',count:1,conversationId:'private'},{state:'ready',count:1,newIncoming:true},{state:'unavailable',reason:'unknown-code'},{state:'unavailable',reason:'models-unconfirmed',count:0}];
  for(const platform of ['telegram-k','telegram-z']){
    const h=bridgeHarness({platform});for(const payload of invalid)h.emit(payload);
    h.emit({state:'ready',count:1,pageToken:'stale-page'});h.emit({state:'ready',count:1},{sender:h.event.sender,senderFrame:{url:h.event.senderFrame.url}});
    assert.deepEqual(h.unread,[]);
    for(const url of ['https://web.whatsapp.com/','https://web.telegram.org.attacker.invalid/k/','http://web.telegram.org/k/','https://web.telegram.org/','https://web.telegram.org/k-extra/',platform==='telegram-k'?'https://web.telegram.org/a/':'https://web.telegram.org/k/']){
      h.event.senderFrame.url=url;h.emit({state:'ready',count:1});assert.deepEqual(h.unread,[],url);
    }
    for(const mutate of [h=>h.account.isOff=true,h=>h.account.platform='custom',h=>h.views.clear(),h=>h.record.view.webContents.isDestroyed=()=>true]){
      const current=bridgeHarness({platform});mutate(current);current.emit({state:'ready',count:1});assert.deepEqual(current.unread,[]);
    }
  }
  const wa=bridgeHarness();wa.emit({source:'telegram-native',state:'ready',count:1});assert.deepEqual(wa.unread,[]);
});

test('Telegram元数据检查仅接收固定计数/错误枚举，普通只读继续暂停',()=>{
  for(const platform of ['telegram-k','telegram-z']){
    const readonly=bridgeHarness({platform,readOnly:true});readonly.emit({state:'ready',count:3});assert.deepEqual(readonly.unread,[]);
    const h=bridgeHarness({platform,readOnly:true,metadata:true});h.emit({state:'ready',count:1000000000});assert.equal(h.unread[0].payload.count,1000000000);
    for(const reason of ['origin-unconfirmed','module-unavailable','models-unconfirmed','inspection-paused']){h.emit({state:'unavailable',reason});assert.deepEqual(h.unread.at(-1).payload,{source:'telegram-native',state:'unavailable',reason});}
    assert.deepEqual(h.messages,[]);
  }
});

test('未读UI按平台口径说明Telegram计数，保留WA消息条数和本地观察说明',()=>{
  const ui=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8'),start=ui.indexOf('function displayUnreadCount('),end=ui.indexOf('function updateNewMessageCount(',start);
  const state={runtime:{nativeUnread:{tg:{source:'telegram-native',state:'ready',count:3},wa:{source:'whatsapp-native',state:'ready',count:4},missing:{source:'telegram-native',state:'unavailable'}},newMessages:{missing:2}}};
  const scope={state};vm.runInNewContext(ui.slice(start,end),scope);
  assert.equal(scope.unreadDescription('tg',3),'Telegram 未读计数 3');assert.equal(scope.displayUnreadCount('tg'),3);
  assert.equal(scope.unreadDescription('wa',4),'WhatsApp 未读消息 4 条');assert.equal(scope.displayUnreadCount('wa'),4);
  assert.equal(scope.unreadDescription('missing',2),'本地观察到的 2 条新消息，非平台官方未读');assert.equal(scope.displayUnreadCount('missing'),2);
});
test('guest汇总独立于当前会话和翻译配置，检查模式不读取native模型，重复汇总不重复IPC',()=>{
  let nativeReads=0,now=10000;const sent=[];
  const ipcRenderer={on(){},send:(channel,payload)=>sent.push({channel,payload})};
  const context=vm.createContext({require:()=>({ipcRenderer,contextBridge:{executeInMainWorld({args}){nativeReads++;assert.equal(args[0],true);return{snapshot:{state:'ready',count:1},nextAuditAt:now+1000};}}}),crypto:{randomUUID:()=> 'guest-unread-token'},window:{addEventListener(){}},document:{readyState:'loading',addEventListener(){}},location:{origin:'https://web.whatsapp.com'},setTimeout(){},clearTimeout(){},setInterval(){},clearInterval(){}});
  vm.runInContext(source,context);sent.length=0;
  context.fixtureNow=()=>now;vm.runInContext("Date.now=fixtureNow;adapterName='whatsapp';config={settings:{readOnlyInspection:false},translation:{incoming:false,outgoing:false}};publishWhatsAppUnread();",context);
  assert.equal(nativeReads,1);assert.deepEqual(plain(sent),[{channel:'free:chat:unread',payload:{pageToken:'guest-unread-token',source:'whatsapp-native',state:'ready',count:1}}]);
  now+=1000;vm.runInContext('publishWhatsAppUnread()',context);assert.equal(nativeReads,2);assert.equal(sent.length,1);
  now+=1000;vm.runInContext('config.settings.readOnlyInspection=true;publishWhatsAppUnread()',context);assert.equal(nativeReads,2);assert.equal(sent.at(-1).payload.reason,'inspection-paused');
  now+=1000;vm.runInContext('config.settings.metadataInspection=true;publishWhatsAppUnread()',context);assert.equal(nativeReads,3);assert.equal(sent.at(-1).payload.count,1);assert.equal(sent.at(-1).payload.state,'ready');
  now+=1000;vm.runInContext("adapterName='telegram-k';publishWhatsAppUnread()",context);assert.equal(nativeReads,3);assert.equal(sent.length,3);
});

test('元数据检查允许严格未读协议，仍拒绝翻译、编辑和发送，普通只读不接收计数',async()=>{
  for(const platform of ['whatsapp','whatsapp-pure']){
    const h=bridgeHarness({platform,readOnly:true,metadata:true});h.emit({state:'ready',count:4});
    assert.deepEqual(h.unread.map(value=>value.payload.count),[4]);assert.deepEqual(h.messages,[]);
    h.emit({state:'ready',count:8,body:'Must not pass'});assert.equal(h.unread.length,1);
    await assert.rejects(h.bridge.incoming(h.record,{text:'Must not translate'}),/只读结构检查/);
    await assert.rejects(h.bridge.prepare(h.record,{text:'Must not send'}),/只读结构检查/);
    await assert.rejects(h.bridge.insertText(h.event,{text:'Must not edit'}),/只读结构检查/);
    await assert.rejects(h.bridge.confirm({requestId:'not-valid',action:'send'}),/只读结构检查/);
  }
  const h=bridgeHarness({readOnly:true});h.emit({state:'ready',count:4});assert.deepEqual(h.unread,[]);
});
