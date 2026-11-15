'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));

// Run the production preload and its fixed native metadata reader. Only clocks,
// Electron transport and the public native collection are isolated substitutes.
function guest({platform='whatsapp',nativeEvents=false,modelCount=1}={}) {
  let now=10000,nextId=0;
  const timers=new Map(),listeners=new Map(),ipcListeners=new Map(),sent=[],reads=[];
  const setTimer=(callback,delay=0,interval=0)=>{const id=++nextId;timers.set(id,{callback,at:now+Math.max(0,Number(delay)||0),interval});return id;};
  const window={addEventListener(type,callback){const entries=listeners.get(type)||[];entries.push(callback);listeners.set(type,entries);},removeEventListener(type,callback){listeners.set(type,(listeners.get(type)||[]).filter(value=>value!==callback));}};
  const ipcRenderer={on(channel,callback){ipcListeners.set(channel,callback);},send(channel,payload){sent.push({at:now,channel,payload:plain(payload)});},invoke(){assert.fail('Unread refresh must not invoke a service or editor');}};
  const context=vm.createContext({window,location:{origin:'https://web.whatsapp.com',href:'https://web.whatsapp.com/'},crypto:{randomUUID:()=> 'public-unread-page-token'},document:{readyState:'loading',addEventListener(){},documentElement:{}},
    MutationObserver:class{observe(){}disconnect(){}},
    require(name){assert.equal(name,'electron');return{ipcRenderer,contextBridge:{executeInMainWorld({func,args=[]}){assert.equal(func.name,'readWhatsAppUnreadInMainWorld');reads.push(now);return func(...args);}}};},
    setTimeout:(callback,delay)=>setTimer(callback,delay),clearTimeout:id=>timers.delete(id),setInterval:(callback,delay)=>setTimer(callback,delay,delay),clearInterval:id=>timers.delete(id),console});
  vm.runInContext(source,context,{filename:'chat-preload.cjs'});
  context.fixtureNow=()=>now;
  context.fixturePlatform=platform;
  context.fixtureNativeEvents=nativeEvents;
  context.fixtureModelCount=modelCount;
  vm.runInContext(`Date.now=fixtureNow;adapterName=fixturePlatform;config={settings:{readOnlyInspection:false},translation:{incoming:false,outgoing:false}};
    fixtureChat={__x_unreadCount:0,__x_archive:false,__x_mute:{expiration:0}};
    for(const key of ['body','contact','name','msgs'])Object.defineProperty(fixtureChat,key,{get(){throw Error('Unread refresh touched private content');}});
    fixtureVisits=0;fixtureListeners=new Map();
    fixtureCollection={_models:[fixtureChat,...Array.from({length:fixtureModelCount-1},()=>({__x_unreadCount:0,__x_archive:false,__x_mute:{expiration:0}}))],...(fixtureNativeEvents?{on(name,callback){const list=fixtureListeners.get(name)||new Set();list.add(callback);fixtureListeners.set(name,list);},off(name,callback){fixtureListeners.get(name)?.delete(callback);}}:{})};
    fixtureGetters={getShouldAppearInList:()=>{fixtureVisits++;return true;}};
    window.require=name=>{if(name==='WAWebChatCollection')return{ChatCollection:fixtureCollection};if(name==='WAWebFrontendChatGetters')return fixtureGetters;throw Error('Unexpected native module');};`,context);
  sent.length=0;
  const run=code=>vm.runInContext(code,context);
  return {reads,sent,timers,run,
    setCount(value){context.fixtureCount=value;run('fixtureChat.__x_unreadCount=fixtureCount');},
    publish(fast=false){context.fixtureFast=fast;run('publishWhatsAppUnread(fixtureFast)');},
    refresh(payload={pageToken:'public-unread-page-token'}){const receive=ipcListeners.get('free:chat:refresh-unread');assert.equal(typeof receive,'function','Production preload must register the limited refresh channel');receive(null,payload);},
    advance(ms){const target=now+ms;let steps=0;for(;;){const next=[...timers].filter(([,timer])=>timer.at<=target).sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];if(!next)break;assert.ok(++steps<10000,'Timer loop must remain bounded');const[id,timer]=next;now=timer.at;timers.delete(id);if(timer.interval)timers.set(id,{...timer,at:now+timer.interval});timer.callback();}now=target;},
    start(){run('scheduleScan=()=>{};publishPageState=()=>{};invalidate=()=>{};start()');},
    pagehide(){for(const callback of listeners.get('pagehide')||[])callback();},
    snapshots(){return sent.filter(event=>event.channel==='free:chat:unread').map(event=>event.payload);}
  };
}

test('普通未读读取被节流时保留一次trailing读取，不因scan与fallback错相丢失最后一次变化',()=>{
  const g=guest();g.publish();assert.deepEqual(g.reads,[10000]);
  g.advance(10);g.setCount(3);g.publish();assert.equal(g.timers.size,1);
  g.advance(989);assert.deepEqual(g.reads,[10000]);
  g.advance(1);assert.deepEqual(g.reads,[10000,11000]);assert.equal(g.snapshots().at(-1).count,3);assert.equal(g.timers.size,0);
  g.advance(2000);assert.equal(g.reads.length,2,'A trailing read must not create a new polling loop');
});

test('真实到达快请求提前已有普通timer，连续请求不推迟最早100ms读取',()=>{
  for(const platform of ['whatsapp','whatsapp-pure']){
    const g=guest({platform});g.publish();g.advance(10);g.setCount(7);g.publish();
    g.advance(10);g.refresh();g.advance(30);g.refresh();g.advance(10);g.publish();g.advance(30);g.refresh();
    assert.equal(g.timers.size,1);g.advance(9);assert.equal(g.reads.length,1);
    g.advance(1);assert.deepEqual(g.reads,[10000,10100]);assert.equal(g.snapshots().at(-1).count,7);assert.equal(g.timers.size,0);
    g.advance(1000);assert.equal(g.reads.length,2,'Superseded ordinary timer must not wake again');
  }
});

test('大量到达提示合并为有界100ms读取，未变化聚合不重复IPC且不从提示次数推算未读',()=>{
  const g=guest();g.setCount(12);g.publish();g.advance(1);
  for(let i=0;i<1000;i++)g.refresh();
  assert.equal(g.timers.size,1);g.advance(98);assert.equal(g.reads.length,1);g.advance(1);
  assert.deepEqual(g.reads,[10000,10100]);assert.equal(g.snapshots().length,1);assert.equal(g.snapshots()[0].count,12);
  g.advance(1);g.setCount(14);for(let i=0;i<1000;i++)g.refresh();g.advance(99);
  assert.deepEqual(g.reads,[10000,10100,10200]);assert.equal(g.snapshots().at(-1).count,14);assert.equal(g.timers.size,0);
});

test('快请求重新读真实聚合，保留3→5→1→0及unavailable，不改native模型或制造arrival',()=>{
  const g=guest();g.setCount(3);g.publish();
  for(const count of [5,1,0,'unknown']){g.advance(1);g.setCount(count);g.refresh();g.advance(99);}
  assert.deepEqual(g.snapshots().map(value=>value.state==='ready'?value.count:value.state),[3,5,1,0,'unavailable']);
  assert.equal(g.run('fixtureChat.__x_unreadCount'),'unknown');
  for(const event of g.sent){assert.equal(event.channel,'free:chat:unread');assert.equal(Object.hasOwn(event.payload,'body'),false);assert.equal(Object.hasOwn(event.payload,'conversationId'),false);}
});

test('WA refresh只接受当前token单字段及允许元数据配置，无关平台/旧页/额外数据不能触发WA读取',()=>{
  const g=guest();
  for(const payload of [null,[],{},'public-unread-page-token',{pageToken:'old-page-token'},{pageToken:'public-unread-page-token',count:10},{pageToken:'public-unread-page-token',text:'public fixture'}])g.refresh(payload);
  assert.deepEqual(g.reads,[]);assert.equal(g.timers.size,0);
  g.run("adapterName='custom'");g.refresh();g.run("adapterName='google-chat'");g.refresh();assert.equal(g.reads.length,0);
  g.run("adapterName='whatsapp';config.settings.readOnlyInspection=true");g.refresh();assert.equal(g.reads.length,0);assert.equal(g.timers.size,0);
  g.run('config.settings.metadataInspection=true');g.refresh();assert.equal(g.reads.length,1);assert.equal(g.snapshots().at(-1).count,0);
});
test('误把Telegram配置送入WA来源时不读取WA集合，原生Telegram快刷新由独立reader负责',()=>{
  const g=guest({platform:'telegram-k'});g.refresh();assert.equal(g.reads.length,0);assert.equal(g.snapshots().at(-1).source,'telegram-native');assert.equal(g.snapshots().at(-1).state,'unavailable');assert.equal(g.timers.size,0);
});

test('等待中的快读取重新核对元数据权限，配置改为检查态后不读模型，恢复许可后可继续',()=>{
  const g=guest();g.setCount(3);g.publish();g.advance(1);g.setCount(9);g.refresh();
  g.run('config.settings.readOnlyInspection=true');g.advance(99);
  assert.deepEqual(g.reads,[10000]);assert.equal(g.snapshots().at(-1).reason,'inspection-paused');
  assert.equal(g.snapshots().some(value=>value.count===9),false);
  g.run('config.settings.metadataInspection=true');g.advance(1);g.refresh();g.advance(99);
  assert.equal(g.reads.length,2);assert.ok(g.reads[1]>=10101&&g.reads[1]<=10200);assert.equal(g.snapshots().at(-1).count,9);
});

test('pagehide清除普通及快请求的待执行timer，旧页后续请求不读取或上报',()=>{
  for(const fast of [false,true]){
    const g=guest();g.start();g.publish();g.advance(1);g.setCount(9);g.publish(fast);assert.ok(g.timers.size>=3);
    g.pagehide();assert.equal(g.timers.size,0);const sent=g.sent.length;g.advance(5000);g.refresh();
    assert.deepEqual(g.reads,[10000]);assert.equal(g.sent.length,sent);assert.equal(g.timers.size,0);
  }
});

test('无arrival或DOM变化时普通后备仍同步read清零，快路径不取代平台真实已读语义',()=>{
  const g=guest();g.start();g.setCount(5);g.publish();g.advance(1);g.setCount(0);g.advance(999);
  assert.deepEqual(g.snapshots().map(value=>value.count),[5,0]);assert.deepEqual(g.reads,[10000,11000]);
  assert.ok(g.sent.every(event=>event.channel==='free:chat:unread'));
});

test('无事件接口的fast读取本身已完整审计，一秒fallback不额外提前全集walk',()=>{
  const g=guest();g.start();g.publish();g.advance(900);g.setCount(4);g.refresh();
  assert.deepEqual(g.reads,[10000,10900]);assert.equal(g.run('fixtureVisits'),2);
  g.advance(100);assert.deepEqual(g.reads,[10000,10900],'The ordinary tick must not repeat the full audit just 100ms later');
  g.advance(899);assert.equal(g.reads.length,2);g.advance(1);
  assert.deepEqual(g.reads,[10000,10900,11900]);assert.equal(g.run('fixtureVisits'),3);
  assert.deepEqual(Object.keys(g.snapshots().at(-1)).sort(),['count','pageToken','source','state'],'Internal scheduling metadata never crosses the original unread IPC');
});

test('有原生事件的fast只读取变动群，不推迟三秒完整audit，漏事件在期限补正',()=>{
  const g=guest({nativeEvents:true,modelCount:3});g.start();g.publish();
  for(let index=1;index<=29;index++){
    g.setCount(index);g.run("for(const callback of fixtureListeners.get('change:unreadCount'))callback(fixtureChat)");g.advance(100);g.refresh();
  }
  assert.equal(g.run('fixtureVisits'),32,'Initial three models plus 29 changed models; ordinary ticks must not rewalk all groups');assert.equal(g.snapshots().at(-1).count,29);
  g.setCount(40);g.advance(100);
  assert.equal(g.reads.at(-1),13000);assert.equal(g.run('fixtureVisits'),35);assert.equal(g.snapshots().at(-1).count,40);
  g.advance(100);g.setCount('unknown');g.run("for(const callback of fixtureListeners.get('change:unreadCount'))callback(fixtureChat)");g.refresh();
  assert.equal(g.snapshots().at(-1).state,'unavailable');assert.equal(Object.hasOwn(g.snapshots().at(-1),'count'),false);
  assert.equal(Object.hasOwn(g.snapshots().at(-1),'nextAuditAt'),false);
});

test('健康原生事件的已读、归档、静音变化无需新来信，仍在一秒常规读取中同步',()=>{
  const g=guest({nativeEvents:true,modelCount:3});g.setCount(5);g.start();g.publish();
  g.advance(1);g.setCount(0);g.run("for(const callback of fixtureListeners.get('change:unreadCount'))callback(fixtureChat)");
  g.advance(999);assert.equal(g.snapshots().at(-1).count,0);assert.equal(g.run('fixtureVisits'),4);
  g.advance(1);g.setCount(7);g.run("fixtureChat.__x_archive=true;for(const callback of fixtureListeners.get('change:archive'))callback(fixtureChat)");
  g.advance(999);assert.equal(g.snapshots().at(-1).count,0);
  g.advance(1);g.run("fixtureChat.__x_archive=false;fixtureChat.__x_mute.expiration=-1;for(const callback of fixtureListeners.get('change:mute'))callback(fixtureChat)");
  g.advance(999);assert.equal(g.snapshots().at(-1).count,0);
  g.advance(1);g.run("fixtureChat.__x_mute.expiration=0;for(const callback of fixtureListeners.get('change:mute'))callback(fixtureChat)");
  g.advance(999);assert.equal(g.snapshots().at(-1).count,7);assert.ok(g.sent.every(event=>event.channel==='free:chat:unread'));
});

test('静音到期早于下次完整审计时，普通trailing读取使用到期期限',()=>{
  const g=guest({nativeEvents:true});g.advance(900);g.setCount(5);g.run('fixtureChat.__x_mute.expiration=11');g.publish();
  assert.equal(g.snapshots().at(-1).count,0);g.advance(1);g.publish();
  g.advance(98);assert.deepEqual(g.reads,[10900]);g.advance(1);
  assert.deepEqual(g.reads,[10900,11000]);assert.equal(g.snapshots().at(-1).count,5);assert.equal(g.run('fixtureChat.__x_unreadCount'),5);
});
