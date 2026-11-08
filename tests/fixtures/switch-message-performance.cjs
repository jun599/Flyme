'use strict';
const fs=require('node:fs'),path=require('node:path');

// Authored local page instrumentation only. Existing WA/TG fixture markup is
// shared with parity tests; none of the remote platforms' JavaScript is loaded.
function install(account) {
  const now=()=>performance.timeOrigin+performance.now(),wa=account.platform.startsWith('whatsapp');
  const log=window.__smp={slot:account.slot,heartbeats:0,rafTicks:0,arrivals:[],translations:[],beforeInputs:[],inputs:[],inputFrames:[],errors:[],loaderCalls:{},longTasks:{available:false,count:0,totalMs:0,maxMs:0}};
  window.addEventListener('error',e=>log.errors.push(String(e.message).slice(0,200)));
  window.addEventListener('unhandledrejection',e=>log.errors.push(String(e.reason?.message||e.reason).slice(0,200)));
  try{new PerformanceObserver(list=>{for(const e of list.getEntries()){log.longTasks.count++;log.longTasks.totalMs+=e.duration;log.longTasks.maxMs=Math.max(log.longTasks.maxMs,e.duration);}}).observe({type:'longtask',buffered:true});log.longTasks.available=true;}catch{}
  localStorage.setItem('smp-slot',String(account.slot));document.cookie='smp-slot='+account.slot+'; Secure; SameSite=Lax';
  setInterval(()=>{log.heartbeats++;},100);
  (function frame(){log.rafTicks++;requestAnimationFrame(frame);})();
  const css=document.createElement('style');css.textContent='html,body{margin:0;height:100%;overflow:hidden}#pane-side{height:40px;padding:0 12px}section{box-sizing:border-box;display:flex;flex-direction:column;height:calc(100vh - 48px);padding:8px}#main{height:calc(100vh - 40px)}.messages-layout{flex:1;min-height:0;display:flex;flex-direction:column}#messages{flex:1;min-height:0;overflow:auto}header,footer,.chat-input,.middle-column-footer{flex:none}[contenteditable]{min-width:200px;min-height:36px;max-height:70px;overflow:auto}';document.head.append(css);
  const append=fixture.append.bind(fixture),historyDate=Math.floor(new Date().setHours(0,0,0,0)/1000)-1;let Msg,Chat,Socket,nativeChat;
  const rowMessage=row=>{
    for(let fiber=row.__reactFiber$fixture,depth=0;fiber&&depth<12;fiber=fiber.return,depth++)if(fiber.memoizedProps?.msg)return fiber.memoizedProps.msg;
    throw Error('Authored WA row native message missing');
  };
  const telegramMessage=mid=>{const peer=String(71000+account.slot);return account.platform==='telegram-k'?window.apiManagerProxy.mirrors.messages[peer+'_history']?.[mid]:window.telegramContextFixture.global.messages.byChatId[peer]?.byId[mid];};
  if(wa){
    fixture.clear();fixture.identity(String(91000+account.slot),'c.us');
    class Events{constructor(){this.handlers=new Map();}on(k,f){const a=this.handlers.get(k)||[];a.push(f);this.handlers.set(k,a);}off(k,f){this.handlers.set(k,(this.handlers.get(k)||[]).filter(x=>x!==f));}emit(k,...values){for(const f of [...(this.handlers.get(k)||[])])f(...values);}}
    Msg=new Events();Chat=new Events();Socket=new Events();Socket.state='CONNECTED';Socket.hasSynced=true;
    nativeChat={archive:false,mute:{expiration:0},__x_unreadCount:0};Chat.get=()=>nativeChat;
    Msg._models=[];
    window.require=name=>{log.loaderCalls[name]=(log.loaderCalls[name]||0)+1;if(name==='WAWebSocketModel')return{Socket};if(name==='WAWebCollections')return{Msg,Chat};if(name==='WAWebChatCollection')return{ChatCollection:{_models:[nativeChat]}};if(name==='WAWebFrontendChatGetters')return{getShouldAppearInList:()=>true};throw Error('Unavailable authored fixture module');};
    for(let i=0;i<24;i++){
      const id=append('Public history '+i,{id:'h'+account.slot+'-'+i,remoteUser:String(91000+account.slot),remoteServer:'c.us',timestamp:historyDate}),row=[...document.querySelectorAll('#messages [data-id]')].find(node=>node.dataset.id===id),message=rowMessage(row);
      message.isNewMsg=false;Msg._models.push(message);
    }
  }else{
    const peerId=String(71000+account.slot);
    document.querySelector('#messages').replaceChildren();
    document.querySelector('section').setAttribute(account.platform==='telegram-k'?'data-peer-id':'data-chat-id',peerId);
    nativeTelegramContext('private',peerId);
    // Rebuild all 26 baseline rows under the actual peer. Their native dates
    // precede midnight; only measured SMP arrivals may reach the mock provider.
    for(let i=0;i<26;i++)append('Public history '+i,{id:String(101+i),timestamp:historyDate});
    const attr=account.platform==='telegram-k'?'data-mid':'data-message-id',ids=[...document.querySelectorAll('#messages ['+attr+']')].map(row=>row.getAttribute(attr));
    if(ids.length!==26||new Set(ids).size!==ids.length||!ids.every(id=>/^[1-9]\d*$/.test(id)&&Number.isSafeInteger(Number(id))))throw Error('Invalid authored Telegram baseline IDs');
    if(ids.some(id=>telegramMessage(id)?.date!==historyDate))throw Error('Authored Telegram baseline native date missing');
  }
  const seen=new Set();new MutationObserver(()=>{
    for(const row of document.querySelectorAll('[data-smp-token]')){
      const token=row.dataset.smpToken,body=wa?row.querySelector('[data-testid="selectable-text"]'):row.querySelector(account.platform==='telegram-k'?'.message':'.text-content');
      const translation=body?.nextElementSibling;if(translation?.hasAttribute('data-free-translation')&&translation.textContent.includes('Translated '+token)&&!seen.has(token)){seen.add(token);log.translations.push({token,at:now(),count:row.querySelectorAll('[data-free-translation] .hg-translate-res').length});}
    }
  }).observe(document.querySelector('#messages'),{subtree:true,childList:true,characterData:true});
  const pendingInput=new WeakMap();
  document.addEventListener('beforeinput',e=>{if(e.target.matches('[contenteditable],textarea,input')){const index=log.beforeInputs.length;log.beforeInputs.push({index,at:now(),trusted:e.isTrusted,inputType:e.inputType,data:e.data,text:e.target.value??e.target.innerText});pendingInput.set(e.target,index);}});
  document.addEventListener('input',e=>{if(e.target.matches('[contenteditable],textarea,input')){const index=log.inputs.length,target=e.target,beforeInputIndex=pendingInput.get(target);pendingInput.delete(target);const input={index,at:now(),trusted:e.isTrusted,inputType:e.inputType,text:target.value??target.innerText,beforeInputIndex:beforeInputIndex??null};log.inputs.push(input);if(e.inputType==='insertText')requestAnimationFrame(()=>log.inputFrames.push({inputIndex:index,at:now(),text:target.value??target.innerText,connected:target.isConnected,visibility:document.visibilityState,hidden:document.hidden}));}});
  window.smp={
    inputTiming(index){const input=log.inputs[index];return input?{input,beforeInput:input.beforeInputIndex===null?null:log.beforeInputs[input.beforeInputIndex],nextFrame:log.inputFrames.find(f=>f.inputIndex===index)??null}:null;},
    add(token){
      if(log.arrivals.length>=512)throw Error('Authored arrival bound reached');
      const ordinal=log.arrivals.length+1,at=now(),id=append(token,wa?{id:'m'+account.slot+'-'+ordinal,remoteUser:String(91000+account.slot),remoteServer:'c.us',timestamp:Date.now()/1000}:{id:String(126+ordinal),timestamp:Math.floor(Date.now()/1000)});
      const selector=wa?'[data-id]':account.platform==='telegram-k'?'[data-mid]':'[data-message-id]',row=[...document.querySelectorAll('#messages '+selector)].find(n=>(n.dataset.id||n.dataset.mid||n.dataset.messageId)===id);if(!row)throw Error('Authored DOM arrival missing');row.dataset.smpToken=token;
      const message=wa?rowMessage(row):telegramMessage(id),key=wa?(message.id??message.__x_id):null,nativeId=wa?(key?._serialized??key?.$1):null,nativeIdValid=wa?typeof nativeId==='string'&&/^[\x21-\x7e]{1,512}$/.test(nativeId)&&key.id===id&&key.fromMe===false&&key.remote?._serialized===String(91000+account.slot)+'@c.us':/^[1-9]\d*$/.test(id)&&Number.isSafeInteger(Number(id));if(!nativeIdValid)throw Error('Authored native message identity is invalid');
      const nativeDate=wa?null:message?.date;if(!wa&&(!Number.isSafeInteger(nativeDate)||nativeDate<=historyDate))throw Error('Authored Telegram arrival native date is invalid');
      const domAt=now();if(wa){nativeChat.__x_unreadCount++;message.isNewMsg=true;Msg._models.push(message);Msg.emit('add',message);}
      const entry={token,at,domAt,nativeEmittedAt:now(),ordinal,domMessageId:id,nativeId,nativeIdValid,nativeIdMatchesRowModel:wa,nativeDate,nativeUnread:nativeChat?.__x_unreadCount??null};log.arrivals.push(entry);return entry;
    },
    duplicate(token){if(wa){const arrival=log.arrivals.find(a=>a.token===token),m=Msg._models.find(m=>(m.id??m.__x_id)?._serialized===arrival?.nativeId);if(!m)throw Error('Unknown duplicate native identity');const field=m.id?'id':'__x_id';Msg.emit('add',{...m,[field]:{...m[field]}});return{token,nativeId:arrival.nativeId,nativeIdValid:arrival.nativeIdValid};}else{const old=[...document.querySelectorAll('[data-smp-token]')].find(n=>n.dataset.smpToken===token);if(!old)throw Error('Unknown duplicate row');old.replaceWith(old.cloneNode(true));return{token};}},
    snapshot(){return{...log,marker:localStorage.getItem('smp-slot'),cookie:document.cookie,visibility:document.visibilityState,hidden:document.hidden,focused:document.hasFocus(),timeOrigin:performance.timeOrigin,sent:[...fixture.sent],domRows:document.querySelector('#messages').children.length,heap:performance.memory?{usedBytes:performance.memory.usedJSHeapSize,totalBytes:performance.memory.totalJSHeapSize}:null};}
  };
}
module.exports=function fixtureHTML(account){const file=account.platform.startsWith('whatsapp')?'wa-current.html':'chat-page.html';let html=fs.readFileSync(path.join(__dirname,file),'utf8');if(account.platform==='telegram-z')html=html.replace('</head>','<script type="module" src="/a/assets/index-NeLJdjHU.js"></script><link rel="modulepreload" href="/a/assets/InputText-uDC29-rO.js"></head>');return html.replace('</body>','<script>('+install.toString()+')('+JSON.stringify(account)+');</script></body>');};
