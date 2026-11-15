'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/telegram-context-preload.cjs'),'utf8'),pageSource=source.slice(0,source.indexOf('(function startTelegramContextAdapter'));
const SLOT=Symbol.for('flyme.telegram.context.v1'),plain=value=>JSON.parse(JSON.stringify(value)),tick=()=>new Promise(setImmediate);
function fixture(platform='telegram-k',options={}){
  const listeners=new Map(),events=[],loads=[],peers={
    '1001':{_:'user',id:1001,pFlags:{self:true}},'1002':{_:'user',id:1002,pFlags:{bot:true}},
    '-2001':{_:'chat',id:2001,pFlags:{}},'-2002':{_:'channel',id:2002,pFlags:{megagroup:true}},
    '-2003':{_:'channel',id:2003,pFlags:{broadcast:true}},'-2004':{_:'channel',id:2004,pFlags:{megagroup:true,forum:true}},
    '-2005':{_:'channelForbidden',id:2005,pFlags:{broadcast:true}},'-2006':{_:'channel',id:2006,pFlags:{}},
    '-3000':{_:'community',id:3000,pFlags:{}}
  };
  const global={auth:{state:'authorizationStateReady'},chats:{byId:{}},users:{byId:{'1001':{id:'1001',isSelf:true},'1002':{id:'1002',isBot:true}}}};
  let currentGlobal=global,currentList={chatId:'1001',type:'thread'};
  const api={capabilities:{context:true,arrivals:true,voice:false},getGlobal:()=>currentGlobal,getCurrentList:value=>{assert.equal(value,currentGlobal);return currentList;}};
  const window={apiManagerProxy:{mirrors:{peers}},addEventListener:(name,listener)=>listeners.set(name,listener),dispatchEvent:event=>events.push(event.type)};window.top=window;
  const location={origin:'https://web.telegram.org',pathname:platform==='telegram-k'?'/k/':'/a/',href:'https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/'};
  const document={readyState:'complete',querySelectorAll:()=>{throw Error('Module discovery belongs to shared native service');}};
  const service={load:async()=>{loads.push('shared-load');if(options.loadError)throw Object.assign(new Error('Shared native resolution failed'),{code:options.loadError});return api;}};
  window[Symbol.for('flyme.telegram.native.v1')]=service;
  let now=20000,domComplete=1000;
  const context=vm.createContext({window,location,document,performance:{now:()=>now,getEntriesByType:type=>{assert.equal(type,'navigation');return[{domComplete}];}},URL,Event:class{constructor(type){this.type=type;}}});
  // Mock only the shared service boundary; business consumers run unchanged.
  vm.runInContext(pageSource,context);
  context.installTelegramContextReaderInMainWorld();
  return {window,location,document,context,peers,global,api,service,loadError:value=>{options.loadError=value;},listeners,events,loads,time:(value,complete=domComplete)=>{now=value;domComplete=complete;},read:(id,which=platform)=>plain(window[SLOT].read(which,id)),list:()=>currentList,listTo:value=>{currentList=value;},globalTo:value=>{currentGlobal=value;}};
}

test('TGK原生peer分私聊/基本群/超级群/forum/频道，不依赖composer或负号猜类型',()=>{
  const h=fixture();for(const [id,type]of [['1001','private'],['1002','private'],['-2001','group'],['-2002','group'],['-2003','channel'],['-2004','group'],['-2005','channel'],['-2006','channel']])assert.deepEqual(h.read(id),{state:'matched',id,type});
  assert.deepEqual(h.loads,[]);assert.deepEqual(h.read('-3000'),{state:'matched',id:'-3000',type:'unknown',reason:'native-type-unknown'});
});

test('TGK当前native peer优先且显式冲突不读错旧peer，模块/账号新对象每次重新取',()=>{
  const h=fixture();h.window.appImManager={chat:{peerId:-2003}};assert.equal(h.read().type,'channel');assert.equal(h.read('-2002').state,'conflict');
  h.window.appImManager.chat.peerId=1002;assert.equal(h.read('1002').type,'private');
  h.window.apiManagerProxy={mirrors:{peers:{'1002':{_:'user',id:1002,pFlags:{}}}}};assert.equal(h.read('1002').type,'private');
  h.window.appImManager.chat.peerId=-2003;assert.equal(h.read().state,'absent');
});

test('TGK缺peer保留未知，不读正文/名称/凭据，不把非法native字段变成私聊',()=>{
  const h=fixture();for(const key of ['messages','authKey','sessionData'])Object.defineProperty(h.window.apiManagerProxy.mirrors,key,{get(){throw Error('Unrelated/private read');}});
  for(const peer of Object.values(h.peers))Object.defineProperty(peer,'title',{get(){throw Error('Name read');}});
  assert.equal(h.read('-2003').type,'channel');assert.equal(h.read('-999').state,'absent');h.peers['-2003'].id=2002;assert.equal(h.read('-2003').state,'conflict');
  h.peers['-2003'].id=2003;Object.defineProperty(h.peers['-2003'].pFlags,'broadcast',{get(){throw Error('Unknown accessor');}});assert.equal(h.read('-2003').type,'unknown');
});

test('TGZ只加载共享接口一次，无独立fetch/import/RPC；就绪通知后读取当前metadata',async()=>{
  const h=fixture('telegram-z');h.global.chats.byId['1001']={id:'1001',type:'chatTypePrivate'};
  assert.equal(h.read().state,'unavailable');await tick();assert.deepEqual(h.read(),{state:'matched',id:'1001',type:'private'});h.read();
  assert.deepEqual(h.loads,['shared-load']);assert.deepEqual(h.events,['flyme:telegram-context-ready']);
});

test('TGZ消费语义接口，不访问混淆别名，语音缺能力不影响对象和来信',async()=>{
  const h=arrivalsFixture('telegram-z');
  for(const key of ['Xp','Po','qp','wf'])Object.defineProperty(h.api,key,{get(){throw Error('Old deployment alias must not be read');}});
  h.global.chats.byId['1002']={id:'1002',type:'chatTypePrivate'};
  assert.equal(h.read().reason,'native-module-loading');assert.equal(h.arrivals().reason,'module-loading');await tick();
  assert.deepEqual(h.read(),{state:'matched',id:'1001',type:'private'});assert.equal(h.arrivals().state,'ready');
  h.emit(101);assert.equal(h.arrivals().sequence,1);assert.equal(h.handlers.size,1);
  h.arrivals(false);h.arrivals();assert.equal(h.handlers.size,1);h.emit(102);assert.equal(h.arrivals().sequence,2);
  assert.deepEqual(h.loads,['shared-load']);assert.deepEqual(h.events.filter(value=>value==='flyme:telegram-context-ready'),['flyme:telegram-context-ready']);
});

test('TGZ共享接口对象与原生消息metadata同源，附言/历史正文不由getter读取',async()=>{
  const h=fixture('telegram-z');h.read();await tick();
  const peer='-2003',message={id:41,chatId:peer,date:1001,isOutgoing:true};
  for(const key of ['content','text','caption'])Object.defineProperty(message,key,{get(){throw Error('Body must not be read by native metadata reader');}});
  h.global.chats.byId[peer]={id:peer,type:'chatTypeChannel'};h.global.chats.lastMessageIds={all:{[peer]:41}};
  h.global.messages={byChatId:{[peer]:{byId:{41:message}}}};h.listTo({chatId:peer,type:'thread'});
  const declared=h.document.querySelectorAll;
  h.document.querySelectorAll=selector=>selector==='.MessageList [data-message-id]'?[{isConnected:true,getClientRects:()=>[{}],closest:()=>null,getAttribute:name=>name==='data-message-id'?'41':null}]:declared(selector);
  assert.deepEqual(h.read(),{state:'matched',id:peer,type:'channel'});
  assert.deepEqual(plain(h.window[SLOT].messages('telegram-z',peer,true)),{state:'ready',messages:[{messageId:'41',self:true,timestamp:1001}],frontier:41});
  assert.equal(h.window[SLOT].messages('telegram-z','1001').state,'unavailable');assert.equal(h.loads.length,1);
});

test('TGZ时钟或事件能力失效只暂停来信提醒，对象及消息metadata继续可用',async()=>{
  for(const missing of ['clock','addActionHandler']){
    const h=arrivalsFixture('telegram-z');h.api.capabilities.arrivals=false;delete h.api[missing];
    h.global.messages={byChatId:{'1001':{byId:{41:{id:41,chatId:'1001',date:1001,isOutgoing:true}}}}};
    h.global.chats.lastMessageIds={all:{'1001':41}};
    h.document.querySelectorAll=selector=>selector==='.MessageList [data-message-id]'?[{isConnected:true,getClientRects:()=>[{}],closest:()=>null,getAttribute:name=>name==='data-message-id'?'41':null}]:[];
    h.read();await tick();
    assert.equal(h.read('1001').state,'matched');assert.equal(h.read('1002').state,'conflict');
    assert.deepEqual(plain(h.window[SLOT].messages('telegram-z','1001',true)),{state:'ready',messages:[{messageId:'41',self:true,timestamp:1001}],frontier:41});
    assert.equal(h.arrivals().reason,'event-contract-unavailable');assert.equal(h.handlers.size,0);
    for(let n=0;n<3;n++)h.arrivals();assert.deepEqual(h.loads,['shared-load']);
  }
});

test('TGZ当前列表能力失效不冒认会话，但同账号来信观察仍可用',async()=>{
  const h=arrivalsFixture('telegram-z');h.api.capabilities.context=false;delete h.api.getCurrentList;
  h.global.chats.byId['1002']={id:'1002',type:'chatTypePrivate'};
  h.arrivals();await tick();assert.equal(h.read().reason,'native-contract-unavailable');
  assert.equal(h.window[SLOT].messages('telegram-z','1002',true).state,'unavailable');
  assert.equal(h.arrivals().state,'ready');h.emit(101);assert.equal(h.arrivals().sequence,1);
  h.global.currentUserId='1002';h.emit(102);assert.equal(h.arrivals().sequence,1,'old owner event is not accepted');
});

test('TGZ禁用的能力即使残留函数也不会调用，更新文档可恢复',async()=>{
  const h=arrivalsFixture('telegram-z');h.api.capabilities.context=false;h.api.capabilities.arrivals=false;
  for(const name of ['getCurrentList','addActionHandler','clock'])h.api[name]=()=>{throw Error('Unavailable capability called');};
  h.read();await tick();assert.equal(h.read().reason,'native-contract-unavailable');assert.equal(h.arrivals().reason,'event-contract-unavailable');
  assert.equal(h.handlers.size,0);h.listeners.get('pagehide')();
  const refreshed=arrivalsFixture('telegram-z');refreshed.global.chats.byId['1002']={id:'1002',type:'chatTypePrivate'};
  refreshed.read();await tick();assert.equal(refreshed.read().state,'matched');assert.equal(refreshed.arrivals().state,'ready');
  refreshed.emit(101);assert.equal(refreshed.arrivals().sequence,1);assert.equal(h.read().reason,'page-disposed');
});

test('TGZ共享解析拒绝时保留具体原因，不猜别名或重复启动',async()=>{
  for(const code of ['native-module-not-declared','native-module-load-failed','native-contract-unavailable']){
    const h=fixture('telegram-z',{loadError:code});assert.equal(h.read().reason,'native-module-loading');await tick();
    for(let n=0;n<3;n++)assert.equal(h.read().reason,code);assert.equal(h.loads.length,code==='native-module-not-declared'?2:1);
  }
  const invalid=fixture('telegram-z');delete invalid.api.getCurrentList;invalid.read();await tick();assert.equal(invalid.read().reason,'native-contract-unavailable');
  const events=arrivalsFixture('telegram-z');delete events.api.addActionHandler;
  events.arrivals();await tick();assert.equal(events.arrivals().reason,'event-contract-unavailable');assert.equal(events.handlers.size,0);
});

test('TGZ冷启动声明晚到可恢复，未声明不触发ready自循环或重复并发请求',async()=>{
  const h=arrivalsFixture('telegram-z',{loadError:'native-module-not-declared'});h.time(1000,0);
  assert.equal(h.arrivals().reason,'module-loading');await tick();assert.deepEqual(h.events,[]);
  assert.equal(h.arrivals().reason,'native-initializing');assert.equal(h.arrivals().reason,'native-initializing');assert.equal(h.loads.length,2);await tick();
  h.time(20000,0);assert.equal(h.arrivals().reason,'module-not-declared');await tick();assert.deepEqual(h.events,[]);
  h.loadError('');h.arrivals();await tick();assert.equal(h.arrivals().state,'ready');assert.equal(h.read().type,'private');
  assert.deepEqual(h.events,['flyme:telegram-context-ready']);assert.equal(h.handlers.size,1);
});

test('TGZ共享接口加载失败同文档不重试，显式新文档能恢复，pagehide后观察器失效',async()=>{
  const failed=fixture('telegram-z',{loadError:'native-module-load-failed'});failed.read();await tick();
  for(let n=0;n<5;n++)assert.equal(failed.read().reason,'native-module-load-failed');assert.equal(failed.loads.length,1);
  const refreshed=arrivalsFixture('telegram-z');refreshed.global.chats.byId['1002']={id:'1002',type:'chatTypePrivate'};
  refreshed.arrivals();await tick();assert.equal(refreshed.arrivals().state,'ready');refreshed.listeners.get('pagehide')();refreshed.emit(101);
  assert.equal(refreshed.arrivals().sequence,0);assert.equal(refreshed.read().reason,'page-disposed');assert.equal(refreshed.loads.length,1);
});

test('TGZ原生chat.type覆盖三类含只读频道，最新global/list不依赖voice或输入框',async()=>{
  const h=fixture('telegram-z');h.read();await tick();for(const [id,type,expected]of [['1001','chatTypePrivate','private'],['-2001','chatTypeBasicGroup','group'],['-2002','chatTypeSuperGroup','group'],['-2003','chatTypeChannel','channel'],['-3000','chatTypeCommunity','unknown']]){h.global.chats.byId[id]={id,type};h.listTo({chatId:id,type:'thread'});assert.deepEqual(h.read(),{state:'matched',id,type:expected,...(expected==='unknown'?{reason:'native-type-unknown'}:{})});}
  const other={auth:{state:'authorizationStateReady'},chats:{byId:{'1002':{id:'1002',type:'chatTypePrivate'}}}};h.globalTo(other);h.listTo({chatId:'1002',type:'thread'});assert.equal(h.read('1002').type,'private');assert.equal(h.read('1001').state,'conflict');
});

test('TGZ新私聊仅user已载入也可识别，缺类型不猜私聊，登出和错误native ID失效',async()=>{
  const h=fixture('telegram-z');h.read();await tick();assert.equal(h.read('1001').type,'private');
  h.listTo({chatId:'-999',type:'thread'});assert.deepEqual(h.read(),{state:'matched',id:'-999',type:'unknown',reason:'native-type-unknown'});
  h.global.chats.byId['-999']={id:'-998',type:'chatTypeChannel'};assert.equal(h.read().state,'conflict');
  h.global.auth.state='authorizationStateWaitPassword';assert.equal(h.read().state,'unavailable');
});

test('TGZ不读取全局正文/联系人/凭据，也不把原型属性名称当作原生type',async()=>{
  const h=fixture('telegram-z');for(const key of ['messages','contacts','authKey','sessionData'])Object.defineProperty(h.global,key,{get(){throw Error('Forbidden global read');}});
  h.read();await tick();h.global.chats.byId['1001']={id:'1001',type:'constructor'};assert.equal(h.read().type,'unknown');
});

test('来源/构建未声明不import，pagehide废弃旧reader及迟到模块，不暴露Node或发送能力',async()=>{
  const h=fixture('telegram-z');delete h.window[Symbol.for('flyme.telegram.native.v1')];assert.equal(h.read().reason,'native-module-not-declared');await tick();assert.deepEqual(h.loads,[]);
  h.location.origin='https://untrusted.invalid';assert.equal(h.read().reason,'unsupported-origin');
  const next=fixture('telegram-z');next.read();next.listeners.get('pagehide')();await tick();assert.equal(next.read().reason,'page-disposed');assert.deepEqual(next.events,[]);assert.deepEqual(Object.keys(next.window[SLOT]),['read','messages','unread','arrivals']);
});

test('TG模块加载中、加载失败与getter版本不匹配均有固定诊断原因，不吞错或重复import',async()=>{
  const pending=fixture('telegram-z');assert.equal(pending.read().reason,'native-module-loading');assert.equal(pending.read().reason,'native-module-loading');assert.equal(pending.loads.length,1);await tick();assert.equal(pending.read().type,'private');
  const failed=fixture('telegram-z',{loadError:'native-module-load-failed'});failed.read();await tick();assert.deepEqual(failed.read(),{state:'unavailable',id:'',type:'unknown',reason:'native-module-load-failed'});assert.equal(failed.loads.length,1);assert.deepEqual(failed.events,['flyme:telegram-context-ready']);
  const contract=fixture('telegram-z');delete contract.api.getCurrentList;contract.read();await tick();assert.equal(contract.read().reason,'native-contract-unavailable');assert.equal(contract.loads.length,1);
  const getters=fixture('telegram-z');getters.api.getGlobal=()=>{throw Error('native getter rejected');};getters.read();await tick();assert.equal(getters.read().reason,'native-metadata-unavailable');
});

test('原生peer缺失、冲突、未知类型与登出分开提示，成功契约不增加字段',async()=>{
  const k=fixture();assert.equal(k.read().reason,'no-current-peer');assert.equal(k.read('-999').reason,'native-peer-loading');k.window.apiManagerProxy={};assert.equal(k.read('1001').reason,'native-peers-unavailable');
  const z=fixture('telegram-z');z.read();await tick();assert.equal(z.read('1002').reason,'native-peer-conflict');assert.deepEqual(z.read('1001'),{state:'matched',id:'1001',type:'private'});z.listTo({});assert.equal(z.read().reason,'no-current-peer');z.global.auth.state='authorizationStateWaitCode';assert.equal(z.read().reason,'login-required');
});

function messageFixture(peer,values={}){
  const h=fixture(),calls=[],proxy=h.window.apiManagerProxy;
  const history={type:'history',key:'history_'+peer};let maximum=Math.max(0,...Object.values(values).flatMap(value=>Object.values(value)).filter(message=>Number(message.peerId)===Number(peer)).map(message=>Number(message.mid)));
  const chat={peerId:Number(peer),getHistoryStorage(){assert.equal(this,chat);return history;},getHistoryMaxId(){assert.equal(this,chat);return maximum||undefined;}};
  h.window.appImManager=Object.assign(Object.create({get chat(){return this.chats[this.chats.length-1];}}),{chats:[chat]});
  proxy.mirrors.messages=values;
  // Current WebK cache contract: ordinary integer IDs are shared across peers;
  // channel IDs retain their peer history. This fixture performs no RPC.
  proxy.getMessageFromStorage=function(key,mid){
    if(key.endsWith('history')&&Number.isInteger(mid)&&mid<4294967296)key='0_history';
    return this.mirrors.messages[key]?.[mid];
  };
  proxy.getMessageByPeer=function(peerId,mid){
    calls.push({peerId,mid});
    return this.getMessageFromStorage(peerId+'_history',mid)||this.getMessageFromStorage(peerId+'_logs',mid);
  };
  let mids=[];
  h.document.querySelectorAll=selector=>{
    assert.equal(selector,'.bubbles .bubble[data-mid]');
    return mids.map(mid=>({isConnected:true,getClientRects:()=>[{}],closest:selector=>selector.startsWith('[hidden]')?null:{getAttribute:name=>name==='data-peer-id'?peer:null},getAttribute:name=>name==='data-mid'?String(mid):null}));
  };
  return {...h,proxy,calls,chat,history,maxId:value=>{maximum=value;},rows:value=>{mids=value;},messages:(frontier=false)=>plain(h.window[SLOT].messages('telegram-k',peer,frontier))};
}
function publicMessage(mid,peerId,self=false){
  const message={mid,peerId,date:1762800000,pFlags:self?{out:true}:{}};
  for(const key of ['message','media','entities'])Object.defineProperty(message,key,{get(){throw Error('Message body must not be read');}});
  return message;
}
test('TGK私聊和基本群从native getter读取0_history，逐条保留peer和mid归属，不读正文',()=>{
  for(const peer of ['1002','-2001']){
    const h=messageFixture(peer,{'0_history':{41:publicMessage(41,Number(peer))}});h.rows([41]);
    assert.deepEqual(h.messages().messages,[{messageId:'41',self:false,timestamp:1762800000}]);
    assert.deepEqual(h.calls,[{peerId:Number(peer),mid:41}]);
  }
});
test('TGK语音初始frontier复用真实prototype chat getter和固定native最大ID，不遍历0_history',()=>{
  for(const peer of ['1002','-2001']){
    const h=messageFixture(peer,{'0_history':{41:publicMessage(41,Number(peer)),99:publicMessage(99,999),42:publicMessage(42,Number(peer))}});h.rows([41]);
    assert.equal(h.messages(true).frontier,42);
    const before=h.calls.length;assert.equal(h.messages().frontier,null);assert.equal(h.calls.length-before,1);
  }
});
test('TGK十万无关cache不能被frontier访问；非history/key错误/外peer/mid不匹配/未就绪均保持unknown并可恢复',()=>{
  const h=messageFixture('1002',{'0_history':{41:publicMessage(41,1002)}});h.rows([41]);
  const values=h.proxy.mirrors.messages,shared=values['0_history'];for(let mid=1000000;mid<1100000;mid++)shared[mid]={mid,peerId:999,date:1762800000,pFlags:{}};
  values['0_history']=new Proxy(shared,{ownKeys(){throw Error('No shared cache enumeration');}});
  assert.equal(h.messages(true).frontier,41);assert.equal(h.calls.length,2);
  for(const patch of [()=>{h.history.type='search';},()=>{h.history.type='history';h.history.key='history_1001';},()=>{h.history.key='history_1002';h.maxId(99);},()=>{h.maxId(undefined);},()=>{h.maxId(0);}]){patch();const snapshot=h.messages(true);assert.equal(snapshot.state,'ready');assert.equal(snapshot.frontier,null);assert.equal(snapshot.messages[0].messageId,'41');}
  h.maxId(41);assert.equal(h.messages(true).frontier,41);h.proxy.mirrors.messages={'0_history':{41:publicMessage(41,1001)}};assert.equal(h.messages(true).frontier,null);
});
test('TGK频道仍用独立history，原生getter的this、整数签名和己方方向保持正确',()=>{
  const mid=4294967313,peer='-2002',h=messageFixture(peer,{[peer+'_history']:{[mid]:publicMessage(mid,Number(peer),true)}});h.rows([mid]);
  Object.defineProperty(h.proxy.mirrors.messages,'0_history',{get(){throw Error('Channel baseline must not inspect shared private history');}});
  assert.deepEqual(h.messages(true),{state:'ready',messages:[{messageId:String(mid),self:true,timestamp:1762800000}],frontier:mid});
  assert.ok(h.calls.every(value=>value.peerId===-2002&&value.mid===mid));
});
test('TGK缺失消息、其他peer的共享cache和错误native ID不作为当前消息metadata',()=>{
  const h=messageFixture('1002',{'0_history':{41:publicMessage(41,999),42:publicMessage(43,1002)}});h.rows([41,42,44,'45.5']);
  assert.deepEqual(h.messages(),{state:'ready',messages:[],frontier:null});
  assert.deepEqual(h.calls.map(value=>value.mid),[41,42,44]);
  h.window.appImManager.chat.peerId=1001;assert.equal(h.messages().state,'unavailable');
});
test('TGK缺少纯缓存getter或getter异常明确不可用，不调用RPC补取',()=>{
  const h=messageFixture('1002');h.rows([41]);h.proxy.invoke=()=>{throw Error('RPC forbidden');};
  delete h.proxy.getMessageByPeer;assert.equal(h.messages().state,'unavailable');
  h.proxy.getMessageByPeer=()=>{throw Error('Native cache unavailable');};assert.equal(h.messages().state,'unavailable');
});

function arrivalsFixture(platform='telegram-k',options={}){
  const h=fixture(platform,options),handlers=new Set(),bindings=new Map(),calls=[],cache={};let initial=false,syncing=false,serverTime=1000,timeOffset=0,muted=false,muteRead=null;
  h.window.rootScope={myId:1001,addEventListener:(name,fn)=>{if(!bindings.has(name))bindings.set(name,new Set());bindings.get(name).add(fn);},removeEventListener:(name,fn)=>bindings.get(name)?.delete(fn)};
  h.window.apiManagerProxy.getTabState=()=>({accountNumber:1});h.window.apiManagerProxy.getMessageByPeer=(_peer,mid)=>cache[mid];
  h.window.apiManagerProxy.invoke=(type,payload,ack)=>{
    assert.equal(type,'manager');assert.equal(ack,false);assert.equal(payload.accountNumber,1);calls.push([payload.name,payload.method]);
    if(payload.name==='rootScope'&&payload.method==='getMyId')return Promise.resolve(h.window.rootScope.myId);
    if(payload.name==='apiUpdatesManager'&&payload.method==='isInitialSync')return Promise.resolve(initial);
    if(payload.name==='apiUpdatesManager'&&payload.method==='shouldWaitForSync')return Promise.resolve(syncing);
    if(payload.name==='timeManager'&&payload.method==='getServerTime')return Promise.resolve(serverTime);
    if(payload.name==='timeManager'&&payload.method==='getServerTimeOffset')return Promise.resolve(timeOffset);
    if(payload.name==='appNotificationsManager'&&payload.method==='isPeerLocalMuted')return muteRead?muteRead():Promise.resolve(muted);
    throw Error('Any other manager/RPC is forbidden');
  };
  Object.assign(h.global,{isInited:true,currentUserId:'1001',connectionState:'connectionStateReady',settings:{notifyDefaults:{users:{hasSound:true},groups:{hasSound:true},channels:{hasSound:true}}}});h.global.chats.listIds={active:[]};h.global.chats.notifyExceptionById={};
  h.api.addActionHandler=(name,listener)=>{assert.equal(name,'apiUpdate');handlers.add(listener);};h.api.clock=()=>serverTime;
  const arrivals=(enabled=true)=>plain(h.window[SLOT].arrivals(platform,enabled));
  const emit=(mid=101,patch={})=>{
    const message=platform==='telegram-k'?{_:'message',mid,peerId:1002,date:serverTime-timeOffset+1,pFlags:{unread:true},...patch}:{id:mid,chatId:'1002',date:serverTime+1,content:{},...patch};
    for(const key of ['body','text','caption'])Object.defineProperty(message,key,{get(){throw Error('Arrival must not read message body');}});
    if(platform==='telegram-k'){cache[mid]=message;for(const callback of bindings.get('history_multiappend')||[])callback(message);}
    else for(const callback of handlers)callback(h.global,{}, {'@type':'updateMessage',isFromNew:true,isFull:true,id:message.id,chatId:message.chatId,message});
    return message;
  };
  const raw=update=>{for(const callback of handlers)callback(h.global,{},update);};
  return {...h,arrivals,emit,raw,bindings,handlers,calls,cache,initial:value=>{initial=value;},syncing:value=>{syncing=value;},clock:value=>{serverTime=value;},offset:value=>{timeOffset=value;},muted:value=>{muted=value;},muteRead:value=>{muteRead=value;}};
}
test('TGK未打开聊天的native新到达，初始同步/旧历史/己方/service/静音排除，重复不会重响',async()=>{
  const h=arrivalsFixture();h.initial(true);assert.equal(h.arrivals().state,'waiting');h.emit(101);await tick();assert.equal(h.arrivals().sequence,0);
  h.initial(false);await tick();h.arrivals();await tick();assert.equal(h.arrivals().state,'ready');assert.equal(h.window.appImManager,undefined);h.emit(101);await tick();assert.equal(h.arrivals().sequence,0,'pre-ready receipt cannot replay after readiness');
  h.emit(102,{date:999});h.emit(103,{pFlags:{out:true,unread:true}});h.emit(104,{_:'messageService'});await tick();assert.equal(h.arrivals().sequence,0);
  h.emit(105,{date:1000});h.emit(105,{date:1000});await tick();assert.equal(h.arrivals().sequence,1);assert.equal(h.arrivals().audibleSequence,1);
  h.muted(true);h.emit(106);await tick();h.muted(false);h.emit(106);await tick();assert.equal(h.arrivals().sequence,1,'muted receipt also deduplicates');
  h.emit(107,{pFlags:{unread:true,silent:true}});await tick();assert.equal(h.arrivals().sequence,2);assert.equal(h.arrivals().audibleSequence,1);
  assert.ok(h.calls.every(([name,method])=>['getMyId','isInitialSync','shouldWaitForSync','getServerTime','getServerTimeOffset','isPeerLocalMuted'].includes(method)));assert.equal(h.calls.filter(([,method])=>method==='getServerTime').length>=2,true);
});

test('TGK正负native时钟偏移与已校正message.date同基准，新消息不漏、旧历史不冒新到达',async()=>{
  for(const offset of [120,-120]){
    const h=arrivalsFixture();h.clock(1000+offset);h.offset(offset);h.arrivals();await tick();assert.equal(h.arrivals().state,'ready');
    h.emit(101,{date:999});h.emit(102,{date:1000});h.emit(103);await tick();assert.equal(h.arrivals().sequence,2);
    for(const callback of h.bindings.get('state_synchronizing'))callback();h.clock(1100+offset);h.arrivals();await tick();assert.equal(h.arrivals().state,'ready');
    h.emit(104,{date:1001});h.emit(105,{date:1100});await tick();assert.equal(h.arrivals().sequence,3,'reconnect boundary remains on normalized date clock');
  }
});

test('TGK无效offset/worker失败明确不可用，旧账号迟到clock结果不能更改新账号边界',async()=>{
  for(const offset of [undefined,null,'0',NaN,Infinity,0.5,Number.MAX_SAFE_INTEGER]){
    const h=arrivalsFixture();h.offset(offset);h.arrivals();await tick();assert.equal(h.arrivals().reason,'native-metadata-unavailable');assert.equal(h.arrivals().sequence,0);
  }
  const h=arrivalsFixture(),invoke=h.window.apiManagerProxy.invoke;let finishOldOffset;
  h.window.apiManagerProxy.invoke=(type,payload,ack)=>payload.name==='timeManager'&&payload.method==='getServerTimeOffset'?
    h.window.rootScope.myId===1001?new Promise(resolve=>{finishOldOffset=resolve;}):Promise.resolve(-60):invoke(type,payload,ack);
  h.arrivals();h.window.rootScope.myId=1002;h.peers['1002'].pFlags.self=true;h.clock(940);h.arrivals();await tick();assert.equal(h.arrivals().state,'ready');
  finishOldOffset(600);await tick();h.emit(101,{date:999});h.emit(102,{date:1001});await tick();assert.equal(h.arrivals().sequence,1);
  const failed=arrivalsFixture(),saved=failed.window.apiManagerProxy.invoke;failed.window.apiManagerProxy.invoke=(type,payload,ack)=>payload.method==='getServerTimeOffset'?Promise.reject(Error('Public offset getter failed')):saved(type,payload,ack);
  failed.arrivals();await tick();assert.equal(failed.arrivals().reason,'native-metadata-unavailable');
});

test('TGK现站固定全局与prototype事件/缓存方法可接入，不要求own方法或编辑器',async()=>{
  const h=arrivalsFixture(),proxy=h.window.apiManagerProxy,root=h.window.rootScope;
  const proxyPrototype={};for(const key of ['invoke','getTabState','getMessageByPeer']){proxyPrototype[key]=proxy[key];delete proxy[key];}Object.setPrototypeOf(proxy,proxyPrototype);
  const rootPrototype={};for(const key of ['addEventListener','removeEventListener']){rootPrototype[key]=root[key];delete root[key];}Object.setPrototypeOf(root,rootPrototype);
  assert.equal(Object.hasOwn(root,'addEventListener'),false);assert.equal(Object.hasOwn(proxy,'invoke'),false);
  h.arrivals();await tick();assert.equal(h.arrivals().state,'ready');h.emit(101);await tick();assert.equal(h.arrivals().sequence,1);
  assert.equal(h.window.appImManager,undefined);h.arrivals(false);assert.ok([...h.bindings.values()].every(set=>set.size===0));
});
test('TGK同步起点立即关门、旧异步静音结果不能过新epoch；重连回放/账号切换不冒新到达',async()=>{
  const h=arrivalsFixture();h.arrivals();await tick();h.arrivals();let finish;h.muteRead(()=>new Promise(resolve=>{finish=resolve;}));h.emit(101);
  h.syncing(true);for(const callback of h.bindings.get('state_synchronizing'))callback();finish(false);await tick();assert.equal(h.arrivals().sequence,0);
  h.clock(1100);h.syncing(false);await tick();h.arrivals();await tick();h.muteRead(null);h.emit(102,{date:1001});await tick();assert.equal(h.arrivals().sequence,0);
  h.emit(103);await tick();assert.equal(h.arrivals().sequence,1);
  h.window.rootScope.myId=1002;h.peers['1002'].pFlags.self=true;h.arrivals();h.emit(103,{date:1100});await tick();h.emit(103,{date:1100});await tick();assert.equal(h.arrivals().sequence,1,'ready-before-seen same-second replay remains baseline');
  h.listeners.get('pagehide')();h.emit(104);await tick();assert.equal(h.arrivals().state,'unavailable');assert.ok([...h.bindings.values()].every(set=>set.size===0));
});
test('TGZ只旁听真实server新update，历史加载/本地newMessage/编辑/己方/首次回放不发通知',async()=>{
  const h=arrivalsFixture('telegram-z');h.global.chats.byId['1002']={id:'1002',type:'chatTypePrivate'};h.arrivals();await tick();assert.equal(h.arrivals().state,'ready');assert.equal(h.handlers.size,1);
  h.emit(100,{date:999});h.emit(101,{isOutgoing:true});h.raw({'@type':'newMessage',id:102,chatId:'1002',message:{id:102,chatId:'1002',date:1001}});h.raw({'@type':'updateMessage',isFromNew:false,isFull:true,id:103,chatId:'1002',message:{id:103,chatId:'1002',date:1001}});assert.equal(h.arrivals().sequence,0);
  h.emit(104,{date:1000});h.emit(104,{date:1000});assert.equal(h.arrivals().sequence,1);assert.equal(h.arrivals().audibleSequence,1);assert.equal(h.loads.length,1);
  h.global.connectionState='connectionStateConnecting';h.raw({'@type':'updateConnectionState',connectionState:'connectionStateConnecting'});h.emit(105);assert.equal(h.arrivals().sequence,1);
  h.clock(1100);h.global.connectionState='connectionStateReady';h.raw({'@type':'updateConnectionState',connectionState:'connectionStateReady'});h.emit(106,{date:1001});h.emit(107);assert.equal(h.arrivals().sequence,2);
});
test('TGZ遵守类型默认、community和聊天静音覆盖；hasSound关闭仍计通知但不响，未知chat等metadata再处理',async()=>{
  const h=arrivalsFixture('telegram-z');h.arrivals();await tick();h.arrivals();
  h.emit(101);assert.equal(h.arrivals().sequence,0);h.global.chats.byId['1002']={id:'1002',type:'chatTypePrivate'};assert.equal(h.arrivals().sequence,1);
  h.global.settings.notifyDefaults.users.mutedUntil=2000;h.emit(102);assert.equal(h.arrivals().sequence,1);
  h.global.chats.notifyExceptionById['1002']={mutedUntil:0,hasSound:false};h.emit(103);assert.equal(h.arrivals().sequence,2);assert.equal(h.arrivals().audibleSequence,1);
  h.global.chats.byId['1002'].linkedCommunityId='-2002';h.global.chats.notifyExceptionById['-2002']={mutedUntil:2000};h.global.chats.notifyExceptionById['1002']={mutedUntil:undefined};h.emit(104);assert.equal(h.arrivals().sequence,2);
  h.global.chats.notifyExceptionById['1002']={mutedUntil:0,hasSound:true};h.emit(105);assert.equal(h.arrivals().sequence,3);assert.equal(h.arrivals().audibleSequence,2);
  h.arrivals(false);h.emit(106);assert.equal(h.arrivals(false).sequence,3);h.arrivals();assert.equal(h.handlers.size,1,'reenabling must not add a second api observer');
});
test('TGZ原生ready前已见ID作为基线，同秒真正新ID仍提醒；关闭后connectionReady不能复活观察器',async()=>{
  const h=arrivalsFixture('telegram-z');h.global.chats.byId['1002']={id:'1002',type:'chatTypePrivate'};h.global.connectionState='connectionStateConnecting';h.arrivals();await tick();assert.equal(h.arrivals().state,'waiting');h.emit(101,{date:1000});
  h.global.connectionState='connectionStateReady';h.arrivals();h.emit(101,{date:1000});h.emit(102,{date:1000});assert.equal(h.arrivals().sequence,1);
  h.arrivals(false);h.raw({'@type':'updateConnectionState',connectionState:'connectionStateReady'});h.emit(103);assert.equal(h.arrivals(false).sequence,1);
});
test('TGK只读worker待处理有界，超载明确不可用，不继续为每个事件扩RPC',async()=>{
  const h=arrivalsFixture();h.arrivals();await tick();h.arrivals();h.muteRead(()=>new Promise(()=>{}));
  for(let mid=1;mid<=1002;mid++)h.emit(mid);
  assert.equal(h.arrivals().state,'unavailable');assert.equal(h.arrivals().reason,'pending-capacity-reached');assert.equal(h.calls.filter(([,method])=>method==='isPeerLocalMuted').length,1000);
});
test('TG到达只传固定计数/状态，不泄漏peer或正文；缺合同明确不可用',async()=>{
  const h=arrivalsFixture();h.arrivals();await tick();h.arrivals();h.emit(101);await tick();assert.deepEqual(Object.keys(h.arrivals()).sort(),['audibleSequence','reason','sequence','state']);
  delete h.window.apiManagerProxy.getTabState;assert.equal(h.arrivals().state,'unavailable');assert.equal(h.arrivals().reason,'event-contract-unavailable');
  const z=arrivalsFixture('telegram-z');z.arrivals();await tick();delete z.api.addActionHandler;assert.equal(z.arrivals().reason,'event-contract-unavailable');
});

test('TGK载入后异步原生初始化有15秒宽限，ready即接入；超时明确故障且后续就绪能恢复',async()=>{
  const h=arrivalsFixture(),proxy=h.window.apiManagerProxy;delete h.window.apiManagerProxy;h.document.readyState='loading';h.time(40000,0);
  assert.deepEqual(h.arrivals(),{state:'waiting',reason:'native-initializing',sequence:0,audibleSequence:0});
  h.document.readyState='complete';h.time(40000,40000);assert.equal(h.arrivals().state,'waiting');h.time(54999);assert.equal(h.arrivals().state,'waiting');
  h.window.apiManagerProxy=proxy;h.arrivals();await tick();assert.equal(h.arrivals().state,'ready','valid native source need not wait for grace deadline');
  delete h.window.apiManagerProxy;assert.equal(h.arrivals().reason,'event-contract-unavailable','previously established interface loss is not startup');
  h.window.apiManagerProxy=proxy;h.arrivals();await tick();assert.equal(h.arrivals().state,'ready');assert.ok([...h.bindings.values()].every(set=>set.size===1),'recovery must not add duplicate callbacks');
  const late=arrivalsFixture(),saved=late.window.apiManagerProxy;delete late.window.apiManagerProxy;late.time(15999,1000);assert.equal(late.arrivals().state,'waiting');late.time(16000);assert.equal(late.arrivals().reason,'event-contract-unavailable');late.window.apiManagerProxy=saved;late.arrivals();await tick();assert.equal(late.arrivals().state,'ready');
});

test('TGZ区分启动等待、固定构建未声明、模块加载失败与导出不匹配，不用无效同URL重试',async()=>{
  const loading=arrivalsFixture('telegram-z');delete loading.window[Symbol.for('flyme.telegram.native.v1')];loading.document.readyState='loading';loading.time(40000,0);assert.equal(loading.arrivals().reason,'native-initializing');
  loading.document.readyState='complete';loading.time(54999,40000);assert.equal(loading.arrivals().state,'waiting');loading.time(55000);assert.equal(loading.arrivals().reason,'module-not-declared');assert.equal(loading.loads.length,0);
  loading.window[Symbol.for('flyme.telegram.native.v1')]=loading.service;assert.deepEqual(loading.arrivals(),{state:'waiting',reason:'module-loading',sequence:0,audibleSequence:0});await tick();assert.equal(loading.arrivals().state,'ready');assert.equal(loading.loads.length,1);
  const failed=fixture('telegram-z',{loadError:'native-module-load-failed'}),snap=()=>plain(failed.window[SLOT].arrivals('telegram-z'));assert.equal(snap().reason,'module-loading');await tick();assert.equal(snap().reason,'module-load-failed');for(let n=0;n<5;n++)snap();assert.equal(failed.loads.length,1,'Chromium caches failed loads; require explicit new document recovery');
  const mismatch=arrivalsFixture('telegram-z');delete mismatch.api.getGlobal;mismatch.arrivals();await tick();assert.equal(mismatch.arrivals().reason,'context-contract-unavailable');assert.equal(mismatch.loads.length,1);
  const eventMismatch=arrivalsFixture('telegram-z');delete eventMismatch.api.addActionHandler;eventMismatch.arrivals();await tick();assert.equal(eventMismatch.arrivals().reason,'event-contract-unavailable');
  const refreshed=arrivalsFixture('telegram-z');refreshed.arrivals();await tick();assert.equal(refreshed.arrivals().state,'ready');assert.equal(refreshed.loads.length,1);
});

test('TG首次getter/worker metadata未就绪也受启动宽限，曾ready后故障不伪装为重新初始化',async()=>{
  const k=arrivalsFixture(),invoke=k.window.apiManagerProxy.invoke;k.time(40000,40000);k.window.apiManagerProxy.invoke=()=>Promise.reject(Error('Public worker not ready'));k.arrivals();await tick();assert.equal(k.arrivals().reason,'native-initializing');await tick();k.time(55000);k.arrivals();await tick();assert.equal(k.arrivals().reason,'native-metadata-unavailable');await tick();k.window.apiManagerProxy.invoke=invoke;k.arrivals();await tick();assert.equal(k.arrivals().state,'ready');
  const z=arrivalsFixture('telegram-z');let getterReady=false;z.time(40000,40000);z.api.getGlobal=()=>{if(!getterReady)throw Error('Public getter not ready');return z.global;};z.arrivals();await tick();assert.equal(z.arrivals().reason,'native-initializing');getterReady=true;assert.equal(z.arrivals().state,'ready');getterReady=false;assert.equal(z.arrivals().reason,'native-metadata-unavailable');
});

// Minimal authored folder DOM. Text outside the native numeric badge throws,
// so these checks cannot accidentally read chat previews or folder names.
function folderNode({tag='DIV',classes='',text='',attrs={},children=[]}={}){
  const node={tagName:tag,attrs,children:[],parentElement:null,isConnected:true,layoutHidden:false,
    classList:{contains:value=>classes.split(' ').includes(value)},
    closest(){for(let at=this;at;at=at.parentElement)if(Object.hasOwn(at.attrs,'hidden')||at.attrs['aria-hidden']==='true')return at;return null;},
    getClientRects(){for(let at=this;at;at=at.parentElement)if(at.layoutHidden)return [];return [{}];},
    querySelectorAll(selector){
      const direct=selector.startsWith(':scope > '),part=direct?selector.slice(9):selector;
      const matches=child=>part.startsWith('.')?child.classList.contains(part.slice(1)):part==='[data-file-hover-open]'?Object.hasOwn(child.attrs,'data-file-hover-open'):part==='i.icon-folder-tabs-chats'?child.tagName==='I'&&child.classList.contains('icon-folder-tabs-chats'):false;
      const values=[];function walk(parent){for(const child of parent.children){if(matches(child))values.push(child);if(!direct)walk(child);}}walk(this);return values;
    },querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
  };
  Object.defineProperty(node,'textContent',{get(){if(text===null)throw Error('Unrelated names or message text read');return text+this.children.map(child=>child.textContent).join('');},configurable:true});
  for(const child of children){node.children.push(child);child.parentElement=node;}return node;
}
function unreadFixture(platform='telegram-k',options={}){
  const h=fixture(platform,options),original=h.document.querySelectorAll,roots=new Map(),queries=[];
  h.document.querySelectorAll=selector=>{queries.push(selector);if(selector.startsWith('script')||selector.startsWith('link'))return original(selector);if(roots.has(selector))return roots.get(selector);if(['.folders-sidebar__folder-item[data-filter-id="0"]','#folders-tabs .menu-horizontal-div-item[data-filter-id="0"]','#FoldersSidebar .custom-scroll','#LeftColumn .ChatFolders .TabList'].includes(selector))return [];throw Error('Unexpected document query: '+selector);};
  h.global.chatFolders={orderedIds:[2,0,7]};h.global.chats.listIds={active:['1001']};
  for(const key of ['messages','contacts','authKey','sessionData'])Object.defineProperty(h.global,key,{get(){throw Error('Private global read');}});
  Object.defineProperty(h.global.chats,'byId',{get(){throw Error('Chat collection read');}});
  h.api.getCurrentList=()=>{throw Error('Unread must not require a selected chat');};
  const read=(which=platform)=>plain(h.window[SLOT].unread(which));
  return {...h,roots,queries,unread:read};
}
function kFolder(h,layout,count,options={}){
  const label=folderNode({classes:layout==='side'?'folders-sidebar__folder-item-name':'menu-horizontal-div-item-span',text:null});
  const badge=count===null?null:folderNode({classes:layout==='side'?'folders-sidebar__folder-item-badge badge':'badge',text:String(count)});
  const children=layout==='side'?[label,...(badge?[badge]:[])]:[label];
  if(layout!=='side'&&badge){label.children.push(badge);badge.parentElement=label;}
  const row=folderNode({classes:layout==='side'?'folders-sidebar__folder-item':'menu-horizontal-div-item',attrs:{'data-filter-id':'0'},children,text:null});
  h.roots.set(layout==='side'?'.folders-sidebar__folder-item[data-filter-id="0"]':'#folders-tabs .menu-horizontal-div-item[data-filter-id="0"]',[row]);
  if(options.hidden)row.attrs['aria-hidden']='true';return {row,label,badge};
}
function zFolders(h,layout,count){
  const rows=h.global.chatFolders.orderedIds.map((id,index)=>{
    const badge=id===0&&count===null?null:folderNode({tag:'SPAN',text:String(id===0?count:90+index)});
    if(layout==='side'){
      const icon=folderNode({tag:'I',classes:'icon icon-folder-tabs-chats'}),owner=folderNode({children:[icon,...(badge?[badge]:[])]});
      return folderNode({attrs:{'data-file-hover-open':'true'},children:[owner,folderNode({tag:'SPAN',text:null})],text:null});
    }
    return folderNode({attrs:{'data-file-hover-open':'true'},children:badge?[badge]:[],text:null});
  });
  const root=folderNode({children:rows});h.roots.set(layout==='side'?'#FoldersSidebar .custom-scroll':'#LeftColumn .ChatFolders .TabList',[root]);
  return {root,rows};
}

test('TGK两个布局都只读All原生聚合，不要求打开聊天；有数值、增长与原生归零',()=>{
  for(const layout of ['side','top']){
    const h=unreadFixture();kFolder(h,layout,1);assert.deepEqual(h.unread(),{state:'ready',count:1});
    kFolder(h,layout,17);assert.equal(h.unread().count,17);kFolder(h,layout,null);assert.deepEqual(h.unread(),{state:'ready',count:0});
    assert.deepEqual(h.loads,[]);assert.ok(h.queries.every(selector=>selector.includes('[data-filter-id="0"]')));
  }
});

test('TGZ现站All聚合复用新global alias，仍不读取当前聊天或遍历正文',async()=>{
  for(const layout of ['side','top']){
    const h=unreadFixture('telegram-z');h.unread();await tick();zFolders(h,layout,4);
    assert.deepEqual(h.unread(),{state:'ready',count:4});zFolders(h,layout,0);assert.deepEqual(h.unread(),{state:'ready',count:0});
    assert.deepEqual(h.loads,['shared-load']);
  }
});

test('TGK加载前/未知结构不可用；静音和筛选口径沿用原生All，不计算聊天行',()=>{
  const h=unreadFixture();assert.deepEqual(h.unread(),{state:'unavailable',reason:'models-unconfirmed'});
  const {row}=kFolder(h,'side',1);row.children.shift();assert.equal(h.unread().state,'unavailable');
  kFolder(h,'side',0);assert.deepEqual(h.unread(),{state:'ready',count:0},'Native All may exclude muted chats; do not sum another folder');
});

test('TGK数字滚动使用sr-only目标，零值空徽标优先，不能拼接新旧数字',()=>{
  const h=unreadFixture(),label=folderNode({tag:'SPAN',classes:'sr-only',text:'12'}),old=folderNode({text:null});
  const {badge}=kFolder(h,'side',9),hasClass=badge.classList.contains;badge.classList.contains=value=>value==='is-rolling'||hasClass(value);badge.children.push(old,label);old.parentElement=badge;label.parentElement=badge;
  assert.deepEqual(h.unread(),{state:'ready',count:12});badge.children.pop();assert.equal(h.unread().state,'unavailable');
  badge.classList.contains=value=>value==='is-badge-empty'||hasClass(value);assert.deepEqual(h.unread(),{state:'ready',count:0});
});

test('原生计数只接受精确非负整数，不把99+、缩写、非法值或过大数当精确值',()=>{
  const h=unreadFixture();for(const value of ['99+','1.2K','-1','1.5','NaN','01','1000000001','']){kFolder(h,'side',value);assert.equal(h.unread().state,'unavailable',value);}
  for(const value of [0,99,1000000000]){kFolder(h,'side',value);assert.deepEqual(h.unread(),{state:'ready',count:value});}
});

test('隐藏旧布局不混入计数；两个可见All暂时不一致则不可用',()=>{
  const h=unreadFixture();kFolder(h,'side',1);const old=kFolder(h,'top',99,{hidden:true});assert.equal(h.unread().count,1);
  delete old.row.attrs['aria-hidden'];assert.equal(h.unread().state,'unavailable');old.row.layoutHidden=true;assert.equal(h.unread().count,1);
  old.row.layoutHidden=false;kFolder(h,'top',1);assert.equal(h.unread().count,1);
});

test('TGZ两个布局按原生orderedIds找到非首位All，不读当前筛选或隐藏动画副本',async()=>{
  for(const layout of ['side','top']){
    const h=unreadFixture('telegram-z'),{root}=zFolders(h,layout,1);
    root.children.push(folderNode({attrs:{'aria-hidden':'true'},children:[folderNode({attrs:{'data-file-hover-open':'true'},children:[folderNode({tag:'SPAN',text:'777'})]})]}));
    assert.deepEqual(h.unread(),{state:'unavailable',reason:'module-unavailable'});await tick();
    assert.deepEqual(h.unread(),{state:'ready',count:1});zFolders(h,layout,null);assert.deepEqual(h.unread(),{state:'ready',count:0});assert.equal(h.loads.length,1);
  }
});

test('TGZ初始化/登出/顺序冲突/无All或无文件夹UI均不可用，不假报零',async()=>{
  const h=unreadFixture('telegram-z');zFolders(h,'side',1);h.unread();await tick();assert.equal(h.unread().count,1);
  delete h.global.chats.listIds.active;assert.equal(h.unread().state,'unavailable');h.global.chats.listIds.active=[];
  h.global.auth.state='authorizationStateWaitPassword';assert.equal(h.unread().state,'unavailable');h.global.auth.state='authorizationStateReady';
  for(const orderedIds of [[2,7],[0,0],[2,0],[2,'0',7]]){h.global.chatFolders.orderedIds=orderedIds;assert.equal(h.unread().state,'unavailable');}
  h.global.chatFolders.orderedIds=[2,0,7];h.roots.clear();assert.equal(h.unread().state,'unavailable');
});

test('TGZ徽标异常与未知图标不猜零，也不靠自定义文件夹的相同图标猜All',async()=>{
  const h=unreadFixture('telegram-z');let dom=zFolders(h,'side','99+');h.unread();await tick();assert.equal(h.unread().state,'unavailable');
  dom=zFolders(h,'side',4);assert.equal(h.unread().count,4);dom.rows[1].children[0].children.shift();assert.equal(h.unread().state,'unavailable');
  dom=zFolders(h,'top',5);h.roots.delete('#FoldersSidebar .custom-scroll');dom.rows[1].children.push(folderNode({tag:'SPAN',text:'7'}));assert.equal(h.unread().state,'unavailable');
});

test('未读读取只在官方同源正确顶层路径运行，页面离开及模块失败明确不可用',async()=>{
  const h=unreadFixture();kFolder(h,'side',1);for(const pathname of ['/a/','/other/']){h.location.pathname=pathname;assert.equal(h.unread().reason,'origin-unconfirmed');}h.location.pathname='/k/';
  h.location.origin='https://untrusted.invalid';assert.equal(h.unread().reason,'origin-unconfirmed');h.location.origin='https://web.telegram.org';h.window.top={};assert.equal(h.unread().reason,'origin-unconfirmed');h.window.top=h.window;
  assert.equal(h.unread('custom').reason,'origin-unconfirmed');h.listeners.get('pagehide')();assert.equal(h.unread().reason,'models-unconfirmed');
  const z=unreadFixture('telegram-z');delete z.window[Symbol.for('flyme.telegram.native.v1')];assert.equal(z.unread().reason,'module-unavailable');await tick();assert.equal(z.loads.length,0);
});
