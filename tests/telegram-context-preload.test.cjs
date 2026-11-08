'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/telegram-context-preload.cjs'),'utf8'),pageSource=source.slice(0,source.indexOf('(function startTelegramContextAdapter'));
const SLOT=Symbol.for('flyme.telegram.context.v1'),plain=value=>JSON.parse(JSON.stringify(value)),tick=()=>new Promise(setImmediate);
function fixture(platform='telegram-k',options={}){
  const listeners=new Map(),events=[],imports=[],peers={
    '1001':{_:'user',id:1001,pFlags:{self:true}},'1002':{_:'user',id:1002,pFlags:{bot:true}},
    '-2001':{_:'chat',id:2001,pFlags:{}},'-2002':{_:'channel',id:2002,pFlags:{megagroup:true}},
    '-2003':{_:'channel',id:2003,pFlags:{broadcast:true}},'-2004':{_:'channel',id:2004,pFlags:{megagroup:true,forum:true}},
    '-2005':{_:'channelForbidden',id:2005,pFlags:{broadcast:true}},'-2006':{_:'channel',id:2006,pFlags:{}},
    '-3000':{_:'community',id:3000,pFlags:{}}
  };
  const global={auth:{state:'authorizationStateReady'},chats:{byId:{}},users:{byId:{'1001':{id:'1001',isSelf:true},'1002':{id:'1002',isBot:true}}}};
  let currentGlobal=global,currentList={chatId:'1001',type:'thread'};
  const api={Xp:()=>currentGlobal,Po:value=>{assert.equal(value,currentGlobal);return currentList;}};
  const window={apiManagerProxy:{mirrors:{peers}},addEventListener:(name,listener)=>listeners.set(name,listener),dispatchEvent:event=>events.push(event.type)};window.top=window;
  const location={origin:'https://web.telegram.org',pathname:platform==='telegram-k'?'/k/':'/a/',href:'https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/'};
  const nodes={script:{getAttribute:()=>'/a/assets/index-NeLJdjHU.js'},module:{getAttribute:()=>'/a/assets/InputText-uDC29-rO.js'}};
  const document={querySelectorAll:selector=>platform==='telegram-k'?(()=>{throw Error('K context must not need DOM/editor');})():selector.startsWith('script')?[nodes.script]:[nodes.module]};
  const context=vm.createContext({window,location,document,URL,Event:class{constructor(type){this.type=type;}},publicImport:async url=>{imports.push(url);if(options.importError)throw options.importError;return api;}});
  // Only stub the native ESM loader boundary; the production reader is unchanged.
  assert.equal((pageSource.match(/await import\(moduleURL\)/g)||[]).length,1);
  vm.runInContext(pageSource.replace('await import(moduleURL)','await publicImport(moduleURL)'),context);
  context.installTelegramContextReaderInMainWorld();
  return {window,location,document,context,peers,global,api,nodes,listeners,events,imports,read:(id,which=platform)=>plain(window[SLOT].read(which,id)),list:()=>currentList,listTo:value=>{currentList=value;},globalTo:value=>{currentGlobal=value;}};
}

test('TGK原生peer分私聊/基本群/超级群/forum/频道，不依赖composer或负号猜类型',()=>{
  const h=fixture();for(const [id,type]of [['1001','private'],['1002','private'],['-2001','group'],['-2002','group'],['-2003','channel'],['-2004','group'],['-2005','channel'],['-2006','channel']])assert.deepEqual(h.read(id),{state:'matched',id,type});
  assert.deepEqual(h.imports,[]);assert.deepEqual(h.read('-3000'),{state:'matched',id:'-3000',type:'unknown',reason:'native-type-unknown'});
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

test('TGZ只import固定页面已声明官方模块一次，无fetch/RPC；就绪通知触发后读取当前metadata',async()=>{
  const h=fixture('telegram-z');h.global.chats.byId['1001']={id:'1001',type:'chatTypePrivate'};
  assert.equal(h.read().state,'unavailable');await tick();assert.deepEqual(h.read(),{state:'matched',id:'1001',type:'private'});h.read();
  assert.deepEqual(h.imports,['https://web.telegram.org/a/assets/InputText-uDC29-rO.js']);assert.deepEqual(h.events,['flyme:telegram-context-ready']);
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
  const h=fixture('telegram-z');h.nodes.module.getAttribute=()=>'/a/assets/InputText-unknown.js';assert.equal(h.read().reason,'native-module-not-declared');await tick();assert.deepEqual(h.imports,[]);
  h.location.origin='https://untrusted.invalid';assert.equal(h.read().reason,'unsupported-origin');
  const next=fixture('telegram-z');next.read();next.listeners.get('pagehide')();await tick();assert.equal(next.read().reason,'page-disposed');assert.deepEqual(next.events,[]);assert.deepEqual(Object.keys(next.window[SLOT]),['read','messages']);
});

test('TG模块加载中、加载失败与getter版本不匹配均有固定诊断原因，不吞错或重复import',async()=>{
  const pending=fixture('telegram-z');assert.equal(pending.read().reason,'native-module-loading');assert.equal(pending.read().reason,'native-module-loading');assert.equal(pending.imports.length,1);await tick();assert.equal(pending.read().type,'private');
  const failed=fixture('telegram-z',{importError:Error('fixture module load rejected')});failed.read();await tick();assert.deepEqual(failed.read(),{state:'unavailable',id:'',type:'unknown',reason:'native-module-load-failed'});assert.equal(failed.imports.length,1);assert.deepEqual(failed.events,['flyme:telegram-context-ready']);
  const contract=fixture('telegram-z');delete contract.api.Po;contract.read();await tick();assert.equal(contract.read().reason,'native-contract-unavailable');assert.equal(contract.imports.length,1);
  const getters=fixture('telegram-z');getters.api.Xp=()=>{throw Error('native getter rejected');};getters.read();await tick();assert.equal(getters.read().reason,'native-metadata-unavailable');
});

test('原生peer缺失、冲突、未知类型与登出分开提示，成功契约不增加字段',async()=>{
  const k=fixture();assert.equal(k.read().reason,'no-current-peer');assert.equal(k.read('-999').reason,'native-peer-loading');k.window.apiManagerProxy={};assert.equal(k.read('1001').reason,'native-peers-unavailable');
  const z=fixture('telegram-z');z.read();await tick();assert.equal(z.read('1002').reason,'native-peer-conflict');assert.deepEqual(z.read('1001'),{state:'matched',id:'1001',type:'private'});z.listTo({});assert.equal(z.read().reason,'no-current-peer');z.global.auth.state='authorizationStateWaitCode';assert.equal(z.read().reason,'login-required');
});
