'use strict';

// Connection health and coalesced invalidation only. Platform unread totals are
// read by chat-preload; this observer never enumerates messages or stores IDs.
function reconcileWhatsAppActivity(enabled, pageToken) {
  const slot=Symbol.for('free.rebuild.whatsapp.activity.v1');
  const own=(value,key)=>value&&(typeof value==='object'||typeof value==='function')?Object.getOwnPropertyDescriptor(value,key):undefined;
  const read=(value,key)=>{for(let at=value,depth=0;at&&depth<8;at=Object.getPrototypeOf(at),depth++){const d=own(at,key);if(d)return Object.hasOwn(d,'value')?d.value:typeof d.get==='function'?Reflect.apply(d.get,value,[]):undefined;}};
  const empty=reason=>({state:'unavailable',reason,connection:{state:'unknown',source:'platform-native',nativeState:''},unreadRevision:0});
  let state=own(window,slot)?.value;
  if(!enabled){if(state?.pageToken===pageToken)state.stop();return empty('inspection-or-disabled');}
  if(location.origin!=='https://web.whatsapp.com'||window.top!==window)return empty('origin-unconfirmed');
  if(typeof pageToken!=='string'||!/^[-\w]{8,100}$/.test(pageToken)||state&&state.pageToken!==pageToken)return empty('token-unconfirmed');
  if(state)return state.run();
  state={pageToken,bindings:[],socket:null,messages:null,chats:null,dirty:true,revision:0,nextDiscovery:0,stopped:false,closed:false,reason:''};
  const mark=()=>{if(state.dirty)return;state.dirty=true;window.dispatchEvent(new Event('free:wa:activity-changed'));};
  const unbind=()=>{for(const [object,event,handler]of state.bindings.splice(0))Reflect.apply(read(object,'off'),object,[event,handler]);};
  const observable=object=>object&&typeof read(object,'on')==='function'&&typeof read(object,'off')==='function';
  const bind=(object,event)=>{Reflect.apply(read(object,'on'),object,[event,mark]);state.bindings.push([object,event,mark]);};
  state.stop=()=>{state.stopped=true;unbind();state.socket=null;state.messages=null;state.chats=null;state.nextDiscovery=0;};
  state.run=()=>{
    if(state.closed)return empty('page-closed');
    if(state.stopped){state.stopped=false;state.dirty=true;}
    if(performance.now()>=state.nextDiscovery){
      state.nextDiscovery=performance.now()+1000;
      const loader=own(window,'require')?.value||own(window,'importFn')?.value;
      let socket=null,messages=null,chats=null;
      if(typeof loader==='function'){
        try{socket=read(Reflect.apply(loader,window,['WAWebSocketModel']),'Socket');}catch{/* Native module can be absent before login. */}
        try{const collections=Reflect.apply(loader,window,['WAWebCollections']);messages=read(collections,'Msg');chats=read(collections,'Chat');}catch{/* Unread reader has its own independently verified contract. */}
      }
      if(socket!==state.socket||messages!==state.messages||chats!==state.chats){
        unbind();state.socket=socket;state.messages=messages;state.chats=chats;state.dirty=true;
        if(observable(socket))for(const event of ['change:state','change:hasSynced'])bind(socket,event);
        if(observable(messages))for(const event of ['add','change:type'])bind(messages,event);
        if(observable(chats))for(const event of ['change','change:unreadCount','change:archive','change:mute','add','remove','reset'])bind(chats,event);
      }
      state.reason=!socket?'module-unavailable':!observable(messages)&&!observable(chats)?'event-contract-unavailable':'';
    }
    const nativeStates=new Set(['CONNECTED','CONFLICT','DEPRECATED_VERSION','OPENING','PAIRING','PROXYBLOCK','SMB_TOS_BLOCK','TIMEOUT','TOS_BLOCK','UNLAUNCHED','UNPAIRED','UNPAIRED_IDLE']);
    const raw=read(state.socket,'state'),nativeState=nativeStates.has(raw)?raw:'';
    const connection={state:nativeState==='CONNECTED'?'connected':['UNPAIRED','UNPAIRED_IDLE'].includes(nativeState)?'login-required':!nativeState||['OPENING','PAIRING','UNLAUNCHED'].includes(nativeState)?'unknown':'offline',source:'platform-native',nativeState};
    const ready=connection.state==='connected'&&read(state.socket,'hasSynced')===true;
    const status=state.reason?'unavailable':ready?'ready':'waiting',reason=state.reason||(ready?'':'sync-pending');
    const signature=JSON.stringify({status,reason,connection});
    if(signature!==state.lastStatus){state.lastStatus=signature;state.dirty=true;}
    if(state.dirty){if(!Number.isSafeInteger(state.revision+1))throw Error('Unread revision overflow');state.revision++;state.dirty=false;}
    return {state:status,reason,connection,unreadRevision:state.revision};
  };
  Object.defineProperty(window,slot,{value:state,configurable:true});
  window.addEventListener('pagehide',()=>{state.closed=true;state.stop();if(own(window,slot)?.value===state)delete window[slot];},{once:true});
  return state.run();
}

(function startWhatsAppActivity() {
  const {ipcRenderer,contextBridge}=require('electron');
  if(process.isMainFrame===false||window.top!==window)return;
  const pageToken=crypto.randomUUID();
  let enabled=false,stopped=false,timer=null,dirty=false,healthTicks=0,lastStatus='',challenge='';
  function poll(){
    if(stopped||!enabled||!challenge)return;
    dirty=false;healthTicks=0;
    let snapshot;
    try{snapshot=contextBridge.executeInMainWorld({func:reconcileWhatsAppActivity,args:[true,pageToken]});}
    catch{snapshot={state:'unavailable',reason:'main-world-unavailable',connection:{state:'unknown',source:'platform-native',nativeState:''},unreadRevision:0};}
    const status=JSON.stringify(snapshot);if(status===lastStatus)return;lastStatus=status;
    ipcRenderer.send('free:wa:activity',{pageToken,challenge,source:'whatsapp-native',...snapshot});
  }
  const wake=()=>{if(!stopped&&enabled&&challenge)dirty=true;};
  window.addEventListener('free:wa:activity-changed',wake);
  function disable(){enabled=false;clearInterval(timer);timer=null;dirty=false;healthTicks=0;lastStatus='';try{contextBridge.executeInMainWorld({func:reconcileWhatsAppActivity,args:[false,pageToken]});}catch{/* The isolated reader reports unavailable on the next enable. */}}
  ipcRenderer.on('free:chat:config',(_event,payload)=>{
    if(stopped)return;
    if(!['whatsapp','whatsapp-pure'].includes(payload?.platform)||payload?.settings?.readOnlyInspection!==false){disable();return;}
    if(!enabled){enabled=true;if(challenge)ipcRenderer.send('free:wa:activity-ready',{pageToken,challenge});poll();timer=setInterval(()=>{if(dirty||++healthTicks>=5)poll();},200);}
  });
  ipcRenderer.on('free:wa:activity-challenge',(_event,payload)=>{
    if(stopped||!payload||typeof payload.challenge!=='string'||!/^[-\w]{8,100}$/.test(payload.challenge)||Object.keys(payload).length!==1)return;
    challenge=payload.challenge;lastStatus='';if(enabled){ipcRenderer.send('free:wa:activity-ready',{pageToken,challenge});poll();}
  });
  window.addEventListener('pagehide',()=>{disable();stopped=true;window.removeEventListener('free:wa:activity-changed',wake);},{once:true});
})();
