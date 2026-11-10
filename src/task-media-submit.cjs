'use strict';

const SEND_TYPES=Object.freeze(['image/png','image/jpeg','image/gif','image/webp','video/mp4','video/quicktime','video/webm']);
function supportsTaskMedia(platform,refs){return ['whatsapp','telegram-k'].includes(platform)&&Array.isArray(refs)&&refs.length>0&&refs.length<=50&&refs.every(ref=>ref&&SEND_TYPES.includes(ref.type)&&typeof ref.assetId==='string'&&typeof ref.sha256==='string');}

// This fixed function alone is serialized into the account's main world. It
// receives bounded chunks of already-owned task bytes, never paths or secrets.
// finish may prepare/upload bytes but cannot send a message. commit-item
// hands off synchronously after the host rechecks policy and durable intent.
// Original SDK bundles are never loaded.
async function runTaskMediaPlatform(input) {
  const own=(object,key)=>object&&(typeof object==='object'||typeof object==='function')?Object.getOwnPropertyDescriptor(object,key):undefined;
  const read=(object,key)=>{for(let at=object,n=0;at&&n<8;at=Object.getPrototypeOf(at),n++){const d=own(at,key);if(d)return Object.hasOwn(d,'value')?d.value:typeof d.get==='function'?Reflect.apply(d.get,object,[]):undefined;}};
  const denied=code=>({ready:false,submitted:false,state:'not-submitted',code});
  if(!input||!['allocate','append','finish','commit-item','release','sync-status','retain-cache','clear-cache'].includes(input.action)||!['whatsapp','telegram-k'].includes(input.platform))return denied('invalid-media-operation');
  if(input.platform==='whatsapp'?location.origin!=='https://web.whatsapp.com':location.origin!=='https://web.telegram.org'||!/^\/k(?:\/|$)/.test(location.pathname))return denied('platform-origin-unconfirmed');
  const slot=Symbol.for(input.platform==='whatsapp'?'free.rebuild.message.whatsapp.v2':'free.rebuild.message.telegram.v1'),state=own(window,slot)?.value;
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
  const operation=state?.operations.get(input.operationId);
  if(input.action==='sync-status'){
    const updates=state?.localUpdates;if(!(updates instanceof Map))return{ready:true,submitted:false,updates:[]};
    return{ready:true,submitted:false,updates:[...updates.values()].filter(value=>value.ownerId===input.ownerId&&value.operationId===input.operationId).map(value=>({id:value.id,index:value.index,state:value.state}))};
  }
  if(!operation||operation.ownerId!==input.ownerId||operation.prepared!==true||typeof operation.current!=='function')return denied('prepared-operation-unavailable');
  if(input.action==='release'){
    if(operation.mediaActive)return{ready:false,submitted:false,uncertain:true,code:'native-submit-result-uncertain'};
    operation.transfer=null;state.operations.delete(input.operationId);return{ready:true,released:true,submitted:false};
  }
  const current=(allowCancelled=false)=>operation.current(allowCancelled)&&state.operations.get(input.operationId)===operation;
  if(!current())return denied('login-session-changed');
  if(!Array.isArray(operation.mediaList)||!operation.mediaList.length||operation.mediaList.length>50||!Number.isSafeInteger(input.index)||input.index<0||input.index>=operation.mediaList.length||(operation.mediaCursor??0)!==input.index)return denied('media-order-unconfirmed');
  const ref=operation.mediaList[input.index];
  if(!validMedia(ref))return denied('media-format-unavailable');
  if(input.action==='allocate'){
    if(operation.transfer||operation.mediaActive)return denied('media-transfer-pending');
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
  const transfer=operation.transfer;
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
      }else if(typeof operation.manager!=='function'||!operation.inputPeer)return denied('native-media-contract-unavailable');
      let metadata=transfer.metadata;
      if(input.platform==='telegram-k'&&!metadata){
        if(ref.type.startsWith('image/')){const bitmap=await createImageBitmap(file);try{metadata={width:bitmap.width,height:bitmap.height};}finally{bitmap.close();}}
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
  }
  if(!transfer.file||!current())return denied('media-transfer-unavailable');
  if(input.action==='commit-item'&&!transfer.native)return denied('media-preparation-required');
  const captionIndex=input.platform==='whatsapp'&&operation.kind==='broadcast'?0:operation.mediaList.length-1;
  const caption=input.index===captionIndex?operation.text:'';
  const receipt=(messageId,extra={})=>({ready:true,ownerId:operation.ownerId,submitted:true,state:'submitted',mediaSubmitted:1,receipts:[{index:input.index,assetId:ref.assetId,messageId,status:'submitted',...extra}],...extra});
  const unknown=code=>({ready:false,ownerId:operation.ownerId,submitted:false,uncertain:true,code,mediaSubmitted:0,receipts:[{index:input.index,assetId:ref.assetId,status:'uncertain'}]});
  operation.mediaActive=true;let handedOff=false;
  try{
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
        transfer.native={kind,data,expectedKey,prep,pn,lid};return{ready:true,finished:true,itemPrepared:true,submitted:false};
      }
      const {kind,data,expectedKey,prep}=transfer.native;
      let observed=false;
      // productMsgOptions is merged last by the pinned native implementation.
      // Freeze the captured author/recipient/key; do not generate a new author
      // after upload or rely on a swallowed key callback as a cancellation gate.
      const options={type:kind,caption,filename:ref.name,addEvenWhilePreparing:false,productMsgOptions:data,onMsgKeyCreated:key=>{observed=keyText(key)===expectedKey;}};
      if(!ownerCurrent()||load('WAWebMediaPrepSendToChat')!==send)return denied('native-media-interrupted');
      operation.called=true;transfer.called=true;handedOff=true;
      const result=await Reflect.apply(send,undefined,[{chat:operation.chat,prep,options}]);
      const message=read(result,'msg'),key=read(message,'id');
      if(!ownerCurrent(true)||!observed||read(result,'messageSendResult')!==read(resultKinds,'OK')||keyText(key)!==expectedKey||![pn,lid].includes(serial(read(message,'from')))||serial(read(message,'to'))!==operation.uid)return unknown('native-media-result-unconfirmed');
      operation.mediaCursor=input.index+1;operation.transfer=null;return receipt(expectedKey);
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
      const photo=ref.type.startsWith('image/'),mediaObject=read(uploaded,photo?'photo':'document'),mediaId=read(mediaObject,'id'),hash=read(mediaObject,'access_hash'),reference=read(mediaObject,'file_reference');
      const number=value=>typeof value==='string'&&/^-?\d{1,30}$/.test(value)||Number.isSafeInteger(value);
      if(read(uploaded,'type')!==(photo?'photo':'video')||read(mediaObject,'_')!==(photo?'photo':'document')||!number(mediaId)||!number(hash)||!(reference instanceof Uint8Array)||reference.length>65536)return denied('native-media-upload-unconfirmed');
      if(!await confirmTarget())return denied('native-media-owner-unconfirmed');
      // Pinned tweb isAnonymousSending uses this native group admin flag. Only
      // this proven group identity may replace the logged-in user's author ID.
      const anonymousGroup=Number(operation.uid)<0&&['chat','channel'].includes(read(operation.peer,'_'))&&read(read(operation.peer,'pFlags'),'broadcast')!==true&&read(read(read(operation.peer,'admin_rights'),'pFlags'),'anonymous')===true;
      const randomWords=crypto.getRandomValues(new Uint32Array(2)),randomId=((BigInt(randomWords[0]&0x7fffffff)<<32n)|BigInt(randomWords[1])).toString();
      if(randomId==='0'||!current())return denied('native-media-interrupted');
      const inputMedia={_:photo?'inputMediaPhoto':'inputMediaDocument',id:{_:photo?'inputPhoto':'inputDocument',id:mediaId,access_hash:hash,file_reference:reference},ttl_seconds:0,pFlags:{}};
      transfer.native={photo,mediaId,anonymousGroup,randomId,inputMedia};return{ready:true,finished:true,itemPrepared:true,submitted:false};
    }
    if(!targetCurrent())return denied('login-session-changed');
    const {photo,mediaId,anonymousGroup,randomId,inputMedia}=transfer.native;
    // This RPC's actual outer Promise is the server Updates result. sendFile's
    // nested upload Promise is intentionally not treated as a send receipt.
    operation.called=true;transfer.called=true;handedOff=true;
    const updates=await manager('apiManager','invokeApi',['messages.sendMedia',{peer:operation.inputPeer,media:inputMedia,random_id:randomId,message:caption,entities:[],clear_draft:false,update_stickersets_order:false}]);
    if(!current(true)||!['updates','updatesCombined'].includes(read(updates,'_'))||!Array.isArray(read(updates,'updates')))return unknown('native-media-result-unconfirmed');
    const list=read(updates,'updates'),mapping=list.filter(value=>read(value,'_')==='updateMessageID'&&String(read(value,'random_id'))===randomId),peerId=peer=>{const kind=read(peer,'_');return kind==='peerUser'?String(read(peer,'user_id')):kind==='peerChat'?'-'+read(peer,'chat_id'):kind==='peerChannel'?'-'+read(peer,'channel_id'):'';};
    if(mapping.length!==1||!Number.isSafeInteger(read(mapping[0],'id'))||read(mapping[0],'id')<1)return unknown('native-media-result-unconfirmed');
    const messageId=read(mapping[0],'id'),matches=list.filter(value=>['updateNewMessage','updateNewChannelMessage'].includes(read(value,'_'))&&read(read(value,'message'),'id')===messageId),message=read(matches[0],'message'),returnedMedia=read(message,'media');
    const from=read(message,'from_id'),authorConfirmed=peerId(from)===operation.ownerId||anonymousGroup&&(from===undefined||peerId(from)===operation.uid);
    if(matches.length!==1||read(read(message,'pFlags'),'out')!==true||!authorConfirmed||peerId(read(message,'peer_id'))!==operation.uid||String(read(read(returnedMedia,photo?'photo':'document'),'id'))!==String(mediaId))return unknown('native-media-result-unconfirmed');
    // The server receipt is already known. Local UI synchronization is a
    // separate owned operation: it must not delay/erase that receipt or turn
    // a hung local RPC into a reason to send the media again.
    state.localUpdates??=new Map();
    for(const [key,value]of state.localUpdates)if(state.localUpdates.size>=128&&value.state!=='pending')state.localUpdates.delete(key);
    const localUpdateId=input.operationId+':'+input.index;
    let localUpdateState='blocked';
    if(state.localUpdates.size<128){
      const update={id:localUpdateId,operationId:input.operationId,index:input.index,ownerId:operation.ownerId,state:'pending',promise:null};state.localUpdates.set(localUpdateId,update);
      try{update.promise=Promise.resolve(manager('apiUpdatesManager','processUpdateMessage',[updates]));update.promise.then(()=>{update.state='applied';update.promise=null;},()=>{update.state='failed';update.promise=null;});}
      catch{update.state='failed';}
      localUpdateState=update.state;
    }
    operation.mediaCursor=input.index+1;operation.transfer=null;return receipt(String(messageId),{localUpdateState,localUpdateId});
  }catch{return handedOff?unknown('native-media-result-uncertain'):denied('native-media-preparation-failed');}
  finally{delete operation.cancelNativeUpload;operation.mediaActive=false;}
}

async function executeTaskMedia({input,chunks,invoke,beginSubmit,recordMediaProgress,current=()=>true,onTiming,now=()=>performance.now()}={}) {
  const receipts=[];let entered=false,submitted=0,iterator,exhausted=false,feedback,readVerifyMs=0,transferMs=0,cacheHit=false,bytes=0;
  const stopped=code=>({submitted:false,...(entered?{uncertain:true}:{state:'not-submitted'}),code,mediaSubmitted:submitted,receipts});
  const active=()=>!input.signal?.aborted&&current();
  const report=(phase,index,durationMs,extra={})=>{
    // Diagnostics cannot erase a durable receipt or prevent its persistence.
    try{onTiming?.({phase,index,durationMs:Math.max(0,durationMs),...extra});}catch{}
  };
  const timing=(phase,index,started,extra={})=>report(phase,index,now()-started,extra);
  const timed=async(phase,index,work)=>{const started=now();try{return await work();}finally{timing(phase,index,started);}};
  try{
    if(!supportsTaskMedia(input.platform,input.mediaList))return stopped('media-format-unavailable');
    if(typeof recordMediaProgress!=='function')return stopped('media-progress-storage-unavailable');
    iterator=chunks(input)[Symbol.asyncIterator]();
    try{
      while(true){
        const readStarted=now(),next=await iterator.next(feedback),readMs=now()-readStarted;feedback=undefined;
        if(next.done){exhausted=true;break;}
        const event=next.value;
        if(!active())return stopped('cancelled-before-submit');
        const base={operationId:input.attemptId,ownerId:input.ownerId,index:event.index};let result;
        if(event.kind==='start'){
          readVerifyMs=readMs;transferMs=0;bytes=0;const transferStarted=now();
          result=await invoke({...base,action:'allocate',jobId:input.jobId,...(event.identity===undefined?{}:{identity:event.identity})});
          transferMs+=now()-transferStarted;
          cacheHit=result?.cachedFile===true;feedback={reuse:cacheHit};
        }else if(event.kind==='chunk'){
          readVerifyMs+=readMs;const transferStarted=now();
          bytes+=event.chunk.length;result=await invoke({...base,action:'append',base64:event.chunk.toString('base64')});transferMs+=now()-transferStarted;
        }else if(event.kind==='finish'){
          readVerifyMs+=readMs;report('read-verify',event.index,readVerifyMs,{cacheHit,readSkipped:cacheHit});
          report('media-transfer',event.index,transferMs,{cacheHit,bytes});
          result=await timed('native-prepare',event.index,()=>invoke({...base,action:'finish'}));
          if(result?.ready!==true||result.itemPrepared!==true||!active())return stopped(result?.code||'native-media-preparation-unconfirmed');
          const intentStarted=now();
          if(!entered&&(typeof beginSubmit!=='function'||await beginSubmit()!==true))return stopped('cancelled-before-submit');
          if(!active())return stopped('cancelled-before-submit');
          const durable=await recordMediaProgress({index:event.index,assetId:input.mediaList[event.index].assetId,status:'uncertain'});
          timing('durable-intent',event.index,intentStarted);
          if(durable!==true)return stopped('media-progress-storage-unavailable');
          if(!active())return stopped('cancelled-before-submit');
          entered=true;
          result=await timed('native-submit',event.index,()=>invoke({...base,action:'commit-item'}));
          if(Array.isArray(result?.receipts))receipts.push(...result.receipts);
          if(result?.submitted===true&&result.mediaSubmitted===1)submitted++;
          if(Array.isArray(result?.receipts))for(const receipt of result.receipts)if(await timed('durable-ack',event.index,()=>recordMediaProgress(receipt))!==true)return stopped('media-progress-storage-unavailable');
          if(result?.submitted!==true||result.uncertain||result.mediaSubmitted!==1)return stopped(result?.code||'native-media-result-unconfirmed');
        }else return stopped('media-transfer-unconfirmed');
        if(result?.ready!==true)return stopped(result?.code||'media-transfer-unconfirmed');
      }
    }finally{
      if(!exhausted)await iterator.return?.();
    }
    if(submitted!==input.mediaList.length)return stopped('media-result-unconfirmed');
    return{submitted:true,state:'submitted',mediaSubmitted:submitted,receipts};
  }catch{return stopped('media-transfer-failed');}
  finally{try{await invoke({action:'release',operationId:input.attemptId,ownerId:input.ownerId});}catch{/* A lost page keeps the host's uncertain result; never retry native work. */}}
}
module.exports={SEND_TYPES,supportsTaskMedia,runTaskMediaPlatform,executeTaskMedia};
