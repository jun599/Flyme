'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {TelegramModuleService,registerTelegramModuleIPC,moduleURL,readSource,MAX_SOURCE_BYTES}=require('../src/telegram-module-service.cjs');
const url='https://web.telegram.org/a/assets/InputText-arbitraryBuild34.js';
const source=`
let state={}, handlers={}, actions={}, offset=0;
function getState(){return state}
function observe(name,handler){handlers[name]||(handlers[name]=[],actions[name]=(data,other)=>dispatch(name,data,other)),handlers[name].push(handler)}
function typed(){return {getGlobal:getState,setGlobal:setState,getActions:getActions,getPromiseActions:getActions,addActionHandler:observe,withGlobal:connect,execAfterActions:flush}}
const facade=typed(), globalGetter=facade.getGlobal, actionListener=facade.addActionHandler;
function selectTab(global,...[tab=tabId()]){return global.byTabId[tab]}
function listGetter(global,...[tab=tabId()]){let {messageLists:lists}=selectTab(global,tab);if(lists.length)return lists[lists.length-1]}
function serverTime(){return Math.floor(Date.now()/1000)+offset}
export {globalGetter as random1,listGetter as random2,actionListener as random3,serverTime as random4};
throw new Error('parsing must not execute');`;

test('only supported official Telegram A store and unread module URLs are accepted',()=>{
  for(const stem of ['InputText','Checkbox','animatedAssets','folderManager']){
    const asset=url.replace('InputText',stem);
    assert.equal(moduleURL(asset),asset);
  }
  for(const bad of [null,'file:///a/assets/InputText-x.js','https://web.telegram.org.evil/a/assets/InputText-x.js','https://web.telegram.org/a/assets/InputText-x.js?cookie=1','https://web.telegram.org/a/assets/other.js','https://web.telegram.org/a/assets/InputText-x.js#x','https://user:secret@web.telegram.org/a/assets/InputText-x.js'])assert.throws(()=>moduleURL(bad));
});
test('shared discovery parses off-thread once across concurrent accounts',async t=>{
  const service=new TelegramModuleService();t.after(()=>service.close());let downloads=0;
  const fetcher=async(value,options)=>{downloads++;assert.equal(value,url);assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');return new Response(source);};
  const [first,second]=await Promise.all([service.resolve(url,fetcher),service.resolve(url,fetcher)]);
  assert.equal(downloads,1);assert.equal(first,second);assert.equal(first.exports.getGlobal,'random1');assert.equal(first.capabilities.voice,false);
  assert.equal(await service.resolve(url,fetcher),first);assert.equal(downloads,1);assert.equal(service.workers.size,0);
});
test('failed download is visible and a later explicit resolve can recover',async t=>{
  const service=new TelegramModuleService();t.after(()=>service.close());
  await assert.rejects(service.resolve(url,async()=>new Response('',{status:503})),/HTTP 503/);
  assert.equal((await service.resolve(url,async()=>new Response(source))).capabilities.arrivals,true);
});

test('worker publishes independent capabilities and shares partial results without repeated parsing',async t=>{
  const service=new TelegramModuleService();t.after(()=>service.close());let downloads=0;
  const fetcher=async()=>{downloads++;return new Response(source.replace('actionListener as random3,',''));};
  const partial=await service.resolve(url,fetcher);
  assert.deepEqual(partial.capabilities,{context:true,arrivals:false,voice:false,jobs:false});
  assert.deepEqual(partial.exports,{getGlobal:'random1',getCurrentList:'random2'});
  assert.match(partial.unavailable.arrivals,/action observer export: not found/);
  assert.equal(await service.resolve(url,fetcher),partial);assert.equal(downloads,1);assert.equal(service.workers.size,0);
  const changed=await service.resolve(url.replace('arbitraryBuild34','arbitraryBuild35'),async()=>new Response(source));
  assert.equal(changed.capabilities.arrivals,true);
});

test('worker keeps event contract when context selector is missing',async t=>{
  const service=new TelegramModuleService();t.after(()=>service.close());
  const contract=await service.resolve(url,async()=>new Response(source.replace('listGetter as random2,','')));
  assert.deepEqual(contract.capabilities,{context:false,arrivals:true,voice:false,jobs:false});
  assert.deepEqual(contract.exports,{getGlobal:'random1',addActionHandler:'random3'});
  assert.match(contract.unavailable.context,/current message list: not found/);
});
test('unsupported script is rejected without running it',async t=>{
  const service=new TelegramModuleService();t.after(()=>service.close());
  await assert.rejects(service.resolve(url,async()=>new Response("throw Error('never execute');export const x=1;")),{code:'TELEGRAM_CONTRACT_UNSUPPORTED'});
});
test('source download is bounded by header and actual streamed byte size',async()=>{
  await assert.rejects(readSource(new Response('x',{headers:{'content-length':String(MAX_SOURCE_BYTES+1)}})),/source limit/);
  await assert.rejects(readSource(new Response(new Uint8Array(MAX_SOURCE_BYTES+1))),/source limit/);
});
function ipcFixture(){
  let handler,record;const frame={url:'https://web.telegram.org/a/'},contents={mainFrame:frame,isDestroyed:()=>false,session:{fetch:()=>{throw Error('unexpected fetch');}}};
  record={id:'isolated-account',view:{webContents:contents},navigationRevision:1};let selected=record,platform='telegram-z',closed=false,calls=0,release;
  registerTelegramModuleIPC({ipcMain:{handle:(channel,fn)=>{assert.equal(channel,'free:telegram:module-contract');handler=fn;}},service:{resolve:()=>{calls++;return new Promise(resolve=>{release=resolve;});}},recordFor:()=>selected,getPlatform:()=>platform,isClosing:()=>closed});
  return {record,frame,contents,event:{sender:contents,senderFrame:frame},invoke:(event,value=url)=>handler(event,value),release:()=>release({exports:{getGlobal:'read'},capabilities:{context:true}}),calls:()=>calls,setRecord:value=>{selected=value;},setPlatform:value=>{platform=value;},close:()=>{closed=true;}};
}
test('IPC rejects another frame, platform, origin, and caller before discovery',async()=>{
  const f=ipcFixture();
  assert.equal((await f.invoke({...f.event,senderFrame:{url:f.frame.url}})).ok,false);
  assert.equal((await f.invoke({...f.event,sender:{}})).ok,false);
  f.setPlatform('telegram-k');assert.equal((await f.invoke(f.event)).ok,false);
  f.setPlatform('telegram-z');f.frame.url='https://example.org/a/';assert.equal((await f.invoke(f.event)).ok,false);
  assert.equal(f.calls(),0);
});
test('late discovery cannot cross a navigation revision or replaced account view',async()=>{
  for(const change of [f=>{f.record.navigationRevision++;},f=>f.setRecord({...f.record}),f=>f.close()]){
    const f=ipcFixture(),result=f.invoke(f.event);change(f);f.release();assert.equal((await result).ok,false);
  }
});
test('current main frame receives only static contract metadata',async()=>{
  const f=ipcFixture(),promise=f.invoke(f.event);f.release();assert.deepEqual(await promise,{ok:true,url,exports:{getGlobal:'read'},capabilities:{context:true}});
});
test('shutdown closes pending work and refuses further discovery',async()=>{
  const service=new TelegramModuleService();service.close();await assert.rejects(service.resolve(url,async()=>new Response(source)),/closed/);
});
