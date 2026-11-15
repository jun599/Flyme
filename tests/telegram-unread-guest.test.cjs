'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));

// Production guest publisher, fixed bridge wrapper and virtual clock. The
// native reader is a metadata-only substitute; real DOM contracts have their
// own tests in telegram-context-preload.test.cjs.
function guest(platform='telegram-k') {
  let now=10000,nextId=0,snapshot={state:'ready',count:1},readerThrows=false;
  const timers=new Map(),events=new Map(),ipcEvents=new Map(),sent=[],reads=[];
  const timer=(callback,delay=0,interval=0)=>{const id=++nextId;timers.set(id,{callback,at:now+Math.max(0,Number(delay)||0),interval});return id;};
  const window={addEventListener(name,callback){const callbacks=events.get(name)||[];callbacks.push(callback);events.set(name,callbacks);}};window.top=window;
  const native={unread(value){assert.equal(value,platform);reads.push(now);if(readerThrows)throw Error('Native metadata unavailable');return snapshot;}};
  Object.defineProperty(window,Symbol.for('flyme.telegram.context.v1'),{value:native,configurable:true});
  const document={readyState:'loading',documentElement:{},addEventListener(){}};
  for(const key of ['body','querySelector','querySelectorAll'])Object.defineProperty(document,key,{get(){assert.fail('Unread publisher must not inspect message DOM');}});
  const ipcRenderer={on(name,callback){ipcEvents.set(name,callback);},send(channel,payload){sent.push({at:now,channel,payload:plain(payload)});},invoke(){assert.fail('Unread synchronization must not call translation, voice, RPC or send APIs');}};
  const context=vm.createContext({window,document,location:{origin:'https://web.telegram.org',href:'https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/'},crypto:{randomUUID:()=> 'public-telegram-unread-token'},
    MutationObserver:class{observe(){}disconnect(){}},require(name){assert.equal(name,'electron');return{ipcRenderer,contextBridge:{executeInMainWorld({func,args=[]}){assert.equal(func.name,'readTelegramUnreadInMainWorld');return func(...args);}}};},
    setTimeout:(callback,delay)=>timer(callback,delay),clearTimeout:id=>timers.delete(id),setInterval:(callback,delay)=>timer(callback,delay,delay),clearInterval:id=>timers.delete(id),console});
  vm.runInContext(source,context,{filename:'chat-preload.cjs'});context.fixtureNow=()=>now;context.fixturePlatform=platform;
  const run=code=>vm.runInContext(code,context);
  run("Date.now=fixtureNow;adapterName=fixturePlatform;config={settings:{readOnlyInspection:false},translation:{incoming:false,outgoing:false}};");sent.length=0;
  return {reads,sent,timers,run,window,context,
    snapshot(value){snapshot=value;},readerThrows(value){readerThrows=value;},
    publish(){run('publishTelegramUnread()');},
    refresh(payload={pageToken:'public-telegram-unread-token'}){ipcEvents.get('free:chat:refresh-unread')(null,payload);},
    advance(ms){const target=now+ms;let steps=0;for(;;){const next=[...timers].filter(([,item])=>item.at<=target).sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];if(!next)break;assert.ok(++steps<10000,'Timer loop must stay bounded');const[id,item]=next;now=item.at;timers.delete(id);if(item.interval)timers.set(id,{...item,at:now+item.interval});item.callback();}now=target;},
    start(){run('scheduleScan=()=>{};publishPageState=()=>{};invalidate=()=>{};start()');},
    pagehide(){for(const callback of events.get('pagehide')||[])callback();},
    snapshots(){return sent.filter(value=>value.channel==='free:chat:unread').map(value=>value.payload);}
  };
}

test('Telegram K/Z未打开聊天且收发翻译关闭时，固定桥仍同步原生未读元数据',()=>{
  for(const platform of ['telegram-k','telegram-z']){
    const g=guest(platform);g.publish();
    assert.deepEqual(g.reads,[10000]);assert.deepEqual(g.snapshots(),[{pageToken:'public-telegram-unread-token',source:'telegram-native',state:'ready',count:1}]);
    assert.equal(g.run('context.conversationId'),'');assert.ok(g.sent.every(value=>value.channel==='free:chat:unread'));
  }
});

test('Telegram共用一秒节流并保留末次变化，重复scan不重复IPC或另建轮询',()=>{
  const g=guest();g.publish();g.advance(10);g.snapshot({state:'ready',count:3});
  for(let i=0;i<1000;i++)g.publish();assert.equal(g.timers.size,1);g.advance(989);assert.equal(g.reads.length,1);
  g.advance(1);assert.deepEqual(g.reads,[10000,11000]);assert.equal(g.snapshots().at(-1).count,3);assert.equal(g.timers.size,0);
  g.advance(1000);g.publish();assert.equal(g.reads.length,3);assert.equal(g.snapshots().length,2);
  g.advance(5000);assert.equal(g.reads.length,3);
});

test('Telegram fast完整读取继续以该次读取为准安排下次普通读取',()=>{
  const g=guest();g.start();g.publish();g.advance(900);g.refresh();
  assert.deepEqual(g.reads,[10000,10900]);g.advance(100);
  assert.deepEqual(g.reads,[10000,10900]);g.advance(900);
  assert.deepEqual(g.reads,[10000,10900,11900]);
});

test('Telegram计数1→3→0与不可用分别上报，不把计数变化当来信或触发服务',()=>{
  for(const platform of ['telegram-k','telegram-z']){
    const g=guest(platform);g.publish();
    for(const value of [{state:'ready',count:3},{state:'ready',count:0},{state:'unavailable',reason:'models-unconfirmed'}]){g.advance(1000);g.snapshot(value);g.publish();}
    assert.deepEqual(g.snapshots().map(value=>value.state==='ready'?value.count:value.state),[1,3,0,'unavailable']);
    assert.equal(Object.hasOwn(g.snapshots().at(-1),'count'),false);assert.ok(g.sent.every(value=>value.channel==='free:chat:unread'));
    assert.ok(g.sent.every(value=>!Object.hasOwn(value.payload,'body')&&!Object.hasOwn(value.payload,'conversationId')&&!Object.hasOwn(value.payload,'newIncoming')));
  }
});

test('普通只读暂停原生读取，元数据检查允许，恢复权限与停止页面及时生效',()=>{
  const g=guest();g.run('config.settings.readOnlyInspection=true');g.publish();assert.equal(g.reads.length,0);assert.equal(g.snapshots().at(-1).reason,'inspection-paused');
  g.run('config.settings.metadataInspection=true');g.advance(1000);g.publish();assert.equal(g.reads.length,1);assert.equal(g.snapshots().at(-1).count,1);
  g.start();g.advance(1);g.snapshot({state:'ready',count:9});g.publish();assert.ok(g.timers.size>=3);
  g.pagehide();assert.equal(g.timers.size,0);const sent=g.sent.length;g.advance(5000);g.publish();assert.equal(g.sent.length,sent);assert.equal(g.reads.length,1);
});

test('Telegram native到达复用100ms快刷新，WA wrapper及无关平台不读取Telegram模型或制造提醒',()=>{
  const g=guest();g.refresh();g.run('publishWhatsAppUnread(true)');assert.deepEqual(g.reads,[10000]);assert.equal(g.timers.size,0);
  g.run("adapterName='custom';publishTelegramUnread()");assert.equal(g.reads.length,1);
  g.run("adapterName='telegram-k'");g.advance(1);g.snapshot({state:'ready',count:3});g.refresh();assert.equal(g.timers.size,1);
  for(let i=0;i<100;i++)g.refresh();g.advance(99);assert.deepEqual(g.reads,[10000,10100]);assert.equal(g.snapshots().at(-1).count,3);assert.equal(g.timers.size,0);
  assert.ok(g.sent.every(value=>value.channel==='free:chat:unread'),'Fast native-count refresh must not itself create arrival or translation traffic');
});

test('固定Telegram桥拒绝非官方origin/子frame，缺失或异常reader不伪造0',()=>{
  for(const mode of ['origin','frame','missing','throws']){
    const g=guest();
    if(mode==='origin')g.run("location.origin='https://web.telegram.org.attacker.invalid'");
    if(mode==='frame')g.window.top={};
    if(mode==='missing')delete g.window[Symbol.for('flyme.telegram.context.v1')];
    if(mode==='throws')g.readerThrows(true);
    g.publish();const result=g.snapshots().at(-1);assert.equal(result.state,'unavailable');assert.equal(Object.hasOwn(result,'count'),false);
    assert.equal(result.reason,['origin','frame'].includes(mode)?'origin-unconfirmed':'module-unavailable');assert.equal(g.reads.length,mode==='throws'?1:0);
  }
});

test('无DOM变化的一秒后备仍读取Telegram原生清零，停止后无残留timer',()=>{
  const g=guest('telegram-z');g.start();g.publish();g.advance(1);g.snapshot({state:'ready',count:0});g.advance(999);
  assert.deepEqual(g.snapshots().map(value=>value.count),[1,0]);assert.deepEqual(g.reads,[10000,11000]);g.pagehide();assert.equal(g.timers.size,0);
});
