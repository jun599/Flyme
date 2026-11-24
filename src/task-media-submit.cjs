'use strict';

const SEND_TYPES=Object.freeze(['image/png','image/jpeg','image/gif','image/webp','video/mp4','video/quicktime','video/webm']);
function supportsTaskMedia(platform,refs){return ['whatsapp','telegram-k','telegram-z'].includes(platform)&&Array.isArray(refs)&&refs.length>0&&refs.length<=50&&refs.every(ref=>ref&&SEND_TYPES.includes(ref.type)&&typeof ref.assetId==='string'&&typeof ref.sha256==='string');}

// This fixed function alone is serialized into the account's main world. It
// receives bounded chunks of already-owned task bytes, never paths or secrets.
// finish may prepare/upload bytes but cannot send a message. commit-item and
// commit-album hand off after the host rechecks policy and durable intent.
// Original SDK bundles are never loaded.
async function runTaskMediaPlatform(input) {
  const own=(object,key)=>object&&(typeof object==='object'||typeof object==='function')?Object.getOwnPropertyDescriptor(object,key):undefined;
  const read=(object,key)=>{for(let at=object,n=0;at&&n<8;at=Object.getPrototypeOf(at),n++){const d=own(at,key);if(d)return Object.hasOwn(d,'value')?d.value:typeof d.get==='function'?Reflect.apply(d.get,object,[]):undefined;}};
  const denied=code=>({ready:false,submitted:false,state:'not-submitted',code});
  if(!input||!['restore-progress','allocate','append','finish','commit-item','commit-album','release','sync-status','retain-cache','clear-cache'].includes(input.action)||!['whatsapp','telegram-k','telegram-z'].includes(input.platform))return denied('invalid-media-operation');
  if(input.platform==='whatsapp'?location.origin!=='https://web.whatsapp.com':location.origin!=='https://web.telegram.org'||!(input.platform==='telegram-k'?/^\/k(?:\/|$)/:/^\/a(?:\/|$)/).test(location.pathname))return denied('platform-origin-unconfirmed');
  const slot=Symbol.for(input.platform==='whatsapp'?'free.rebuild.message.whatsapp.v2':input.platform==='telegram-k'?'free.rebuild.message.telegram.v1':'flyme.telegram.a.jobs.v1'),state=own(window,slot)?.value;
  const types=['image/png','image/jpeg','image/gif','image/webp','video/mp4','video/quicktime','video/webm'];
  const validMedia=ref=>ref&&types.includes(ref.type)&&Number.isSafeInteger(ref.size)&&ref.size>=1&&ref.size<=100*1024*1024&&typeof ref.name==='string'&&ref.name.length>0&&ref.name.length<=255&&!/[\0-\x1f/\\]/.test(ref.name)&&typeof ref.sha256==='string'&&/^[0-9a-f]{64}$/.test(ref.sha256)&&typeof ref.assetId==='string';
  const mediaKey=ref=>JSON.stringify([ref.assetId,ref.name,ref.type,ref.size,ref.sha256]);
  const identifier=value=>typeof value==='string'&&value.length>0&&value.length<=200&&!/[\0-\x1f]/.test(value);
  if(input.action==='clear-cache'){
    state?.mediaFiles?.clear();
    for(const operation of state?.operations.values()||[])if(operation.transfer)operation.transfer.cache=null;
    return{ready:true,submitted:false,cacheCleared:true};
  }
  if(input.action==='retain-cache'){
    if(!Array.isArray(input.references)||input.references.length>1000||input.references.some(value=>!value||!identifier(value.jobId)||!identifier(value.ownerId)||!Array.isArray(value.mediaList)||value.mediaList.length>50))return denied('invalid-media-references');
    if(!state)return{ready:true,submitted:false,cacheRetained:true};
    const references=new Map(input.references.map(value=>[value.jobId,{ownerId:value.ownerId,keys:new Set(value.mediaList.filter(validMedia).map(mediaKey))}]));
    const retained=value=>{const job=references.get(value.jobId);return job?.ownerId===value.ownerId&&job.keys.has(value.refKey);};
    for(const [key,value]of state.mediaFiles||[])if(!retained(value))state.mediaFiles.delete(key);
    // Removing a task reference releases the reusable cache immediately. An
    // active native preparation owns its File until that operation releases.
    for(const operation of state.operations.values())if(operation.transfer?.cache&&!retained(operation.transfer.cache))operation.transfer.cache=null;
    state.mediaFileReferences=references;return{ready:true,submitted:false,cacheRetained:true};
  }
  if(typeof input.operationId!=='string'||!/^[-\w]{8,100}$/.test(input.operationId))return denied('invalid-media-operation');
  const operation=state?.operations.get(input.operationId)??(input.action==='release'?state?.nativeMediaOperations?.get(input.operationId):undefined);
  if(input.action==='sync-status'){
    const updates=state?.localUpdates;if(!(updates instanceof Map))return{ready:true,submitted:false,updates:[]};
    return{ready:true,submitted:false,updates:[...updates.values()].filter(value=>value.ownerId===input.ownerId&&value.operationId===input.operationId).map(value=>({id:value.id,index:value.index,state:value.state}))};
  }
  if(!operation||operation.ownerId!==input.ownerId||operation.prepared!==true||typeof operation.current!=='function')return denied('prepared-operation-unavailable');
  if(input.action==='release'){
    if(operation.mediaActive)return{ready:false,submitted:false,uncertain:true,code:'native-submit-result-uncertain'};
    // Local acceptance is a durable receipt, not completion of the native
    // sender. Keep the host's target turn until all original calls settle.
    operation.releasing=true;
    if(operation.nativePending?.size)await Promise.allSettled([...operation.nativePending]);
    if(input.platform==='telegram-z')await operation.releaseMedia?.();
    operation.transfer=null;operation.mediaBatch=null;
    if(state.operations.get(input.operationId)===operation)state.operations.delete(input.operationId);
    return{ready:true,released:true,submitted:false,...(input.platform==='telegram-z'&&operation.nativeFailed?{code:'native-submit-failed-after-acceptance'}:{})};
  }
  const current=(allowCancelled=false)=>!operation.releasing&&operation.current(allowCancelled)&&state.operations.get(input.operationId)===operation;
  if(!current())return denied('login-session-changed');
  const advanceCursor=index=>{while(operation.mediaSkipped?.has(index))index++;return index;};
  if(input.action==='restore-progress'){
    if(operation.transfer||operation.mediaActive||operation.mediaBatch?.length||operation.mediaCursor||operation.mediaSkipped||!Array.isArray(input.receipts)||input.receipts.length>operation.mediaList.length)return denied('media-progress-unconfirmed');
    const indexes=new Set();
    for(const item of input.receipts){
      if(!item||!Number.isSafeInteger(item.index)||item.index<0||item.index>=operation.mediaList.length||indexes.has(item.index)||item.assetId!==operation.mediaList[item.index].assetId||item.status!=='submitted'||typeof item.messageId!=='string'||!item.messageId||item.messageId.length>512||/[\0-\x1f]/.test(item.messageId))return denied('media-progress-unconfirmed');
      indexes.add(item.index);
    }
    operation.mediaSkipped=indexes;operation.mediaCursor=advanceCursor(0);return{ready:true,submitted:false,progressRestored:true};
  }
  // Native Web K's composer disables grouping for the entire selection when
  // an animation is included. GIF is its animated video/document path.
  const album=input.platform==='telegram-k'&&operation.mediaList?.length>1&&!operation.mediaList.some(ref=>ref.type==='image/gif'),albumCommit=input.action==='commit-album';
  if(albumCommit&&!album)return denied('invalid-media-operation');
  if(!Array.isArray(operation.mediaList)||!operation.mediaList.length||operation.mediaList.length>50||!Number.isSafeInteger(input.index)||input.index<0||input.index>=operation.mediaList.length||operation.mediaSkipped?.has(input.index)||(operation.mediaCursor??0)!==(albumCommit?advanceCursor(input.index+1):input.index))return denied('media-order-unconfirmed');
  const ref=operation.mediaList[input.index];
  if(!validMedia(ref))return denied('media-format-unavailable');
  if(input.action==='allocate'){
    if(operation.transfer||operation.mediaActive||album&&operation.mediaBatch?.length>=10)return denied('media-transfer-pending');
    if(input.identity!==undefined&&(typeof input.identity!=='string'||!/^[0-9a-f]{64}$/.test(input.identity)||!identifier(input.jobId)))return denied('invalid-media-identity');
    if(state.mediaFileOwner!==operation.ownerId||state.mediaFileEpoch!==state.epoch||state.mediaFileAccount!==operation.accountNumber){
      state.mediaFiles=new Map();state.mediaFileOwner=operation.ownerId;state.mediaFileEpoch=state.epoch;state.mediaFileAccount=operation.accountNumber;
    }
    const refKey=mediaKey(ref),retained=state.mediaFileReferences?.get(input.jobId);
    const cache=input.identity!==undefined&&(!state.mediaFileReferences||retained?.ownerId===operation.ownerId&&retained.keys.has(refKey))?{jobId:input.jobId,ownerId:operation.ownerId,refKey,identity:input.identity,key:JSON.stringify([input.jobId,refKey,input.identity])}:null;
    if(cache)for(const [key,value]of state.mediaFiles)if(value.jobId===cache.jobId&&value.refKey===refKey&&value.identity!==cache.identity)state.mediaFiles.delete(key);
    const cached=cache&&state.mediaFiles.get(cache.key);
    operation.transfer={index:input.index,ref,cache,bytes:cached?ref.size:0,chunks:[],file:cached?.file??null,metadata:cached?.metadata??null};
    return{ready:true,allocated:true,submitted:false,cachedFile:!!cached};
  }
  const transfer=albumCommit?operation.mediaBatch?.at(-1)?.transfer:operation.transfer;
  if(operation.mediaActive)return{ready:false,submitted:false,uncertain:true,code:'native-submit-result-uncertain'};
  if(!transfer||transfer.index!==input.index||transfer.ref!==ref)return denied('media-transfer-unavailable');
  if(transfer.called)return{ready:false,submitted:false,uncertain:true,code:'native-submit-result-uncertain'};
  if(input.action==='append'){
    if(transfer.file||typeof input.base64!=='string'||!input.base64.length||input.base64.length>1398104||input.base64.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(input.base64))return denied('invalid-media-chunk');
    let decoded;try{const raw=atob(input.base64);decoded=new Uint8Array(raw.length);for(let index=0;index<raw.length;index++)decoded[index]=raw.charCodeAt(index);}catch{return denied('invalid-media-chunk');}
    if(decoded.length>1024*1024||transfer.bytes+decoded.length>ref.size)return denied('media-size-unconfirmed');
    transfer.bytes+=decoded.length;transfer.chunks.push(decoded);return{ready:true,appended:true,submitted:false};
  }
  if(input.action==='finish'){
    if(transfer.finished||transfer.bytes!==ref.size||!current())return denied('media-size-unconfirmed');
    operation.mediaActive=true;
    try{
      const file=transfer.file??new File(transfer.chunks,ref.name,{type:ref.type});
      if(!transfer.file){
        const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
        if(!current()||operation.transfer!==transfer)return denied('login-session-changed');
        const sha256=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
        if(sha256!==ref.sha256)return denied('media-digest-unconfirmed');
      }
      if(input.platform==='whatsapp'){
        // Missing exports are a proven local preflight failure, before the
        // durable/native handoff. Do not mislabel these as an unknown send.
        try{
          const load=name=>Reflect.apply(state.loader,window,[name]),prefs=load('WAWebUserPrefsMeUser'),getPn=read(prefs,'getMaybeMePnUser'),getLid=read(prefs,'getMaybeMeLidUser'),rawModule=load('WAWebMsgDataUtils'),raw=read(rawModule,'genOutgoingMsgData'),opaque=load('WAWebMediaOpaqueData'),create=read(opaque,'createFromData'),prepModule=load('WAWebPrepRawMedia'),prepRaw=read(prepModule,'prepRawMedia'),send=load('WAWebMediaPrepSendToChat'),resultKinds=read(load('WAWebSendMsgResultAction'),'SendMsgResult'),keyClass=load('WAWebMsgKey'),keyPrototype=own(keyClass,'prototype')?.value,keyToString=own(keyPrototype,'toString')?.value;
          if([getPn,getLid,raw,create,prepRaw,send,keyClass,keyToString].some(fn=>typeof fn!=='function')||keyToString===Object.prototype.toString||read(resultKinds,'OK')===undefined)return denied('native-media-contract-unavailable');
          transfer.contract={prefs,getPn,getLid,rawModule,raw,opaque,create,prepModule,prepRaw,send,resultKinds,keyClass,keyPrototype,keyToString};
        }catch{return denied('native-media-contract-unavailable');}
      }else if(input.platform==='telegram-z'){
        if(typeof operation.prepareMedia!=='function'||typeof operation.commitMedia!=='function')return denied('native-media-contract-unavailable');
      }else if(typeof operation.manager!=='function'||!operation.inputPeer)return denied('native-media-contract-unavailable');
      let metadata=transfer.metadata;
      if(['telegram-k','telegram-z'].includes(input.platform)&&!metadata){
        if(ref.type.startsWith('image/')){
          const bitmap=await createImageBitmap(file);try{metadata={width:bitmap.width,height:bitmap.height};}finally{bitmap.close();}
          if(ref.type==='image/gif'){
            // GIF89a delays are hundredths of a second. Walk container blocks
            // rather than decoding every animation frame or matching payload
            // bytes that happen to resemble a Graphic Control Extension.
            const data=new Uint8Array(await file.arrayBuffer());let at=13,duration=0,delay=0,frames=0;
            const need=count=>{if(at+count>data.length)throw Error('gif-metadata-unavailable');};
            need(0);if(!['GIF87a','GIF89a'].includes(String.fromCharCode(...data.subarray(0,6))))throw Error('gif-metadata-unavailable');
            if(data[10]&128)at+=3*(1<<((data[10]&7)+1));
            const blocks=()=>{while(true){need(1);const size=data[at++];if(!size)return;need(size);at+=size;}};
            while(true){need(1);const tag=data[at++];if(tag===0x3b)break;
              if(tag===0x21){need(1);const label=data[at++];if(label===0xf9){need(6);if(data[at]!==4||data[at+5]!==0)throw Error('gif-metadata-unavailable');delay=data[at+2]|data[at+3]<<8;at+=6;}else blocks();}
              else if(tag===0x2c){need(9);const packed=data[at+8];at+=9;if(packed&128)at+=3*(1<<((packed&7)+1));need(1);at++;blocks();duration+=delay<2?10:delay;delay=0;frames++;}
              else throw Error('gif-metadata-unavailable');
            }
            if(!frames||!current())return denied('media-metadata-unconfirmed');metadata.duration=Math.ceil(duration/100);metadata.isAnimated=true;
          }
        }
        else{
          const video=document.createElement('video'),url=URL.createObjectURL(file);
          try{metadata=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('metadata-timeout')),30000);transfer.cancelDecode=()=>{clearTimeout(timer);reject(Error('metadata-cancelled'));};video.onloadedmetadata=()=>{clearTimeout(timer);resolve({width:video.videoWidth,height:video.videoHeight,duration:Math.ceil(video.duration)});};video.onerror=()=>{clearTimeout(timer);reject(Error('metadata-unavailable'));};video.preload='metadata';video.src=url;});}
          finally{delete transfer.cancelDecode;video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
        }
        if(!metadata||!Number.isSafeInteger(metadata.width)||metadata.width<1||metadata.width>32768||!Number.isSafeInteger(metadata.height)||metadata.height<1||metadata.height>32768||metadata.duration!==undefined&&(!Number.isSafeInteger(metadata.duration)||metadata.duration<0))return denied('media-metadata-unconfirmed');
      }
      if(!current()||operation.transfer!==transfer)return denied('login-session-changed');
      transfer.chunks=[];transfer.file=file;transfer.metadata=metadata&&Object.freeze(metadata);transfer.finished=true;operation.preparedAt=Date.now();
      if(transfer.cache)state.mediaFiles.set(transfer.cache.key,{...transfer.cache,file,metadata:transfer.metadata});
    }catch{return denied('media-decode-unavailable');}
    finally{operation.mediaActive=false;}
  }
  if(!transfer.file||!current())return denied('media-transfer-unavailable');
  if((input.action==='commit-item'||albumCommit)&&!transfer.native)return denied('media-preparation-required');
  if(album&&input.action==='commit-item')return denied('media-album-commit-required');
  const captionIndex=input.platform==='whatsapp'&&operation.kind==='cron'?operation.mediaList.length-1:0;
  const caption=input.index===captionIndex?operation.text:'';
  const receipt=(messageId,extra={})=>({ready:true,ownerId:operation.ownerId,submitted:true,state:'submitted',mediaSubmitted:1,receipts:[{index:input.index,assetId:ref.assetId,messageId,status:'submitted',...extra}],...extra});
  const batch=albumCommit?operation.mediaBatch:[{index:input.index,ref,transfer}];
  const unknown=code=>({ready:false,ownerId:operation.ownerId,submitted:false,uncertain:true,code,mediaSubmitted:0,receipts:batch.map(item=>({index:item.index,assetId:item.ref.assetId,status:'uncertain'}))});
  if(albumCommit){
    if(!Array.isArray(batch)||!batch.length||batch.length>10||batch.at(-1).index!==input.index||batch.some((item,offset)=>offset>0&&item.index!==advanceCursor(batch[offset-1].index+1)||item.ref!==operation.mediaList[item.index]||operation.mediaSkipped?.has(item.index)||!item.transfer?.native||item.transfer.called))return denied('media-album-order-unconfirmed');
  }
  operation.mediaActive=true;let handedOff=false;
  try{
    if(input.platform==='telegram-z'){
      // The A adapter owns its captured native API/chat and receipt correlation.
      // Shared bytes, metadata and cache stay here; preparation cannot send.
      if(input.action==='finish'){
        const prepared=await operation.prepareMedia({file:transfer.file,ref,index:input.index,metadata:transfer.metadata});
        if(!current()||operation.transfer!==transfer)return denied('native-media-interrupted');
        if(!prepared||typeof prepared!=='object')return denied('native-media-preparation-unconfirmed');
        transfer.native=prepared;return{ready:true,finished:true,itemPrepared:true,submitted:false};
      }
      transfer.called=true;handedOff=true;
      const result=await operation.commitMedia({prepared:transfer.native,index:input.index,caption});
      if(!current(true))return unknown('native-media-result-uncertain');
      if(result?.submitted!==true)return result?.submitted===false?result:unknown('native-media-result-unconfirmed');
      const item=result.receipts?.[0];
      if(result.ready!==true||result.ownerId!==operation.ownerId||typeof operation.targetUid!=='string'||result.targetUid!==operation.targetUid||result.state!=='submitted'||result.uncertain===true||result.mediaSubmitted!==1||!Array.isArray(result.receipts)||result.receipts.length!==1||item?.index!==input.index||item.assetId!==ref.assetId||item.status!=='submitted'||typeof item.messageId!=='string'||!item.messageId||item.messageId.length>512||/[\0-\x1f]/.test(item.messageId))return unknown('native-media-result-unconfirmed');
      operation.mediaCursor=advanceCursor(input.index+1);operation.transfer=null;return result;
    }
    if(input.platform==='whatsapp'){
      const loader=state.loader,load=name=>Reflect.apply(loader,window,[name]),serial=wid=>{const user=read(wid,'user'),server=read(wid,'server'),value=read(wid,'_serialized');return typeof user==='string'&&value===user+'@'+server?user+'@'+(server==='s.whatsapp.net'?'c.us':server):'';};
      const{prefs,getPn,getLid,rawModule,raw,opaque,create,prepModule,prepRaw,send,resultKinds,keyClass,keyPrototype,keyToString}=transfer.contract||{};
      if([getPn,getLid,raw,create,prepRaw,send,keyClass,keyToString].some(fn=>typeof fn!=='function')||read(resultKinds,'OK')===undefined)return denied('native-media-contract-unavailable');
      const pn=transfer.native?.pn??serial(Reflect.apply(getPn,prefs,[])),lid=transfer.native?.lid??serial(Reflect.apply(getLid,prefs,[])),ownerCurrent=(allowCancelled=false)=>current(allowCancelled)&&load('WAWebUserPrefsMeUser')===prefs&&read(rawModule,'genOutgoingMsgData')===raw&&read(prepModule,'prepRawMedia')===prepRaw&&load('WAWebMediaPrepSendToChat')===send&&load('WAWebMsgKey')===keyClass&&own(keyClass,'prototype')?.value===keyPrototype&&own(keyPrototype,'toString')?.value===keyToString&&[pn,lid].includes(operation.ownerId)&&serial(Reflect.apply(getPn,prefs,[]))===pn&&serial(Reflect.apply(getLid,prefs,[]))===lid&&read(state.collection,'_models').includes(operation.chat)&&serial(read(operation.chat,'__x_id')??read(operation.chat,'id'))===operation.uid&&read(operation.chat,'canSend')===true&&typeof read(operation.chat,'isSuspendedOrTerminated')==='function'&&Reflect.apply(read(operation.chat,'isSuspendedOrTerminated'),operation.chat,[])===false;
      if(!ownerCurrent())return denied('login-session-changed');
      // Native MsgKey uses its class method; _serialized belongs to WID.
      const keyText=key=>{if(!(key instanceof keyClass)||read(key,'fromMe')!==true||serial(read(key,'remote'))!==operation.uid)return'';const value=Reflect.apply(keyToString,key,[]);return typeof value==='string'&&value.length>0&&value.length<=512&&!/[\0-\x1f]/.test(value)?value:'';};
      if(input.action==='finish'){
        const kind=ref.type.startsWith('image/')?'image':'video',data=await Reflect.apply(raw,rawModule,[operation.chat,kind]);
        if(!ownerCurrent()||!data||![pn,lid].includes(serial(read(data,'from')))||serial(read(data,'to'))!==operation.uid)return denied('native-media-owner-unconfirmed');
        const expectedKey=keyText(read(data,'id'));
        if(!expectedKey)return denied('native-media-key-unconfirmed');
        const opaqueData=await Reflect.apply(create,opaque,[transfer.file,ref.type]);
        if(!ownerCurrent())return denied('native-media-interrupted');
        const prep=Reflect.apply(prepRaw,prepModule,[opaqueData,{asDocument:false,isPtt:false,isAudio:false,asGif:false}]),wait=read(prep,'waitForPrep');
        if(typeof wait!=='function')return denied('native-media-contract-unavailable');
        const prepared=await Reflect.apply(wait,prep,[]);
        if(!ownerCurrent()||read(prepared,'type')!==kind)return denied('native-media-preparation-unconfirmed');
        transfer.native={kind,data,expectedKey,prep,prepared,pn,lid};return{ready:true,finished:true,itemPrepared:true,submitted:false};
      }
      const {kind,data,expectedKey,prep,prepared}=transfer.native;
      let observed=false,checkLocal=()=>{},disposeLocal=()=>{},localStillValid=()=>false;
      const localAccepted=new Promise(resolve=>{
        // The retained native contract adds the model before upload, then
        // persists uploaded media fields with WAWebMediaUpdateMsg. The key
        // callback alone proves neither step. This optional observation keeps
        // the original send/upload/error handling intact and never reads DOM.
        let collection,get,on,off,chatMsgs,chatGet,uploaded,failed,filehash;
        try{
          collection=read(load('WAWebMsgCollection'),'MsgCollection');get=read(collection,'get');on=read(collection,'on');off=read(collection,'off');
          chatMsgs=read(operation.chat,'msgs');chatGet=read(chatMsgs,'get');
          uploaded=read(read(load('WAWebMediaTypes'),'UploadStage'),'UPLOADED');failed=read(read(load('WAWebAck'),'ACK'),'FAILED');filehash=read(prepared,'filehash');
          if([get,on,off,chatGet].some(fn=>typeof fn!=='function')||uploaded===undefined||failed===undefined||typeof filehash!=='string'||!filehash||Reflect.apply(get,collection,[read(data,'id')]))return;
        }catch{return;}// Unavailable optional observation still waits for the original result.
        let listening=true,message,mediaData;
        const subscriptions=[],unsubscribe=entry=>{
          if(!entry.active)return;entry.active=false;
          try{Reflect.apply(entry.off,entry.object,[entry.event,entry.handler]);}
          catch{console.warn('Flyme media observation listener cleanup failed');}
        },subscribe=(object,event,handler)=>{
          const on=read(object,'on'),off=read(object,'off');
          if(typeof on!=='function'||typeof off!=='function')throw Error('native-media-observation-unavailable');
          const entry={object,event,handler,off,active:true};subscriptions.push(entry);Reflect.apply(on,object,[event,handler]);
        };
        disposeLocal=()=>{listening=false;for(const entry of subscriptions)unsubscribe(entry);};
        const matches=()=>{
          if(!observed||!ownerCurrent(true)||!message||Reflect.apply(get,collection,[read(data,'id')])!==message||Reflect.apply(chatGet,chatMsgs,[read(data,'id')])!==message)return false;
          const media=read(message,'mediaObject');
          if(keyText(read(message,'id'))!==expectedKey||![pn,lid].includes(serial(read(message,'from')))||serial(read(message,'to'))!==operation.uid||read(message,'type')!==kind||String(read(message,'caption')??'')!==caption)return false;
          if(read(message,'isSendFailure')===true||read(message,'ack')===failed||read(media,'uploadStage')!==uploaded||read(message,'filehash')!==filehash||read(media,'filehash')!==filehash)return false;
          const size=read(message,'size');
          return typeof read(message,'directPath')==='string'&&!!read(message,'directPath')&&!!read(message,'mediaKey')&&!!read(message,'encFilehash')&&Number.isSafeInteger(size)&&size>0&&read(media,'size')===size;
        };
        localStillValid=()=>{try{return matches();}catch{return false;}};
        const inspect=()=>{
          if(!listening)return;
          if(!message){
            const found=Reflect.apply(get,collection,[read(data,'id')]);
            if(!found||keyText(read(found,'id'))!==expectedKey)return;
            message=found;subscribe(message,'change',checkLocal);
            // Once found, unrelated incoming messages no longer enter this path.
            for(const entry of subscriptions)if(entry.object===collection)unsubscribe(entry);
          }
          // MediaObject itself is not an event model. Its consolidate() updates
          // this message's mediaData asynchronously, so observe that exact model.
          const nextData=read(message,'mediaData');
          if(nextData&&nextData!==mediaData){
            for(const entry of subscriptions)if(entry.object===mediaData)unsubscribe(entry);
            mediaData=nextData;subscribe(mediaData,'change',checkLocal);
          }
          if(!matches())return;
          disposeLocal();resolve({localAccepted:true,message});
        };
        checkLocal=()=>{try{inspect();}catch{disposeLocal();}};
        function changed(value){try{if(keyText(read(value,'id'))===expectedKey)checkLocal();}catch{/* Ignore unrelated native event shapes. */}}
        try{subscribe(collection,'add',changed);subscribe(collection,'change',changed);}catch{disposeLocal();}
      });
      // productMsgOptions is merged last by the pinned native implementation.
      // Freeze the captured author/recipient/key; do not generate a new author
      // after upload or rely on a swallowed key callback as a cancellation gate.
      const options={type:kind,caption,filename:ref.name,addEvenWhilePreparing:false,productMsgOptions:data,onMsgKeyCreated:key=>{try{observed=keyText(key)===expectedKey;}catch{observed=false;}checkLocal();}};
      if(!ownerCurrent()||load('WAWebMediaPrepSendToChat')!==send){disposeLocal();return denied('native-media-interrupted');}
      operation.called=true;transfer.called=true;handedOff=true;
      let outcome;
      try{
        // Do not cancel or replace this promise after local acceptance: native
        // code still sets FAILED on its model if upload/send later fails.
        const nativeResult=Promise.resolve(Reflect.apply(send,undefined,[{chat:operation.chat,prep,options}])).then(result=>({result}),error=>({error}));
        const pending=operation.nativePending??=new Set(),nativeOperations=state.nativeMediaOperations;
        pending.add(nativeResult);nativeOperations.set(input.operationId,operation);
        nativeResult.then(()=>{pending.delete(nativeResult);if(!pending.size&&nativeOperations.get(input.operationId)===operation)nativeOperations.delete(input.operationId);});
        checkLocal();outcome=await Promise.race([nativeResult,localAccepted]);
        // A synchronous native failure can follow the final model event in the
        // same turn. Never retain the earlier acceptance over its failed model.
        if(outcome.localAccepted&&!localStillValid())outcome=await nativeResult;
      }finally{disposeLocal();}
      if(outcome.localAccepted){operation.mediaCursor=advanceCursor(input.index+1);operation.transfer=null;return{...receipt(expectedKey),code:'native-media-local-accepted'};}
      if(outcome.error)return unknown('native-media-result-uncertain');
      const result=outcome.result;
      const message=read(result,'msg'),key=read(message,'id');
      if(!ownerCurrent(true)||!observed||read(result,'messageSendResult')!==read(resultKinds,'OK')||keyText(key)!==expectedKey||![pn,lid].includes(serial(read(message,'from')))||serial(read(message,'to'))!==operation.uid)return unknown('native-media-result-unconfirmed');
      operation.mediaCursor=advanceCursor(input.index+1);operation.transfer=null;return receipt(expectedKey);
    }
    const manager=operation.manager;
    if(typeof manager!=='function'||!operation.inputPeer||!current())return denied('native-media-contract-unavailable');
    const targetCurrent=()=>current()&&read(operation.peers,operation.uid)===operation.peer&&read(read(operation.peer,'pFlags'),'deleted')!==true;
    if(input.action==='finish'){
      const confirmTarget=async()=>{
        if(!targetCurrent()||String(await manager('rootScope','getMyId',[]))!==operation.ownerId||!targetCurrent())return false;
        if(await manager('appMessagesManager','canSendToPeer',[Number(operation.uid),undefined,'send_messages'])!==true||!targetCurrent())return false;
        if(Number(operation.uid)>0){if(read(await manager('appUsersManager','getRequirementToContact',[Number(operation.uid),false]),'_')!=='requirementToContactEmpty'||!targetCurrent())return false;}
        else{const stars=await manager('appPeersManager','getStarsAmount',[Number(operation.uid),false]);if(stars!==undefined&&stars!==0||!targetCurrent())return false;}
        return true;
      };
      if(!await confirmTarget())return denied('login-session-changed');
      const uploadKey='free-rebuild-'+input.operationId+'-'+input.index;
      operation.cancelNativeUpload=()=>{Promise.resolve(manager('appMessagesManager','cancelRichMessageMedia',[uploadKey])).catch(()=>{});};
      const uploaded=await manager('appMessagesManager','uploadRichMessageMedia',[{peerId:Number(operation.uid),sendFileDetails:{file:transfer.file,...transfer.metadata},uploadingFileName:uploadKey,asFile:false}]);
      delete operation.cancelNativeUpload;
      if(!targetCurrent())return denied('native-media-interrupted');
      const photo=read(uploaded,'type')==='photo',video=read(uploaded,'type')==='video',mediaObject=read(uploaded,photo?'photo':'document'),mediaId=read(mediaObject,'id'),hash=read(mediaObject,'access_hash'),reference=read(mediaObject,'file_reference'),attributes=read(mediaObject,'attributes'),animated=Array.isArray(attributes)&&attributes.some(value=>read(value,'_')==='documentAttributeAnimated');
      const number=value=>typeof value==='string'&&/^-?\d{1,30}$/.test(value)||Number.isSafeInteger(value);
      if(!photo&&!video||photo!==(ref.type.startsWith('image/')&&ref.type!=='image/gif')||read(mediaObject,'_')!==(photo?'photo':'document')||!number(mediaId)||!number(hash)||!(reference instanceof Uint8Array)||reference.length>65536||album&&animated)return denied('native-media-upload-unconfirmed');
      if(!await confirmTarget())return denied('native-media-owner-unconfirmed');
      // Pinned tweb isAnonymousSending uses this native group admin flag. Only
      // this proven group identity may replace the logged-in user's author ID.
      const anonymousGroup=Number(operation.uid)<0&&['chat','channel'].includes(read(operation.peer,'_'))&&read(read(operation.peer,'pFlags'),'broadcast')!==true&&read(read(read(operation.peer,'admin_rights'),'pFlags'),'anonymous')===true;
      const randomWords=crypto.getRandomValues(new Uint32Array(2)),randomId=((BigInt(randomWords[0]&0x7fffffff)<<32n)|BigInt(randomWords[1])).toString();
      if(randomId==='0'||!current())return denied('native-media-interrupted');
      const inputMedia={_:photo?'inputMediaPhoto':'inputMediaDocument',id:{_:photo?'inputPhoto':'inputDocument',id:mediaId,access_hash:hash,file_reference:reference},ttl_seconds:0,pFlags:{}};
      transfer.native={photo,mediaId,anonymousGroup,randomId,inputMedia};
      if(album){operation.mediaBatch??=[];operation.mediaBatch.push({index:input.index,ref,transfer});operation.mediaCursor=advanceCursor(input.index+1);operation.transfer=null;}
      return{ready:true,finished:true,itemPrepared:true,submitted:false};
    }
    if(!targetCurrent())return denied('login-session-changed');
    const randomIds=new Set(batch.map(item=>item.transfer.native.randomId));if(randomIds.size!==batch.length)return denied('media-random-id-unconfirmed');
    // Match tweb sendGrouped's underlying native RPC. Its void outer result
    // hides the per-item server IDs required by our durable progress contract.
    const singles=batch.map(item=>({_: 'inputSingleMedia',media:item.transfer.native.inputMedia,random_id:item.transfer.native.randomId,message:item.index===captionIndex?operation.text:'',entities:[]}));
    const grouped=albumCommit&&batch.length>1,params={peer:operation.inputPeer,clear_draft:false,update_stickersets_order:false,...(grouped?{multi_media:singles}:{media:singles[0].media,random_id:singles[0].random_id,message:singles[0].message,entities:[]})};
    operation.called=true;for(const item of batch)item.transfer.called=true;handedOff=true;
    const updates=await manager('apiManager','invokeApi',[grouped?'messages.sendMultiMedia':'messages.sendMedia',params]);
    if(!current(true)||!['updates','updatesCombined'].includes(read(updates,'_'))||!Array.isArray(read(updates,'updates')))return unknown('native-media-result-unconfirmed');
    const list=read(updates,'updates'),peerId=peer=>{const kind=read(peer,'_');return kind==='peerUser'?String(read(peer,'user_id')):kind==='peerChat'?'-'+read(peer,'chat_id'):kind==='peerChannel'?'-'+read(peer,'channel_id'):'';},verified=[],messageIds=new Set();
    for(const item of batch){
      const {photo,mediaId,anonymousGroup,randomId}=item.transfer.native,mapping=list.filter(value=>read(value,'_')==='updateMessageID'&&String(read(value,'random_id'))===randomId);
      if(mapping.length!==1||!Number.isSafeInteger(read(mapping[0],'id'))||read(mapping[0],'id')<1||messageIds.has(read(mapping[0],'id')))continue;
      const messageId=read(mapping[0],'id'),matches=list.filter(value=>['updateNewMessage','updateNewChannelMessage'].includes(read(value,'_'))&&read(read(value,'message'),'id')===messageId),message=read(matches[0],'message'),returnedMedia=read(message,'media');
      const from=read(message,'from_id'),authorConfirmed=peerId(from)===operation.ownerId||anonymousGroup&&(from===undefined||peerId(from)===operation.uid);
      if(matches.length!==1||read(read(message,'pFlags'),'out')!==true||!authorConfirmed||peerId(read(message,'peer_id'))!==operation.uid||String(read(read(returnedMedia,photo?'photo':'document'),'id'))!==String(mediaId))continue;
      messageIds.add(messageId);verified.push({item,messageId:String(messageId),groupedId:String(read(message,'grouped_id')??'')});
    }
    if(!verified.length)return unknown('native-media-result-unconfirmed');
    const groupConfirmed=!grouped||verified.every(value=>/^-?[1-9]\d{0,29}$/.test(value.groupedId)&&value.groupedId===verified[0].groupedId);
    // The server receipt is already known. Local UI synchronization is a
    // separate owned operation: it must not delay/erase that receipt or turn
    // a hung local RPC into a reason to send the media again.
    state.localUpdates??=new Map();
    for(const [key,value]of state.localUpdates)if(state.localUpdates.size>=128&&value.state!=='pending')state.localUpdates.delete(key);
    const localRecords=verified.map(value=>{const localUpdateId=input.operationId+':'+value.item.index,entry={id:localUpdateId,operationId:input.operationId,index:value.item.index,ownerId:operation.ownerId,state:state.localUpdates.size<128?'pending':'blocked',promise:null};if(entry.state==='pending')state.localUpdates.set(localUpdateId,entry);return{value,entry};});
    const pending=localRecords.map(value=>value.entry).filter(entry=>entry.state==='pending');
    if(pending.length)try{const promise=Promise.resolve(manager('apiUpdatesManager','processUpdateMessage',[updates]));for(const entry of pending)entry.promise=promise;promise.then(()=>{for(const entry of pending){entry.state='applied';entry.promise=null;}},()=>{for(const entry of pending){entry.state='failed';entry.promise=null;}});}catch{for(const entry of pending)entry.state='failed';}
    const received=new Map(localRecords.map(({value,entry})=>[value.item.index,{index:value.item.index,assetId:value.item.ref.assetId,messageId:value.messageId,status:'submitted',...(grouped&&/^-?[1-9]\d{0,29}$/.test(value.groupedId)?{groupedId:value.groupedId}:{}),localUpdateState:entry.state,localUpdateId:entry.id}]));
    const receipts=batch.map(item=>received.get(item.index)||{index:item.index,assetId:item.ref.assetId,status:'uncertain'}),confirmed=verified.length===batch.length&&groupConfirmed;
    operation.mediaCursor=advanceCursor(input.index+1);operation.transfer=null;if(albumCommit)operation.mediaBatch=[];
    return{ready:confirmed,ownerId:operation.ownerId,submitted:confirmed,...(confirmed?{state:'submitted'}:{uncertain:true,code:groupConfirmed?'native-media-result-unconfirmed':'native-media-group-unconfirmed'}),mediaSubmitted:verified.length,receipts};
  }catch{return handedOff?unknown('native-media-result-uncertain'):denied('native-media-preparation-failed');}
  finally{delete operation.cancelNativeUpload;operation.mediaActive=false;if(!operation.called)operation.preparedAt=Date.now();}
}

async function executeTaskMedia({input,chunks,invoke,beginSubmit,recordMediaProgress,current=()=>true,onPhase,onTiming,now=()=>performance.now()}={}) {
  const receipts=new Map(),album=input.platform==='telegram-k'&&input.mediaList?.length>1&&!input.mediaList.some(ref=>ref.type==='image/gif'),uncommitted=new Set();let iterator,exhausted=false,feedback,readVerifyMs=0,transferMs=0,cacheHit=false,bytes=0,unconfirmed=false;
  const received=()=>[...receipts.values()].sort((a,b)=>a.index-b.index),submitted=()=>received().filter(value=>value.status==='submitted').length;
  const stopped=code=>{const count=submitted(),uncertain=unconfirmed||received().some(value=>value.status==='uncertain');return{submitted:false,...(uncertain?{uncertain:true}:count?{uncertain:false}:{state:'not-submitted'}),code,mediaSubmitted:count,receipts:received()};};
  const active=()=>!input.signal?.aborted&&current(),phases=new Set();
  const phase=(name,index)=>{if(index===undefined||phases.has(name+':'+index))return;phases.add(name+':'+index);onPhase?.({phase:name,index});};
  const progress=async receipt=>{
    let result;
    try{result=await recordMediaProgress(receipt);}catch(error){if(error?.code==='cancelled-before-submit')throw error;throw Object.assign(new Error('Media progress could not be persisted'),{code:'media-progress-storage-unavailable'});}
    if(result!==true){if(result?.code==='cancelled-before-submit')throw Object.assign(new Error('Media submission paused'),{code:result.code});throw Object.assign(new Error('Media progress could not be persisted'),{code:'media-progress-storage-unavailable'});}
    receipts.set(receipt.index,receipt);
  };
  const clearUncommitted=async()=>{
    for(const index of uncommitted){await progress({index,assetId:input.mediaList[index].assetId,status:'not-submitted'});uncommitted.delete(index);}
  };
  const report=(phase,index,durationMs,extra={})=>{
    // Diagnostics cannot erase a durable receipt or prevent its persistence.
    try{onTiming?.({phase,index,durationMs:Math.max(0,durationMs),...extra});}catch{}
  };
  const timing=(phase,index,started,extra={})=>report(phase,index,now()-started,extra);
  const timed=async(phase,index,work)=>{const started=now();try{return await work();}finally{timing(phase,index,started);}};
  try{
    if(!supportsTaskMedia(input.platform,input.mediaList))return stopped('media-format-unavailable');
    if(typeof recordMediaProgress!=='function')return stopped('media-progress-storage-unavailable');
    if(input.mediaResults!==undefined&&!Array.isArray(input.mediaResults))return stopped('media-progress-unconfirmed');
    for(const receipt of input.mediaResults||[]){
      if(!receipt||!Number.isSafeInteger(receipt.index)||receipt.index<0||receipt.index>=input.mediaList.length||receipts.has(receipt.index)||receipt.assetId!==input.mediaList[receipt.index].assetId||!['submitted','uncertain','not-submitted'].includes(receipt.status)||receipt.status==='submitted'&&(typeof receipt.messageId!=='string'||!receipt.messageId))return stopped('media-progress-unconfirmed');
      receipts.set(receipt.index,receipt);
    }
    if(received().some(value=>value.status==='uncertain'))return stopped('native-media-result-unconfirmed');
    const pending=input.mediaList.map((ref,index)=>index).filter(index=>receipts.get(index)?.status!=='submitted'),batch=[];let nextReadIndex=pending[0];
    if(!pending.length)return{submitted:true,state:'submitted',mediaSubmitted:submitted(),receipts:received()};
    if(!active())return stopped('cancelled-before-submit');
    const restored=received().filter(value=>value.status==='submitted');
    if(restored.length){const result=await invoke({action:'restore-progress',operationId:input.attemptId,ownerId:input.ownerId,receipts:restored});if(result?.ready!==true||result.progressRestored!==true)return stopped(result?.code||'media-progress-unconfirmed');}
    iterator=chunks(input)[Symbol.asyncIterator]();
    try{
      while(true){
        phase('read-verify',nextReadIndex);
        const readStarted=now(),next=await iterator.next(feedback),readMs=now()-readStarted;feedback=undefined;
        if(next.done){exhausted=true;break;}
        const event=next.value;
        if(restored.some(value=>value.index===event.index))continue;
        if(!active())return stopped('cancelled-before-submit');
        const base={operationId:input.attemptId,ownerId:input.ownerId,index:event.index};let result;
        if(event.kind==='start'){
          readVerifyMs=readMs;transferMs=0;bytes=0;const transferStarted=now();
          phase('media-transfer',event.index);
          result=await invoke({...base,action:'allocate',jobId:input.jobId,...(event.identity===undefined?{}:{identity:event.identity})});
          transferMs+=now()-transferStarted;
          cacheHit=result?.cachedFile===true;feedback={reuse:cacheHit};
        }else if(event.kind==='chunk'){
          readVerifyMs+=readMs;const transferStarted=now();
          bytes+=event.chunk.length;result=await invoke({...base,action:'append',base64:event.chunk.toString('base64')});transferMs+=now()-transferStarted;
        }else if(event.kind==='finish'){
          nextReadIndex=pending.find(index=>index>event.index);
          readVerifyMs+=readMs;report('read-verify',event.index,readVerifyMs,{cacheHit,readSkipped:cacheHit});
          report('media-transfer',event.index,transferMs,{cacheHit,bytes});
          phase('native-prepare',event.index);
          result=await timed('native-prepare',event.index,()=>invoke({...base,action:'finish'}));
          if(!active())return stopped('cancelled-before-submit');
          if(result?.ready!==true||result.itemPrepared!==true)return stopped(result?.code||'native-media-preparation-unconfirmed');
          // Telegram's native album RPC accepts at most ten already-uploaded
          // items. A single trailing item remains a normal media submission.
          batch.push(event.index);
          if(album&&batch.length<10&&event.index!==pending.at(-1))continue;
          const indexes=album?[...batch]:[event.index];
          const intentStarted=now();
          phase('durable-intent',event.index);
          if(typeof beginSubmit!=='function'||await beginSubmit()!==true)return stopped('cancelled-before-submit');
          if(!active())return stopped('cancelled-before-submit');
          for(const index of indexes){await progress({index,assetId:input.mediaList[index].assetId,status:'uncertain'});uncommitted.add(index);}
          timing('durable-intent',event.index,intentStarted);
          if(!active()){await clearUncommitted();return stopped('cancelled-before-submit');}
          phase('native-submit',event.index);
          uncommitted.clear();
          result=await timed('native-submit',event.index,()=>invoke({...base,action:album?'commit-album':'commit-item'}));
          unconfirmed=result?.uncertain===true;
          // Preserve returned ACKs even when their durable write fails.
          if(Array.isArray(result?.receipts))for(const receipt of result.receipts)receipts.set(receipt.index,receipt);
          if(result?.submitted===false&&result.uncertain!==true&&result.state==='not-submitted')for(const index of indexes)if(receipts.get(index)?.status!=='submitted')receipts.set(index,{index,assetId:input.mediaList[index].assetId,status:'not-submitted'});
          const acknowledged=album?new Set((result?.receipts||[]).filter(value=>value.status==='submitted'&&indexes.includes(value.index)&&value.assetId===input.mediaList[value.index].assetId).map(value=>value.index)).size:result?.submitted===true&&result.mediaSubmitted===1?1:0;
          phase('durable-ack',event.index);
          for(const index of indexes){const receipt=receipts.get(index);if(receipt?.status!=='uncertain')await timed('durable-ack',event.index,()=>progress(receipt));}
          if(result?.submitted!==true||result.uncertain||result.mediaSubmitted!==indexes.length||acknowledged!==indexes.length)return stopped(result?.code||'native-media-result-unconfirmed');
          batch.length=0;
        }else return stopped('media-transfer-unconfirmed');
        if(result?.ready!==true)return stopped(result?.code||'media-transfer-unconfirmed');
      }
    }finally{
      if(!exhausted)await iterator.return?.();
    }
    if(submitted()!==input.mediaList.length)return stopped('media-result-unconfirmed');
    return{submitted:true,state:'submitted',mediaSubmitted:submitted(),receipts:received()};
  }catch(error){
    if(error?.code==='media-progress-storage-unavailable')return stopped(error.code);
    if(error?.code==='cancelled-before-submit'||!active()){
      try{await clearUncommitted();}catch{return stopped('media-progress-storage-unavailable');}
      return stopped('cancelled-before-submit');
    }
    return stopped('media-transfer-failed');
  }
  finally{try{await invoke({action:'release',operationId:input.attemptId,ownerId:input.ownerId});}catch{/* A lost page keeps the host's uncertain result; never retry native work. */}}
}
module.exports={SEND_TYPES,supportsTaskMedia,runTaskMediaPlatform,executeTaskMedia};
