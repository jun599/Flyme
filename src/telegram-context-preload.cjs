'use strict';

// Fixed native metadata only. No message bodies, RPC, account writes or editor dependency.
function installTelegramContextReaderInMainWorld() {
  const SLOT=Symbol.for('flyme.telegram.context.v1');
  const own=(object,key)=>object&&(typeof object==='object'||typeof object==='function')?Object.getOwnPropertyDescriptor(object,key)?.value:undefined;
  const field=(object,key)=>{for(let depth=0;object&&depth<8;depth++,object=Object.getPrototypeOf(object)){const descriptor=Object.getOwnPropertyDescriptor(object,key);if(descriptor)return Object.hasOwn(descriptor,'value')?descriptor.value:undefined;}};
  const id=value=>typeof value==='string'&&/^-?[1-9]\d{0,19}$/.test(value)?value:typeof value==='number'&&Number.isSafeInteger(value)&&value!==0?String(value):'';
  const result=(state,value='',type='unknown',reason='')=>({state,id:value,type,...(reason?{reason}:state==='matched'&&type==='unknown'?{reason:'native-type-unknown'}:{})});
  const zTypes={chatTypePrivate:'private',chatTypeBasicGroup:'group',chatTypeSuperGroup:'group',chatTypeChannel:'channel'};
  const zLoginPrompts=new Set(['authorizationStateWaitPhoneNumber','authorizationStateWaitQrCode','authorizationStateWaitCode','authorizationStateWaitPassword','authorizationStateWaitRegistration']);
  if(typeof own(window,SLOT)?.read==='function')return {state:'installed'};
  let disposed=false,nativeZ=null,zStarted=false,zAttempted=false,zReason='native-module-not-declared',arrivalState=null;
  const origin=()=>window.top===window&&location.origin==='https://web.telegram.org';
  // WebK bootstraps asynchronously after document load. A completed document
  // alone is not evidence that its native managers have finished initializing.
  const nativeInitializing=()=>!arrivalState?.established&&(document.readyState!=='complete'||performance.now()-(performance.getEntriesByType('navigation')[0]?.domComplete||0)<15000);
  // AppImManager.chat is a documented native prototype getter. Keep this one
  // fixed receiver read separate from field(), which does not run accessors.
  const currentKChat=()=>{const manager=own(window,'appImManager');return manager?Reflect.get(manager,'chat'):undefined;};
  const kRead=candidate=>{
    const proxy=own(window,'apiManagerProxy'),peers=field(field(proxy,'mirrors'),'peers');
    if(!peers||typeof peers!=='object')return result('unavailable','','unknown','native-peers-unavailable');
    const current=id(field(currentKChat(),'peerId'));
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
    if(zStarted)return;
    const service=own(window,Symbol.for('flyme.telegram.native.v1')),load=own(service,'load');
    if(typeof load!=='function'){zReason='native-module-not-declared';return;}
    zStarted=true;if(!zAttempted)zReason='native-module-loading';zAttempted=true;
    (async()=>{
      const api=await Reflect.apply(load,service,[]);
      if(disposed||!origin()||!/^\/(?:a|z)(?:\/|$)/.test(location.pathname))return;
      const getGlobal=own(api,'getGlobal'),getCurrentList=own(api,'getCurrentList');
      if(typeof getGlobal==='function'){
        nativeZ={namespace:api,getGlobal,getCurrentList};zReason='';
      }else zReason='native-contract-unavailable';
    })().catch(error=>{
      zReason=['native-module-not-declared','native-module-load-failed','native-contract-unavailable'].includes(error?.code)?error.code:'native-contract-unavailable';
      // A cold page may declare its module later. Retry discovery on the next
      // normal read, without firing a ready event that would make a tight loop.
      if(zReason==='native-module-not-declared')zStarted=false;
    }).finally(()=>{if(!disposed&&zReason!=='native-module-not-declared')window.dispatchEvent(new Event('flyme:telegram-context-ready'));});
  }
  const zRead=candidate=>{
    if(!nativeZ){startZ();return result('unavailable','','unknown',zReason);}
    if(own(own(nativeZ.namespace,'capabilities'),'context')!==true||typeof nativeZ.getCurrentList!=='function')return result('unavailable','','unknown','native-contract-unavailable');
    const global=Reflect.apply(nativeZ.getGlobal,nativeZ.namespace,[]);
    const authState=field(field(global,'auth'),'state');
    if(authState!=='authorizationStateReady')return result('unavailable','','unknown',zLoginPrompts.has(authState)?'login-required':'native-metadata-unavailable');
    const list=Reflect.apply(nativeZ.getCurrentList,nativeZ.namespace,[global]),selected=id(field(list,'chatId'));
    if(!selected)return result('absent','','unknown','no-current-peer');
    if(candidate&&candidate!==selected)return result('conflict','','unknown','native-peer-conflict');
    const chat=field(field(field(global,'chats'),'byId'),selected);
    if(chat){
      if(id(field(chat,'id'))!==selected)return result('conflict','','unknown','native-peer-conflict');
      const identity=result('matched',selected,own(zTypes,field(chat,'type'))||'unknown');
      if(identity.type==='group'){
        // Web A's selected-chat auto-delete setting uses this same precedence.
        // A missing optional value cannot prove a draft will survive.
        const period=Object.getOwnPropertyDescriptor(chat,'ttlPeriod');
        if(!period||Object.hasOwn(period,'value')){
          const full=field(field(field(global,'chats'),'fullInfoById'),selected);
          if((period?.value??field(full,'ttlPeriod'))===0)identity.groupExpiryDisabled=true;
        }
      }
      return identity;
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
  const unreadUnavailable=reason=>({state:'unavailable',reason});
  let folderCounters=null,folderLoading=false,folderRetryAt=0;
  function nativeFolderCount(){
    if(folderCounters){
      const count=own(own(folderCounters(),0),'chatsCount');
      return Number.isSafeInteger(count)&&count>=0&&count<=1000000000?count:null;
    }
    const service=own(window,Symbol.for('flyme.telegram.native.v1')),load=own(service,'loadUnread');
    if(typeof load==='function'&&!folderLoading&&Date.now()>=folderRetryAt){
      folderLoading=true;
      Reflect.apply(load,service,[]).then(getter=>{
        if(!disposed){folderCounters=getter;window.dispatchEvent(new Event('flyme:telegram-context-ready'));}
      }).catch(()=>{folderRetryAt=Date.now()+30000;}).finally(()=>{folderLoading=false;});
    }
    return null;
  }
  const rendered=node=>node.isConnected&&!node.closest('[hidden], [aria-hidden="true"]')&&node.getClientRects().length>0;
  const badgeCount=(badge,animated=false)=>{
    if(!badge||animated&&badge.classList.contains('is-badge-empty'))return 0;
    const labels=animated?[...badge.querySelectorAll(':scope > .sr-only')]:[];
    if(labels.length>1||animated&&badge.classList.contains('is-rolling')&&labels.length!==1)return null;
    const text=(labels[0]||badge).textContent?.trim();
    if(!/^(?:0|[1-9]\d*)$/.test(text||''))return null;
    const count=Number(text);return Number.isSafeInteger(count)&&count<=1000000000?count:null;
  };
  // Read only the native All-folder aggregate, never the selected folder or
  // visible chat rows. A missing/unknown aggregate is not an observed zero.
  const unread=platform=>{
    if(disposed)return unreadUnavailable('models-unconfirmed');
    const k=platform==='telegram-k',z=platform==='telegram-z';
    if(!origin()||!(k&&/^\/k(?:\/|$)/.test(location.pathname)||z&&/^\/(?:a|z)(?:\/|$)/.test(location.pathname)))return unreadUnavailable('origin-unconfirmed');
    try{
      const counts=[];
      if(platform==='telegram-k'){
        for(const row of [...document.querySelectorAll('.folders-sidebar__folder-item[data-filter-id="0"]')].filter(rendered)){
          if(!row.querySelector(':scope > .folders-sidebar__folder-item-name'))return unreadUnavailable('models-unconfirmed');
          const badges=row.querySelectorAll(':scope > .folders-sidebar__folder-item-badge');
          if(badges.length>1)return unreadUnavailable('models-unconfirmed');counts.push(badgeCount(badges[0],true));
        }
        for(const row of [...document.querySelectorAll('#folders-tabs .menu-horizontal-div-item[data-filter-id="0"]')].filter(rendered)){
          const label=row.querySelector(':scope > .menu-horizontal-div-item-span');
          if(!label)return unreadUnavailable('models-unconfirmed');const badges=label.querySelectorAll(':scope > .badge');
          if(badges.length>1)return unreadUnavailable('models-unconfirmed');counts.push(badgeCount(badges[0],true));
        }
      }else{
        if(!nativeZ){startZ();return unreadUnavailable('module-unavailable');}
        const global=Reflect.apply(nativeZ.getGlobal,nativeZ.namespace,[]),ordered=field(field(global,'chatFolders'),'orderedIds');
        if(field(field(global,'auth'),'state')!=='authorizationStateReady'||!Array.isArray(field(field(field(global,'chats'),'listIds'),'active')))return unreadUnavailable('models-unconfirmed');
        const count=nativeFolderCount();
        if(count!==null)return {state:'ready',count};
        if(!Array.isArray(ordered)||!ordered.every(value=>Number.isSafeInteger(value)&&value>=0)||new Set(ordered).size!==ordered.length)return unreadUnavailable('models-unconfirmed');
        const index=ordered.indexOf(0);if(index<0)return unreadUnavailable('models-unconfirmed');
        for(const sidebar of [true,false])for(const container of [...document.querySelectorAll(sidebar?'#FoldersSidebar .custom-scroll':'#LeftColumn .ChatFolders .TabList')].filter(rendered)){
          // The horizontal TabList also paints an aria-hidden indicator copy.
          // Only its direct folder children correspond to orderedIds.
          const rows=[...container.querySelectorAll(':scope > [data-file-hover-open]')];
          if(rows.length!==ordered.length||!rows.every(rendered))return unreadUnavailable('models-unconfirmed');
          const row=rows[index];let owner=row;
          if(sidebar){const icons=row.querySelectorAll('i.icon-folder-tabs-chats');if(icons.length!==1||icons[0].parentElement?.parentElement!==row)return unreadUnavailable('models-unconfirmed');owner=icons[0].parentElement;}
          const badges=[...owner.children].filter(node=>node.tagName==='SPAN');
          if(badges.length>1)return unreadUnavailable('models-unconfirmed');counts.push(badgeCount(badges[0]));
        }
      }
      return !counts.length||counts.some(value=>value===null||value!==counts[0])?unreadUnavailable('models-unconfirmed'):{state:'ready',count:counts[0]};
    }catch{return unreadUnavailable('models-unconfirmed');}
  };
  const messages=(platform,candidateId,includeFrontier=false)=>{
    const peer=id(candidateId),identity=read(platform,peer),unavailable={state:'unavailable',messages:[],frontier:null};
    if(!peer||identity.state!=='matched'||identity.id!==peer)return unavailable;
    try{
      const k=platform==='telegram-k';let storage,lastId,readMessage;
      if(k){
        const chat=currentKChat();if(id(field(chat,'peerId'))!==peer)return unavailable;
        const proxy=own(window,'apiManagerProxy'),getMessageByPeer=field(proxy,'getMessageByPeer');
        if(typeof getMessageByPeer!=='function')return unavailable;
        // WebK stores ordinary server IDs in 0_history, channel IDs in the
        // peer cache. Its native getter handles that distinction without RPC.
        readMessage=mid=>Reflect.apply(getMessageByPeer,proxy,[Number(peer),Number(mid)]);
        if(includeFrontier){
          const getStorage=field(chat,'getHistoryStorage'),getMax=field(chat,'getHistoryMaxId');
          if(typeof getStorage==='function'&&typeof getMax==='function'){
            const history=Reflect.apply(getStorage,chat,[]);
            // These fixed native metadata properties may be Solid accessors.
            // The getter reads the already-held history, never RPC or a scan.
            if(history&&Reflect.get(history,'type')==='history'&&Reflect.get(history,'key')==='history_'+peer)lastId=Reflect.apply(getMax,chat,[]);
          }
        }
      }else{
        const global=Reflect.apply(nativeZ.getGlobal,nativeZ.namespace,[]),list=Reflect.apply(nativeZ.getCurrentList,nativeZ.namespace,[global]);
        if(id(field(list,'chatId'))!==peer)return unavailable;
        storage=field(field(field(field(global,'messages'),'byChatId'),peer),'byId');
        lastId=field(field(field(field(global,'chats'),'lastMessageIds'),'all'),peer);
      }
      function expiration(message,date) {
        // Web A cleans up ApiMessage at date + ttlPeriod. Web K retains
        // MTProto message.ttl_period. Both are per-message Unix seconds.
        const periodKey=k?'ttl_period':'ttlPeriod';
        const period=Object.getOwnPropertyDescriptor(message,periodKey);
        if(period&&(!Object.hasOwn(period,'value')||period.value!=null&&
          (!Number.isSafeInteger(period.value)||period.value<0)))return {};
        const expiresAt=period?.value>0&&Number.isSafeInteger(date)&&date>0?(date+period.value)*1000:undefined;
        const timed=period?.value>0?{ephemeral:true,...(Number.isSafeInteger(expiresAt)?{expiresAt}:{})}:undefined;
        // Read-triggered media has no deadline derivable from its send time.
        // Inspect only timer fields; never invoke getters or read the body.
        const content=Object.getOwnPropertyDescriptor(message,k?'media':'content');
        const unsupported={...timed,ephemeral:true,unsupportedEphemeral:true};
        if(content&&!Object.hasOwn(content,'value'))return timed?unsupported:{};
        if(k?own(message,'_')!=='message':!content?.value)return timed?unsupported:{};
        if(content?.value!=null){
          if(typeof content.value!=='object')return timed?unsupported:{};
          const mediaTimer=Object.getOwnPropertyDescriptor(content.value,k?'ttl_seconds':'ttlSeconds');
          if(mediaTimer&&(!Object.hasOwn(mediaTimer,'value')||mediaTimer.value!=null&&
            (!Number.isSafeInteger(mediaTimer.value)||mediaTimer.value<0)))return timed?unsupported:{};
          if(mediaTimer?.value!=null)return unsupported;
          if(timed){
            const media=content.value;
            if(k){
              if(own(media,'_')!=='messageMediaEmpty')return unsupported;
            }else if(!Object.hasOwn(media,'text')||Object.keys(media).some(key=>{
              if(key==='text')return false;
              const descriptor=Object.getOwnPropertyDescriptor(media,key);
              return !Object.hasOwn(descriptor,'value')||descriptor.value!=null;
            }))return unsupported;
          }
        }
        return timed||{ephemeral:false};
      }
      const inspect=(mid,visibleRow=false)=>{
        const message=k?readMessage(mid):field(storage,mid),nativeId=id(field(message,k?'mid':'id')),nativePeer=id(field(message,k?'peerId':'chatId'));
        if(nativeId!==mid||nativePeer!==peer)return null;
        const flags=k?field(message,'pFlags'):null,outgoing=k?field(flags,'out'):field(message,'isOutgoing'),date=field(message,'date');
        if(k&&(!flags||typeof flags!=='object')||outgoing!==undefined&&typeof outgoing!=='boolean')return null;
        return {messageId:mid,self:outgoing===true,timestamp:Number.isSafeInteger(date)&&date>0?date:null,...(visibleRow?expiration(message,date):{})};
      };
      let frontier=Number.isSafeInteger(lastId)&&lastId>0&&(!k||inspect(String(lastId)))?lastId:null;
      // Only baseline capture scans cached IDs. An empty cache does not prove
      // that server history is empty; keep null instead of inventing zero.
      if(!k&&includeFrontier&&storage&&typeof storage==='object')for(const mid of Object.keys(storage)){
        const value=Number(mid);if(/^[1-9]\d*$/.test(mid)&&Number.isSafeInteger(value)&&inspect(mid))frontier=Math.max(frontier??0,value);
      }
      const visible=node=>node.isConnected&&!node.closest('[hidden], [aria-hidden="true"]')&&node.getClientRects().length>0;
      const rows=[...document.querySelectorAll(k?'.bubbles .bubble[data-mid]':'.MessageList [data-message-id]')].filter(visible).slice(-300),values=[];
      for(const row of rows){
        const mid=row.getAttribute(k?'data-mid':'data-message-id'),owner=row.closest('[data-peer-id], [data-chat-id]'),rowPeer=owner?.getAttribute('data-peer-id')||owner?.getAttribute('data-chat-id');
        if(rowPeer&&rowPeer!==peer||! /^[1-9]\d*$/.test(mid||''))continue;
        const value=inspect(mid,true);if(value)values.push(value);
      }
      return {state:'ready',messages:values,frontier:includeFrontier?frontier:null};
    }catch{return unavailable;}
  };
  // Native events only invalidate the platform unread snapshot. No message IDs,
  // ranges, timestamps, mute RPCs or local arrival totals are retained.
  const arrivalChanged=()=>{if(!disposed)window.dispatchEvent(new Event('flyme:telegram-arrival'));};
  const stopArrivals=()=>{
    if(!arrivalState)return;
    arrivalState.enabled=false;arrivalState.ready=false;
    for(const [source,event,listener]of arrivalState.bindings.splice(0))Reflect.apply(field(source,'removeEventListener'),source,[event,listener]);
  };
  const arrivals=(platform,enabled=true)=>{
    const k=platform==='telegram-k',z=platform==='telegram-z';
    const snapshot=(status,reason='')=>{const revision=arrivalState?.revision||0;if(arrivalState)arrivalState.dirty=false;return {state:status,reason,revision};};
    if(!enabled||disposed){stopArrivals();return snapshot('unavailable','inspection-paused');}
    if(!origin()||!(k&&/^\/k(?:\/|$)/.test(location.pathname)||z&&/^\/(?:a|z)(?:\/|$)/.test(location.pathname)))return snapshot('unavailable','origin-unconfirmed');
    if(!arrivalState)arrivalState={revision:0,dirty:false,enabled:true,bindings:[],source:null,ready:false};
    const state=arrivalState;state.enabled=true;
    const changed=()=>{if(disposed||!state.enabled||state!==arrivalState||state.dirty)return;state.dirty=true;state.revision++;arrivalChanged();};
    try{
      if(k){
        const proxy=own(window,'apiManagerProxy'),root=own(window,'rootScope'),tab=field(proxy,'getTabState');
        if(typeof tab!=='function'||typeof field(root,'addEventListener')!=='function'||typeof field(root,'removeEventListener')!=='function'){stopArrivals();return nativeInitializing()?snapshot('waiting','native-initializing'):snapshot('unavailable','event-contract-unavailable');}
        const slot=field(Reflect.apply(tab,proxy,[]),'accountNumber'),owner=id(field(root,'myId')),self=field(field(field(proxy,'mirrors'),'peers'),owner);
        if(!owner||!Number.isSafeInteger(slot)||slot<1||field(self,'_')!=='user'||id(field(self,'id'))!==owner||field(field(self,'pFlags'),'self')!==true){stopArrivals();return snapshot('waiting','sync-pending');}
        if(state.source!==proxy||state.root!==root||state.owner!==owner||state.slot!==slot||!state.bindings.length){
          stopArrivals();Object.assign(state,{enabled:true,source:proxy,root,owner,slot});
          const receive=()=>{try{if(state.source===proxy&&state.root===root&&id(field(root,'myId'))===owner&&field(Reflect.apply(tab,proxy,[]),'accountNumber')===slot)changed();}catch{}};
          for(const event of ['history_multiappend','dialog_unread','dialogs_multiupdate','messages_read','history_delete','state_synchronizing','state_synchronized','user_auth','logging_out','account_switched']){Reflect.apply(field(root,'addEventListener'),root,[event,receive]);state.bindings.push([root,event,receive]);}
        }
        state.ready=true;
      }else{
        if(!nativeZ){startZ();if(zReason==='native-module-loading')return snapshot('waiting','module-loading');if(zReason==='native-module-not-declared')return nativeInitializing()?snapshot('waiting','native-initializing'):snapshot('unavailable','module-not-declared');return snapshot('unavailable',zReason==='native-module-load-failed'?'module-load-failed':'context-contract-unavailable');}
        const api=nativeZ.namespace,subscribe=own(api,'addActionHandler');
        if(own(own(api,'capabilities'),'arrivals')!==true||typeof subscribe!=='function')return snapshot('unavailable','event-contract-unavailable');
        const global=Reflect.apply(nativeZ.getGlobal,api,[]),owner=id(field(global,'currentUserId')),self=field(field(field(global,'users'),'byId'),owner);
        state.ready=field(field(global,'auth'),'state')==='authorizationStateReady'&&field(global,'connectionState')==='connectionStateReady'&&field(global,'isInited')===true&&!!owner&&!owner.startsWith('-')&&id(field(self,'id'))===owner&&field(self,'isSelf')===true;
        state.owner=owner;
        if(state.source!==api){state.source=api;Reflect.apply(subscribe,api,['apiUpdate',(global,_actions,update)=>{
          if(disposed||!state.enabled||state!==arrivalState||state.source!==api)return;
          const owner=id(field(global,'currentUserId')),self=field(field(field(global,'users'),'byId'),owner);
          if(owner!==state.owner||id(field(self,'id'))!==owner||field(self,'isSelf')!==true)return;
          // All server updates may affect the aggregate (read/delete/mute/sync),
          // but an entire burst coalesces into one bounded refresh hint.
          changed();
        }]);}
        if(!state.ready)return snapshot('waiting','sync-pending');
      }
      state.established=true;return snapshot('ready');
    }catch{stopArrivals();return nativeInitializing()?snapshot('waiting','native-initializing'):snapshot('unavailable','native-metadata-unavailable');}
  };
  Object.defineProperty(window,SLOT,{value:Object.freeze({read,messages,unread,arrivals}),configurable:true});
  window.addEventListener('pagehide',()=>{disposed=true;stopArrivals();nativeZ=null;},{once:true});
  return {state:'installed'};
}

(function startTelegramContextAdapter(){
  const {contextBridge}=require('electron');
  if(process.isMainFrame===false||window.top!==window)return;
  contextBridge.executeInMainWorld({func:installTelegramContextReaderInMainWorld});
})();
