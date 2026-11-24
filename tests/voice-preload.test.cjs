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
  const message=wa?{id:nativeId,type:'ptt',mimetype:'audio/ogg; codecs=opus',size:fixtureBytes.length,__x_t:Math.floor(Date.now()/1000)-10,mediaData:{mediaStage:'RESOLVED'},mediaObject:{filehash:'fixture-hash'}}:{peerId:peer,mid:42,pFlags:{},date:Math.floor(Date.now()/1000)-10,media:{document:doc}};
  for(const key of ['body','caption','name','notifyName','contact'])Object.defineProperty(message,key,{get(){throw new Error('private text must never be read');}});
  const row=new Row(wa?{'data-id':'PUBLICVOICE'}:{'data-mid':'42','data-peer-id':peer});
  if(wa)Object.defineProperty(row,'__reactProps$fixture',{value:{msg:message}});else row.message=message;
  const listeners=new Map(),socketListeners=new Map(),byKey=new Map([[nativeId._serialized,message]]),calls=[],blob=new Blob([fixtureBytes],{type:'audio/ogg'}),messages={get:key=>byKey.get(key),on(event,callback){listeners.set(event,callback);},off(event,callback){if(listeners.get(event)===callback)listeners.delete(event);}},socket={state:'CONNECTED',hasSynced:true,on(event,callback){socketListeners.set(event,callback);},off(event,callback){if(socketListeners.get(event)===callback)socketListeners.delete(event);}};
  const cache={get:hash=>{calls.push({type:'cache',hash});return blob;}};
  message.downloadMedia=async options=>{calls.push({type:'download',options});};
  const manager={async downloadMedia(options){assert.equal(this,manager);calls.push({type:'download',options});return blob;}};
  const window=wa?{require:name=>{if(name==='WAWebCollections')return {Msg:messages};if(name==='WAWebSocketModel')return {Socket:socket};if(name==='WAWebMediaInMemoryBlobCache')return {InMemoryMediaBlobCache:cache};throw new Error('Unknown module');}}:{appDownloadManager:manager};
  const rows=[row],context=vm.createContext({window,location:{origin:wa?'https://web.whatsapp.com':'https://web.telegram.org',pathname:wa?'/':'/k/'},document:{querySelectorAll:()=>rows},crypto:{randomUUID},Blob,Uint8Array,Map,Set,Promise,Date,fetch:()=>{throw new Error('No URL fetch allowed');}});
  vm.runInContext(pageSource,context);const page=context.reconcileVoiceInMainWorld;
  const command=(action,anchor,automatic=false)=>page({action,platform,pageToken:'public-voice-page',conversationId:peer,anchor,automatic});
  let sequence=100;function addVoice({fresh=true,self=false,timestamp=Math.floor(Date.now()/1000)}={}){const mid=++sequence,id={_serialized:`${self}_${peer}_PUBLICVOICE${mid}`,id:'PUBLICVOICE'+mid,remote:{_serialized:peer},fromMe:self},nextDoc={...doc,id:String(mid)},next=wa?{...message,id,isNewMsg:fresh,__x_t:timestamp}:{peerId:peer,mid,pFlags:self?{out:true}:{},date:timestamp,media:{document:nextDoc}},nextRow=new Row(wa?{'data-id':id._serialized}:{'data-mid':String(mid),'data-peer-id':peer});if(wa){Object.defineProperty(nextRow,'__reactProps$fixture',{value:{msg:next}});byKey.set(id._serialized,next);listeners.get('add')?.(next);}else nextRow.message=next;rows.push(nextRow);return{row:nextRow,message:next,nativeId:id,doc:nextDoc};}
  return {platform,peer,nativeId,doc,message,row,calls,blob,messages,cache,manager,window,rows,context,page,command,listeners,socket,socketListeners,addVoice};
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
  function attachRow(row){row.children=[];row.append=(...nodes)=>{for(const node of nodes){node.parentElement=row;node.isConnected=true;for(const child of node.children)child.isConnected=true;row.children.push(node);}};}attachRow(h.row);const originalAdd=h.addVoice;h.addVoice=options=>{const value=originalAdd(options);attachRow(value.row);return value;};
  const ipcRenderer={on:(name,callback)=>channels.set(name,callback),send:(name,payload)=>sent.push({name,payload}),invoke:async(name,payload)=>{invoked.push({name,payload});if(name==='free:voice:begin')return {requestId:'public-voice-request'};if(overrides.invoke)return overrides.invoke(name,payload);return {transcript:'Public transcript',text:'公开译文',cacheSaved:true};}};
  const context=vm.createContext({window,process:{isMainFrame:true},require:name=>{assert.equal(name,'electron');return {ipcRenderer,contextBridge:{executeInMainWorld:({args})=>h.page(args[0])}};},document:{createElement:tag=>new UIElement(tag),querySelectorAll:selector=>{const match=selector.match(/^\[data-free-voice-anchor="([-\w]+)"\]$/);return match?h.rows.filter(row=>row.isConnected&&row.getAttribute('data-free-voice-anchor')===match[1]):[];}},crypto:{randomUUID},Uint8Array,setInterval:callback=>{const id=nextTimer++;timers.set(id,callback);return id;},clearInterval:id=>timers.delete(id)});
  vm.runInContext(source,context);
  const emit=(name,payload)=>channels.get(name)?.({},payload),config={platform,conversationType:'private',conversationKey:platform+':'+h.peer,configRevision:1,translation:{incoming:true,group:false,from:'auto',to:'zh',fontSize:16,fontColor:'#18a058'},settings:{readOnlyInspection:false,voiceEnabled:true,voiceAuto:true}};
  emit('free:voice:challenge',{challenge:'public-voice-challenge'});emit('free:chat:config',config);
  const tick=async()=>{await new Promise(setImmediate);for(const callback of [...timers.values()])callback();await new Promise(setImmediate);};
  const click=(element,trusted=true)=>element.listeners.get('click')({isTrusted:trusted,preventDefault(){},stopPropagation(){}});
  t.after(()=>channels.get('window:pagehide')?.());
  const remountVoice=row=>{const next=new Row({...row.attributes});Object.defineProperty(next,'__reactProps$fixture',{value:Object.getOwnPropertyDescriptor(row,'__reactProps$fixture').value});attachRow(next);row.isConnected=false;h.rows.push(next);return next;};
  return {...h,sent,invoked,emit,config,timers,tick,click,remountVoice,controls:(row=h.row)=>{const wrapper=row.children[0];return {wrapper,button:wrapper?.children[0],cancel:wrapper?.children[1],output:wrapper?.children[2]};}};
}

test('TGK已展示手动按钮在新语音元数据恢复后自动处理一次，历史与己方仍不上传',async t=>{
  const h=uiFixture(t,'telegram-k');let metadata=[];
  h.window[Symbol.for('flyme.telegram.context.v1')]={messages:(_platform,_peer,baseline)=>({state:'ready',frontier:baseline?42:null,messages:metadata})};
  await h.tick();
  const fresh=h.addVoice(),old=h.addVoice({timestamp:Math.floor(Date.now()/1000)-1000}),self=h.addVoice({self:true});
  await h.tick();const control=h.controls(fresh.row);assert.ok(control.button);assert.equal(h.invoked.length,0);
  metadata=[h.message,fresh.message,old.message,self.message].map(message=>({messageId:String(message.mid),self:message.pFlags.out===true,timestamp:message.date}));
  for(let i=0;i<8;i++)await h.tick();
  assert.equal(h.controls(fresh.row).wrapper,control.wrapper);assert.match(control.output.textContent,/公开译文/);
  assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,1);
  assert.equal(h.controls(old.row).output.textContent,'');assert.equal(h.controls(self.row).output.textContent,'');
  for(let i=0;i<8;i++)await h.tick();assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,1);
});

test('TGK暂缺元数据时已经手动处理的语音恢复后不重复上传，切会话仍释放旧候选',async t=>{
  const h=uiFixture(t,'telegram-k');let metadata=[];
  h.window[Symbol.for('flyme.telegram.context.v1')]={messages:(_platform,_peer,baseline)=>({state:'ready',frontier:baseline?42:null,messages:metadata})};await h.tick();
  const fresh=h.addVoice();await h.tick();const running=h.click(h.controls(fresh.row).button);for(let i=0;i<6;i++)await h.tick();await running;
  metadata=[{messageId:String(fresh.message.mid),self:false,timestamp:fresh.message.date}];
  for(let i=0;i<6;i++)await h.tick();assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,1);
  const delayed=h.addVoice();await h.tick();h.emit('free:chat:config',{...h.config,conversationKey:'telegram-k:99999',configRevision:2});
  metadata.push({messageId:String(delayed.message.mid),self:false,timestamp:delayed.message.date});for(let i=0;i<6;i++)await h.tick();
  assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,1);assert.equal(h.controls(delayed.row).button,undefined);
});

test('取消导航的chat令牌旋转与两阶段config保留语音结果和历史边界，暂缺新语音只恢复一次',async t=>{
  for(const nonceFirst of [false,true])await t.test(String(nonceFirst),async t=>{
    const h=uiFixture(t,'telegram-k');let frontier=42,metadata=[];
    h.window[Symbol.for('flyme.telegram.context.v1')]={messages:(_platform,_peer,baseline)=>({state:'ready',frontier:baseline?frontier:null,messages:metadata})};
    const original={...h.config,pageToken:'public-chat-before'};h.emit('free:chat:config',original);await h.tick();
    const done=h.addVoice();metadata=[{messageId:String(done.message.mid),self:false,timestamp:done.message.date}];frontier=done.message.mid;
    for(let i=0;i<8;i++)await h.tick();assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,1);
    const doneControl=h.controls(done.row),late=h.addVoice();frontier=late.message.mid;await h.tick();const lateControl=h.controls(late.row);
    h.emit('free:chat:resume',{pageToken:original.pageToken,challenge:'public-chat-resume-challenge'});
    const nonce={challenge:'public-voice-resumed-challenge'};if(nonceFirst)h.emit('free:voice:challenge',nonce);
    const resumed={...original,pageToken:'public-chat-after',configRevision:3};
    h.emit('free:chat:config',{...resumed,configRevision:2,conversationKey:'',conversationType:'unknown'});
    await h.tick();assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,1);
    h.emit('free:chat:config',resumed);if(!nonceFirst)h.emit('free:voice:challenge',nonce);
    assert.equal(h.controls(done.row).wrapper,doneControl.wrapper);assert.match(doneControl.output.textContent,/公开译文/);assert.equal(h.controls(late.row).wrapper,lateControl.wrapper);
    metadata.push({messageId:String(late.message.mid),self:false,timestamp:late.message.date});
    for(let i=0;i<12;i++)await h.tick();const uploads=h.invoked.filter(value=>value.name==='free:voice:transcribe');
    assert.equal(uploads.length,2);assert.equal(uploads[1].payload.challenge,nonce.challenge);assert.equal(uploads[1].payload.configRevision,3);
    assert.equal(h.window[Symbol.for('free.rebuild.voice.v1')].telegramFrontier,42);
  });
});

test('双WA同文档恢复等到fresh语音nonce才处理新消息，已取消HTTP迟到结果不复活或自动重试',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])await t.test(platform,async t=>{
    let finishOld;const h=uiFixture(t,platform,{invoke:()=>new Promise(resolve=>{finishOld=resolve;})});
    const original={...h.config,pageToken:'public-chat-before'};h.emit('free:chat:config',original);
    const first=h.addVoice();for(let i=0;i<6;i++)await h.tick();assert.equal(typeof finishOld,'function');
    const oldOutput=h.controls(first.row).output;
    h.emit('free:chat:resume',{pageToken:original.pageToken,challenge:'public-chat-resume-challenge'});
    const resumed={...original,pageToken:'public-chat-after',configRevision:3};h.emit('free:chat:config',{...resumed,configRevision:2,conversationKey:'',conversationType:'unknown'});h.emit('free:chat:config',resumed);
    finishOld({transcript:'Old late result',text:'Must not reappear'});h.addVoice();for(let i=0;i<6;i++)await h.tick();
    assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,1);assert.equal(oldOutput.textContent,'已取消');
    h.emit('free:voice:challenge',{challenge:'public-fresh-voice-nonce'});for(let i=0;i<6;i++)await h.tick();
    const uploads=h.invoked.filter(value=>value.name==='free:voice:transcribe');assert.equal(uploads.length,2);assert.equal(uploads[1].payload.challenge,'public-fresh-voice-nonce');
    assert.equal(h.controls(first.row).output,oldOutput);assert.equal(oldOutput.textContent,'已取消');
    finishOld({transcript:'New result',text:'New translation'});for(let i=0;i<6;i++)await h.tick();assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,2);
  });
});

test('恢复会话或翻译策略改变仍清理旧语音状态，错误resume令牌不暂停当前有效会话',async t=>{
  for(const change of ['peer','policy'])await t.test(change,async t=>{
    const h=uiFixture(t);const original={...h.config,pageToken:'public-chat-before'};h.emit('free:chat:config',original);
    h.emit('free:chat:resume',{pageToken:'wrong-old-page-token',challenge:'public-chat-resume-challenge'});
    const first=h.addVoice();for(let i=0;i<8;i++)await h.tick();assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,1);
    const wrapper=h.controls(first.row).wrapper;
    h.emit('free:chat:resume',{pageToken:original.pageToken,challenge:'public-chat-resume-challenge'});h.emit('free:voice:challenge',{challenge:'public-fresh-voice-nonce'});
    const next={...original,pageToken:'public-chat-after',configRevision:3,...(change==='peer'?{conversationKey:'whatsapp:99999@lid'}:{translation:{...original.translation,to:'en'}})};
    h.emit('free:chat:config',next);for(let i=0;i<6;i++)await h.tick();assert.equal(wrapper.isConnected,false);assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,1);
  });
});

test('连续取消导航的同源新challenge保留语音去重，最后chat配置与nonce才恢复，重复challenge无效',async t=>{
  const h=uiFixture(t),original={...h.config,pageToken:'public-chat-before'};h.emit('free:chat:config',original);
  const done=h.addVoice();for(let i=0;i<8;i++)await h.tick();const control=h.controls(done.row);
  h.emit('free:chat:resume',{pageToken:original.pageToken,challenge:'public-chat-resume-first'});
  h.emit('free:voice:challenge',{challenge:'public-voice-resume-first'});
  h.emit('free:chat:config',{...original,pageToken:'public-chat-middle',configRevision:2,conversationKey:'',conversationType:'unknown'});
  h.emit('free:chat:resume',{pageToken:original.pageToken,challenge:'public-chat-resume-last'});
  const final={...original,pageToken:'public-chat-final',configRevision:4};h.emit('free:chat:config',{...final,configRevision:3,conversationKey:'',conversationType:'unknown'});h.emit('free:chat:config',final);
  h.addVoice();for(let i=0;i<6;i++)await h.tick();assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,1);
  h.emit('free:voice:challenge',{challenge:'public-voice-resume-last'});for(let i=0;i<8;i++)await h.tick();
  assert.equal(h.controls(done.row).wrapper,control.wrapper);assert.match(control.output.textContent,/公开译文/);
  const uploads=h.invoked.filter(value=>value.name==='free:voice:transcribe');assert.equal(uploads.length,2);assert.equal(uploads[1].payload.challenge,'public-voice-resume-last');assert.equal(uploads[1].payload.configRevision,4);
  h.emit('free:chat:resume',{pageToken:original.pageToken,challenge:'public-chat-resume-last'});h.addVoice();for(let i=0;i<8;i++)await h.tick();assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,3);
  h.emit('free:chat:resume',{pageToken:original.pageToken,challenge:'public-chat-resume-after-completed'});
  const after={...final,pageToken:'public-chat-after-final',configRevision:6};h.emit('free:chat:config',after);h.emit('free:voice:challenge',{challenge:'public-voice-after-completed'});
  assert.equal(h.controls(done.row).wrapper,control.wrapper);
});

test('main真实stop监听在先注册VoiceBridge之前暂停guest，恢复后新语音可处理且已完成结果保留',async t=>{
  const {EventEmitter}=require('node:events'),{VoiceBridge}=require('../src/voice-bridge.cjs');
  const h=uiFixture(t),original={...h.config,pageToken:'public-chat-before'},order=[];
  h.emit('free:chat:config',original);
  const ipcMain=new EventEmitter();ipcMain.handle=()=>{};
  const contents=new EventEmitter();contents.mainFrame={url:'https://web.whatsapp.com/'};contents.isDestroyed=()=>false;contents.isLoadingMainFrame=()=>false;
  contents.send=(name,payload)=>{order.push(name);h.emit(name,payload);};
  const record={id:'public-account',view:{webContents:contents}},views=new Map([[record.id,record]]);
  const bridge=new VoiceBridge({ipcMain,views,getAccount:()=>({id:record.id,platform:'whatsapp'}),getSelectedId:()=>record.id,getConfig:()=>({enabled:true}),getTranslation:()=>original.translation});
  t.after(()=>bridge.close());bridge.register(record);contents.emit('dom-ready');
  const main=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
  const registration=main.split('\n').find(line=>line.includes("'did-stop-loading'")&&line.includes('chatBridge?.resumeNavigation(record)'));
  assert.ok(registration,'execute the production main listener registration');
  const chatBridge={resumeNavigation(){
    contents.send('free:chat:resume',{pageToken:original.pageToken,challenge:'public-chat-resume-challenge'});
    setImmediate(()=>{const restored={...original,pageToken:'public-chat-restored',configRevision:3};h.emit('free:chat:config',{...restored,configRevision:2,conversationKey:'',conversationType:'unknown'});h.emit('free:chat:config',restored);});
  }};
  vm.runInNewContext(registration,{contents,chatBridge,record});
  const done=h.addVoice();for(let i=0;i<8;i++)await h.tick();assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,1);const control=h.controls(done.row);
  order.length=0;contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});contents.emit('did-stop-loading');await new Promise(setImmediate);
  h.addVoice();for(let i=0;i<8;i++)await h.tick();
  assert.equal(h.invoked.filter(value=>value.name==='free:voice:transcribe').length,2,'recovery must not wait forever for an already-issued voice nonce');
  assert.deepEqual(order,['free:chat:resume','free:voice:challenge']);assert.equal(h.controls(done.row).wrapper,control.wrapper);assert.match(control.output.textContent,/公开译文/);
});

test('隔离preload只有可信逐消息点击可触发native→HTTP桥，contextOnly true→false纯字号/颜色变更保留完成节点',async t=>{
  const h=uiFixture(t);h.emit('free:chat:config',{...h.config,contextOnly:true});const control=h.controls();assert.ok(control.button);assert.equal(h.calls.length,0);assert.equal(h.invoked.length,0);
  await h.click(control.button,false);assert.equal(h.invoked.length,0);assert.equal(h.calls.length,0);
  const running=h.click(control.button);for(let i=0;i<5;i++)await h.tick();await running;
  assert.equal(h.invoked.map(entry=>entry.name).join(','),'free:voice:begin,free:voice:transcribe');assert.equal(h.calls.filter(call=>call.type==='download').length,1);assert.equal(control.output.textContent,'原文：Public transcript\n译文：公开译文');
  h.emit('free:chat:config',{...h.config,contextOnly:false,configRevision:2,translation:{...h.config.translation,fontSize:23,fontColor:'#123456'}});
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

test('双WA新来原生语音事件才自动处理，初始历史/旧媒体晚挂载/己方/离线均不自动上传',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])await t.test(platform,async t=>{
    const h=uiFixture(t,platform);assert.equal(h.invoked.length,0,'initial history stays manual');
    h.addVoice({fresh:false});h.addVoice({self:true});h.socket.hasSynced=false;h.addVoice();h.socket.hasSynced=true;
    for(let i=0;i<5;i++)await h.tick();assert.equal(h.invoked.length,0);
    const fresh=h.addVoice();for(let i=0;i<8;i++)await h.tick();
    assert.deepEqual(h.invoked.map(x=>x.name),['free:voice:begin','free:voice:transcribe']);
    assert.ok(h.invoked.every(x=>x.payload.automatic===true));assert.match(h.controls(fresh.row).output.textContent,/公开译文/);
    for(let i=0;i<5;i++)await h.tick();assert.equal(h.invoked.length,2,'stable scans do not upload again');
    assert.equal(h.calls.filter(x=>x.type==='download').length,1);
  });
});

test('原生自动到达身份跨DOM重挂保持，历史不能伪装automatic开始，缺事件合同只保留手动',()=>{
  for(const platform of ['whatsapp','whatsapp-pure']){
    const h=fixture(platform),first=h.command('scan',undefined,true).items[0];assert.equal(first.isNew,false);
    assert.equal(h.command('start',first.anchor,true).state,'unavailable');assert.equal(h.calls.length,0);
    const fresh=h.addVoice(),admitted=h.command('scan',undefined,true).items.find(x=>x.self===false&&x.isNew);assert.ok(admitted);
    const copy=new Row({...fresh.row.attributes});Object.defineProperty(copy,'__reactProps$fixture',{value:{msg:fresh.message}});fresh.row.isConnected=false;h.rows.push(copy);
    const remounted=h.command('scan',undefined,true).items.find(x=>x.identity===admitted.identity);assert.ok(remounted);assert.notEqual(remounted.anchor,admitted.anchor);assert.equal(remounted.isNew,true);
    h.command('disable');assert.equal(h.listeners.size,0);assert.equal(h.socketListeners.size,0);
    delete h.messages.on;const manual=h.command('scan',undefined,true);assert.equal(manual.automaticReady,false);assert.ok(manual.items.length>0);assert.ok(manual.items.every(x=>!x.isNew));
  }
});

test('TGK原生frontier/date/self确定新语音；旧音频晚加载及缺基线不自动',()=>{
  const h=fixture('telegram-k');h.window[Symbol.for('flyme.telegram.context.v1')]={messages:(_platform,_peer,baseline)=>({state:'ready',frontier:baseline?42:null,messages:h.rows.map(row=>({messageId:String(row.message.mid),self:row.message.pFlags.out===true,timestamp:row.message.date}))})};
  const initial=h.command('scan',undefined,true);assert.equal(initial.automaticReady,true);assert.equal(initial.items[0].isNew,false);
  const old=h.addVoice({timestamp:Math.floor(Date.now()/1000)-1000});old.message.mid=41;old.row.setAttribute('data-mid','41');
  h.addVoice({self:true});const fresh=h.addVoice();const next=h.command('scan',undefined,true);
  assert.equal(next.items.filter(x=>x.isNew).length,1);assert.equal(next.items.find(x=>x.isNew).self,false);
  assert.equal(next.items.find(x=>x.anchor===fresh.row.getAttribute('data-free-voice-anchor')).isNew,true);
  h.command('disable');delete h.window[Symbol.for('flyme.telegram.context.v1')];const unavailable=h.command('scan',undefined,true);assert.equal(unavailable.automaticReady,false);assert.ok(unavailable.items.every(x=>!x.isNew));
});

test('TGK共享0_history reader与真实voice接缝：历史只手动、新来语音自动、己方与旧历史不误入',()=>{
  const h=fixture('telegram-k');h.window.top=h.window;h.window.addEventListener=()=>{};
  const cache={42:h.message},chat={peerId:Number(h.peer),getHistoryStorage(){return{type:'history',key:'history_'+h.peer};},getHistoryMaxId(){return 42;}};h.window.appImManager=Object.assign(Object.create({get chat(){return this.chats[this.chats.length-1];}}),{chats:[chat]});
  h.window.apiManagerProxy={mirrors:{peers:{[h.peer]:{_:'user',id:Number(h.peer),pFlags:{}}},messages:{'0_history':cache}},getMessageByPeer(peer,mid){const msg=cache[mid];return Number(msg?.peerId)===peer?msg:null;}};
  const mount=row=>{row.closest=selector=>selector.startsWith('[hidden]')?null:row;};h.rows.forEach(mount);
  h.context.document.querySelectorAll=selector=>{assert.ok(['.bubbles .bubble[data-mid]','.audio'].includes(selector));return h.rows;};
  const readerSource=fs.readFileSync(require.resolve('../src/telegram-context-preload.cjs'),'utf8').split('(function startTelegramContextAdapter')[0];
  vm.runInContext(readerSource,h.context);h.context.installTelegramContextReaderInMainWorld();
  const initial=h.command('scan',undefined,true);assert.equal(initial.automaticReady,true);assert.equal(initial.items[0].isNew,false);
  const old=h.addVoice({timestamp:Math.floor(Date.now()/1000)-1000}),self=h.addVoice({self:true}),fresh=h.addVoice();
  for(const item of [old,self,fresh]){mount(item.row);cache[item.message.mid]=item.message;}
  const next=h.command('scan',undefined,true);assert.equal(next.items.filter(item=>item.isNew).length,1);assert.equal(next.items.find(item=>item.isNew).anchor,fresh.row.getAttribute('data-free-voice-anchor'));assert.equal(h.calls.length,0,'metadata scan never downloads');h.command('disable');
});

test('语音独立配置立即停用、停止轮询；旧文字payload不能复活，重新开启以旧语音为历史',async t=>{
  const h=uiFixture(t);h.emit('free:voice:config',{enabled:false,automatic:true});assert.equal(h.row.children.length,0);assert.equal(h.timers.size,0);assert.equal(h.listeners.size,0);
  h.emit('free:chat:config',{...h.config,configRevision:2});await h.tick();assert.equal(h.row.children.length,0,'stale chat flags do not override dedicated voice state');
  h.addVoice();h.emit('free:voice:config',{enabled:true,automatic:true});for(let i=0;i<5;i++)await h.tick();assert.equal(h.invoked.length,0,'messages mounted while disabled become history');
  assert.ok(h.controls().button);const fresh=h.addVoice();for(let i=0;i<8;i++)await h.tick();assert.match(h.controls(fresh.row).output.textContent,/公开译文/);
});

test('自动语音失败不循环请求，手动重试保持显式；总闸关闭移除语音入口和旧按钮能力',async t=>{
  let fail=true;const h=uiFixture(t,'whatsapp',{invoke:async()=>{if(fail)throw Error('Public ASR unavailable');return{transcript:'Public retry',text:'公开重试',cacheSaved:true};}}),fresh=h.addVoice();
  for(let i=0;i<8;i++)await h.tick();assert.match(h.controls(fresh.row).output.textContent,/Public ASR unavailable/);
  for(let i=0;i<8;i++)await h.tick();assert.equal(h.invoked.filter(x=>x.name==='free:voice:transcribe').length,1);
  fail=false;h.click(h.controls(fresh.row).button);for(let i=0;i<8;i++)await h.tick();assert.match(h.controls(fresh.row).output.textContent,/公开重试/);assert.equal(h.invoked.at(-1).payload.automatic,undefined);
  const old=h.controls(fresh.row);h.emit('free:chat:config',{...h.config,configRevision:2,translation:{...h.config.translation,incoming:false}});const next=h.addVoice();for(let i=0;i<5;i++)await h.tick();const before=h.invoked.length;
  assert.equal(h.controls(next.row).button,undefined);assert.equal(old.wrapper.isConnected,false);h.click(old.button);for(let i=0;i<5;i++)await h.tick();assert.equal(h.invoked.length,before);
  h.emit('free:chat:config',{...h.config,configRevision:3});for(let i=0;i<5;i++)await h.tick();assert.equal(h.invoked.length,before,'关闭期间挂载语音在重开后仍是历史，不自动上传');
  h.click(h.controls(next.row).button);for(let i=0;i<8;i++)await h.tick();assert.equal(h.invoked.length,before+2);assert.equal(h.invoked.at(-1).payload.automatic,undefined);
});

test('自动基线不可信明确上报且保留手动按钮；恢复连接不把既有语音补传',async t=>{
  const h=uiFixture(t);delete h.messages.on;await h.tick();
  assert.equal(h.sent.at(-1).payload.state,'unavailable');assert.equal(h.sent.at(-1).payload.reason,'new-voice-unconfirmed');
  assert.match(h.controls().button.title,/自动识别暂不可用/);assert.equal(h.controls().button.disabled,false);
  const old=h.addVoice();for(let i=0;i<3;i++)await h.tick();assert.equal(h.invoked.length,0);
  h.messages.on=(event,callback)=>h.listeners.set(event,callback);for(let i=0;i<3;i++)await h.tick();assert.equal(h.invoked.length,0);
  h.click(h.controls(old.row).button);for(let i=0;i<8;i++)await h.tick();assert.match(h.controls(old.row).output.textContent,/公开译文/);
  assert.equal(h.invoked.at(-1).payload.automatic,undefined);
});

test('自动语音顺序排队、可取消单条；完成后DOM重挂不重复上传，关闭语音拒绝迟到结果',async t=>{
  const pending=[];const h=uiFixture(t,'whatsapp',{invoke:()=>new Promise(resolve=>pending.push(resolve))});
  const first=h.addVoice(),second=h.addVoice();for(let i=0;i<5;i++)await h.tick();
  assert.equal(pending.length,1);assert.equal(h.invoked.filter(x=>x.name==='free:voice:begin').length,1);
  assert.match(h.controls(second.row).output.textContent,/等待/);h.click(h.controls(second.row).cancel);
  assert.match(h.controls(second.row).output.textContent,/已取消/);assert.equal(h.controls(second.row).button.disabled,false);
  pending.shift()({transcript:'First public voice',text:'第一条公开译文'});for(let i=0;i<5;i++)await h.tick();
  assert.equal(h.invoked.filter(x=>x.name==='free:voice:begin').length,1,'queued cancellation never begins its upload');
  const remounted=h.remountVoice(first.row);for(let i=0;i<4;i++)await h.tick();
  assert.match(h.controls(remounted).output.textContent,/第一条公开译文/);assert.equal(h.invoked.filter(x=>x.name==='free:voice:begin').length,1);
  const third=h.addVoice();for(let i=0;i<5;i++)await h.tick();assert.equal(pending.length,1);assert.equal(h.controls(third.row).button.disabled,true);
  h.emit('free:voice:config',{enabled:false,automatic:true});assert.equal(h.row.children.length,0);assert.equal(h.controls(third.row).wrapper,undefined);
  const cancellation=h.sent.findLast(x=>x.name==='free:voice:cancel');assert.equal(cancellation.payload.automatic,true);
  pending.shift()({transcript:'Late result',text:'不应显示的旧结果'});for(let i=0;i<3;i++)await h.tick();assert.equal(h.controls(third.row).wrapper,undefined);
});

test('配置代次变化清理等待状态，明确保留重试；同会话外观变化不重新自动上传',async t=>{
  let finish;const h=uiFixture(t,'whatsapp',{invoke:()=>new Promise(resolve=>{finish=resolve;})}),first=h.addVoice(),second=h.addVoice();
  for(let i=0;i<5;i++)await h.tick();assert.match(h.controls(second.row).output.textContent,/等待/);
  h.emit('free:chat:config',{...h.config,configRevision:2});
  assert.equal(h.controls(second.row).button.disabled,false);assert.equal(h.controls(second.row).cancel.hidden,true);assert.match(h.controls(second.row).output.textContent,/已取消/);
  assert.match(h.controls(first.row).output.textContent,/已取消/);finish({transcript:'Late original',text:'Old result'});
  for(let i=0;i<5;i++)await h.tick();assert.equal(h.invoked.filter(x=>x.name==='free:voice:begin').length,1);assert.doesNotMatch(h.controls(first.row).output.textContent,/Old result/);
});

test('只改音频服务而开关未变也建立新语音配置代次，取消排队且不回放历史',async t=>{
  let finish;const h=uiFixture(t,'whatsapp',{invoke:()=>new Promise(resolve=>{finish=resolve;})});
  h.emit('free:voice:config',{enabled:true,automatic:true});const first=h.addVoice(),second=h.addVoice();
  for(let i=0;i<5;i++)await h.tick();assert.match(h.controls(second.row).output.textContent,/等待/);const previous=h.controls(first.row).wrapper;
  h.emit('free:voice:config',{enabled:true,automatic:true});assert.equal(previous.isConnected,false);assert.equal(h.controls(first.row).output.textContent,'');assert.equal(h.controls(second.row).button.disabled,false);
  finish({transcript:'old configuration',text:'旧配置结果'});for(let i=0;i<5;i++)await h.tick();
  assert.equal(h.invoked.filter(x=>x.name==='free:voice:begin').length,1);assert.equal(h.controls(first.row).output.textContent,'');assert.equal(h.controls(second.row).output.textContent,'');
});

test('消息语音要求生产配置明确会话类型，缺少或unknown时隐藏入口，不用后缀猜测',async t=>{
  for(const conversationType of [undefined,'unknown']){
    const h=uiFixture(t);h.emit('free:chat:config',{...h.config,configRevision:2,conversationType});const fresh=h.addVoice();
    for(let i=0;i<5;i++)await h.tick();assert.equal(h.invoked.length,0);assert.equal(h.controls(fresh.row).button,undefined);assert.equal(h.row.children.length,0);
  }
});

test('生产语音callback群总闸关闭隐藏历史按钮，停用在途提取并拒绝旧结果显示',async t=>{
  for(const kind of ['private','group','channel'])for(const incoming of [false,true])for(const group of [false,true])await t.test(`${kind}/${incoming}/${group}`,async t=>{
    const h=uiFixture(t),old=h.controls(),config={...h.config,configRevision:2,conversationType:kind,accountGroupTranslation:group,translation:{...h.config.translation,incoming,group}};
    h.emit('free:chat:config',config);await h.tick();const allowed=incoming&&(kind==='private'||group);
    assert.equal(!!h.controls().button,allowed);if(!allowed){h.click(old.button);await h.tick();assert.equal(h.invoked.length,0);assert.equal(old.wrapper.isConnected,false);}
  });
  const master=uiFixture(t);master.emit('free:chat:config',{...master.config,configRevision:2,conversationType:'group',accountGroupTranslation:false,translation:{...master.config.translation,group:true}});await master.tick();assert.equal(master.row.children.length,0);assert.equal(master.invoked.length,0,'账号群总闸不能被聊天group=true绕过');
  let release;const h=uiFixture(t,'whatsapp',{invoke:()=>new Promise(resolve=>release=resolve)}),control=h.controls();h.click(control.button);for(let i=0;i<5;i++)await h.tick();assert.equal(h.invoked.length,2);
  h.emit('free:chat:config',{...h.config,configRevision:2,translation:{...h.config.translation,incoming:false}});release({transcript:'Public old transcript',text:'Public late result'});for(let i=0;i<5;i++)await h.tick();assert.equal(h.row.children.length,0);assert.equal(control.wrapper.isConnected,false);assert.ok(h.sent.some(value=>value.name==='free:voice:cancel'));
});

test('TGK文字先出现的较高ID不吞掉随后挂载的较低ID新语音，初始历史边界保持固定',()=>{
  const h=fixture('telegram-k'),now=Math.floor(Date.now()/1000);let metadata=[];
  h.window[Symbol.for('flyme.telegram.context.v1')]={messages:(_platform,_peer,baseline)=>({state:'ready',frontier:baseline?42:null,messages:metadata})};
  h.command('scan',undefined,true);metadata=[{messageId:'102',self:false,timestamp:now}];h.command('scan',undefined,true);
  const fresh=h.addVoice();assert.equal(fresh.message.mid,101);metadata.push({messageId:'101',self:false,timestamp:now});
  const item=h.command('scan',undefined,true).items.find(item=>item.anchor===fresh.row.getAttribute('data-free-voice-anchor'));
  assert.equal(item.isNew,true);assert.equal(h.window[Symbol.for('free.rebuild.voice.v1')].telegramFrontier,42);assert.equal(h.calls.length,0);
});

test('语音去重到有界容量时明确报告上限，停止自动上传但手动点击仍可处理',async t=>{
  const h=uiFixture(t),state=h.window[Symbol.for('free.rebuild.voice.v1')];
  for(let i=state.identities.size;i<10000;i++)state.identities.set('public-old-'+i,{identity:randomUUID(),isNew:false});
  const fresh=h.addVoice();for(let i=0;i<4;i++)await h.tick();
  assert.equal(state.identities.size,10000);assert.equal(h.invoked.length,0);assert.equal(h.sent.at(-1).payload.state,'unavailable');assert.equal(h.sent.at(-1).payload.reason,'voice-history-limit');
  assert.match(h.controls(fresh.row).button.title,/已达上限/);assert.equal(h.controls(fresh.row).button.disabled,false);
  h.click(h.controls(fresh.row).button);for(let i=0;i<8;i++)await h.tick();assert.match(h.controls(fresh.row).output.textContent,/公开译文/);assert.equal(h.invoked.at(-1).payload.automatic,undefined);
});
