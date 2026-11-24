'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {TelegramLocalizationBridge,statusOf,telegramURL}=require('../src/telegram-localization-bridge.cjs');
const intentId='11111111-1111-4111-8111-111111111111';
const defer=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function harness({enabled=true,readOnly=false,url='https://web.telegram.org/k/',platform='telegram-k'}={}){
  const contents=new EventEmitter();contents.mainFrame={url};contents.getURL=()=>contents.mainFrame.url;contents.isDestroyed=()=>false;contents.loading=false;contents.isLoadingMainFrame=()=>contents.loading;
  const record={id:'public-a',navigationRevision:1,view:{webContents:contents}},account={id:record.id,platform,isOff:false},views=new Map([[record.id,record]]),timers=new Set(),calls=[],reports=[];let intent=enabled?{id:intentId,revision:1}:null,claims=0,claimFailure=false,handler;
  const settings={enabled,readOnly};const bridge=new TelegramLocalizationBridge({views,getAccount:()=>account,getEnabled:()=>settings.enabled,isReadOnly:()=>settings.readOnly,getIntent:()=>intent,claimAccount:()=>{if(claimFailure)throw Error('Public journal write failure');claims++;return {...intent,bootstrap:claims===1};},run:(record,input)=>{calls.push({...input});return handler?handler(record,input):{...receipt(input),state:'ready',appliedLanguage:'zh-hans',persisted:true,markerEstablished:true};},onState:(record,status)=>reports.push(status),setTimer:(fn,ms)=>{const timer={fn,ms};timers.add(timer);return timer;},clearTimer:timer=>timers.delete(timer)});
  bridge.register(record);const entry=()=>bridge.entries.get(record.id),tick=()=>bridge.tick(entry());
  return {bridge,record,account,views,contents,timers,calls,reports,settings,entry,tick,setIntent:value=>intent=value,setHandler:value=>handler=value,setClaimFailure:value=>claimFailure=value,get claims(){return claims;}};
}
const receipt=input=>({accountId:input.accountId,intentId:input.intentId,revision:input.revision,state:'waiting',code:'',markerEstablished:false});

test('取消TG导航重新启动语言观察，旧操作回执无效，重复stop不重置新观察',async()=>{
 const h=harness(),gate=defer();h.contents.emit('dom-ready');h.setHandler(()=>gate.promise);const old=h.tick();
 h.contents.loading=true;h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});h.contents.emit('did-stop-loading');assert.equal(h.timers.size,0);
 h.contents.loading=false;h.contents.emit('did-stop-loading');assert.equal(h.timers.size,1);assert.equal([...h.timers][0].ms,0);const epoch=h.entry().epoch;
 h.contents.emit('did-stop-loading');assert.equal(h.entry().epoch,epoch);assert.equal(h.timers.size,1);
 gate.resolve({...receipt(h.calls[0]),state:'ready',appliedLanguage:'zh-hans'});await old;assert.equal(h.record.telegramLocalization,null);
 h.setHandler((_record,input)=>({...receipt(input),state:'ready',appliedLanguage:'zh-hans'}));await h.tick();assert.equal(h.record.telegramLocalization.state,'ready');assert.equal(h.calls.length,2);h.bridge.close();
});

test('TG已提交新文档或frame/URL改变不得恢复旧观察，正常dom-ready和同文档不会重复初始化',()=>{
 for(const change of [h=>{h.contents.mainFrame={url:h.contents.mainFrame.url};},h=>{h.contents.mainFrame.url+='other';},h=>h.contents.emit('did-navigate'),h=>h.contents.emit('dom-ready'),h=>h.bridge.close(),h=>h.settings.readOnly=true,h=>h.account.isOff=true,h=>h.views.clear()]){
  const h=harness();h.contents.emit('dom-ready');h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});change(h);const timers=h.timers.size,epoch=h.entry()?.epoch;h.contents.emit('did-stop-loading');assert.equal(h.timers.size,timers);assert.equal(h.entry()?.epoch,epoch);h.bridge.close();
 }
 const h=harness();h.contents.emit('dom-ready');h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:true});const epoch=h.entry().epoch;h.contents.emit('did-stop-loading');assert.equal(h.entry().epoch,epoch);assert.equal(h.timers.size,1);h.bridge.close();
});

test('默认false无历史意图、readonly、非TGK和非精确来源均不会调用网页语言函数',async()=>{
  const disabled=harness({enabled:false});await disabled.tick();assert.deepEqual(disabled.record.telegramLocalization,{state:'off'});assert.equal(disabled.calls.length,0);assert.equal(disabled.claims,0);
  for(const options of [{readOnly:true},{url:'https://web.telegram.org/z/'},{url:'https://web.telegram.org.evil.example/k/'},{url:'http://web.telegram.org/k/'}]){const h=harness(options);await h.tick();assert.equal(h.calls.length,0);assert.equal(h.claims,0);h.bridge.close();}
  const other=harness({platform:'whatsapp'});assert.equal(other.entry(),undefined);assert.equal(telegramURL('https://web.telegram.org/k'),true);
});

test('先保存host接管声明再给予一次bootstrap；已建marker后不再授予',async()=>{
  const h=harness();h.setClaimFailure(true);await h.tick();assert.equal(h.calls.length,0);assert.equal(h.record.telegramLocalization.state,'error');
  h.setClaimFailure(false);await h.tick();assert.equal(h.calls.length,1);assert.equal(h.calls[0].bootstrap,true,'失败不落盘接管声明，首次成功重试才授予bootstrap');
  const fresh=harness();await fresh.tick();assert.equal(fresh.calls[0].bootstrap,true);assert.equal(fresh.record.telegramLocalization.state,'ready');await fresh.tick();assert.equal(fresh.calls[1].bootstrap,false);assert.equal(fresh.claims,1);fresh.bridge.close();h.bridge.close();
});

test('bootstrap在有效marker回执前保留，重复poll不重写claim；声明失败可显式重试',async()=>{
  const h=harness();h.setHandler((_record,input)=>receipt(input));await h.tick();await h.tick();assert.equal(h.claims,1);assert.equal(h.calls.every(call=>call.bootstrap),true);
  h.setHandler((_record,input)=>({...receipt(input),markerEstablished:true}));await h.tick();await h.tick();assert.equal(h.calls.at(-1).bootstrap,false);h.bridge.close();
});

test('保存新意图发生在await期间，旧ready不写回，下一次发送新revision和Off',async()=>{
  const h=harness(),gate=defer();h.setHandler(()=>gate.promise);const first=h.tick();assert.equal(h.calls.length,1);
  h.settings.enabled=false;h.setIntent({id:intentId,revision:2});h.bridge.update();gate.resolve({...receipt(h.calls[0]),state:'ready',appliedLanguage:'zh-hans',markerEstablished:true});await first;
  assert.notEqual(h.record.telegramLocalization.state,'ready');assert.ok([...h.timers].some(timer=>timer.ms===0));
  h.setHandler((_record,input)=>({...receipt(input),state:'off',appliedLanguage:'en',persisted:true}));await h.tick();assert.equal(h.calls.at(-1).revision,2);assert.equal(h.calls.at(-1).enabled,false);assert.equal(h.record.telegramLocalization.state,'off');h.bridge.close();
});

test('旧frame、导航、替换view或销毁后的回执均不更新当前记录',async t=>{
  for(const change of ['frame','navigation','view','destroy'])await t.test(change,async()=>{
    const h=harness(),gate=defer();h.setHandler(()=>gate.promise);const pending=h.tick();
    if(change==='frame')h.contents.mainFrame={url:'https://web.telegram.org/k/'};
    else if(change==='navigation'){h.record.navigationRevision++;h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});}
    else if(change==='view')h.views.set(h.record.id,{id:h.record.id,view:{webContents:h.contents}});
    else h.contents.emit('destroyed');
    gate.resolve({...receipt(h.calls[0]),state:'ready',appliedLanguage:'zh-hans',markerEstablished:true});await pending;
    assert.notEqual(h.record.telegramLocalization?.state,'ready');h.bridge.close();
  });
});

test('同文档导航会重新检查，未响应仅报错而不释放旧executeJS guard或重复调用',async()=>{
  const h=harness(),gate=defer();h.setHandler(()=>gate.promise);const first=h.tick(),watchdog=[...h.timers].find(timer=>timer.ms===10000);assert.ok(watchdog);watchdog.fn();assert.equal(h.record.telegramLocalization.state,'error');
  h.bridge.update();await h.tick();assert.equal(h.calls.length,1);gate.resolve({...receipt(h.calls[0]),state:'waiting'});await first;
  h.record.navigationRevision++;h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:true});assert.equal(h.record.telegramLocalization,null);assert.ok([...h.timers].some(timer=>timer.ms===0));h.bridge.close();assert.equal(h.timers.size,0);
});

test('保存Off后旧revision超时及reject均不污染新状态，也不提前释放在途guard',async()=>{
  const h=harness(),gate=defer();h.setHandler(()=>gate.promise);const work=h.tick(),oldWatchdog=[...h.timers].find(timer=>timer.ms===10000);
  h.settings.enabled=false;h.setIntent({id:intentId,revision:2});h.bridge.update();assert.equal(h.record.telegramLocalization.state,'restoring');const reports=h.reports.length;
  oldWatchdog.fn();assert.equal(h.reports.length,reports);assert.ok(h.entry().pending);await h.tick();assert.equal(h.calls.length,1);
  gate.reject(new Error('Public old-revision failure'));await work;assert.equal(h.reports.length,reports);assert.equal(h.record.telegramLocalization.state,'restoring');assert.equal(h.entry().pending,null);h.bridge.close();
});

test('状态协议拒绝错误身份/版本、伪中文ready、额外数据和getter，原因不透传网页错误',()=>{
  const input={accountId:'public-a',intentId,revision:1};const valid={...receipt(input),state:'ready',appliedLanguage:'zh-hans',baselineLanguage:'fr',persisted:true};assert.equal(statusOf(valid,input).appliedLanguage,'zh-hans');
  for(const patch of [{accountId:'other'},{revision:2},{state:'ready',appliedLanguage:'en'},{secret:'must-not-transfer'},{markerEstablished:'true'},{code:'https://private.example/query'}])assert.throws(()=>statusOf({...valid,...patch},input),/invalid-native/);
  let read=false;const getter={...valid};Object.defineProperty(getter,'code',{get(){read=true;return 'private';}});assert.throws(()=>statusOf(getter,input));assert.equal(read,false);
  assert.equal(statusOf({...valid,code:'unknown-native-error'},input).reason.includes('unknown-native-error'),false);
  assert.equal(Object.hasOwn(statusOf({...valid,code:'applied-and-stored'},input),'reason'),false);
});
