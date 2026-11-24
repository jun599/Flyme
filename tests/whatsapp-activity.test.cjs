'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const source=fs.readFileSync(require.resolve('../src/whatsapp-activity-preload.cjs'),'utf8'),marker=source.indexOf('(function startWhatsAppActivity()');
const plain=v=>JSON.parse(JSON.stringify(v));
function fixture(){
 const Msg=new EventEmitter(),Chat=new EventEmitter(),Socket=Object.assign(new EventEmitter(),{state:'CONNECTED',hasSynced:true}),pageEvents=new Map(),wakes=[];let now=0,missing=false;
 Object.defineProperty(Msg,'_models',{get(){assert.fail('No history traversal');}});
 const window={addEventListener:(k,f)=>pageEvents.set(k,f),dispatchEvent:e=>wakes.push(e.type)};window.top=window;
 window.require=k=>{if(k==='WAWebSocketModel')return{Socket};if(k==='WAWebCollections'){if(missing)throw Error('Unavailable');return{Msg,Chat};}throw Error('Unexpected module');};
 const scope=vm.createContext({window,location:{origin:'https://web.whatsapp.com'},performance:{now:()=>now},Event,indexedDB:new Proxy({},{get(){assert.fail('No database access');}}),crypto:new Proxy({},{get(){assert.fail('No message hashing');}})});vm.runInContext(source.slice(0,marker),scope);
 return{Msg,Chat,Socket,window,wakes,pageEvents,run:(enabled=true,token='public-page-token')=>plain(scope.reconcileWhatsAppActivity(enabled,token)),advance:()=>now+=1000,missing:value=>missing=value};
}
test('burst coalesces one refresh, no message fields/history/hash/database access',()=>{
 const h=fixture(),first=h.run(),privateMessage=new Proxy({},{get(){assert.fail('No message fields');}});assert.equal(first.state,'ready');assert.equal(first.unreadRevision,1);
 for(let i=0;i<10000;i++)h.Msg.emit('add',privateMessage);assert.equal(h.wakes.length,1);assert.equal(h.run().unreadRevision,2);assert.equal(h.run().unreadRevision,2);
 h.Chat.emit('change:unreadCount',privateMessage);h.Chat.emit('change',privateMessage);assert.equal(h.run().unreadRevision,3);
});
test('platform read/remove/reset/reconnect refresh without rescanning history',()=>{
 const h=fixture();h.run();for(const event of ['change','remove','reset']){const before=h.run().unreadRevision;h.Chat.emit(event);assert.equal(h.run().unreadRevision,before+1);}
 h.Socket.hasSynced=false;h.Socket.state='TIMEOUT';h.Socket.emit('change:state');assert.equal(h.run().connection.state,'offline');h.Socket.state='CONNECTED';h.Socket.hasSynced=true;h.Socket.emit('change:hasSynced');assert.equal(h.run().state,'ready');
});
test('missing Msg/Chat does not lose Socket status, recovery never doubles listeners',()=>{
 const h=fixture();h.missing(true);assert.equal(h.run().reason,'event-contract-unavailable');assert.equal(h.run().connection.state,'connected');h.missing(false);h.advance();assert.equal(h.run().state,'ready');for(let i=0;i<5;i++){h.advance();h.run();}assert.equal(h.Msg.listenerCount('add'),1);h.run(false);assert.equal(h.Msg.listenerCount('add'),0);h.run();assert.equal(h.Msg.listenerCount('add'),1);
});
test('page token and teardown retain isolation and foreign listeners',()=>{
 const h=fixture();let other=0;h.Msg.on('add',()=>other++);h.run();assert.equal(h.run(true,'foreign-page-token').reason,'token-unconfirmed');h.pageEvents.get('pagehide')();assert.equal(h.Msg.listenerCount('add'),1);h.Msg.emit('add');assert.equal(other,1);assert.equal(h.window[Symbol.for('free.rebuild.whatsapp.activity.v1')],undefined);
});
function isolated(reader=()=>({state:'waiting',reason:'sync-pending',connection:{state:'unknown',source:'platform-native',nativeState:''},unreadRevision:0})){
  const callbacks = new Map(), pageEvents = new Map(), sent = [], calls = [], intervals = new Map(); let timer = 0;
  const window = { addEventListener: (n, f) => pageEvents.set(n, f),removeEventListener:(n,f)=>{if(pageEvents.get(n)===f)pageEvents.delete(n);} }; window.top = window;
  const scope = { window, process: { isMainFrame: true }, crypto: { randomUUID: () => 'public-page-token' }, setInterval: (fn,ms) => { intervals.set(++timer,{fn,ms}); return timer; }, clearInterval: n => intervals.delete(n), require: () => ({ ipcRenderer: { on: (n, f) => callbacks.set(n, f), send: (n, p) => sent.push({ n, p: plain(p) }) }, contextBridge: { executeInMainWorld: ({ args }) => { calls.push(args); return reader(args); } } }) };
  vm.runInNewContext(source, scope);
  const config = (platform, readOnlyInspection) => callbacks.get('free:chat:config')(null, { platform, settings: { readOnlyInspection } });
  return{callbacks,pageEvents,sent,calls,intervals,config,window,wake:()=>pageEvents.get('free:wa:activity-changed')?.(),arrival:()=>window[Symbol.for('free.rebuild.whatsapp.dom-arrival.v1')]};
}
test('isolated preload先等dom-ready nonce；只读与非WA不安装，重复config不新建timer，离页清理', () => {
  const {callbacks,pageEvents,sent,calls,intervals,config}=isolated();
  callbacks.get('free:wa:activity-challenge')(null, { challenge: 'public-host-nonce' }); config('whatsapp', true); assert.equal(calls.some(args => args[0]), false); assert.equal(sent.length, 0);
  config('whatsapp-pure', false); config('whatsapp-pure', false); assert.equal(intervals.size, 1); assert.equal(sent[0].n, 'free:wa:activity-ready'); assert.equal(sent[1].n, 'free:wa:activity');
  config('custom', false); assert.equal(intervals.size, 0); config('whatsapp', false); assert.equal(intervals.size, 1); pageEvents.get('pagehide')(); assert.equal(intervals.size, 0); assert.equal(calls.at(-1)[0], false);
});


test('isolated coalesces at 200ms, audits idle at 1s, has no DOM claim callback or counters',()=>{
 let rev=1;const h=isolated(()=>({state:'ready',reason:'',connection:{state:'connected',source:'platform-native',nativeState:'CONNECTED'},unreadRevision:rev}));h.callbacks.get('free:wa:activity-challenge')(null,{challenge:'public-host-nonce'});h.config('whatsapp',false);assert.equal(h.arrival(),undefined);const tick=[...h.intervals.values()][0].fn,start=h.sent.length;rev++;for(let i=0;i<100;i++)h.wake();assert.equal(h.sent.length,start);tick();assert.equal(h.sent.length,start+1);for(let i=0;i<10;i++)tick();assert.equal(h.sent.length,start+1);assert.equal('events'in h.sent.at(-1).p,false);h.pageEvents.get('pagehide')();assert.equal(h.intervals.size,0);
});

test('health detects silent Socket transitions without native event, no fake connected on unknown state',()=>{const h=fixture();h.run();h.Socket.state='UNPAIRED';const unpaired=h.run();assert.equal(unpaired.connection.state,'login-required');h.Socket.state='NEW_UNKNOWN_NATIVE_VALUE';const unknown=h.run();assert.equal(unknown.connection.state,'unknown');assert.equal(unknown.connection.nativeState,'');h.Socket.state='CONNECTED';h.Socket.hasSynced=false;assert.equal(h.run().state,'waiting');});
