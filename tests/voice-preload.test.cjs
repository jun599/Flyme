'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const source=fs.readFileSync(require.resolve('../src/voice-preload.cjs'),'utf8'),pageSource=source.slice(0,source.indexOf('(function startVoiceAdapter'));
const fixtureBytes=Uint8Array.of(79,103,103,83,1);
class Row {
  constructor(attributes={}){this.attributes={...attributes};this.isConnected=true;}
  getAttribute(key){return this.attributes[key]??null;}
  setAttribute(key,value){this.attributes[key]=value;}
  removeAttribute(key){delete this.attributes[key];}
  getClientRects(){return this.isConnected?[{}]:[];}
}
function fixture(platform='whatsapp') {
  const wa=platform!=='telegram-k',peer=wa?'123456789@lid':'123456789';
  const nativeId={_serialized:`false_${peer}_PUBLICVOICE`,id:'PUBLICVOICE',remote:{_serialized:peer},fromMe:false};
  const doc={id:'87654321',type:'voice',mime_type:'audio/ogg',size:fixtureBytes.length};
  const message=wa?{id:nativeId,type:'ptt',mimetype:'audio/ogg; codecs=opus',size:fixtureBytes.length,mediaData:{mediaStage:'RESOLVED'},mediaObject:{filehash:'fixture-hash'}}:{peerId:peer,mid:42,media:{document:doc}};
  for(const key of ['body','caption','name','notifyName','contact'])Object.defineProperty(message,key,{get(){throw new Error('private text must never be read');}});
  const row=new Row(wa?{'data-id':'PUBLICVOICE'}:{'data-mid':'42','data-peer-id':peer});
  if(wa)Object.defineProperty(row,'__reactProps$fixture',{value:{msg:message}});else row.message=message;
  const calls=[],blob=new Blob([fixtureBytes],{type:'audio/ogg'}),messages={get:key=>key===nativeId._serialized?message:undefined};
  const cache={get:hash=>{calls.push({type:'cache',hash});return blob;}};
  message.downloadMedia=async options=>{calls.push({type:'download',options});};
  const manager={async downloadMedia(options){assert.equal(this,manager);calls.push({type:'download',options});return blob;}};
  const window=wa?{require:name=>{if(name==='WAWebCollections')return {Msg:messages};if(name==='WAWebMediaInMemoryBlobCache')return {InMemoryMediaBlobCache:cache};throw new Error('Unknown module');}}:{appDownloadManager:manager};
  const rows=[row],context=vm.createContext({window,location:{origin:wa?'https://web.whatsapp.com':'https://web.telegram.org',pathname:wa?'/':'/k/'},document:{querySelectorAll:()=>rows},crypto:{randomUUID},Blob,Uint8Array,Map,Set,Promise,Date,fetch:()=>{throw new Error('No URL fetch allowed');}});
  vm.runInContext(pageSource,context);const page=context.reconcileVoiceInMainWorld;
  const command=(action,anchor)=>page({action,platform,pageToken:'public-voice-page',conversationId:peer,anchor});
  return {platform,peer,nativeId,doc,message,row,calls,blob,messages,cache,manager,window,rows,context,page,command};
}
async function extract(h,anchor){for(let i=0;i<20;i++){await new Promise(setImmediate);const result=h.command('poll',anchor);if(result.state!=='pending')return result;}throw new Error('fixture did not settle');}

test('双WA原生对象绑定下载callee准确，scan不下载，只在start后读取有界Blob',async()=>{
  for(const platform of ['whatsapp','whatsapp-pure']) {
    const h=fixture(platform),snapshot=h.command('scan');assert.equal(snapshot.state,'ready');assert.equal(snapshot.items.length,1);assert.equal(h.calls.length,0);
    const anchor=snapshot.items[0].anchor;assert.equal(h.command('validate',anchor).state,'current');assert.equal(h.command('start',anchor).state,'pending');
    const result=await extract(h,anchor);assert.equal(result.state,'ready');assert.deepEqual(result.data,fixtureBytes);assert.equal(result.mimeType,'audio/ogg');
    assert.equal(JSON.stringify(h.calls[0]),JSON.stringify({type:'download',options:{downloadEvenIfExpensive:true,rmrReason:1,isUserInitiated:true}}));
    assert.equal(h.calls[1].type,'cache');assert.equal(h.command('poll',anchor).state,'consumed');assert.equal(Object.keys(result).some(key=>/url|peer|key|body|contact|model/.test(key)),false);
  }
});

test('WA媒体缓存缺失使用固定forceToBlob原生回退，prototypegetter保留receiver',async()=>{
  const h=fixture();h.cache.get=()=>undefined;h.message.mediaObject.mediaBlob={forceToBlob:()=>h.blob};
  delete h.message.id;const prototype={get id(){assert.equal(this,h.message);return h.nativeId;}};Object.setPrototypeOf(h.message,prototype);
  const anchor=h.command('scan').items[0].anchor;h.command('start',anchor);assert.equal((await extract(h,anchor)).state,'ready');
});

test('TGK绑定audio节点message/peer/mid/doc，固定appDownloadManager取Blob，不构造或接受URL',async()=>{
  const h=fixture('telegram-k'),snapshot=h.command('scan'),anchor=snapshot.items[0].anchor;assert.equal(h.calls.length,0);
  h.command('start',anchor);const result=await extract(h,anchor);assert.equal(result.state,'ready');assert.deepEqual(result.data,fixtureBytes);assert.equal(h.calls.length,1);assert.equal(h.calls[0].options.media,h.doc);assert.deepEqual(Object.keys(h.calls[0].options),['media']);
  h.doc.type='video';assert.equal(h.command('validate',anchor).state,'unavailable');
});

test('丢失模块/原生callee/collection身份/音频类型/可信大小不会给出假可用按钮',()=>{
  for(const change of [h=>delete h.window.require,h=>h.message.downloadMedia=null,h=>h.messages.get=()=>({...h.message}),h=>h.message.type='chat',h=>h.message.size=25_000_001,h=>h.message.size=undefined,h=>h.row.setAttribute('data-id','other'),h=>h.nativeId.remote._serialized='other@lid']) {
    const h=fixture();change(h);const result=h.command('scan');assert.equal(result.state==='unavailable'||result.items.length===0,true);assert.equal(h.calls.length,0);
  }
  const tg=fixture('telegram-k');delete tg.window.appDownloadManager;assert.equal(tg.command('scan').state,'unavailable');assert.equal(tg.calls.length,0);
});

test('旧对象/重用气泡/移出当前会话在下载后失效，晚Blob不交给host',async()=>{
  for(const change of [h=>h.row.isConnected=false,h=>h.message.id={...h.nativeId},h=>h.nativeId.remote._serialized='different@lid',h=>h.message.type='video']) {
    const h=fixture();let resolve;h.message.downloadMedia=()=>new Promise(done=>{resolve=done;});const anchor=h.command('scan').items[0].anchor;h.command('start',anchor);await new Promise(setImmediate);change(h);resolve();await new Promise(setImmediate);assert.equal(h.command('poll',anchor).state,'unavailable');
  }
  const tg=fixture('telegram-k');let resolve;tg.manager.downloadMedia=()=>new Promise(done=>{resolve=done;});const anchor=tg.command('scan').items[0].anchor;tg.command('start',anchor);await new Promise(setImmediate);tg.row.message={...tg.message};resolve(tg.blob);await new Promise(setImmediate);assert.equal(tg.command('poll',anchor).state,'unavailable');
});

test('取消/disable/nonce或会话变化清除临时字节和DOM锚点，原生共享下载不被cancel',async()=>{
  const h=fixture('telegram-k');let resolve,cancelled=false;h.manager.downloadMedia=()=>{const promise=new Promise(done=>{resolve=done;});promise.cancel=()=>{cancelled=true;};return promise;};
  const anchor=h.command('scan').items[0].anchor;h.command('start',anchor);await new Promise(setImmediate);assert.equal(h.command('cancel',anchor).state,'cancelled');resolve(h.blob);await new Promise(setImmediate);assert.equal(h.command('poll',anchor).state,'unavailable');assert.equal(cancelled,false);
  h.command('disable');assert.equal(h.row.getAttribute('data-free-voice-anchor'),null);
  const old=h.command('scan').items[0].anchor;h.page({action:'scan',platform:h.platform,pageToken:'different-page-token',conversationId:h.peer});assert.equal(h.command('validate',old).state,'unavailable');
});

test('原生下载失败/未解密/超限Blob明确不可用，不返回模拟数据',async()=>{
  for(const change of [h=>h.message.downloadMedia=async()=>{throw new Error('download failed');},h=>h.message.mediaData.mediaStage='REUPLOADING',h=>h.message.mediaData.mediaStage='FETCHING',h=>h.cache.get=()=>new Blob([new Uint8Array(25_000_001)])]) {
    const h=fixture();change(h);const anchor=h.command('scan').items[0].anchor;h.command('start',anchor);const result=await extract(h,anchor);assert.equal(result.state,'unavailable');assert.equal(result.data,undefined);
  }
});

test('origin及TGK路径严格限制；普通文本/不存在语音不会触发下载或读取正文',()=>{
  for(const [platform,origin,pathname]of [['whatsapp','https://web.whatsapp.com.evil.test','/'],['telegram-k','https://web.telegram.org','/a/'],['telegram-z','https://web.telegram.org','/z/']]) {
    const h=fixture(platform);h.context.location.origin=origin;h.context.location.pathname=pathname;assert.equal(h.command('scan').state,'unavailable');assert.equal(h.calls.length,0);
  }
  const h=fixture();h.rows.length=0;const result=h.command('scan');assert.equal(result.state,'ready');assert.equal(result.items.length,0);assert.equal(h.calls.length,0);
});

class UIElement extends Row {
  constructor(tag){super();this.tagName=tag;this.isConnected=false;this.children=[];this.style={};this.listeners=new Map();this.textContent='';this.hidden=false;this.disabled=false;this.parentElement=null;}
  addEventListener(name,callback){this.listeners.set(name,callback);}
  append(...nodes){for(const node of nodes){node.parentElement=this;node.isConnected=this.isConnected;this.children.push(node);}}
  remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(node=>node!==this);this.parentElement=null;this.isConnected=false;for(const child of this.children)child.isConnected=false;}
}
function uiFixture(t,platform='whatsapp',overrides={}) {
  const h=fixture(platform),channels=new Map(),sent=[],invoked=[],timers=new Map(),window={};let nextTimer=1;
  window.top=window;window.addEventListener=(name,callback)=>channels.set('window:'+name,callback);
  h.row.children=[];h.row.append=(...nodes)=>{for(const node of nodes){node.parentElement=h.row;node.isConnected=true;for(const child of node.children)child.isConnected=true;h.row.children.push(node);}};
  const ipcRenderer={on:(name,callback)=>channels.set(name,callback),send:(name,payload)=>sent.push({name,payload}),invoke:async(name,payload)=>{invoked.push({name,payload});if(name==='free:voice:begin')return {requestId:'public-voice-request'};if(overrides.invoke)return overrides.invoke(name,payload);return {transcript:'Public transcript',text:'公开译文',cacheSaved:true};}};
  const context=vm.createContext({window,process:{isMainFrame:true},require:name=>{assert.equal(name,'electron');return {ipcRenderer,contextBridge:{executeInMainWorld:({args})=>h.page(args[0])}};},document:{createElement:tag=>new UIElement(tag),querySelectorAll:selector=>{const match=selector.match(/^\[data-free-voice-anchor="([-\w]+)"\]$/);return match&&h.row.getAttribute('data-free-voice-anchor')===match[1]?[h.row]:[];}},crypto:{randomUUID},Uint8Array,setInterval:callback=>{const id=nextTimer++;timers.set(id,callback);return id;},clearInterval:id=>timers.delete(id)});
  vm.runInContext(source,context);
  const emit=(name,payload)=>channels.get(name)?.({},payload),config={platform,conversationKey:platform+':'+h.peer,configRevision:1,translation:{from:'auto',to:'zh',fontSize:16,fontColor:'#18a058'},settings:{readOnlyInspection:false}};
  emit('free:voice:challenge',{challenge:'public-voice-challenge'});emit('free:chat:config',config);
  const tick=async()=>{await new Promise(setImmediate);for(const callback of [...timers.values()])callback();await new Promise(setImmediate);};
  const click=(element,trusted=true)=>element.listeners.get('click')({isTrusted:trusted,preventDefault(){},stopPropagation(){}});
  t.after(()=>channels.get('window:pagehide')?.());
  return {...h,sent,invoked,emit,config,timers,tick,click,controls:()=>{const wrapper=h.row.children[0];return {wrapper,button:wrapper?.children[0],cancel:wrapper?.children[1],output:wrapper?.children[2]};}};
}

test('隔离preload只有可信逐消息点击可触发native→HTTP桥，纯字号/颜色变更保留完成节点',async t=>{
  const h=uiFixture(t),control=h.controls();assert.ok(control.button);assert.equal(h.calls.length,0);assert.equal(h.invoked.length,0);
  await h.click(control.button,false);assert.equal(h.invoked.length,0);assert.equal(h.calls.length,0);
  const running=h.click(control.button);for(let i=0;i<5;i++)await h.tick();await running;
  assert.equal(h.invoked.map(entry=>entry.name).join(','),'free:voice:begin,free:voice:transcribe');assert.equal(h.calls.filter(call=>call.type==='download').length,1);assert.equal(control.output.textContent,'原文：Public transcript\n译文：公开译文');
  h.emit('free:chat:config',{...h.config,configRevision:2,translation:{...h.config.translation,fontSize:23,fontColor:'#123456'}});
  assert.equal(h.controls().wrapper,control.wrapper);assert.equal(control.output.textContent,'原文：Public transcript\n译文：公开译文');assert.equal(control.output.style.fontSize,'23px');assert.equal(control.output.style.color,'#123456');assert.equal(h.invoked.length,2);
  const ready=h.sent.find(entry=>entry.name==='free:voice:ready').payload;
  h.emit('free:voice:clear',{...ready,challenge:'stale-challenge'});assert.match(control.output.textContent,/Public transcript/);
  h.emit('free:voice:clear',ready);assert.equal(control.output.textContent,'');assert.equal(h.controls().wrapper,control.wrapper);assert.equal(h.invoked.length,2);
});

test('隔离preload取消读取/配置变化拒绝旧结果；只读和缺模块不显示假按钮',async t=>{
  const h=uiFixture(t);let resolve;h.message.downloadMedia=()=>new Promise(done=>{resolve=done;});const control=h.controls(),running=h.click(control.button);await h.tick();
  h.click(control.cancel);await running;assert.equal(control.output.textContent,'已取消');resolve();await h.tick();assert.equal(h.invoked.filter(entry=>entry.name==='free:voice:transcribe').length,0);
  h.emit('free:chat:config',{...h.config,configRevision:2,settings:{readOnlyInspection:true}});assert.equal(h.row.children.length,0);assert.equal(h.invoked.filter(entry=>entry.name==='free:voice:transcribe').length,0);
  const unavailable=uiFixture(t,'telegram-k');delete unavailable.window.appDownloadManager;await unavailable.tick();assert.equal(unavailable.row.children.length,0);assert.equal(unavailable.sent.at(-1).payload.state,'unavailable');assert.equal(unavailable.invoked.length,0);
});

test('隔离preload文字结果保留缓存失败说明，服务在途切换语言不将旧译文画到新会话',async t=>{
  const h=uiFixture(t,'whatsapp',{invoke:async()=>({transcript:'Fixture transcript',text:'Fixture translation',cacheSaved:false})});const control=h.controls(),running=h.click(control.button);for(let i=0;i<5;i++)await h.tick();await running;assert.match(control.output.textContent,/缓存保存失败/);
  let resolve;const pending=uiFixture(t,'whatsapp',{invoke:()=>new Promise(done=>{resolve=done;})}),old=pending.controls(),request=pending.click(old.button);for(let i=0;i<5;i++)await pending.tick();
  pending.emit('free:chat:config',{...pending.config,configRevision:2,translation:{...pending.config.translation,to:'en'}});resolve({transcript:'old',text:'old translation'});await request;assert.equal(old.wrapper.isConnected,false);assert.equal(pending.controls().output.textContent,'');assert.equal(pending.sent.some(entry=>entry.name==='free:voice:cancel'),true);
});
