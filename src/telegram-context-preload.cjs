'use strict';

// Fixed native metadata only. No message bodies, RPC, account writes or editor dependency.
function installTelegramContextReaderInMainWorld() {
  const SLOT=Symbol.for('flyme.telegram.context.v1');
  const own=(object,key)=>object&&(typeof object==='object'||typeof object==='function')?Object.getOwnPropertyDescriptor(object,key)?.value:undefined;
  const field=(object,key)=>{for(let depth=0;object&&depth<8;depth++,object=Object.getPrototypeOf(object)){const descriptor=Object.getOwnPropertyDescriptor(object,key);if(descriptor)return Object.hasOwn(descriptor,'value')?descriptor.value:undefined;}};
  const id=value=>typeof value==='string'&&/^-?[1-9]\d{0,19}$/.test(value)?value:typeof value==='number'&&Number.isSafeInteger(value)&&value!==0?String(value):'';
  const result=(state,value='',type='unknown',reason='')=>({state,id:value,type,...(reason?{reason}:state==='matched'&&type==='unknown'?{reason:'native-type-unknown'}:{})});
  const zTypes={chatTypePrivate:'private',chatTypeBasicGroup:'group',chatTypeSuperGroup:'group',chatTypeChannel:'channel'};
  if(typeof own(window,SLOT)?.read==='function')return {state:'installed'};
  let disposed=false,nativeZ=null,importedURL='',zReason='native-module-not-declared';
  const origin=()=>window.top===window&&location.origin==='https://web.telegram.org';
  const kRead=candidate=>{
    const proxy=own(window,'apiManagerProxy'),peers=field(field(proxy,'mirrors'),'peers');
    if(!peers||typeof peers!=='object')return result('unavailable','','unknown','native-peers-unavailable');
    const current=id(field(field(own(window,'appImManager'),'chat'),'peerId'));
    if(current&&candidate&&current!==candidate)return result('conflict','','unknown','native-peer-conflict');
    const selected=current||candidate;if(!selected)return result('absent','','unknown','no-current-peer');
    const peer=field(peers,selected);if(!peer)return result('absent','','unknown','native-peer-loading');
    const nativeId=id(field(peer,'id'));
    if(nativeId!==(selected.startsWith('-')?selected.slice(1):selected))return result('conflict','','unknown','native-peer-conflict');
    const type=field(peer,'_'),flags=field(peer,'pFlags');
    if(type==='user')return selected.startsWith('-')?result('conflict','','unknown','native-peer-conflict'):result('matched',selected,'private');
    if(!selected.startsWith('-'))return result('conflict','','unknown','native-peer-conflict');
    if(type==='chat'||type==='chatForbidden')return result('matched',selected,'group');
    if(type==='channel'||type==='channelForbidden'){
      if(!flags||typeof flags!=='object')return result('matched',selected);
      for(const name of ['broadcast','megagroup']){const descriptor=Object.getOwnPropertyDescriptor(flags,name);if(descriptor&&(!Object.hasOwn(descriptor,'value')||typeof descriptor.value!=='boolean'))return result('matched',selected);}
      if(own(flags,'broadcast')&&own(flags,'megagroup'))return result('matched',selected);
      // WebK appChatsManager.isBroadcast: isChannel && !isMegagroup;
      // valid channel pFlags omit optional megagroup for broadcast channels.
      return result('matched',selected,own(flags,'megagroup')===true?'group':'channel');
    }
    return result('matched',selected);
  };
  function startZ() {
    // Same deployed pure getters already verified by the native voice adapter.
    // Import only the module declared by this official page; no extra fetch/RPC.
    const entry='/a/assets/index-NeLJdjHU.js',module='/a/assets/InputText-uDC29-rO.js';
    const declared=(selector,attribute,path)=>[...document.querySelectorAll(selector)].some(node=>{
      const value=node.getAttribute(attribute);return value&&new URL(value,location.href).href===location.origin+path;
    });
    if(!declared('script[type="module"][src]','src',entry)||!declared('link[rel="modulepreload"][href]','href',module)){zReason='native-module-not-declared';return;}
    const moduleURL=location.origin+module;if(importedURL===moduleURL)return;importedURL=moduleURL;
    zReason='native-module-loading';
    (async()=>{
      const namespace=await import(moduleURL);
      if(disposed||!origin()||!/^\/(?:a|z)(?:\/|$)/.test(location.pathname))return;
      const getGlobal=own(namespace,'Xp'),getCurrentList=own(namespace,'Po');
      if(typeof getGlobal==='function'&&typeof getCurrentList==='function'){nativeZ={namespace,getGlobal,getCurrentList};zReason='';}
      else zReason='native-contract-unavailable';
    })().catch(()=>{zReason='native-module-load-failed';}).finally(()=>{if(!disposed)window.dispatchEvent(new Event('flyme:telegram-context-ready'));});
  }
  const zRead=candidate=>{
    if(!nativeZ){startZ();return result('unavailable','','unknown',zReason);}
    const global=Reflect.apply(nativeZ.getGlobal,nativeZ.namespace,[]);
    if(field(field(global,'auth'),'state')!=='authorizationStateReady')return result('unavailable','','unknown','login-required');
    const list=Reflect.apply(nativeZ.getCurrentList,nativeZ.namespace,[global]),selected=id(field(list,'chatId'));
    if(!selected)return result('absent','','unknown','no-current-peer');
    if(candidate&&candidate!==selected)return result('conflict','','unknown','native-peer-conflict');
    const chat=field(field(field(global,'chats'),'byId'),selected);
    if(chat){
      if(id(field(chat,'id'))!==selected)return result('conflict','','unknown','native-peer-conflict');
      return result('matched',selected,own(zTypes,field(chat,'type'))||'unknown');
    }
    const user=!selected.startsWith('-')&&field(field(field(global,'users'),'byId'),selected);
    return result('matched',selected,user&&id(field(user,'id'))===selected?'private':'unknown');
  };
  const read=(platform,candidateId)=>{
    if(disposed)return result('unavailable','','unknown','page-disposed');
    if(!origin())return result('unavailable','','unknown','unsupported-origin');
    const candidate=id(candidateId);
    try{
      if(platform==='telegram-k'&&/^\/k(?:\/|$)/.test(location.pathname))return kRead(candidate);
      if(platform==='telegram-z'&&/^\/(?:a|z)(?:\/|$)/.test(location.pathname))return zRead(candidate);
    }catch{return result('unavailable','','unknown','native-metadata-unavailable');}
    return result('unavailable','','unknown','unsupported-origin');
  };
  const messages=(platform,candidateId,includeFrontier=false)=>{
    const peer=id(candidateId),identity=read(platform,peer),unavailable={state:'unavailable',messages:[],frontier:null};
    if(!peer||identity.state!=='matched'||identity.id!==peer)return unavailable;
    try{
      const k=platform==='telegram-k';let storage,lastId;
      if(k){
        if(id(field(field(own(window,'appImManager'),'chat'),'peerId'))!==peer)return unavailable;
        storage=field(field(field(own(window,'apiManagerProxy'),'mirrors'),'messages'),peer+'_history');
      }else{
        const global=Reflect.apply(nativeZ.getGlobal,nativeZ.namespace,[]),list=Reflect.apply(nativeZ.getCurrentList,nativeZ.namespace,[global]);
        if(id(field(list,'chatId'))!==peer)return unavailable;
        storage=field(field(field(field(global,'messages'),'byChatId'),peer),'byId');
        lastId=field(field(field(field(global,'chats'),'lastMessageIds'),'all'),peer);
      }
      const inspect=mid=>{
        const message=field(storage,mid),nativeId=id(field(message,k?'mid':'id')),nativePeer=id(field(message,k?'peerId':'chatId'));
        if(nativeId!==mid||nativePeer!==peer)return null;
        const flags=k?field(message,'pFlags'):null,outgoing=k?field(flags,'out'):field(message,'isOutgoing'),date=field(message,'date');
        if(k&&(!flags||typeof flags!=='object')||outgoing!==undefined&&typeof outgoing!=='boolean')return null;
        return {messageId:mid,self:outgoing===true,timestamp:Number.isSafeInteger(date)&&date>0?date:null};
      };
      let frontier=Number.isSafeInteger(lastId)&&lastId>0?lastId:null;
      // Only baseline capture scans cached IDs. An empty cache does not prove
      // that server history is empty; keep null instead of inventing zero.
      if(includeFrontier&&storage&&typeof storage==='object')for(const mid of Object.keys(storage)){
        const value=Number(mid);if(/^[1-9]\d*$/.test(mid)&&Number.isSafeInteger(value)&&inspect(mid))frontier=Math.max(frontier??0,value);
      }
      const visible=node=>node.isConnected&&!node.closest('[hidden], [aria-hidden="true"]')&&node.getClientRects().length>0;
      const rows=[...document.querySelectorAll(k?'.bubbles .bubble[data-mid]':'.MessageList [data-message-id]')].filter(visible).slice(-300),values=[];
      for(const row of rows){
        const mid=row.getAttribute(k?'data-mid':'data-message-id'),owner=row.closest('[data-peer-id], [data-chat-id]'),rowPeer=owner?.getAttribute('data-peer-id')||owner?.getAttribute('data-chat-id');
        if(rowPeer&&rowPeer!==peer||! /^[1-9]\d*$/.test(mid||''))continue;
        const value=inspect(mid);if(value)values.push(value);
      }
      return {state:'ready',messages:values,frontier:includeFrontier?frontier:null};
    }catch{return unavailable;}
  };
  Object.defineProperty(window,SLOT,{value:Object.freeze({read,messages}),configurable:true});
  window.addEventListener('pagehide',()=>{disposed=true;nativeZ=null;},{once:true});
  return {state:'installed'};
}

(function startTelegramContextAdapter(){
  const {contextBridge}=require('electron');
  if(process.isMainFrame===false||window.top!==window)return;
  contextBridge.executeInMainWorld({func:installTelegramContextReaderInMainWorld});
})();
