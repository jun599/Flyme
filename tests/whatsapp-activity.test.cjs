'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{EventEmitter}=require('node:events'),{webcrypto}=require('node:crypto');
const {createActivityIDB}=require('./fixtures/activity-idb.cjs');
const source=fs.readFileSync(require.resolve('../src/whatsapp-activity-preload.cjs'),'utf8'),marker=source.indexOf('(function startWhatsAppActivity()');
assert.ok(marker>0);const plain=value=>JSON.parse(JSON.stringify(value));
function model(key,{isNewMsg=true,fromMe=false,type='chat',remote='10001@c.us',modern=false}={}){
  const value={id:{[modern?'$1':'_serialized']:key,fromMe,remote:{[modern?'$1':'_serialized']:remote}},isNewMsg,type};
  for(const key of ['body','caption','contact','name','formattedTitle'])Object.defineProperty(value,key,{get:()=>assert.fail('No private field read: '+key)});return value;
}
function native({initial=[],synced=true,state='CONNECTED',origin='https://web.whatsapp.com',missing=false,idb=createActivityIDB()}={}){
  const Msg=new EventEmitter(),Socket=new EventEmitter(),Chat=new EventEmitter(),chats=new Map(),calls=[],pageEvents=new Map(),pageEventAdds=new Map();let clock=10000;
  Msg._models=initial;Socket.state=state;Socket.hasSynced=synced;Chat.get=remote=>chats.get(typeof remote==='string'?remote:remote._serialized||remote.$1);
  const normalChat={archive:false,mute:{expiration:0}};chats.set('10001@c.us',normalChat);
  const window={addEventListener:(name,fn)=>{pageEvents.set(name,fn);pageEventAdds.set(name,(pageEventAdds.get(name)||0)+1);}};window.top=window;
  window.require=name=>{calls.push(name);if(missing)throw Error('native module missing');if(name==='WAWebSocketModel')return {Socket};if(name==='WAWebCollections')return {Msg,Chat};if(name==='WAWebFrontendChatGetters')return {getShouldAppearInList:chat=>!chat.excluded};throw Error('Unexpected module');};
  const scope=vm.createContext({window,location:{origin},Date:{now:()=>clock},crypto:webcrypto,indexedDB:idb,TextEncoder,Uint8Array,setTimeout,clearTimeout});vm.runInContext(source.slice(0,marker),scope);
  const run=(enabled=true,arrival=null)=>plain(scope.reconcileWhatsAppActivity(enabled,'public-page-token',arrival));
  const stateObject=()=>window[Symbol.for('free.rebuild.whatsapp.activity.v1')];
  const idle=async()=>{for(let start=Date.now();Date.now()-start<30000;){const s=stateObject();if(!s||s.failed||!s.pumping&&!s.baseline&&!s.admissions.size)return;await new Promise(resolve=>setTimeout(resolve,1));}throw Error('unit activity work did not settle');};
  const settle=async()=>{await idle();return run();};
  const ready=async()=>{run();return settle();};
  return {Msg,Socket,Chat,chats,normalChat,window,pageEvents,pageEventAdds,calls,run,dom:(id,messageType='chat')=>run(true,{id,remoteId:'10001@c.us',messageType}),idle,settle,ready,idb,stateObject,time:value=>{clock=value;},add:value=>{Msg._models.push(value);Msg.emit('add',value);}};
}
const count=snapshot=>snapshot.events.reduce((sum,item)=>sum+item.count,0);

test('初始/历史/己方/重复不通知；真实新事件只给固定累计序号类型数量，不读私有字段',async()=>{
  const existing=model('initial-stale-flag'),h=native({initial:[existing]});assert.equal((await h.ready()).messagesReady,true);
  h.Msg.emit('add',existing);h.add(model('history',{isNewMsg:false}));h.add(model('self',{fromMe:true}));h.add(model('genuine'));h.add(model('genuine'));
  const result=await h.settle();assert.deepEqual(result.events,[{messageType:'chat',sequence:1,count:1}]);assert.equal(count(h.run()),1);
  assert.ok(!JSON.stringify(result).includes('10001@'));assert.ok(!JSON.stringify(result).includes('genuine'));
  for(const db of h.idb.databases.values()){for(const [key,value]of db.rows){assert.match(key,/^[a-f0-9]{64}$/);assert.ok(value===1||value===2);}assert.deepEqual([...db.rows.values()].sort(),[1,2,2,2]);}assert.equal(h.calls.some(name=>!['WAWebSocketModel','WAWebCollections','WAWebFrontendChatGetters'].includes(name)),false);
});
test('分块基线超过50k继续可用，热缓存淘汰后克隆旧身份仍精确去重，seed期间真实add不丢',async()=>{
  const h=native({initial:Array.from({length:60001},(_,n)=>model('history-'+n))});assert.equal(h.run().messagesReady,false);
  h.add(model('during-seed'));h.Msg.emit('add',model('history-0'));h.time(100000); // Long baseline/storage work must not consume native-resolution time.
  const result=await h.settle();assert.equal(result.messagesReady,true);assert.equal(count(result),1);assert.equal(h.stateObject().seen.size,1024);assert.equal([...h.idb.databases.values()][0].rows.size,60002);
  h.Msg.emit('add',model('history-0'));h.Msg.emit('add',model('during-seed'));h.add(model('after-seed'));assert.equal(count(await h.settle()),2);
});
test('超过2048的交替类型burst固定元数据累计，不因poll未及时读取而暂停或丢数',async()=>{
  const h=native();await h.ready();for(let n=0;n<5001;n++)h.add(model('burst-'+n,{type:n%2?'image':'chat'}));
  const result=await h.settle();assert.equal(result.messagesReady,true);assert.equal(result.events.length,2);assert.equal(count(result),5001);assert.equal(result.events.at(-1).sequence,5001);assert.equal(h.stateObject().admissions.size,0);assert.equal(h.stateObject().pending.size,0);
  for(let n=0;n<5001;n++)h.Msg.emit('add',model('burst-'+n,{type:n%2?'image':'chat'}));assert.equal(count(await h.settle()),5001);assert.equal(h.Msg.listenerCount('add'),1);
});
test('hasSynced和Socket双门禁排除启动/离线同步，已确认到达计数跨短暂断线保留',async()=>{
  const h=native({synced:false});assert.equal(h.run().state,'waiting');h.add(model('initial-sync'));await h.settle();h.Socket.hasSynced=true;h.Socket.emit('change:hasSynced');assert.equal(count(await h.settle()),0);
  h.add(model('before-disconnect'));await h.settle();h.Socket.state='TIMEOUT';h.Socket.emit('change:state');h.add(model('offline-backlog'));assert.equal(h.run().connection.state,'offline');
  h.Socket.state='CONNECTED';h.Socket.emit('change:state');assert.equal(count(await h.settle()),1);h.add(model('after-reconnect'));assert.equal(count(await h.settle()),2);
  for(const [nativeState,expected]of [['UNPAIRED','login-required'],['OPENING','unknown'],['CONFLICT','offline'],['FUTURE_STATE','unknown']]){h.Socket.state=nativeState;h.Socket.emit('change:state');assert.equal(h.run().connection.state,expected);}
});
test('归档/静音/社区/未知类型继续过滤，现代$1身份有效且无模块不假绿色',async()=>{
  assert.equal(native({missing:true}).run().state,'unavailable');assert.equal(native({origin:'https://untrusted.invalid'}).run().reason,'origin-unconfirmed');
  const h=native();await h.ready();h.normalChat.mute.expiration=-1;h.add(model('muted'));assert.equal(count(await h.settle()),0);
  h.normalChat.mute.expiration=0;h.normalChat.archive=true;h.add(model('archived'));assert.equal(count(await h.settle()),0);
  h.normalChat.archive=undefined;h.normalChat.groupType='COMMUNITY';h.add(model('community'));assert.equal(count(await h.settle()),0);
  h.normalChat.groupType=undefined;h.add(model('protocol',{type:'protocol'}));h.add(model('modern',{modern:true,type:'image'}));assert.deepEqual((await h.settle()).events,[{messageType:'image',sequence:1,count:1}]);
});
test('超过256条待解密/待建聊天不固定暂停，保留初次add证据，解密后仅累计一次',async()=>{
  const h=native();await h.ready();const messages=Array.from({length:300},(_,n)=>model('cipher-'+n,{type:'ciphertext'}));for(const message of messages)h.add(message);await h.settle();assert.equal(h.stateObject().pending.size,300);assert.equal(h.run().messagesReady,true);
  for(const message of messages){message.type='chat';message.isNewMsg=false;h.Msg.emit('change:type',message);}assert.equal(count(h.run()),300);
  const late=model('late-chat',{remote:'10002@lid'});h.add(late);assert.equal(count(await h.settle()),300);h.chats.set('10002@lid',{archive:false,mute:{expiration:0}});assert.equal(count(h.run()),301);
  for(const message of messages)h.Msg.emit('change:type',message);assert.equal(count(h.run()),301);
});
test('同页停启保留持久前沿与序号，只卸载自有监听，pagehide仅删除自有page数据库',async()=>{
  const h=native(),other=()=>{};h.Msg.on('add',other);await h.ready();h.add(model('before-toggle'));await h.settle();
  for(let n=0;n<3;n++){h.run(false);assert.deepEqual(h.Msg.listeners('add'),[other]);assert.equal(h.Socket.listenerCount('change:state'),0);await h.ready();h.Msg.emit('add',model('before-toggle'));assert.equal(count(await h.settle()),1);assert.equal(h.Msg.listenerCount('add'),2);}
  h.idb.databases.set('platform-private',{rows:new Map()});h.add(model('after-toggle'));assert.equal(count(await h.settle()),2);assert.equal(h.pageEventAdds.get('pagehide'),1);h.pageEvents.get('pagehide')();assert.equal(h.window[Symbol.for('free.rebuild.whatsapp.activity.v1')],undefined);assert.equal(h.idb.databases.has('platform-private'),true);assert.equal(h.idb.databases.has('free-rebuild-wa-arrivals-public-page-token'),false);
});
test('待确认到达在停用/断线/模块变化后不补响，已持久身份不能以克隆对象重放',async()=>{
  for(const interrupt of [async h=>{h.run(false);await h.ready();},async h=>{h.Socket.state='TIMEOUT';h.Socket.emit('change:state');h.Socket.state='CONNECTED';h.Socket.emit('change:state');await h.settle();},async h=>{const loader=h.window.require;h.window.require=()=>{throw Error('gone');};h.run();h.window.require=loader;await h.ready();}]){
    const h=native();await h.ready();h.Msg.emit('add',model('old-pending',{type:'ciphertext'}));await h.settle();await interrupt(h);h.Msg.emit('add',model('old-pending'));assert.equal(count(await h.settle()),0);h.add(model('new-after-interruption'));assert.equal(count(await h.settle()),1);assert.equal(h.Msg.listenerCount('add'),1);
  }
});
test('真正持久化失败明确暂停、保留其他订阅，poll只读Socket且不清账本冒充恢复',async()=>{
  const h=native(),other=()=>{};h.Msg.on('add',other);await h.ready();h.idb.failWrites=true;h.add(model('disk-fails'));
  const failure=await h.settle();assert.equal(failure.state,'unavailable');assert.equal(failure.reason,'dedup-storage-unavailable');assert.equal(failure.messagesReady,false);assert.equal(failure.connection.state,'connected');assert.deepEqual(h.Msg.listeners('add'),[other]);
  const loader=h.window.require;h.window.require=name=>{assert.equal(name,'WAWebSocketModel');return loader(name);};
  for(const [nativeState,expected]of [['TIMEOUT','offline'],['CONNECTED','connected']]){h.Socket.state=nativeState;assert.equal(h.run().connection.state,expected);assert.equal(h.run().reason,'dedup-storage-unavailable');}h.run(false);assert.equal(h.run().messagesReady,false);
  const unavailable=native();unavailable.idb.failOpen=true;assert.equal((await unavailable.ready()).reason,'dedup-storage-unavailable');
});
test('初始集合或身份结构不明确继续拒绝，不触发内容读取或网站重传',async()=>{
  for(const initial of [[{isNewMsg:true}],null]){const h=native({initial});const result=await h.ready();assert.equal(result.reason,'initial-collection-unconfirmed');assert.equal(result.messagesReady,false);assert.equal(h.Msg.listenerCount('add'),0);}
});

test('DOM迟到基线与native同ID使用同账本互斥，原生静音过滤不被DOM旁路',async()=>{
  const h=native({initial:[model('late-baseline')]});await h.ready();
  assert.equal(h.dom('late-baseline'),true);assert.equal(count(await h.settle()),1);h.dom('late-baseline');h.Msg.emit('add',model('late-baseline'));assert.equal(count(await h.settle()),1);
  h.add(model('shared-new'));assert.equal(h.dom('shared-new'),true);assert.equal(count(await h.settle()),2);h.dom('shared-new');h.add(model('shared-new'));assert.equal(count(await h.settle()),2);
  h.normalChat.mute.expiration=-1;h.add(model('muted-shared'));h.dom('muted-shared');assert.equal(count(await h.settle()),2);
  assert.equal([...h.idb.databases.values()][0].rows.size,3);assert.ok([...([...h.idb.databases.values()][0].rows.values())].some(value=>value===3));
});

test('DOM fallback认领后切入native不重放；native活动时DOM先于add不会污染hot导致后续add丢失',async()=>{
  const h=native(),loader=h.window.require;h.window.require=()=>{throw Error('initial native unavailable');};h.run();
  const calls=h.calls.length;assert.equal(h.dom('fallback-first'),true);assert.equal(h.calls.length,calls);assert.equal(count(await h.settle()),1);
  h.Msg._models.push(model('fallback-first'));h.window.require=loader;await h.ready();h.add(model('fallback-first'));h.dom('fallback-first');assert.equal(count(await h.settle()),1);
  h.dom('dom-before-native');await h.idle();assert.equal(h.stateObject().seen.has('dom-before-native'),false);h.add(model('dom-before-native'));assert.equal(count(await h.settle()),2);
});

test('故障前已确认但尚未poll的计数仍在失败快照交付，未确认候选不编造成到达',async()=>{
  const h=native();await h.ready();h.add(model('confirmed-unpolled'));await h.idle();assert.equal(h.stateObject().sequence,1);
  h.idb.failWrites=true;h.add(model('unconfirmed-failure'));await h.idle();const snapshot=h.run();assert.equal(snapshot.reason,'dedup-storage-unavailable');assert.equal(snapshot.state,'unavailable');assert.equal(snapshot.messagesReady,false);assert.deepEqual(snapshot.events,[{messageType:'chat',sequence:1,count:1}]);assert.deepEqual(h.run().events,snapshot.events);
});

test('DOM可接管同ID真实native候选的失效epoch，正常history候选不因此变成新到达',async()=>{
  const h=native();await h.ready();h.add(model('lost-native-epoch'));h.Socket.state='TIMEOUT';h.Socket.emit('change:state');h.dom('lost-native-epoch');assert.equal(count(await h.settle()),1);
  h.add(model('offline-history',{isNewMsg:false}));h.dom('offline-history');assert.equal(count(await h.settle()),1);
});

function isolated(reader=()=>({state:'waiting',reason:'sync-pending',messagesReady:false,connection:{state:'unknown',source:'platform-native',nativeState:''},suppressedEvents:0,events:[]})){
  const callbacks = new Map(), pageEvents = new Map(), sent = [], calls = [], intervals = new Map(); let timer = 0;
  const window = { addEventListener: (n, f) => pageEvents.set(n, f) }; window.top = window;
  const scope = { window, process: { isMainFrame: true }, crypto: { randomUUID: () => 'public-page-token' }, setInterval: (fn,ms) => { intervals.set(++timer,{fn,ms}); return timer; }, clearInterval: n => intervals.delete(n), require: () => ({ ipcRenderer: { on: (n, f) => callbacks.set(n, f), send: (n, p) => sent.push({ n, p: plain(p) }) }, contextBridge: { executeInMainWorld: ({ args }) => { calls.push(args); return reader(args); } } }) };
  vm.runInNewContext(source, scope);
  const config = (platform, readOnlyInspection) => callbacks.get('free:chat:config')(null, { platform, settings: { readOnlyInspection } });
  return{callbacks,pageEvents,sent,calls,intervals,config,window,arrival:()=>window[Symbol.for('free.rebuild.whatsapp.dom-arrival.v1')]};
}
test('isolated preload先等dom-ready nonce；只读与非WA不安装，重复config不新建timer，离页清理', () => {
  const {callbacks,pageEvents,sent,calls,intervals,config}=isolated();
  callbacks.get('free:wa:activity-challenge')(null, { challenge: 'public-host-nonce' }); config('whatsapp', true); assert.equal(calls.some(args => args[0]), false); assert.equal(sent.length, 0);
  config('whatsapp-pure', false); config('whatsapp-pure', false); assert.equal(intervals.size, 1); assert.equal(sent[0].n, 'free:wa:activity-ready'); assert.equal(sent[1].n, 'free:wa:activity');
  config('custom', false); assert.equal(intervals.size, 0); config('whatsapp', false); assert.equal(intervals.size, 1); pageEvents.get('pagehide')(); assert.equal(intervals.size, 0); assert.equal(calls.at(-1)[0], false);
});

test('DOM批量提交只返回boolean并入队，不逐条poll或IPC；固定200ms轮询一次交付累计且离页撤销',async()=>{
  const ids=Array.from({length:12},(_,index)=>'dom-batch-'+index),h=native({initial:ids.map(id=>model(id))});await h.ready();
  const p=isolated(args=>h.run(args[0],args[2]));p.callbacks.get('free:wa:activity-challenge')(null,{challenge:'public-host-nonce'});p.config('whatsapp',false);
  const packets=p.sent.length,moduleCalls=h.calls.length,callback=p.arrival();
  for(const id of ids)assert.equal(callback({id,remoteId:'10001@c.us',messageType:'chat'}),true);
  assert.equal(p.sent.length,packets);assert.equal(h.calls.length,moduleCalls);await h.idle();assert.equal(p.sent.length,packets);
  const timer=[...p.intervals.values()][0];assert.equal(timer.ms,200);timer.fn();assert.equal(p.sent.length,packets+1);assert.equal(count(p.sent.at(-1).p),ids.length);timer.fn();assert.equal(p.sent.length,packets+1);
  assert.equal(callback({id:'bad',remoteId:'nickname',messageType:'chat'}),false);p.config('custom',false);assert.equal(callback({id:'after-disable',remoteId:'10001@c.us',messageType:'chat'}),false);p.pageEvents.get('pagehide')();assert.equal(p.arrival(),undefined);
});
