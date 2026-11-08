'use strict';

// The native event contract is the same fixed wwebjs contract used previously.
// This page owns only a salted digest ledger, never platform IndexedDB stores.
function reconcileWhatsAppActivity(enabled, pageToken, domArrival = null) {
  const own=(value,key)=>value&&(typeof value==='object'||typeof value==='function')?Object.getOwnPropertyDescriptor(value,key):undefined;
  const read=(value,key)=>{for(let at=value,depth=0;at&&depth<8;at=Object.getPrototypeOf(at),depth++){const d=own(at,key);if(d)return Object.hasOwn(d,'value')?d.value:typeof d.get==='function'?Reflect.apply(d.get,value,[]):undefined;}};
  const slot=Symbol.for('free.rebuild.whatsapp.activity.v1');
  const empty=reason=>({state:'unavailable',reason,messagesReady:false,connection:{state:'unknown',source:'platform-native',nativeState:''},suppressedEvents:0,events:[]});
  let state=own(window,slot)?.value;
  if(!enabled){if(state?.pageToken===pageToken){state.domGeneration++;state.cleanup();}return empty('inspection-or-disabled');}
  if(location.origin!=='https://web.whatsapp.com'||window.top!==window)return empty('origin-unconfirmed');
  if(typeof pageToken!=='string'||!/^[-\w]{8,100}$/.test(pageToken)||state&&state.pageToken!==pageToken)return empty('token-unconfirmed');
  if(!state){
    state={pageToken,bindings:[],seen:new Set(),pending:new Map(),admissions:new Map(),totals:new Map(),sequence:0,suppressed:0,active:false,synced:false,ownsMessages:false,domGeneration:0,failed:'',socket:null,messages:null,chats:null,epoch:0,baseline:null,pumping:false,closed:false,db:null,dbPromise:null};
    state.cleanup=()=>{
      state.active=false;state.synced=false;state.epoch++;state.baseline=null;state.pending.clear();state.pendingCursor=null;
      for(const [object,event,handler]of state.bindings.splice(0))try{Reflect.apply(read(object,'off'),object,[event,handler]);}catch{}
    };
    Object.defineProperty(window,slot,{value:state,configurable:true});
    window.addEventListener('pagehide',()=>{state.closed=true;state.cleanup();state.db?.close();try{indexedDB.deleteDatabase('free-rebuild-wa-arrivals-'+pageToken);}catch{}if(own(window,slot)?.value===state)delete window[slot];},{once:true});
  }
  const messageTypes=new Set(['chat','audio','ptt','image','album','video','document','sticker','location','vcard','multi_vcard','order','product','groups_v4','list','list_response','buttons_response','hsm','interactive','native_flow','poll_creation','scheduled_event_creation']);
  const nativeStates=new Set(['CONNECTED','CONFLICT','DEPRECATED_VERSION','OPENING','PAIRING','PROXYBLOCK','SMB_TOS_BLOCK','TIMEOUT','TOS_BLOCK','UNLAUNCHED','UNPAIRED','UNPAIRED_IDLE']);
  const connection=()=>{let value;try{value=read(state.socket,'state');}catch{}if(!nativeStates.has(value))return {state:'unknown',source:'platform-native',nativeState:''};return {state:value==='CONNECTED'?'connected':['UNPAIRED','UNPAIRED_IDLE'].includes(value)?'login-required':['OPENING','PAIRING','UNLAUNCHED'].includes(value)?'unknown':'offline',source:'platform-native',nativeState:value};};
  const events=()=>[...state.totals].map(([messageType,value])=>({messageType,...value})).sort((a,b)=>a.sequence-b.sequence);
  const unavailable=reason=>({...empty(reason),connection:connection(),suppressedEvents:Math.min(1000000000,state.suppressed),events:events()});
  const synchronized=()=>read(state.socket,'hasSynced')===true&&connection().state==='connected';
  const identity=message=>{const id=read(message,'id')??read(message,'__x_id'),key=read(id,'_serialized')??read(id,'$1');return typeof key==='string'&&/^[\x21-\x7e]{1,512}$/.test(key)?{id,key}:null;};
  const fail=reason=>{state.failed=reason;state.cleanup();};
  const countArrival=type=>{
    if(!Number.isSafeInteger(state.sequence+1)){fail('event-counter-overflow');return;}
    const value=state.totals.get(type)||{sequence:0,count:0};value.count++;value.sequence=++state.sequence;state.totals.set(type,value);
  };
  const hot=key=>{state.seen.delete(key);state.seen.add(key);if(state.seen.size>1024)state.seen.delete(state.seen.values().next().value);};
  const openLedger=()=>{
    if(state.dbPromise)return state.dbPromise;
    state.dbPromise=new Promise((resolve,reject)=>{
      if(typeof indexedDB==='undefined'||typeof crypto?.subtle?.digest!=='function')return reject(Error('digest-storage-unavailable'));
      let request;try{request=indexedDB.open('free-rebuild-wa-arrivals-'+pageToken,1);}catch(error){reject(error);return;}
      request.onupgradeneeded=()=>{request.result.createObjectStore('ids');};
      request.onerror=()=>reject(request.error||Error('storage-open-failed'));
      request.onblocked=()=>reject(Error('storage-open-blocked'));
      request.onsuccess=()=>{const db=request.result;if(state.closed){db.close();try{indexedDB.deleteDatabase('free-rebuild-wa-arrivals-'+pageToken);}catch{}reject(Error('page-closed'));return;}state.db=db;db.onversionchange=()=>{db.close();if(!state.closed)fail('dedup-storage-unavailable');};resolve(db);};
    });
    return state.dbPromise;
  };
  const rememberBatch=async (keys,batch=null)=>{
    const db=await openLedger();
    const hashes=await Promise.all(keys.map(async key=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(pageToken+'\n'+key))),byte=>byte.toString(16).padStart(2,'0')).join('')));
    if(state.closed)throw Error('page-closed');
    const fresh=await new Promise((resolve,reject)=>{
      let transaction;try{transaction=db.transaction('ids','readwrite');}catch(error){reject(error);return;}
      const result=Array(keys.length).fill(0),store=transaction.objectStore('ids');
      transaction.oncomplete=()=>resolve(result);transaction.onabort=()=>reject(transaction.error||Error('storage-write-failed'));transaction.onerror=()=>{};
      try{for(let index=0;index<hashes.length;index++){
        if(batch){
          const item=batch[index],request=store.get(hashes[index]);
          request.onsuccess=()=>{
            // One ledger: 1 is baseline, 2 a native claim, 3 a DOM claim.
            // A late DOM row may claim baseline, never another arrival claim.
            let marker=0;
            if(request.result===undefined){
              if(item.dom&&item.candidate&&item.epoch!==state.epoch)marker=3;
              else if(item.message)marker=2;
              else if(item.dom&&(item.dom.fallback||!state.active||!state.ownsMessages))marker=3;
            }else if(request.result===1&&item.dom)marker=3;
            if(marker){store.put(marker,hashes[index]);result[index]=marker;}else if(request.result===undefined)result[index]=-1;
          };
        }else{
          const request=store.add(1,hashes[index]);request.onerror=event=>{if(request.error?.name==='ConstraintError'){event.preventDefault();event.stopPropagation();}};
        }
      }}catch(error){try{transaction.abort();}catch{}reject(error);}
    });
    // Only durably remembered identities may leave this small hot cache.
    for(let index=0;index<keys.length;index++)if(fresh[index]!==-1)hot(keys[index]);
    return fresh;
  };
  const evaluatePending=item=>{
    if(!state.active||!state.synced||state.failed||!synchronized())return;
    try{
      const message=item.message,id=identity(message),type=read(message,'type')??read(message,'__x_type');
      if(!id||id.key!==item.key||read(id.id,'fromMe')!==false){state.pending.delete(item.key);return;}
      if(Date.now()-item.at>30000){state.pending.delete(item.key);state.suppressed++;return;}
      if(type==='ciphertext')return;
      if(!messageTypes.has(type)){state.pending.delete(item.key);return;}
      const remote=read(id.id,'remote'),serialized=typeof remote==='string'?remote:read(remote,'_serialized')??read(remote,'$1');
      if(typeof serialized!=='string'||!/^[\d-]{1,65}@(c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/.test(serialized)){state.pending.delete(item.key);state.suppressed++;return;}
      const chat=Reflect.apply(read(state.chats,'get'),state.chats,[remote]);if(!chat)return;
      const archive=read(chat,'archive')??read(chat,'__x_archive'),mute=read(chat,'mute')??read(chat,'__x_mute'),expiration=read(mute,'expiration')??read(mute,'__x_expiration'),included=Reflect.apply(state.appears,state.getters,[chat]);
      if(archive!=null&&typeof archive!=='boolean'||!Number.isSafeInteger(expiration)||expiration< -1||typeof included!=='boolean')return;
      state.pending.delete(item.key);
      if(archive||!included||(read(chat,'groupType')??read(chat,'__x_groupType'))==='COMMUNITY'||expiration===-1||expiration>0&&Date.now()<expiration*1000)return;
      countArrival(type);
    }catch{state.pending.delete(item.key);state.suppressed++;}
  };
  const flushPending=()=>{
    if(!state.synced||state.failed)return;
    state.pendingCursor ||= state.pending.values();
    for(let n=0;n<128;n++){const next=state.pendingCursor.next();if(next.done){state.pendingCursor=null;break;}evaluatePending(next.value);}
  };
  const yieldWork=()=>new Promise(resolve=>setTimeout(resolve,0));
  const pump=()=>{
    if(state.pumping||state.closed||state.failed)return;
    state.pumping=true;
    Promise.resolve().then(async()=>{
      while(!state.closed&&!state.failed){
        const baseline=state.baseline;
        if(baseline&&state.active){
          const models=baseline.models.slice(baseline.index,baseline.index+256),keys=[];
          for(const message of models){let value;try{value=message&&typeof message==='object'&&identity(message);}catch{fail('initial-collection-unconfirmed');return;}if(!value){fail('initial-collection-unconfirmed');return;}keys.push(value.key);}
          if(keys.length)await rememberBatch(keys);else await openLedger();
          if(state.closed||state.failed)return;
          if(state.baseline===baseline&&state.epoch===baseline.epoch){baseline.index+=models.length;if(baseline.index>=baseline.models.length){state.baseline=null;state.synced=synchronized();}}
          await yieldWork();continue;
        }
        const batch=[];for(const item of state.admissions.values()){batch.push(item);if(batch.length===128)break;}if(!batch.length)break;
        const claims=await rememberBatch(batch.map(item=>item.key),batch);
        for(let index=0;index<batch.length;index++){
          const item=batch[index];if(state.admissions.get(item.key)===item)state.admissions.delete(item.key);
          if(state.closed||state.failed)return;
          if(claims[index]===3&&item.dom?.generation===state.domGeneration)countArrival(item.dom.messageType);
          if(claims[index]===2&&item.candidate&&item.epoch===state.epoch&&state.active&&state.synced){item.at=Date.now();state.pending.set(item.key,item);evaluatePending(item);}
        }
        await yieldWork();
      }
    }).catch(()=>{if(!state.closed&&!state.failed)fail('dedup-storage-unavailable');}).finally(()=>{state.pumping=false;if(!state.closed&&!state.failed&&(state.baseline||state.admissions.size))pump();});
  };
  const receive=message=>{
    if(!state.active||state.failed)return;
    try{
      const value=identity(message);if(!value)return;
      const pending=state.pending.get(value.key);if(pending){evaluatePending(pending);return;}
      const admitted=state.admissions.get(value.key);
      if(admitted?.message||!admitted&&state.seen.has(value.key))return;
      state.admissions.set(value.key,{...admitted,message,key:value.key,at:Date.now(),epoch:state.epoch,candidate:synchronized()&&read(message,'isNewMsg')===true&&read(value.id,'fromMe')===false});pump();
    }catch{state.suppressed++;}
  };
  const synchronize=()=>{
    if(state.failed||!state.active)return;
    if(!synchronized()){
      if(state.synced||state.baseline){state.epoch++;state.synced=false;state.baseline=null;state.pending.clear();state.pendingCursor=null;}
      pump();return;
    }
    if(!state.synced&&!state.baseline){
      const models=read(state.messages,'_models');if(!Array.isArray(models)){fail('initial-collection-unconfirmed');return;}
      state.baseline={models:models.slice(),index:0,epoch:state.epoch};
      state.ownsMessages=true;pump();
    }
  };
  if(domArrival){
    if(state.closed||!messageTypes.has(domArrival.messageType))return false;
    if(state.failed)return true; // The fixed poll reports the visible pause.
    const previous=state.admissions.get(domArrival.id);
    state.admissions.set(domArrival.id,{...previous,key:domArrival.id,epoch:previous?.message?previous.epoch:state.epoch,candidate:previous?.candidate===true,dom:{...domArrival,generation:state.domGeneration,fallback:!state.active||!state.ownsMessages}});pump();
    return true;
  }
  try{
    const loader=own(window,'require')?.value||own(window,'importFn')?.value;
    if(typeof loader!=='function'){state.cleanup();state.socket=null;return unavailable('module-unavailable');}
    let socket;try{socket=read(Reflect.apply(loader,window,['WAWebSocketModel']),'Socket');}catch{}
    if(!socket){state.cleanup();state.socket=null;return unavailable('module-unavailable');}state.socket=socket;
    if(state.failed)return unavailable(state.failed);
    let messages,chats,getters,appears;try{const collections=Reflect.apply(loader,window,['WAWebCollections']);messages=read(collections,'Msg');chats=read(collections,'Chat');getters=Reflect.apply(loader,window,['WAWebFrontendChatGetters']);appears=read(getters,'getShouldAppearInList');}catch{}
    if(!messages||!chats||typeof read(chats,'get')!=='function'||typeof appears!=='function'||[messages,socket].some(object=>typeof read(object,'on')!=='function'||typeof read(object,'off')!=='function')){state.cleanup();return unavailable('event-contract-unavailable');}
    if(!state.active||state.messages!==messages||state.boundSocket!==socket){
      state.cleanup();state.messages=messages;state.chats=chats;state.getters=getters;state.appears=appears;state.boundSocket=socket;state.active=true;
      const bind=(object,event,callback)=>{state.bindings.push([object,event,callback]);Reflect.apply(read(object,'on'),object,[event,callback]);};
      // Subscribe before the synchronous snapshot. Actual adds during async seed
      // remain candidates; cloned baseline IDs are rejected by the exact ledger.
      const resynchronize=()=>{try{synchronize();}catch{fail('initial-collection-unconfirmed');}};bind(messages,'add',receive);bind(messages,'change:type',receive);bind(socket,'change:state',resynchronize);bind(socket,'change:hasSynced',resynchronize);
      synchronize();
    }
    synchronize();flushPending();pump();
    const ready=state.active&&state.synced&&!state.failed;
    return {state:state.failed?'unavailable':ready?'ready':'waiting',reason:state.failed||(ready?state.suppressed?'some-events-unconfirmed':'':'sync-pending'),messagesReady:ready,connection:connection(),suppressedEvents:Math.min(1000000000,state.suppressed),events:events()};
  }catch{state.cleanup();return unavailable('event-contract-unavailable');}
}

(function startWhatsAppActivity() {
  const { ipcRenderer, contextBridge } = require('electron');
  if (process.isMainFrame === false || window.top !== window) return;
  const pageToken = crypto.randomUUID();
  const domSlot = Symbol.for('free.rebuild.whatsapp.dom-arrival.v1');
  let enabled = false, stopped = false, timer = null, lastStatus = '', challenge = '', lastEventSequence = 0;
  function poll() {
    if (stopped || !enabled || !challenge) return;
    let snapshot;
    try { snapshot = contextBridge.executeInMainWorld({ func: reconcileWhatsAppActivity, args: [true, pageToken] }); }
    catch { snapshot = { state: 'unavailable', reason: 'main-world-unavailable', messagesReady: false, connection: { state: 'unknown', source: 'platform-native', nativeState: '' }, suppressedEvents: 0, events: [] }; }
    const status = JSON.stringify({ ...snapshot, events: [] });
    const sequence=snapshot.events?.at(-1)?.sequence||0;
    if (status === lastStatus && sequence===lastEventSequence) return;
    lastStatus = status;lastEventSequence=sequence;
    ipcRenderer.send('free:wa:activity', { pageToken, challenge, source: 'whatsapp-native', ...snapshot });
  }
  // The other trusted preload shares this isolated world. The website cannot
  // reach this fixed metadata-only callback or the renderer IPC it uses.
  const acceptDOM=arrival=>{
    if(stopped||!enabled||!challenge)return false;
    if(!arrival||typeof arrival!=='object'||Array.isArray(arrival)||Object.keys(arrival).length!==3||typeof arrival.id!=='string'||!/^[\x21-\x7e]{1,512}$/.test(arrival.id)||typeof arrival.remoteId!=='string'||!/^\d{1,64}(?:-\d{1,64})?@(c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/.test(arrival.remoteId)||typeof arrival.messageType!=='string'||!/^\w{1,50}$/.test(arrival.messageType))return false;
    try{return contextBridge.executeInMainWorld({func:reconcileWhatsAppActivity,args:[true,pageToken,arrival]})===true;}catch{return false;}
  };
  Object.defineProperty(window,domSlot,{value:acceptDOM,configurable:true});
  function disable() {
    enabled = false; clearInterval(timer); timer = null; lastStatus = '';
    try { contextBridge.executeInMainWorld({ func: reconcileWhatsAppActivity, args: [false, pageToken] }); } catch { /* never enable a fallback reader */ }
  }
  ipcRenderer.on('free:chat:config', (_event, payload) => {
    const next = ['whatsapp','whatsapp-pure'].includes(payload?.platform) && payload?.settings?.readOnlyInspection === false;
    if (!next) { disable(); return; }
    if (!enabled) { enabled = true; if (challenge) ipcRenderer.send('free:wa:activity-ready', { pageToken, challenge }); poll(); timer = setInterval(poll, 200); }
  });
  ipcRenderer.on('free:wa:activity-challenge', (_event, payload) => {
    if (stopped || !payload || typeof payload.challenge !== 'string' || !/^[-\w]{8,100}$/.test(payload.challenge) || Object.keys(payload).length !== 1) return;
    challenge = payload.challenge; lastStatus = '';lastEventSequence=0;
    if (enabled) { ipcRenderer.send('free:wa:activity-ready', { pageToken, challenge }); poll(); }
  });
  window.addEventListener('pagehide', () => { disable(); stopped = true; if(window[domSlot]===acceptDOM)delete window[domSlot]; }, { once: true });
})();
