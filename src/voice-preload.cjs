'use strict';

// Independently authored adaptation of fixed, cited native media contracts.
// Only metadata is shipped: the site's already loaded ESM is reused after an
// exact deployment/hash check. No downloaded website or original plugin ships.
function telegramVoiceDeployment() {
  return [
    {entry:{path:'/a/assets/index-NeLJdjHU.js',bytes:152869,sha256:'96d50f35cb6d219d1858536829c7e8feff031ffd8b15eb419e34f2207ae5b5d8'},module:{path:'/a/assets/InputText-uDC29-rO.js',bytes:278344,sha256:'f6afb8e6bcd531ea04a3efb1e7519261d18619203d350f0479304b0ef554348e'},exports:{getGlobal:'Xp',getCurrentList:'Po',getMessage:'Eo',getVoice:'Vr',getAudio:'wr',getMediaHash:'br',callApi:'Tu',cancelProgress:'Du',subscribe:'em',unsubscribe:'tm'}},
    {entry:{path:'/a/assets/index-4r5-hDP6.js',bytes:150951,sha256:'f0e651017f34a9ffdc8ca9484cfc97008ba50b2b8674787beb5de7b3ad296f05'},module:{path:'/a/assets/InputText-Tenhrs74.js',bytes:300808,sha256:'6a28af41d62d5ce6c718854ab06132b8ec41550b4d885df5f20e3522709e2234'},exports:{getGlobal:'hh',getCurrentList:'zo',getMessage:'jo',getVoice:'Pr',getAudio:'vr',getMediaHash:'mr',callApi:'kd',cancelProgress:'jd',subscribe:'yh',unsubscribe:'bh'}}
  ];
}
// No text, global state, peer IDs, media URLs or credentials leave this world.
// A trusted click or an admitted new native voice may start its bound download.
function reconcileVoiceInMainWorld(command, deployments) {
  const SLOT=Symbol.for('free.rebuild.voice.v1'),MAX=25_000_000;
  const own=(value,key)=>value&&Object.getOwnPropertyDescriptor(value,key);
  // Accessors must keep their original receiver, including prototype getters.
  const field=(value,key)=>{
    const receiver=value;
    for(let depth=0;value&&depth<8;depth++,value=Object.getPrototypeOf(value)) {
      const descriptor=own(value,key);if(descriptor)return Object.hasOwn(descriptor,'value')?descriptor.value:typeof descriptor.get==='function'?Reflect.apply(descriptor.get,receiver,[]):undefined;
    }
  };
  const primitiveId=value=>typeof value==='string'?value:typeof value==='number'&&Number.isSafeInteger(value)?String(value):'';
  const waId=value=>typeof value==='string'?value:field(value,'_serialized')??field(value,'$1');
  const allowedMime=value=>typeof value==='string'&&/^(?:audio\/(?:flac|x-flac|mpeg|mp3|mp4|m4a|x-m4a|ogg|wav|wave|x-wav|webm)|video\/(?:mp4|webm)|application\/(?:mp4|ogg))$/.test(value.split(';',1)[0].trim().toLowerCase());
  const shown=node=>node?.isConnected&&node.getClientRects().length>0;
  const stopTask=state=>{if(state.task){const task=state.task;task.cancelled=true;task.data=null;state.task=null;try{task.cancelNative?.();}catch{/* Late bytes remain invalid even if native cancellation fails. */}}};
  const clearItems=state=>{stopTask(state);for(const item of state.items.values())if(item.node.getAttribute('data-free-voice-anchor')===item.anchor)item.node.removeAttribute('data-free-voice-anchor');state.items.clear();};
  const stopArrivals=state=>{for(const [object,event,listener]of state.arrivalBindings||[])try{Reflect.apply(field(object,'off'),object,[event,listener]);}catch{}state.arrivalBindings=[];state.arrivalSource=null;state.arrivals?.clear();};
  const clean=state=>{clearItems(state);stopArrivals(state);state.disposed=true;state.bootstrapAbort?.abort();try{state.native?.dispose?.();}catch{}state.native=null;};
  let state=own(window,SLOT)?.value;
  if(!command||command.action==='disable'){if(state)clean(state);return {state:'paused',reason:'inspection-or-disabled',items:[]};}
  const platform=command.platform,pageToken=command.pageToken,conversationId=command.conversationId;
  const wa=['whatsapp','whatsapp-pure'].includes(platform),tg=platform==='telegram-k',tgz=platform==='telegram-z';
  if(wa?location.origin!=='https://web.whatsapp.com':location.origin!=='https://web.telegram.org'||!(tg&&/^\/k(?:\/|$)/.test(location.pathname)||tgz&&/^\/a(?:\/|$)/.test(location.pathname)))return {state:'unavailable',reason:'module-unavailable',items:[]};
  if(typeof pageToken!=='string'||!/^[-\w]{8,100}$/.test(pageToken)||typeof conversationId!=='string'||!conversationId)return {state:'unavailable',reason:'native-binding-unavailable',items:[]};
  if(!state||state.disposed||state.pageToken!==pageToken||state.platform!==platform||state.conversationId!==conversationId||tgz&&state.pageURL!==location.href) {
    if(state)clean(state);
    state={pageToken,platform,conversationId,items:new Map(),identities:new Map(),arrivals:new Map(),arrivalBindings:[],arrivalSource:null,telegramFrontier:null,telegramBaseline:false,baselineSecond:Math.floor(Date.now()/1000),task:null,disposed:false,pageURL:location.href};
    Object.defineProperty(window,SLOT,{value:state,configurable:true,writable:true});
  }
  // Bootstrap starts no authenticated media request. It verifies public assets
  // without cookies, then imports exactly the module already used by this page.
  if(tgz&&!state.native) {
    if(!state.bootstrap&&!state.bootstrapError) {
      const ownerState=state;
      state.bootstrap=(async()=>{
        if(!Array.isArray(deployments))throw new Error();
        const declared=(selector,attribute,asset)=>asset&&[...document.querySelectorAll(selector)].filter(node=>{const value=node.getAttribute(attribute);return value&&new URL(value,location.href).href===location.origin+asset.path;}).length===1;
        const matches=deployments.filter(value=>declared('script[type="module"][src]','src',value.entry)&&declared('link[rel="modulepreload"][href]','href',value.module));
        if(matches.length!==1)throw new Error();const deployment=matches[0];
        const exact=(selector,asset)=>{
          if(!/^\/a\/assets\/[\w-]+\.js$/.test(asset.path)||!Number.isSafeInteger(asset.bytes)||asset.bytes<1||asset.bytes>400000||! /^[a-f0-9]{64}$/.test(asset.sha256))throw new Error();
          const expected=location.origin+asset.path;
          const nodes=[...document.querySelectorAll(selector)].filter(node=>node.getAttribute(selector.startsWith('script')?'src':'href')&&new URL(node.getAttribute(selector.startsWith('script')?'src':'href'),location.href).href===expected);
          if(nodes.length!==1)throw new Error();return expected;
        };
        const entryURL=exact('script[type="module"][src]',deployment.entry),moduleURL=exact('link[rel="modulepreload"][href]',deployment.module);
        const abort=new AbortController();state.bootstrapAbort=abort;
        const timeout=setTimeout(()=>abort.abort(),10000);
        try {
          for(const [asset,url]of [[deployment.entry,entryURL],[deployment.module,moduleURL]]) {
            const response=await fetch(url,{credentials:'omit',redirect:'error',signal:abort.signal,cache:'force-cache'});
            if(!response.ok||response.url!==url||!/^application\/(?:javascript|ecmascript)(?:;|$)/i.test(response.headers.get('content-type')??''))throw new Error();
            const reader=response.body?.getReader();if(!reader)throw new Error();
            const parts=[];let size=0;
            try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>asset.bytes){await reader.cancel();throw new Error();}parts.push(part.value);}}finally{reader.releaseLock();}
            if(size!==asset.bytes)throw new Error();const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
            const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(value=>value.toString(16).padStart(2,'0')).join('');if(hash!==asset.sha256)throw new Error();
          }
          if(ownerState.disposed||ownerState!==own(window,SLOT)?.value||location.href!==ownerState.pageURL)throw new Error();
          const namespace=await import(moduleURL);
          const api={};for(const [name,alias]of Object.entries(deployment.exports)){const value=own(namespace,alias)?.value;if(typeof value!=='function')throw new Error();api[name]=value;}
          if(ownerState.disposed||ownerState!==own(window,SLOT)?.value||location.href!==ownerState.pageURL)throw new Error();
          const native={api};
          const observe=()=>{if(ownerState.disposed)return;let next,now;try{now=api.getGlobal();next=api.getCurrentList(now);}catch{}if(ownerState.task&&(now?.auth?.state!=='authorizationStateReady'||now.currentUserId!==ownerState.task.item.ownerId||next!==ownerState.task.item.list))clearItems(ownerState);};
          api.subscribe(observe);native.dispose=()=>api.unsubscribe(observe);ownerState.native=native;
        }finally{clearTimeout(timeout);state.bootstrapAbort=null;}
      })().catch(()=>{if(!ownerState.disposed)ownerState.bootstrapError=true;});
    }
    return {state:'unavailable',reason:state.bootstrapError?'unsupported-native-build':'native-module-loading',items:[]};
  }
  let messages,loader,manager,nativeSnapshot;
  try {
    if(wa) {
      loader=own(window,'require')?.value||own(window,'importFn')?.value;
      if(typeof loader!=='function')throw new Error();
      messages=field(Reflect.apply(loader,window,['WAWebCollections']),'Msg');
      if(typeof field(messages,'get')!=='function')throw new Error();
    }else if(tg) {
      manager=own(window,'appDownloadManager')?.value;
      if(typeof field(manager,'downloadMedia')!=='function')throw new Error();
    }else {
      const api=state.native.api,global=api.getGlobal(),list=api.getCurrentList(global),ownerId=primitiveId(field(global,'currentUserId')),owner=field(field(field(global,'users'),'byId'),ownerId);
      if(location.href!==state.pageURL||field(field(global,'auth'),'state')!=='authorizationStateReady'||! /^[1-9]\d{0,19}$/.test(ownerId)||field(owner,'id')!==ownerId||field(owner,'isSelf')!==true||field(list,'chatId')!==conversationId||field(list,'type')!=='thread')throw new Error();
      const lists=[...document.querySelectorAll('.MessageList')].filter(shown);if(lists.length!==1)throw new Error();
      const rows=[...lists[0].querySelectorAll('.Message[id][data-message-id]')].filter(shown);if(rows.length>1000)throw new Error();
      const byId=new Map();for(const row of rows){const id=row.getAttribute('data-message-id');byId.set(id,byId.has(id)?null:row);}
      nativeSnapshot={api,ownerId,owner,list,root:lists[0],rows,byId};
    }
  }catch{clearItems(state);return {state:'unavailable',reason:'native-binding-unavailable',items:[]};}
  const reactMessage=node=>{
    const names=Object.getOwnPropertyNames(node).slice(0,150),prop=names.find(name=>name.startsWith('__reactProps$'));
    const direct=field(own(node,prop)?.value,'msg');if(direct)return direct;
    const fiberName=names.find(name=>name.startsWith('__reactFiber$'));let fiber=own(node,fiberName)?.value;
    for(let depth=0;fiber&&depth<12;depth++,fiber=field(fiber,'return')){const message=field(field(fiber,'memoizedProps'),'msg');if(message)return message;}
    return null;
  };
  const inspect=node=>{
    if(!shown(node))return null;
    if(wa) {
      const message=reactMessage(node),id=field(message,'id')??field(message,'__x_id'),key=waId(id),short=field(id,'id'),remote=waId(field(id,'remote'));
      const type=field(message,'type')??field(message,'__x_type'),mime=field(message,'mimetype')??field(message,'__x_mimetype'),size=field(message,'size')??field(message,'__x_size');
      if(!message||typeof key!=='string'||key.length>500||typeof short!=='string'||remote!==conversationId||!['ptt','audio'].includes(type)||!allowedMime(mime)||!Number.isSafeInteger(size)||size<1||size>MAX||![short,key].includes(node.getAttribute('data-id'))||Reflect.apply(field(messages,'get'),messages,[key])!==message||typeof field(message,'downloadMedia')!=='function'||!field(message,'mediaData'))return null;
      const fromMe=field(id,'fromMe'),timestamp=field(message,'t')??field(message,'__x_t');
      return {node,message,id,key,remote,type,mimeType:mime.split(';',1)[0].trim().toLowerCase(),size,self:typeof fromMe==='boolean'?fromMe:null,timestamp:Number.isSafeInteger(timestamp)&&timestamp>0?timestamp:null};
    }
    if(tgz) {
      const {api,ownerId,owner,list,root,byId}=nativeSnapshot,global=api.getGlobal(),liveList=api.getCurrentList(global),mid=node.getAttribute('data-message-id');
      if(!/^[1-9]\d{0,14}$/.test(mid??'')||byId.get(mid)!==node||node.getAttribute('id')!=='message-'+mid||node.closest('.MessageList')!==root||api.getCurrentList(global)!==list||field(global,'currentUserId')!==ownerId||field(field(global,'auth'),'state')!=='authorizationStateReady'||field(field(field(global,'users'),'byId'),ownerId)!==owner||field(liveList,'chatId')!==conversationId)return null;
      const message=api.getMessage(global,conversationId,Number(mid)),doc=api.getVoice(message??{content:{}})||api.getAudio(message??{content:{}}),type=field(doc,'mediaType'),key=primitiveId(field(doc,'id')),size=field(doc,'size'),mime=field(doc,'mimeType');
      if(!message||field(message,'id')!==Number(mid)||field(message,'chatId')!==conversationId||field(message,'isScheduled')||field(message,'isEphemeral')||field(field(message,'content'),'ttlSeconds')!==undefined||!['voice','audio'].includes(type)||! /^[1-9]\d{0,19}$/.test(key)||!Number.isSafeInteger(size)||size<1||size>MAX||type==='audio'&&!allowedMime(mime))return null;
      const mediaURL=api.getMediaHash(doc,'download');if(mediaURL!=='document'+key+'?download')return null;
      const outgoing=field(message,'isOutgoing'),timestamp=field(message,'date');
      return {node,message,doc,mid,key,remote:conversationId,type,mimeType:type==='audio'?mime.split(';',1)[0].trim().toLowerCase():'',size,self:outgoing===undefined?false:typeof outgoing==='boolean'?outgoing:null,timestamp:Number.isSafeInteger(timestamp)&&timestamp>0?timestamp:null,api,ownerId,owner,list,root,mediaURL};
    }
    const message=own(node,'message')?.value,media=field(message,'media'),doc=field(media,'document'),peer=primitiveId(field(message,'peerId')),mid=primitiveId(field(message,'mid'));
    const type=field(doc,'type'),mime=field(doc,'mime_type'),size=field(doc,'size'),key=primitiveId(field(doc,'id'));
    if(!message||peer!==conversationId||! /^-?[1-9]\d{0,19}$/.test(peer)||! /^[1-9]\d{0,19}$/.test(mid)||node.getAttribute('data-peer-id')!==peer||node.getAttribute('data-mid')!==mid||!['voice','audio'].includes(type)||!allowedMime(mime)||!Number.isSafeInteger(size)||size<1||size>MAX||!key)return null;
    const flags=field(message,'pFlags'),outgoing=field(flags,'out'),timestamp=field(message,'date');
    return {node,message,doc,mid,key,remote:peer,type,mimeType:mime.split(';',1)[0].trim().toLowerCase(),size,self:flags&&typeof flags==='object'&&(outgoing===undefined||typeof outgoing==='boolean')?outgoing===true:null,timestamp:Number.isSafeInteger(timestamp)&&timestamp>0?timestamp:null,manager};
  };
  const same=(item,next)=>next&&item.node===next.node&&item.message===next.message&&item.key===next.key&&item.remote===next.remote&&item.type===next.type&&item.mimeType===next.mimeType&&item.size===next.size&&item.self===next.self&&item.timestamp===next.timestamp&&(wa?item.id===next.id:item.doc===next.doc&&item.mid===next.mid&&(tg?item.manager===next.manager:item.api===next.api&&item.owner===next.owner&&item.ownerId===next.ownerId&&item.list===next.list&&item.root===next.root&&item.mediaURL===next.mediaURL));
  const current=item=>{try{return state===own(window,SLOT)?.value&&same(item,inspect(item.node));}catch{return false;}};
  const taskValid=task=>state.task===task&&!task.cancelled&&Date.now()-task.started<45000&&current(task.item);
  if(command.action==='scan') {
    // Admissions are a short native-arrival backlog, not retained chat history.
    for(const [key,arrived]of state.arrivals){if(Date.now()-arrived<180000)break;state.arrivals.delete(key);}
    let automaticReady=false;const telegramNew=new Set();
    if(command.automatic===true&&wa){
      let socket;try{socket=field(Reflect.apply(loader,window,['WAWebSocketModel']),'Socket');}catch{}
      const connected=()=>field(socket,'state')==='CONNECTED'&&field(socket,'hasSynced')===true;
      if(socket&&typeof field(messages,'on')==='function'&&typeof field(messages,'off')==='function'&&typeof field(socket,'on')==='function'&&typeof field(socket,'off')==='function'){
        if(state.arrivalSource!==messages||state.arrivalSocket!==socket){
          stopArrivals(state);state.arrivalSource=messages;state.arrivalSocket=socket;
          const receive=message=>{try{const id=field(message,'id')??field(message,'__x_id'),key=waId(id),remote=waId(field(id,'remote')),type=field(message,'type')??field(message,'__x_type');if(!connected()||typeof key!=='string'||remote!==conversationId||field(id,'fromMe')!==false||field(message,'isNewMsg')!==true||!['ptt','audio','ciphertext'].includes(type)||state.identities.has(key)||state.arrivals.has(key)||state.arrivals.size>=1000)return;state.arrivals.set(key,Date.now());}catch{}};
          const disconnected=()=>{if(!connected()){state.arrivals.clear();if(state.task?.automatic)stopTask(state);}};
          for(const [object,event,listener]of [[messages,'add',receive],[socket,'change:state',disconnected],[socket,'change:hasSynced',disconnected]]){Reflect.apply(field(object,'on'),object,[event,listener]);state.arrivalBindings.push([object,event,listener]);}
        }
        automaticReady=connected();
      }else stopArrivals(state);
    }else if(command.automatic===true){
      try{const reader=own(window,Symbol.for('flyme.telegram.context.v1'))?.value,read=field(reader,'messages');const snapshot=typeof read==='function'?Reflect.apply(read,reader,[platform,conversationId,!state.telegramBaseline]):null;
        if(snapshot?.state==='ready'){
          if(!state.telegramBaseline&&Number.isSafeInteger(snapshot.frontier)&&snapshot.frontier>0){state.telegramFrontier=snapshot.frontier;state.telegramBaseline=true;}
          // Keep the initial native history boundary. A higher visible text ID
          // does not prove that a lower new voice has already mounted its media.
          else if(state.telegramBaseline)for(const value of snapshot.messages||[]){const mid=Number(value.messageId);if(Number.isSafeInteger(mid)&&mid>state.telegramFrontier&&value.self===false&&Number.isSafeInteger(value.timestamp)&&value.timestamp>=state.baselineSecond)telegramNew.add(String(mid));}
          automaticReady=state.telegramBaseline;
        }
      }catch{}
    }else stopArrivals(state);
    const candidates=[];
    for(const node of [...(tgz?nativeSnapshot.rows:document.querySelectorAll(wa?'#main [data-id]':'.audio'))].slice(-300)) {
      let next;try{next=inspect(node);}catch{continue;}if(!next)continue;
      let item=[...state.items.values()].find(value=>same(value,next));
      if(!item){item={...next,anchor:crypto.randomUUID()};}
      const logical=wa?item.key:String(item.mid),arrived=state.arrivals.get(logical),prior=state.identities.get(logical);
      const admitted=wa?arrived!==undefined&&Date.now()-arrived<180000:telegramNew.has(logical);
      if(!prior&&state.identities.size<10000)state.identities.set(logical,{identity:crypto.randomUUID(),isNew:automaticReady&&item.self===false&&admitted});
      state.arrivals.delete(logical);
      item.identity=state.identities.get(logical)?.identity||item.anchor;item.isNew=state.identities.get(logical)?.isNew===true;
      candidates.push(item);if(candidates.length>=100)break;
    }
    const found=new Set(candidates.map(item=>item.anchor));
    for(const [anchor,item]of state.items)if(!found.has(anchor)){if(state.task?.item===item)stopTask(state);if(item.node.getAttribute('data-free-voice-anchor')===anchor)item.node.removeAttribute('data-free-voice-anchor');state.items.delete(anchor);}
    for(const item of candidates){state.items.set(item.anchor,item);item.node.setAttribute('data-free-voice-anchor',item.anchor);}
    if(state.task&&!taskValid(state.task))stopTask(state);
    const limited=command.automatic===true&&state.identities.size>=10000;
    if(limited){automaticReady=false;for(const item of candidates)item.isNew=false;}
    return {state:'ready',reason:limited?'voice-history-limit':'',automaticReady,items:candidates.map(({anchor,identity,self,timestamp,isNew})=>({anchor,identity,self,timestamp,isNew}))};
  }
  const item=state.items.get(command.anchor);
  if(!item||!current(item)){stopTask(state);return {state:'unavailable',reason:'native-binding-unavailable'};}
  if(command.action==='cancel'){if(state.task?.item===item)stopTask(state);return {state:'cancelled'};}
  if(command.action==='validate')return {state:'current'};
  if(command.action==='start') {
    if(command.automatic===true&&(!item.isNew||item.self!==false))return {state:'unavailable',reason:'native-binding-unavailable'};
    stopTask(state);const task={item,automatic:command.automatic===true,started:Date.now(),cancelled:false,status:'pending',data:null,error:''};state.task=task;
    Promise.resolve().then(async()=>{
      if(!taskValid(task))return;
      let blob;
      if(wa) {
        const mediaData=field(item.message,'mediaData');if(field(mediaData,'mediaStage')==='REUPLOADING')throw new Error();
        // This fixed native callee is present in the pinned wwebjs source. Its
        // shared downloader has no proven per-consumer cancellation contract.
        await Reflect.apply(field(item.message,'downloadMedia'),item.message,[{downloadEvenIfExpensive:true,rmrReason:1,isUserInitiated:true}]);
        if(!taskValid(task))return;
        const stage=field(field(item.message,'mediaData'),'mediaStage');if(typeof stage==='string'&&/ERROR|FETCHING/.test(stage))throw new Error();
        const media=field(item.message,'mediaObject'),hash=field(media,'filehash');
        try{const cache=field(Reflect.apply(loader,window,['WAWebMediaInMemoryBlobCache']),'InMemoryMediaBlobCache'),get=field(cache,'get');if(typeof get==='function'&&typeof hash==='string')blob=Reflect.apply(get,cache,[hash]);}catch{/* Native forceToBlob is the upstream fallback. */}
        if(!blob){const mediaBlob=field(media,'mediaBlob'),force=field(mediaBlob,'forceToBlob');if(typeof force!=='function')throw new Error();blob=Reflect.apply(force,mediaBlob,[]);}
      }else if(tg) {
        // The page's manager resolves its own authenticated account session;
        // no guessed URL, peer lookup or external media endpoint is accepted.
        blob=await Reflect.apply(field(manager,'downloadMedia'),manager,[{media:item.doc}]);
      }else {
        const progress=()=>{if(state.task===task&&!taskValid(task))stopTask(state);};
        task.cancelNative=()=>item.api.cancelProgress(progress);
        const result=await item.api.callApi('downloadMedia',{url:item.mediaURL,mediaFormat:0,isHtmlAllowed:false},progress);
        if(!taskValid(task))return;
        blob=field(result,'dataBlob');const mime=field(result,'mimeType'),fullSize=field(result,'fullSize');
        if(field(result,'arrayBuffer')!==undefined||!(blob instanceof Blob)||fullSize!==item.size||blob.size!==item.size||!allowedMime(mime)||!allowedMime(blob.type)||mime.split(';',1)[0].trim().toLowerCase()!==blob.type.split(';',1)[0].trim().toLowerCase()||item.mimeType&&item.mimeType!==mime.split(';',1)[0].trim().toLowerCase())throw new Error();
        task.mimeType=mime.split(';',1)[0].trim().toLowerCase();
      }
      if(!taskValid(task))return;
      if(!(blob instanceof Blob)||blob.size<1||blob.size>MAX)throw new Error();
      const data=new Uint8Array(await blob.arrayBuffer());
      if(!taskValid(task))return;
      if(!data.length||data.length>MAX)throw new Error();
      task.data=data;task.status='ready';
    }).catch(()=>{if(taskValid(task)){task.status='unavailable';task.error='native-audio-unavailable';}});
    return {state:'pending'};
  }
  if(command.action==='poll') {
    const task=state.task;
    if(!task||task.item!==item||!taskValid(task)){stopTask(state);return {state:'unavailable',reason:'native-binding-unavailable'};}
    if(task.status==='ready'){const data=task.data;task.data=null;task.status='consumed';return {state:'ready',data,mimeType:task.mimeType||item.mimeType};}
    if(task.status==='unavailable')return {state:'unavailable',reason:task.error};
    return {state:task.status==='consumed'?'consumed':'pending'};
  }
  return {state:'unavailable',reason:'native-binding-unavailable'};
}

(function startVoiceAdapter(){
  const {ipcRenderer,contextBridge}=require('electron');
  if(process.isMainFrame===false||window.top!==window)return;
  const pageToken=crypto.randomUUID(),controls=new Map(),operations=new Map(),queue=[],deployment=telegramVoiceDeployment();let config=null,voiceConfig=null,challenge='',enabled=false,stopped=false,generation=0,timer=null,busy=null,lastStatus='';
  const context=()=>{const key=config?.conversationKey??'',prefix=(config?.platform??'')+':';return key.startsWith(prefix)?{conversationId:key.slice(prefix.length),conversationKey:key}:null;};
  const voiceEnabled=()=>voiceConfig?voiceConfig.enabled:config?.settings?.voiceEnabled===true;
  const translationAllowed=()=>config?.translation?.incoming===true&&(config?.conversationType==='private'||['group','channel'].includes(config?.conversationType)&&config.accountGroupTranslation!==false&&config.translation.group===true);
  const automaticAllowed=()=>enabled&&translationAllowed()&&(voiceConfig?voiceConfig.automatic:config?.settings?.voiceAuto)===true;
  const capability=(anchor,automatic=false)=>({pageToken,challenge,configRevision:config.configRevision,...context(),anchor,...(automatic?{automatic:true}:{})});
  const native=(action,anchor,automatic=false)=>contextBridge.executeInMainWorld({func:reconcileVoiceInMainWorld,args:[{action,platform:config?.platform,pageToken,conversationId:context()?.conversationId??'',anchor,automatic:action==='scan'?automaticAllowed():automatic},deployment]});
  function publish(state,reason,count=0){const value={pageToken,challenge,state,reason,count},signature=JSON.stringify(value);if(challenge&&signature!==lastStatus){lastStatus=signature;ipcRenderer.send('free:voice:status',value);}}
  function cancel(showCancelled=false){if(!busy)return;const task=busy;busy=null;try{native('cancel',task.anchor,task.automatic);}catch{}if(task.requestId)ipcRenderer.send('free:voice:cancel',{...task.capability,requestId:task.requestId});if(task.timer)clearInterval(task.timer);task.rejectExtraction?.(new Error('语音翻译已取消'));task.control.operation.state='cancelled';task.control.operation.output='已取消';task.control.button.disabled=false;task.control.cancel.hidden=true;if(showCancelled)task.control.output.textContent=task.control.operation.output;}
  function disable(){enabled=false;generation++;cancel();queue.length=0;clearInterval(timer);timer=null;for(const control of controls.values())control.wrapper.remove();controls.clear();operations.clear();try{native('disable');}catch{}publish('paused','inspection-or-disabled');}
  function current(task){if(!enabled||stopped||busy!==task||generation!==task.generation||!task.control.wrapper.isConnected||task.control.wrapper.parentElement!==task.control.row||task.control.row.getAttribute('data-free-voice-anchor')!==task.anchor)return false;try{return native('validate',task.anchor).state==='current';}catch{return false;}}
  function enqueue(anchor,control,automatic){
    if(!enabled||!challenge||!context()||['queued','running'].includes(control.operation.state))return;
    control.operation.claimed=true;
    if(queue.length>=32){control.operation.state='failed';control.operation.output='语音等待队列已满，请点击后重试';control.output.textContent=control.operation.output;return;}
    control.operation.state='queued';control.operation.output='等待语音翻译…';control.output.textContent=control.operation.output;control.button.disabled=true;control.cancel.hidden=false;
    const request={anchor,control,automatic};if(automatic)queue.push(request);else queue.unshift(request);pump();
  }
  function clearQueue(){for(const {control}of queue){control.operation.state='cancelled';control.operation.output='已取消，可点击重试';control.output.textContent=control.operation.output;control.button.disabled=false;control.cancel.hidden=true;}queue.length=0;}
  function pump(){if(busy||!enabled||stopped)return;while(queue.length){const next=queue.shift();if(!next.control.wrapper.isConnected||controls.get(next.anchor)!==next.control||next.automatic&&!automaticAllowed()){next.control.operation.state='cancelled';next.control.operation.output='已取消，可点击重试';next.control.output.textContent=next.control.operation.output;next.control.button.disabled=false;next.control.cancel.hidden=true;continue;}void perform(next.anchor,next.control,next.automatic);break;}}
  function click(event,anchor,control){if(!event.isTrusted)return;event.preventDefault();event.stopPropagation();enqueue(anchor,control,false);}
  async function perform(anchor,control,automatic){
    const task={anchor,control,automatic,generation,capability:capability(anchor,automatic),requestId:'',timer:null};busy=task;control.operation.state='running';control.button.disabled=true;control.output.textContent='正在读取语音…';control.cancel.hidden=false;
    try {
      const started=await ipcRenderer.invoke('free:voice:begin',task.capability);
      if(!current(task)){if(started?.requestId)ipcRenderer.send('free:voice:cancel',{...task.capability,requestId:started.requestId});return;}
      task.requestId=started.requestId;if(native('start',anchor,automatic).state!=='pending')throw new Error('当前语音的原生下载接口不可用');
      const extracted=await new Promise((resolve,reject)=>{
        task.rejectExtraction=reject;
        const check=()=>{if(!current(task)){clearInterval(task.timer);task.timer=null;reject(new Error('语音所属会话或页面已变化'));return;}let result;try{result=native('poll',anchor);}catch{result={state:'unavailable'};}if(result.state==='ready'){clearInterval(task.timer);task.timer=null;resolve(result);}else if(result.state!=='pending'){clearInterval(task.timer);task.timer=null;reject(new Error('当前语音尚不能读取，未上传'));}};
        task.timer=setInterval(check,100);check();
      });
      task.rejectExtraction=null;
      if(!current(task)||!(extracted.data instanceof Uint8Array)||!extracted.data.byteLength||extracted.data.byteLength>25_000_000)throw new Error('语音数据无效或已变化，未上传');
      control.output.textContent='正在转写并翻译…';
      task.timer=setInterval(()=>{if(!current(task))cancel(true);},100);
      const result=await ipcRenderer.invoke('free:voice:transcribe',{...task.capability,requestId:task.requestId,data:extracted.data,mimeType:extracted.mimeType});
      if(!current(task))return;
      if(typeof result?.transcript!=='string'||typeof result.text!=='string')throw new Error('语音服务返回内容无效');
      control.output.textContent=`原文：${result.transcript}\n译文：${result.text}${result.cacheSaved===false?'\n本地缓存保存失败，当前结果已保留；请检查数据目录权限。':''}`;
      control.operation.state='done';control.operation.output=control.output.textContent;
    }catch(error){if(current(task)){control.operation.state='failed';control.operation.output=String(error?.message??'语音翻译未完成').slice(0,500);control.output.textContent=control.operation.output;}}
    finally{if(busy===task){busy=null;if(task.timer)clearInterval(task.timer);try{native('cancel',anchor,automatic);}catch{}control.button.disabled=false;control.cancel.hidden=true;}pump();}
  }
  function scan(){
    if(!enabled||stopped||!challenge)return;
    if(!context()){publish('unavailable','native-binding-unavailable');return;}
    let snapshot;try{snapshot=native('scan');}catch{snapshot={state:'unavailable',reason:'main-world-unavailable',items:[]};}
    const items=Array.isArray(snapshot.items)?snapshot.items:[],anchors=new Set(items.map(item=>item.anchor));
    for(const [anchor,control]of controls)if(!anchors.has(anchor)||!control.wrapper.isConnected){if(busy?.anchor===anchor)cancel();for(let i=queue.length-1;i>=0;i--)if(queue[i].anchor===anchor){queue.splice(i,1);control.operation.state='cancelled';control.operation.output='语音页面已变化，可点击重试';}control.wrapper.remove();controls.delete(anchor);}
    for(const item of items){
      if(typeof item.anchor!=='string'||!/^[-\w]{8,100}$/.test(item.anchor)||typeof item.identity!=='string'||!/^[-\w]{8,100}$/.test(item.identity))continue;
      const title=automaticAllowed()&&(snapshot.reason==='voice-history-limit'||operations.size>=10000)?'当前会话自动语音记录已达上限，可点击翻译此条语音':automaticAllowed()&&snapshot.automaticReady===false?'自动识别暂不可用，可点击翻译此条语音':'点击后将该条音频发送到你配置的音频转写 API';
      if(controls.has(item.anchor)){controls.get(item.anchor).button.title=title;continue;}
      const rows=document.querySelectorAll(`[data-free-voice-anchor="${item.anchor}"]`);if(rows.length!==1)continue;
      const wrapper=document.createElement('div');wrapper.setAttribute('data-free-voice-ui','');wrapper.style.cssText='font:13px/1.5 "Microsoft YaHei",sans-serif;white-space:pre-wrap;margin:5px 0;color:inherit';
      const button=document.createElement('button');button.type='button';button.textContent='语音翻译';button.title=title;button.style.cssText='font:inherit;color:#159b75;background:#effaf6;border:1px solid #b9ddd0;border-radius:3px;padding:2px 7px;cursor:pointer';
      const cancelButton=document.createElement('button');cancelButton.type='button';cancelButton.textContent='取消';cancelButton.hidden=true;
      const output=document.createElement('div');output.setAttribute('data-free-voice-result','');
      let operation=operations.get(item.identity);if(!operation){operation={claimed:false,state:'manual',output:''};if(operations.size<10000)operations.set(item.identity,operation);else operation.claimed=true;}
      const control={row:rows[0],wrapper,button,cancel:cancelButton,output,operation};output.textContent=operation.output;
      button.addEventListener('click',event=>click(event,item.anchor,control));cancelButton.addEventListener('click',event=>{if(!event.isTrusted)return;event.preventDefault();event.stopPropagation();if(busy?.anchor===item.anchor)cancel(true);else{for(let i=queue.length-1;i>=0;i--)if(queue[i].anchor===item.anchor)queue.splice(i,1);operation.state='cancelled';operation.output='已取消，可点击重试';output.textContent=operation.output;button.disabled=false;cancelButton.hidden=true;}pump();});
      wrapper.append(button,cancelButton,output);rows[0].append(wrapper);controls.set(item.anchor,control);style(control);
      if(item.isNew===true&&item.self===false&&automaticAllowed()&&operations.size<10000&&!operation.claimed)enqueue(item.anchor,control,true);
    }
    const limited=automaticAllowed()&&(snapshot.reason==='voice-history-limit'||operations.size>=10000),unconfirmed=snapshot.state==='ready'&&automaticAllowed()&&snapshot.automaticReady===false;
    publish(snapshot.state==='ready'&&!unconfirmed&&!limited?'ready':'unavailable',limited?'voice-history-limit':unconfirmed?'new-voice-unconfirmed':snapshot.reason??'native-binding-unavailable',items.length);
    pump();
  }
  function style(control){const size=Number(config?.translation?.fontSize),color=config?.translation?.fontColor;control.output.style.fontSize=`${Number.isFinite(size)?Math.max(10,Math.min(32,size)):16}px`;control.output.style.color=/^#[\da-f]{6}$/i.test(color??'')?color:'#18a058';}
  function semantic(payload){if(!payload||typeof payload!=='object')return '';const {contextOnly,...value}=payload,{fontSize,fontColor,...translation}=payload.translation??{},{voiceEnabled,voiceAuto,...settings}=payload.settings??{};return JSON.stringify({...value,configRevision:0,translation,settings});}
  function configure(){if(stopped||!voiceEnabled()||!translationAllowed()||!['whatsapp','whatsapp-pure','telegram-k','telegram-z'].includes(config?.platform)||config?.settings?.readOnlyInspection!==false)return;enabled=true;if(challenge)ipcRenderer.send('free:voice:ready',{pageToken,challenge});scan();timer=setInterval(scan,400);}
  ipcRenderer.on('free:voice:challenge',(_event,payload)=>{if(stopped||!payload||Object.keys(payload).length!==1||typeof payload.challenge!=='string'||!/^[-\w]{8,100}$/.test(payload.challenge))return;cancel(true);clearQueue();challenge=payload.challenge;lastStatus='';if(enabled){ipcRenderer.send('free:voice:ready',{pageToken,challenge});scan();}});
  ipcRenderer.on('free:voice:clear',(_event,payload)=>{if(!payload||Object.keys(payload).length!==2||payload.pageToken!==pageToken||payload.challenge!==challenge)return;generation++;cancel();queue.length=0;for(const control of controls.values()){control.operation.claimed=true;control.operation.state='manual';control.operation.output='';control.output.textContent='';control.button.disabled=false;control.cancel.hidden=true;}});
  ipcRenderer.on('free:voice:config',(_event,payload)=>{if(!payload||Object.keys(payload).length!==2||typeof payload.enabled!=='boolean'||payload.automatic!==true)return;disable();voiceConfig={enabled:payload.enabled,automatic:payload.automatic};configure();});
  ipcRenderer.on('free:chat:config',(_event,payload)=>{
    if(enabled&&semantic(config)===semantic(payload)&&voiceEnabled()) {if(config?.configRevision!==payload?.configRevision){generation++;cancel(true);clearQueue();}config=payload;for(const control of controls.values())style(control);scan();return;}
    disable();config=payload;
    configure();
  });
  window.addEventListener('pagehide',()=>{disable();stopped=true;},{once:true});
})();
