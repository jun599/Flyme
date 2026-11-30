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
  h.emit(101);assert.equal(h.arrivals().revision,1);assert.equal(h.handlers.size,1);
  h.arrivals(false);h.arrivals();assert.equal(h.handlers.size,1);h.emit(102);assert.equal(h.arrivals().revision,2);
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

test('TGZ事件能力失效只暂停未读监听，对象及消息metadata继续可用',async()=>{
  for(const missing of ['addActionHandler']){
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
  assert.equal(h.arrivals().state,'ready');h.emit(101);assert.equal(h.arrivals().revision,1);
  h.global.currentUserId='1002';h.emit(102);assert.equal(h.arrivals().revision,1,'old owner event is not accepted');
});

test('TGZ禁用的能力即使残留函数也不会调用，更新文档可恢复',async()=>{
  const h=arrivalsFixture('telegram-z');h.api.capabilities.context=false;h.api.capabilities.arrivals=false;
  for(const name of ['getCurrentList','addActionHandler','clock'])h.api[name]=()=>{throw Error('Unavailable capability called');};
  h.read();await tick();assert.equal(h.read().reason,'native-contract-unavailable');assert.equal(h.arrivals().reason,'event-contract-unavailable');
  assert.equal(h.handlers.size,0);h.listeners.get('pagehide')();
  const refreshed=arrivalsFixture('telegram-z');refreshed.global.chats.byId['1002']={id:'1002',type:'chatTypePrivate'};
  refreshed.read();await tick();assert.equal(refreshed.read().state,'matched');assert.equal(refreshed.arrivals().state,'ready');
  refreshed.emit(101);assert.equal(refreshed.arrivals().revision,1);assert.equal(h.read().reason,'page-disposed');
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
  assert.equal(refreshed.arrivals().revision,0);assert.equal(refreshed.read().reason,'page-disposed');assert.equal(refreshed.loads.length,1);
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

test('Web A 恢复中或认证字段不兼容时不会把原账号报成尚未登录',async()=>{
  const h=fixture('telegram-z');h.read();await tick();
  for(const state of [undefined,'authorizationStateClosing','unexpected-new-state']){
    h.global.auth.state=state;
    assert.equal(h.read().reason,'native-metadata-unavailable');
  }
  for(const state of ['authorizationStateWaitQrCode','authorizationStateWaitPassword','authorizationStateWaitCode']){
    h.global.auth.state=state;
    assert.equal(h.read().reason,'login-required');
  }
  h.global.auth.state='authorizationStateReady';
  assert.equal(h.read().state,'matched');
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

test('Telegram A 群设置只在原生明确关闭时报告，未设置、已开启和别的群不共用',async()=>{
  const h=fixture('telegram-z'),peer='-2001';
  h.read();await tick();h.listTo({chatId:peer});
  const chat={id:peer,type:'chatTypeBasicGroup'};
  h.global.chats.byId[peer]=chat;
  h.global.chats.fullInfoById={'-2002':{ttlPeriod:0}};
  assert.equal(h.read(peer).groupExpiryDisabled,undefined);
  h.global.chats.fullInfoById[peer]={ttlPeriod:0};
  assert.equal(h.read(peer).groupExpiryDisabled,true);
  chat.ttlPeriod=300;
  assert.equal(h.read(peer).groupExpiryDisabled,undefined);
  assert.equal(h.read('-2002').state,'conflict');
  chat.ttlPeriod=0;
  assert.equal(h.read(peer).groupExpiryDisabled,true);
  chat.type='chatTypePrivate';
  assert.equal(h.read(peer).groupExpiryDisabled,undefined);
  chat.type='chatTypeBasicGroup';
  Object.defineProperty(chat,'ttlPeriod',{get(){throw Error('Unknown getter must not certify a draft');}});
  assert.equal(h.read(peer).groupExpiryDisabled,undefined);
});

test('Telegram A/K 原生逐条到期时间、普通对照、仅读取开始倒计时的媒体和未知模型',async()=>{
  const peer='-2001',date=1795700000;
  for(const k of [false,true]){
    const platform=k?'telegram-k':'telegram-z';
    const h=k?messageFixture(peer,{'0_history':{}}):fixture(platform);
    const records={};
    if(k)h.proxy.mirrors.messages['0_history']=records;
    else{
      h.read();await tick();h.listTo({chatId:peer});
      h.global.chats.byId[peer]={id:peer,type:'chatTypeBasicGroup',ttlPeriod:0};
      h.global.messages={byChatId:{[peer]:{byId:records}}};
    }
    const timer=k?'ttl_period':'ttlPeriod';
    for(let mid=1;mid<=8;mid++)records[mid]=k
      ?{_:'message',mid,peerId:Number(peer),date,pFlags:{}}
      :{id:mid,chatId:peer,date,isOutgoing:false,content:{text:{}}};
    records[2][timer]=20;
    records[3][k?'media':'content']=k?{_:'messageMediaPhoto',ttl_seconds:5}:{photo:{},ttlSeconds:5};
    records[4][timer]='20';
    records[5][timer]=30;
    records[5].date=undefined;
    records[6][timer]=15;
    records[6][k?'media':'content']=k?{_:'messageMediaDocument'}:{video:{},text:{}};
    records[7][k?'peerId':'chatId']=k?-2002:'-2002';
    Object.defineProperty(records[8],timer,{get(){throw Error('Native accessor must not be invoked');}});
    const mids=Object.keys(records);
    if(k)h.rows(mids);
    else h.document.querySelectorAll=()=>mids.map(mid=>({getAttribute:key=>key==='data-message-id'?mid:null,isConnected:true,getClientRects:()=>[{}],closest:()=>null}));
    const rows=h.window[SLOT].messages(platform,peer).messages;
    const privacy=plain(rows.map(({messageId,ephemeral,expiresAt,unsupportedEphemeral})=>({messageId,ephemeral,expiresAt,unsupportedEphemeral})));
    assert.deepEqual(privacy,[
      {messageId:'1',ephemeral:false},
      {messageId:'2',ephemeral:true,expiresAt:(date+20)*1000},
      {messageId:'3',ephemeral:true,unsupportedEphemeral:true},
      {messageId:'4'},
      {messageId:'5',ephemeral:true},
      {messageId:'6',ephemeral:true,expiresAt:(date+15)*1000,unsupportedEphemeral:true},
      {messageId:'8'}
    ],platform);
  }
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

for(const platform of ['telegram-k','telegram-z'])test(platform+' 未读提示合并突发、不读取消息内容、不执行去重或mute RPC',async()=>{
 const h=arrivalsFixture(platform);h.arrivals();await tick();assert.equal(h.arrivals().state,'ready');
 for(let n=0;n<10000;n++)h.emit(n+1);const result=h.arrivals();
 assert.deepEqual(result,{state:'ready',reason:'',revision:1});assert.deepEqual(h.calls,[]);
 h.emit(1);assert.equal(h.arrivals().revision,2,'重复事件可再次刷新平台数字，但不是增加消息数');
 h.arrivals(false);h.emit(2);assert.equal(h.arrivals(false).revision,2);
});
test('TGK 已读/删除/重连事件刷新同一平台状态，旧账号监听不触发',()=>{
 const h=arrivalsFixture();assert.equal(h.arrivals().state,'ready');
 for(const event of ['messages_read','history_delete','state_synchronized']){for(const f of h.bindings.get(event))f();}
 assert.equal(h.arrivals().revision,1);const old=[...h.bindings.get('history_multiappend')];h.window.rootScope.myId=9999;old[0]();assert.equal(h.arrivals().reason,'sync-pending');
 h.window.rootScope.myId=1001;h.arrivals();assert.ok([...h.bindings.values()].every(s=>s.size===1));
});
test('TG A 已读/删除/连接更新只发刷新提示，不读取消息或通知偏好',async()=>{
 const h=arrivalsFixture('telegram-z');h.arrivals();await tick();h.arrivals();
 h.raw({'@type':'updateChatReadInbox'});h.raw({'@type':'deleteMessages'});assert.equal(h.arrivals().revision,1);
 h.global.currentUserId='9999';h.raw({'@type':'updateMessage'});assert.equal(h.arrivals().state,'waiting');assert.equal(h.arrivals().revision,1);
});
test('TG 模块缺失和启动等待保持独立，不用未读提示要求消息缓存接口',async()=>{
 const h=arrivalsFixture();delete h.window.apiManagerProxy.getMessageByPeer;delete h.window.apiManagerProxy.invoke;assert.equal(h.arrivals().state,'ready');
 delete h.window.apiManagerProxy.getTabState;assert.equal(h.arrivals().reason,'event-contract-unavailable');
 const z=arrivalsFixture('telegram-z');z.arrivals();await tick();delete z.api.addActionHandler;assert.equal(z.arrivals().reason,'event-contract-unavailable');
 const loading=arrivalsFixture('telegram-z');delete loading.window[Symbol.for('flyme.telegram.native.v1')];loading.document.readyState='loading';loading.time(40000,0);assert.equal(loading.arrivals().reason,'native-initializing');
 const failed=fixture('telegram-z',{loadError:'native-module-load-failed'}),snap=()=>plain(failed.window[SLOT].arrivals('telegram-z'));assert.equal(snap().reason,'module-loading');await tick();assert.equal(snap().reason,'module-load-failed');
});
test('Telegram A without folder tabs follows native All chats count including zero, independent of custom folders',async()=>{
  const h=fixture('telegram-z'),read=()=>plain(h.window[SLOT].unread('telegram-z'));
  h.document.querySelectorAll=()=>[];
  h.global.chats.listIds={active:['1001']};
  let counters={2:{chatsCount:90}};
  h.service.loadUnread=async()=>()=>counters;
  read();await tick();read();await tick();
  assert.equal(read().state,'unavailable');
  counters[0]={chatsCount:3,notificationsCount:81};
  assert.deepEqual(read(),{state:'ready',count:3});
  counters[0].chatsCount=0;assert.deepEqual(read(),{state:'ready',count:0});
  for(const value of [undefined,'0',-1,NaN,1000000001]){
    counters[0].chatsCount=value;assert.equal(read().state,'unavailable');
  }
  counters[0].chatsCount=5;h.global.auth.state='authorizationStateWaitPhoneNumber';
  assert.equal(read().state,'unavailable');
});
