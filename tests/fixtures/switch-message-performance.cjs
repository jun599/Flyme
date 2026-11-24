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
  const append=fixture.append.bind(fixture),historyDate=Math.floor(new Date().setHours(0,0,0,0)/1000)-1;let Msg,Chat,Socket,nativeChat,tgUnread=0,tgEvents=new Map(),tgActions=new Set();
  const rowMessage=row=>{
    for(let fiber=row.__reactFiber$fixture,depth=0;fiber&&depth<12;fiber=fiber.return,depth++)if(fiber.memoizedProps?.msg)return fiber.memoizedProps.msg;
    throw Error('Authored WA row native message missing');
  };
  const telegramMessage=mid=>{const peer=String(71000+account.slot);return account.platform==='telegram-k'?window.apiManagerProxy.getMessageByPeer(Number(peer),Number(mid)):window.telegramContextFixture.global.messages.byChatId[peer]?.byId[mid];};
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
    const selfId=String(81000+account.slot),global=window.telegramContextFixture.global;
    Object.assign(global,{isInited:true,currentUserId:selfId,connectionState:'connectionStateReady',chatFolders:{orderedIds:[0]}});global.users.byId[selfId]={id:selfId,isSelf:true};
    window.telegramContextFixture.subscribe=listener=>tgActions.add(listener);
    window.apiManagerProxy.mirrors.peers[selfId]={_:'user',id:Number(selfId),pFlags:{self:true}};window.apiManagerProxy.getTabState=()=>({accountNumber:1});
    window.rootScope={myId:Number(selfId),addEventListener(name,listener){if(!tgEvents.has(name))tgEvents.set(name,new Set());tgEvents.get(name).add(listener);},removeEventListener(name,listener){tgEvents.get(name)?.delete(listener);}};
    const folder=document.createElement('div');folder.id='smp-native-unread';folder.innerHTML=account.platform==='telegram-k'?'<div class="folders-sidebar__folder-item" data-filter-id="0"><div class="folders-sidebar__folder-item-name">All</div><div class="folders-sidebar__folder-item-badge">0</div></div>':'<div id="LeftColumn"><div class="ChatFolders"><div class="TabList"><div data-file-hover-open="true">All<span class="badge">0</span></div></div></div></div>';folder.style.cssText='position:fixed;right:0;top:0;min-width:24px;min-height:24px';document.body.append(folder);

    // Rebuild all 26 baseline rows under the actual peer. Their native dates
    // precede midnight; only measured SMP arrivals may reach the mock provider.
    for(let i=0;i<26;i++)append('Public history '+i,{id:String(101+i),timestamp:historyDate});
    const attr=account.platform==='telegram-k'?'data-mid':'data-message-id',ids=[...document.querySelectorAll('#messages ['+attr+']')].map(row=>row.getAttribute(attr));
    if(ids.length!==26||new Set(ids).size!==ids.length||!ids.every(id=>/^[1-9]\d*$/.test(id)&&Number.isSafeInteger(Number(id))))throw Error('Invalid authored Telegram baseline IDs');
    if(ids.some(id=>telegramMessage(id)?.date!==historyDate))throw Error('Authored Telegram baseline native date missing');
  }
  const translationObservations=new Map(),messagesRoot=document.querySelector('#messages');new MutationObserver(records=>{
    const changed=new Set();
    const rowAt=node=>(node.nodeType===1?node:node.parentElement)?.closest('[data-smp-token]');
    for(const record of records){
      const row=rowAt(record.target);if(row)changed.add(row);
      for(const node of record.addedNodes||[]){
        const added=rowAt(node);if(added)changed.add(added);
        else if(node.nodeType===1)for(const child of node.querySelectorAll('[data-smp-token]'))changed.add(child);
      }
    }
    for(const row of changed){
      if(!row.isConnected||!messagesRoot.contains(row))continue;
      const token=row.dataset.smpToken,body=wa?row.querySelector('[data-testid="selectable-text"]'):row.querySelector(account.platform==='telegram-k'?'.message':'.text-content');
      const translation=body?.nextElementSibling;if(translation?.hasAttribute('data-free-translation')&&translation.textContent.includes('Translated '+token)){
        const count=row.querySelectorAll('[data-free-translation] .hg-translate-res').length,previous=translationObservations.get(token);
        if(previous)previous.count=Math.max(previous.count,count);
        else{const entry={token,at:now(),count};translationObservations.set(token,entry);log.translations.push(entry);}
      }
    }
  }).observe(messagesRoot,{subtree:true,childList:true,characterData:true});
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
      if(!wa){tgUnread++;document.querySelector('#smp-native-unread .folders-sidebar__folder-item-badge,#smp-native-unread .badge').textContent=String(tgUnread);if(account.platform==='telegram-k')for(const cb of tgEvents.get('history_multiappend')||[])cb(message);else for(const cb of tgActions)cb(window.telegramContextFixture.global,{}, {'@type':'updateMessage',message});}
      const entry={token,at,domAt,nativeEmittedAt:now(),ordinal,domMessageId:id,nativeId,nativeIdValid,nativeIdMatchesRowModel:wa,nativeDate,nativeUnread:wa?nativeChat.__x_unreadCount:tgUnread};log.arrivals.push(entry);return entry;
    },
    duplicate(token){if(wa){const arrival=log.arrivals.find(a=>a.token===token),m=Msg._models.find(m=>(m.id??m.__x_id)?._serialized===arrival?.nativeId);if(!m)throw Error('Unknown duplicate native identity');const field=m.id?'id':'__x_id';Msg.emit('add',{...m,[field]:{...m[field]}});return{token,nativeId:arrival.nativeId,nativeIdValid:arrival.nativeIdValid};}else{const old=[...document.querySelectorAll('[data-smp-token]')].find(n=>n.dataset.smpToken===token);if(!old)throw Error('Unknown duplicate row');old.replaceWith(old.cloneNode(true));return{token};}},
    snapshot(){return{...log,marker:localStorage.getItem('smp-slot'),cookie:document.cookie,visibility:document.visibilityState,hidden:document.hidden,focused:document.hasFocus(),timeOrigin:performance.timeOrigin,sent:[...fixture.sent],domRows:document.querySelector('#messages').children.length,heap:performance.memory?{usedBytes:performance.memory.usedJSHeapSize,totalBytes:performance.memory.totalJSHeapSize}:null};}
  };
}
// Only this benchmark's authored construction path owns an ID index. The
// shared adversarial fixture retains fresh array scans for arbitrary mutations.
function indexedWhatsAppFixture(html){
  const replace=(before,after)=>{if(html.split(before).length!==2)throw Error('Performance WA fixture seam changed: '+before);html=html.replace(before,after);};
  replace('function fiberChain',"const indexedMessageIds=new WeakMap();\nfunction messageIds(models){let ids=indexedMessageIds.get(models);if(!ids){ids=new Set(models.map(value=>value.__x_id?.id));indexedMessageIds.set(models,ids);}return ids;}\nfunction fiberChain");
  replace("&&!headerChat.msgs._models.some(value=>value.__x_id?.id===row.dataset.id))headerChat.msgs._models[prepend?'unshift':'push'](message);","&&!messageIds(headerChat.msgs._models).has(row.dataset.id)){headerChat.msgs._models[prepend?'unshift':'push'](message);messageIds(headerChat.msgs._models).add(row.dataset.id);}");
  replace('if(publicFields){message.id=message.__x_id;','if(publicFields){indexedMessageIds.delete(headerChat.msgs._models);message.id=message.__x_id;');
  replace("clear(){document.querySelector('#messages').replaceChildren();headerChat.msgs._models.length=0;}","clear(){document.querySelector('#messages').replaceChildren();indexedMessageIds.delete(headerChat.msgs._models);headerChat.msgs._models.length=0;}");
  replace("message=messageModel(id,false,'90001','lid');headerChat.msgs._models.push(message);","message=messageModel(id,false,'90001','lid');indexedMessageIds.delete(headerChat.msgs._models);headerChat.msgs._models.push(message);");
  return html;
}
module.exports=function fixtureHTML(account){const file=account.platform.startsWith('whatsapp')?'wa-current.html':'chat-page.html';let html=fs.readFileSync(path.join(__dirname,file),'utf8');if(account.platform.startsWith('whatsapp'))html=indexedWhatsAppFixture(html);if(account.platform==='telegram-z')html=html.replace('</head>','<script type="module" src="/a/assets/index-NeLJdjHU.js"></script><link rel="modulepreload" href="/a/assets/InputText-uDC29-rO.js"></head>');return html.replace('</body>','<script>('+install.toString()+')('+JSON.stringify(account)+');</script></body>');};
