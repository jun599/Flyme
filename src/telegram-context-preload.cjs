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
  let disposed=false,nativeZ=null,importedURL='',zReason='native-module-not-declared',arrivalState=null;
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
    // Official deployed export contracts, verified against their source maps.
    // Keep the entry, module and aliases together: hashed chunks from different
    // deployments cannot safely share aliases or be imported as a second graph.
    const deployments=[
      {entry:'/a/assets/index-NeLJdjHU.js',module:'/a/assets/InputText-uDC29-rO.js',getGlobal:'Xp',getCurrentList:'Po',subscribe:'qp',clock:'wf'},
      {entry:'/a/assets/index-4r5-hDP6.js',module:'/a/assets/InputText-Tenhrs74.js',getGlobal:'hh',getCurrentList:'zo',subscribe:'fh',clock:'wp'}
    ];
    const declared=(selector,attribute,path)=>[...document.querySelectorAll(selector)].some(node=>{
      const value=node.getAttribute(attribute);return value&&new URL(value,location.href).href===location.origin+path;
    });
    const matches=deployments.filter(value=>declared('script[type="module"][src]','src',value.entry)&&declared('link[rel="modulepreload"][href]','href',value.module));
    if(matches.length!==1){zReason='native-module-not-declared';return;}
    const contract=matches[0];
    // Chromium caches both failed module fetches and evaluation failures in the
    // document module map. Recovery uses an explicit account reload (new page),
    // not repeat imports or cache-busting copies of the official module.
    const moduleURL=location.origin+contract.module;if(importedURL===moduleURL)return;importedURL=moduleURL;
    zReason='native-module-loading';
    (async()=>{
      const namespace=await import(moduleURL);
      if(disposed||!origin()||!/^\/(?:a|z)(?:\/|$)/.test(location.pathname))return;
      const getGlobal=own(namespace,contract.getGlobal),getCurrentList=own(namespace,contract.getCurrentList);
      if(typeof getGlobal==='function'&&typeof getCurrentList==='function'){nativeZ={namespace,getGlobal,getCurrentList,contract};zReason='';}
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
  const unreadUnavailable=reason=>({state:'unavailable',reason});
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
        if(field(field(global,'auth'),'state')!=='authorizationStateReady'||!Array.isArray(field(field(field(global,'chats'),'listIds'),'active'))||!Array.isArray(ordered)||!ordered.every(value=>Number.isSafeInteger(value)&&value>=0)||new Set(ordered).size!==ordered.length)return unreadUnavailable('models-unconfirmed');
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
      const inspect=mid=>{
        const message=k?readMessage(mid):field(storage,mid),nativeId=id(field(message,k?'mid':'id')),nativePeer=id(field(message,k?'peerId':'chatId'));
        if(nativeId!==mid||nativePeer!==peer)return null;
        const flags=k?field(message,'pFlags'):null,outgoing=k?field(flags,'out'):field(message,'isOutgoing'),date=field(message,'date');
        if(k&&(!flags||typeof flags!=='object')||outgoing!==undefined&&typeof outgoing!=='boolean')return null;
        return {messageId:mid,self:outgoing===true,timestamp:Number.isSafeInteger(date)&&date>0?date:null};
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
        const value=inspect(mid);if(value)values.push(value);
      }
      return {state:'ready',messages:values,frontier:includeFrontier?frontier:null};
    }catch{return unavailable;}
  };
  const arrivalChanged=()=>{if(!disposed)window.dispatchEvent(new Event('flyme:telegram-arrival'));};
  const stopArrivals=()=>{
    if(!arrivalState)return;
    arrivalState.epoch++;arrivalState.enabled=false;arrivalState.ready=false;arrivalState.checking=false;arrivalState.pending.clear();
    for(const [source,event,listener]of arrivalState.bindings.splice(0))Reflect.apply(field(source,'removeEventListener'),source,[event,listener]);
  };
  // Retain exact native IDs as compact, ordered ranges. No eviction can turn
  // an old native replay into a second alert, and consecutive IDs cost O(1).
  const claimArrival=(state,peer,mid)=>{
    let ranges=state.seen.get(peer);if(!ranges){ranges=[];state.seen.set(peer,ranges);}
    let low=0,high=ranges.length;while(low<high){const at=(low+high)>>>1;if(ranges[at][1]<mid)low=at+1;else high=at;}
    if(ranges[low]?.[0]<=mid)return false;
    const previous=ranges[low-1],next=ranges[low];
    if(previous&&previous[1]+1===mid){previous[1]=mid;if(next&&mid+1===next[0]){previous[1]=next[1];ranges.splice(low,1);state.ranges--;}}
    else if(next&&mid+1===next[0])next[0]=mid;
    else {if(state.ranges>=100000){state.reason='dedup-capacity-reached';state.ready=false;return false;}ranges.splice(low,0,[mid,mid]);state.ranges++;}
    return true;
  };
  const countArrival=(state,silent=false)=>{
    if(state.sequence>=1000000000){state.ready=false;state.reason='event-counter-overflow';return;}
    state.sequence++;if(!silent)state.audibleSequence++;arrivalChanged();
  };
  // Page-wide new-message events, independent of the selected conversation.
  // Only fixed metadata leaves this reader; no bodies or peer IDs cross IPC.
  const arrivals=(platform,enabled=true)=>{
    const k=platform==='telegram-k',z=platform==='telegram-z';
    const snapshot=(state,reason='')=>({state,reason,sequence:arrivalState?.sequence||0,audibleSequence:arrivalState?.audibleSequence||0});
    if(!enabled||disposed){stopArrivals();return snapshot('unavailable','inspection-paused');}
    if(!origin()||!(k&&/^\/k(?:\/|$)/.test(location.pathname)||z&&/^\/(?:a|z)(?:\/|$)/.test(location.pathname)))return snapshot('unavailable','origin-unconfirmed');
    if(!arrivalState)arrivalState={platform,sequence:0,audibleSequence:0,epoch:0,bindings:[],seen:new Map(),pending:new Map(),ranges:0,ready:false,established:false,checking:false,reason:'sync-pending',owner:'',source:null};
    const state=arrivalState;
    state.enabled=true;
    if(['dedup-capacity-reached','pending-capacity-reached','event-counter-overflow'].includes(state.reason))return snapshot('unavailable',state.reason);
    try{
      if(k){
        const proxy=own(window,'apiManagerProxy'),root=own(window,'rootScope'),invoke=field(proxy,'invoke'),tab=field(proxy,'getTabState'),getMessage=field(proxy,'getMessageByPeer');
        if(typeof invoke!=='function'||typeof tab!=='function'||typeof getMessage!=='function'||typeof field(root,'addEventListener')!=='function'||typeof field(root,'removeEventListener')!=='function'){stopArrivals();return nativeInitializing()?snapshot('waiting','native-initializing'):snapshot('unavailable','event-contract-unavailable');}
        const slot=field(Reflect.apply(tab,proxy,[]),'accountNumber'),owner=id(field(root,'myId')),self=field(field(field(proxy,'mirrors'),'peers'),owner);
        if(!owner||!Number.isSafeInteger(slot)||slot<1||field(self,'_')!=='user'||id(field(self,'id'))!==owner||field(field(self,'pFlags'),'self')!==true){stopArrivals();return snapshot('waiting','login-required');}
        const current=()=>{try{return !disposed&&state.enabled&&state===arrivalState&&state.source===proxy&&state.root===root&&id(field(root,'myId'))===owner&&field(Reflect.apply(tab,proxy,[]),'accountNumber')===slot;}catch{return false;}};
        const manager=(name,method,args)=>Reflect.apply(invoke,proxy,['manager',{name,method,args,accountNumber:slot},false]);
        if(state.source!==proxy||state.root!==root||state.owner!==owner||state.slot!==slot||!state.bindings.length){
          stopArrivals();if(state.owner!==owner||state.slot!==slot){state.seen.clear();state.ranges=0;}
          Object.assign(state,{enabled:true,source:proxy,root,owner,slot,reason:'sync-pending'});
          const pause=()=>{state.epoch++;state.pending.clear();state.ready=false;state.checking=false;state.reason='sync-pending';arrivalChanged();};
          const receive=message=>{
            if(!current()||['dedup-capacity-reached','pending-capacity-reached','event-counter-overflow'].includes(state.reason))return;
            try{
              const peer=id(field(message,'peerId')),mid=Number(field(message,'mid')),flags=field(message,'pFlags'),date=field(message,'date'),key=peer+':'+mid;
              if(field(message,'_')!=='message'||!peer||!Number.isSafeInteger(mid)||mid<1||field(flags,'out')===true||field(flags,'unread')!==true||!Number.isSafeInteger(date)||state.pending.has(key))return;
              const cached=Reflect.apply(getMessage,proxy,[Number(peer),mid]);
              if(id(field(cached,'peerId'))!==peer||Number(field(cached,'mid'))!==mid||field(field(cached,'pFlags'),'out')===true)return;
              if(!state.ready){claimArrival(state,peer,mid);return;}
              if(date<state.boundary)return;
              if(state.pending.size>=1000){state.ready=false;state.reason='pending-capacity-reached';arrivalChanged();return;}
              if(!claimArrival(state,peer,mid))return;
              const epoch=state.epoch;state.pending.set(key,true);
              // Native local-cache mute getter only; never getNotifySettings/RPC.
              Promise.all([manager('appNotificationsManager','isPeerLocalMuted',[{peerId:Number(peer),respectType:true}]),manager('apiUpdatesManager','shouldWaitForSync',[Number(peer),Number.MAX_SAFE_INTEGER])]).then(([muted,syncing])=>{if(current()&&state.ready&&state.epoch===epoch){if(muted===false&&syncing===false)countArrival(state,field(flags,'silent')===true);else if(typeof muted!=='boolean'||typeof syncing!=='boolean'){state.ready=false;state.reason='native-metadata-unavailable';arrivalChanged();}}},()=>{if(current()&&state.epoch===epoch){state.ready=false;state.reason='native-metadata-unavailable';arrivalChanged();}}).finally(()=>{if(state.epoch===epoch)state.pending.delete(key);});
            }catch{state.ready=false;state.reason='native-metadata-unavailable';arrivalChanged();}
          };
          for(const [event,listener]of [['history_multiappend',receive],['state_synchronizing',pause],['state_synchronized',pause],['user_auth',pause],['logging_out',pause],['account_switched',pause]]){Reflect.apply(field(root,'addEventListener'),root,[event,listener]);state.bindings.push([root,event,listener]);}
        }
        if(!state.ready&&!state.checking){
          state.checking=true;const epoch=state.epoch;
          Promise.all([manager('rootScope','getMyId',[]),manager('apiUpdatesManager','isInitialSync',[]),manager('apiUpdatesManager','shouldWaitForSync',[undefined,Number.MAX_SAFE_INTEGER]),manager('timeManager','getServerTime',[]),manager('timeManager','getServerTimeOffset',[])]).then(([workerOwner,initial,syncing,serverTime,timeOffset])=>{
            if(!current()||state.epoch!==epoch)return;
            // WebK saveMessage normalizes date by subtracting this native
            // offset. Compare arrivals against the same clock, not raw server
            // seconds (positive skew would otherwise drop fresh messages).
            const boundary=Number.isSafeInteger(serverTime)&&Number.isSafeInteger(timeOffset)?serverTime-timeOffset:NaN;
            const prior=state.reason;state.checking=false;state.ready=id(workerOwner)===owner&&initial===false&&syncing===false&&Number.isSafeInteger(serverTime)&&serverTime>0&&Number.isSafeInteger(boundary)&&boundary>0;if(state.ready){state.boundary=boundary;state.established=true;}state.reason=state.ready?'':initial===true||syncing===true?'sync-pending':nativeInitializing()?'native-initializing':'native-metadata-unavailable';if(state.ready||prior!==state.reason)arrivalChanged();
          },()=>{if(current()&&state.epoch===epoch){const prior=state.reason;state.checking=false;state.ready=false;state.reason=nativeInitializing()?'native-initializing':'native-metadata-unavailable';if(prior!==state.reason)arrivalChanged();}});
        }
      }else{
        if(!nativeZ){
          startZ();
          if(zReason==='native-module-loading')return snapshot('waiting','module-loading');
          if(zReason==='native-module-not-declared')return nativeInitializing()?snapshot('waiting','native-initializing'):snapshot('unavailable','module-not-declared');
          return snapshot('unavailable',zReason==='native-module-load-failed'?'module-load-failed':'context-contract-unavailable');
        }
        const api=nativeZ.namespace,subscribe=own(api,nativeZ.contract.subscribe),clock=own(api,nativeZ.contract.clock);
        if(typeof subscribe!=='function'||typeof clock!=='function')return snapshot('unavailable','event-contract-unavailable');
        const global=Reflect.apply(nativeZ.getGlobal,api,[]),owner=id(field(global,'currentUserId'));
        const ready=global=>{const owner=id(field(global,'currentUserId')),self=field(field(field(global,'users'),'byId'),owner);return field(field(global,'auth'),'state')==='authorizationStateReady'&&field(global,'connectionState')==='connectionStateReady'&&field(global,'isInited')===true&&Array.isArray(field(field(field(global,'chats'),'listIds'),'active'))&&!!owner&&!owner.startsWith('-')&&id(field(self,'id'))===owner&&field(self,'isSelf')===true;};
        const arm=global=>{if(!ready(global)){state.ready=false;state.reason='sync-pending';return;}const owner=id(field(global,'currentUserId'));if(!state.ready||state.owner!==owner){const now=Reflect.apply(clock,api,[]);if(!Number.isSafeInteger(now)||now<=0){state.ready=false;state.reason=nativeInitializing()?'native-initializing':'native-metadata-unavailable';return;}if(state.owner!==owner){state.seen.clear();state.ranges=0;}state.pending.clear();state.owner=owner;state.boundary=now;state.ready=true;state.established=true;state.reason='';}};
        const admit=(global,value)=>{
          const chats=field(global,'chats'),chat=field(field(chats,'byId'),value.peer);
          if(!chat||id(field(chat,'id'))!==value.peer)return false;
          const type=!value.peer.startsWith('-')?'users':field(chat,'type')==='chatTypeChannel'?'channels':'groups',defaults=field(field(field(global,'settings'),'notifyDefaults'),type),exceptions=field(chats,'notifyExceptionById'),community=field(exceptions,id(field(chat,'linkedCommunityId'))),exception=field(exceptions,value.peer);
          const setting=key=>{for(const source of [exception,community,defaults]){const value=field(source,key);if(value!==undefined)return value;}};
          const mutedUntil=setting('mutedUntil');if(!mutedUntil||Reflect.apply(clock,api,[])>=mutedUntil)countArrival(state,value.silent||!!(defaults||community||exception)&&!setting('hasSound'));
          return true;
        };
        arm(global);
        if(state.ready)for(const [key,value]of state.pending)if(admit(global,value))state.pending.delete(key);
        if(state.source!==api){
          state.source=api;
          // addActionHandler has no removal API. Install once per page/module;
          // disabled/disposed/owner generations make this observer inert.
          Reflect.apply(subscribe,api,['apiUpdate',(global,_actions,update)=>{
            if(disposed||!state.enabled||state!==arrivalState||state.source!==api||['dedup-capacity-reached','pending-capacity-reached','event-counter-overflow'].includes(state.reason))return;
            const message=field(update,'message'),peer=id(field(message,'chatId')),mid=field(message,'id'),date=field(message,'date'),owner=id(field(global,'currentUserId'));
            const serverMessage=field(update,'@type')==='updateMessage'&&field(update,'isFromNew')===true&&field(update,'isFull')===true&&peer&&id(field(update,'chatId'))===peer&&field(update,'id')===mid&&Number.isSafeInteger(mid)&&mid>0&&field(message,'isOutgoing')!==true&&field(message,'isScheduled')!==true&&field(message,'isEphemeral')!==true&&Number.isSafeInteger(date)&&!field(field(message,'content'),'action');
            if(serverMessage&&(!state.ready||!ready(global)||owner!==state.owner)){
              if(owner&&field(field(field(field(global,'users'),'byId'),owner),'isSelf')===true){if(owner!==state.owner){state.seen.clear();state.ranges=0;state.owner=owner;}claimArrival(state,peer,mid);}
              state.ready=false;state.reason='sync-pending';return;
            }
            if(!ready(global)||id(field(global,'currentUserId'))!==state.owner){state.ready=false;state.pending.clear();state.reason='sync-pending';return;}
            if(field(update,'@type')==='updateConnectionState'&&field(update,'connectionState')!=='connectionStateReady'||field(update,'@type')==='requestSync'){state.ready=false;state.reason='sync-pending';return;}
            if(field(update,'@type')==='updateConnectionState'){arm(global);arrivalChanged();return;}
            // Server updates carry isFromNew; history responses, edits, local
            // sends and derived newMessage actions cannot create an alert.
            if(!state.ready||field(update,'@type')!=='updateMessage'||field(update,'isFromNew')!==true||field(update,'isFull')!==true)return;
            if(!serverMessage||date<state.boundary)return;
            if(!claimArrival(state,peer,mid))return;
            const value={peer,mid,silent:field(message,'isSilent')===true};
            if(!admit(global,value)){if(state.pending.size>=1000){state.ready=false;state.reason='pending-capacity-reached';arrivalChanged();return;}state.pending.set(peer+':'+mid,value);}
          }]);
        }
      }
      return snapshot(state.ready?'ready':'waiting',state.reason);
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
