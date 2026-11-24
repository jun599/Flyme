'use strict';
// Canonicalize before saving or distributing: different UI spellings of one
// phone identity must never create multiple submissions. This does not resolve
// phone numbers to LIDs or create chats; submit still requires a known model.
function normalizeMessageTargets({platform,targets}={}) {
  if(!['whatsapp','telegram-k','telegram-z'].includes(platform)||!Array.isArray(targets)||targets.length>10000)throw new Error('发送平台或对象列表无效');
  const normalized=[],seen=new Set();
  for(const target of targets){
    const raw=typeof target==='string'?target:target?.uid;
    if(typeof raw!=='string'||raw.length>200||/[\0-\x1f]/.test(raw)||!raw.trim())throw new Error('发送对象无效');
    let uid=raw.trim();
    if(platform==='whatsapp'){
      if(uid.startsWith('menu_'))uid=uid.slice(5);
      if(uid.includes('@')){
        const match=uid.match(/^([\d-]{1,100})@(c\.us|s\.whatsapp\.net|lid|g\.us)$/);
        if(!match||!(match[2]==='g.us'?/^\d+(?:-\d+)?$/:/^\d+$/).test(match[1]))throw new Error('WhatsApp 对象标识无效');
        uid=match[1]+'@'+(match[2]==='s.whatsapp.net'?'c.us':match[2]);
      }else{
        const phone=uid.replace(/\D/g,'');
        if(!/^\d{1,100}$/.test(phone))throw new Error('WhatsApp 电话号码无效');
        uid=phone+'@c.us';
      }
    }
    if(!seen.has(uid)){seen.add(uid);normalized.push(uid);}
  }
  return normalized;
}
// Fixed page-world actions from shipped WA calls and the pinned tweb contract.
// No arbitrary JS, paths, credentials, cross-platform fallback or send retry.
async function runMessagePlatform(input) {
  const blocked=code=>({ready:false,submitted:false,code,...(input?.action==='resolve-targets'?{resolved:false}:input?.action==='targets'?{targetState:'error',targets:[]}: {})});
  const own=(object,key)=>object&&(typeof object==='object'||typeof object==='function')?Object.getOwnPropertyDescriptor(object,key):undefined;
  const read=(object,key)=>{for(let at=object,n=0;at&&n<8;at=Object.getPrototypeOf(at),n++){const d=own(at,key);if(d)return Object.hasOwn(d,'value')?d.value:typeof d.get==='function'?Reflect.apply(d.get,object,[]):undefined;}};
  if(!input||!['binding','targets','resolve-targets','submit','prepare','commit','cancel'].includes(input.action))return blocked('invalid-action');
  if(input.platform==='telegram-k'){
    if(location.origin!=='https://web.telegram.org'||!/^\/k(?:\/|$)/.test(location.pathname))return blocked('platform-origin-unconfirmed');
    // tweb b494470: owner comes from user_auth, the account slot from the
    // actual tab state. A same-owner switch away/back still ends this session.
    const SLOT=Symbol.for('free.rebuild.message.telegram.v1');
    let state=own(window,SLOT)?.value;
    if(input.action==='cancel'){
      const operation=state?.operations.get(input.operationId);
      if(operation){operation.cancelled=true;try{operation.transfer?.cancelDecode?.();operation.cancelNativeUpload?.();}catch{}if(!operation.called)state.operations.delete(input.operationId);}
      return {ready:false,submitted:false,uncertain:operation?.called===true,code:operation?.called?'native-submit-result-uncertain':'cancelled-before-submit'};
    }
    if(input.action==='submit')return blocked('two-phase-submit-required');
    let operation,keepOperation=false;
    try{
      const proxy=own(window,'apiManagerProxy')?.value,root=own(window,'rootScope')?.value,invoke=read(proxy,'invoke'),getTabState=read(proxy,'getTabState');
      if(typeof invoke!=='function'||typeof getTabState!=='function'||typeof read(root,'addEventListener')!=='function'||typeof read(root,'removeEventListener')!=='function')return blocked('native-contract-unavailable');
      if(!state||state.proxy!==proxy||state.root!==root){
        if(state)for(const [name,listener]of state.listeners)Reflect.apply(read(state.root,'removeEventListener'),state.root,[name,listener]);
        state={proxy,root,serial:(state?.serial??0)+1,epoch:0,operations:new Map(),listeners:[]};
        for(const name of ['user_auth','account_switched','logging_out']){const listener=()=>{state.epoch++;};Reflect.apply(read(root,'addEventListener'),root,[name,listener]);state.listeners.push([name,listener]);}
        Object.defineProperty(window,SLOT,{value:state,configurable:true,writable:true});
      }
      // This is idle cleanup. The host owns the deadline/cancellation for a
      // running media decode or upload; a read-only binding probe cannot end it.
      for(const [key,value]of state.operations)if(!value.called&&!value.mediaActive&&Date.now()-(value.preparedAt??value.startedAt)>(value.prepared?15000:120000)){value.cancelled=true;state.operations.delete(key);}
      const epoch=state.epoch,mirrors=read(proxy,'mirrors'),peers=read(mirrors,'peers'),messages=read(mirrors,'messages'),accountNumber=read(Reflect.apply(getTabState,proxy,[]),'accountNumber');
      const id=value=>typeof value==='number'&&Number.isSafeInteger(value)&&value!==0?String(value):typeof value==='string'&&/^-?[1-9]\d{0,15}$/.test(value)&&Number.isSafeInteger(Number(value))?value:'';
      const ownerId=id(read(root,'myId')),self=ownerId&&read(peers,ownerId);
      if(!/^[1-9]\d*$/.test(ownerId)||!Number.isSafeInteger(accountNumber)||accountNumber<1||!peers||typeof peers!=='object'||!messages||typeof messages!=='object'||read(self,'_')!=='user'||id(read(self,'id'))!==ownerId||read(read(self,'pFlags'),'self')!==true||Object.values(peers).filter(peer=>read(read(peer,'pFlags'),'self')===true).length!==1)return blocked('login-owner-unconfirmed');
      if(input.ownerId!==undefined&&input.ownerId!==ownerId)return blocked('login-owner-changed');
      if(input.action==='resolve-targets'&&typeof input.ownerId!=='string')return blocked('login-owner-unconfirmed');
      const sessionId=state.serial+':'+epoch+':'+accountNumber;
      const current=(allowCancelled=false)=>state===own(window,SLOT)?.value&&state.epoch===epoch&&own(window,'apiManagerProxy')?.value===proxy&&own(window,'rootScope')?.value===root&&id(read(root,'myId'))===ownerId&&id(read(read(peers,ownerId),'id'))===ownerId&&read(read(read(peers,ownerId),'pFlags'),'self')===true&&read(proxy,'mirrors')===mirrors&&read(mirrors,'peers')===peers&&read(mirrors,'messages')===messages&&read(Reflect.apply(getTabState,proxy,[]),'accountNumber')===accountNumber&&(!operation?.cancelled||allowCancelled)&&(!operation||state.operations.get(input.operationId)===operation);
      const manager=(name,method,args)=>Reflect.apply(invoke,proxy,['manager',{name,method,args,accountNumber},false]);
      const eligible=(uid,peer)=>{
        const type=read(peer,'_'),flags=read(peer,'pFlags');
        if(!id(uid)||!flags||read(flags,'deleted'))return false;
        if(type==='user'?Number(uid)<=0:!['chat','channel'].includes(type)||Number(uid)>=0||read(flags,'broadcast')||read(peer,'migrated_to'))return false;
        return id(read(peer,'id'))===(Number(uid)<0?String(-Number(uid)):uid);
      };
      if(input.action==='commit'){
        const prepared=state.operations.get(input.operationId);
        if(!prepared)return blocked('prepared-operation-unavailable');
        if(prepared.called)return {ready:false,submitted:false,uncertain:true,code:'native-submit-result-uncertain'};
        operation=prepared;
        if(!operation.prepared||operation.epoch!==epoch||operation.ownerId!==ownerId||operation.accountNumber!==accountNumber||operation.mirrors!==mirrors||operation.peers!==peers||operation.messages!==messages||read(peers,operation.uid)!==operation.peer||!eligible(operation.uid,operation.peer)||Date.now()-operation.preparedAt>15000||!current())return blocked('login-session-changed');
        if(operation.mediaList?.length)return blocked('media-transfer-required');
        operation.called=true;
        try{
          // Nothing asynchronous precedes this invocation in the commit phase.
          await manager('appMessagesManager','sendText',[operation.options]);
          // Cancellation prevents another handoff, but cannot revoke this call.
          // Preserve its result only while the captured login/operation is valid.
          if(!current(true))return {ready:false,ownerId,submitted:false,uncertain:true,code:'native-submit-result-uncertain'};
          return {ready:true,ownerId,submitted:true,state:'submitted'};
        }catch{return {ready:false,ownerId,submitted:false,uncertain:true,code:'native-submit-result-uncertain'};}
      }
      if(['prepare','resolve-targets'].includes(input.action)){
        if(typeof input.operationId!=='string'||!/^[-\w]{8,100}$/.test(input.operationId)||state.operations.has(input.operationId))return blocked('invalid-operation');
        if(input.action==='prepare'&&[...state.operations.values()].filter(value=>!value.resolveOnly).length>=20)return blocked('native-operation-capacity');
        if(input.action==='prepare'&&(typeof input.text!=='string'||input.text.length>20000||!Array.isArray(input.mediaList)||input.mediaList.length>50||input.mediaList.length&&!['broadcast','cron'].includes(input.kind)||!input.mediaList.length&&!input.text.trim()))return blocked('invalid-message');
        operation={cancelled:false,called:false,resolveOnly:input.action==='resolve-targets',startedAt:Date.now()};state.operations.set(input.operationId,operation);
      }
      // Worker identity verifies that the visible self peer belongs to this
      // actual account slot; it is never inferred from a phone or URL query.
      if(id(await manager('rootScope','getMyId',[]))!==ownerId||!current())return blocked(operation?.cancelled?'cancelled-before-submit':'login-session-changed');
      if(input.action==='binding')return {ready:true,ownerId,sessionId};
      const fail=code=>{const error=new Error();error.nativeCode=code;throw error;};
      const fixed=async(name,method,args)=>{if(!current())fail(operation?.cancelled?'cancelled-before-submit':'login-session-changed');const value=await manager(name,method,args);if(!current())fail(operation?.cancelled?'cancelled-before-submit':'login-session-changed');return value;};
      const phones=new Map();
      const resolvePhone=async phone=>{
        if(typeof phone!=='string'||!/^\d{1,100}$/.test(phone))fail('invalid-target-reference');
        if(!phones.has(phone))phones.set(phone,fixed('appUsersManager','resolvePhone',[phone]));
        const user=await phones.get(phone);if(!current())fail('login-session-changed');
        const uid=read(user,'_')==='user'?id(read(user,'id')):'';
        if(!uid||Number(uid)<=0)fail('native-target-binding-unavailable');return uid;
      };
      const validInputPeer=(uid,nativePeer,inputPeer)=>{
        const type=read(inputPeer,'_'),hash=read(inputPeer,'access_hash'),hasHash=typeof hash==='string'&&/^-?\d{1,30}$/.test(hash)||typeof hash==='number'&&Number.isSafeInteger(hash);
        const fromMessage=Number.isSafeInteger(read(inputPeer,'msg_id'))&&read(inputPeer,'msg_id')>0&&['inputPeerUser','inputPeerSelf','inputPeerChat','inputPeerChannel'].includes(read(read(inputPeer,'peer'),'_'));
        const valid=Number(uid)>0?(type==='inputPeerSelf'?uid===ownerId:['inputPeerUser','inputPeerUserFromMessage'].includes(type)&&id(read(inputPeer,'user_id'))===uid&&(type==='inputPeerUserFromMessage'?fromMessage:hasHash)):(type==='inputPeerChat'?id(read(inputPeer,'chat_id'))===String(-Number(uid)):['inputPeerChannel','inputPeerChannelFromMessage'].includes(type)&&id(read(inputPeer,'channel_id'))===String(-Number(uid))&&(type==='inputPeerChannelFromMessage'?fromMessage:hasHash));
        return valid&&!(read(read(nativePeer,'pFlags'),'min')===true&&!['inputPeerUserFromMessage','inputPeerChannelFromMessage'].includes(type));
      };
      const resolveTarget=async(raw,referencePhone)=>{
        if(typeof raw!=='string'||raw.length>200||/[\0-\x1f]/.test(raw))fail('invalid-target');
        if(referencePhone!==undefined&&(typeof referencePhone!=='string'||!/^\d{1,100}$/.test(referencePhone)))fail('invalid-target-reference');
        raw=raw.trim();let uid,restored=false,sourcePhone=referencePhone;
        const restore=async()=>{if(!sourcePhone||Number(uid)<=0)fail('target-not-in-confirmed-collection');if(await resolvePhone(sourcePhone)!==uid)fail('target-reference-changed');restored=true;};
        if(raw.startsWith('menu_')){uid=id(raw.slice(5));if(!uid)fail('invalid-target');if(sourcePhone&&Number(uid)<=0)fail('invalid-target-reference');const peer=read(peers,uid);if(!peer)await restore();else if(!eligible(uid,peer))fail('target-send-forbidden');}
        else{
          if(!/^[+\d\s().-]{1,100}$/.test(raw))fail('invalid-target');
          sourcePhone=raw.replace(/\D/g,'');uid=await resolvePhone(sourcePhone);restored=true;
        }
        // resolvePhone saves its returned User in this account's native cache.
        // New users need no prior chat/history, and no peer is guessed from a phone.
        const loadNative=async()=>{const nativePeer=await fixed('appPeersManager','getPeer',[Number(uid)]);return {nativePeer,inputPeer:eligible(uid,nativePeer)?await fixed('appPeersManager','getInputPeerById',[Number(uid)]):undefined};};
        let nativePeer,inputPeer;
        try{({nativePeer,inputPeer}=await loadNative());}catch(error){if(!sourcePhone||restored||!current())throw error;await restore();({nativePeer,inputPeer}=await loadNative());}
        if(read(read(nativePeer,'pFlags'),'deleted')===true)fail('target-send-forbidden');
        if((!eligible(uid,nativePeer)||!validInputPeer(uid,nativePeer,inputPeer))&&sourcePhone&&!restored){await restore();({nativePeer,inputPeer}=await loadNative());}
        if(!eligible(uid,nativePeer))fail('target-send-forbidden');
        if(!validInputPeer(uid,nativePeer,inputPeer))fail('native-target-binding-unavailable');
        if(await fixed('appMessagesManager','canSendToPeer',[Number(uid),undefined,'send_messages'])!==true)fail('target-send-forbidden');
        if(Number(uid)>0){
          const requirement=await fixed('appUsersManager','getRequirementToContact',[Number(uid),false]),kind=read(requirement,'_');
          if(kind==='requirementToContactPaidMessages')fail('target-requires-payment');
          if(kind==='requirementToContactPremium')fail('target-contact-restricted');
          if(kind!=='requirementToContactEmpty')fail('native-contact-requirement-unconfirmed');
        }else{
          const stars=await fixed('appPeersManager','getStarsAmount',[Number(uid),false]);
          if(typeof stars==='number'&&Number.isFinite(stars)&&stars>0)fail('target-requires-payment');
          if(stars!==undefined&&stars!==0)fail('native-contact-requirement-unconfirmed');
        }
        const peer=read(peers,uid);if(!eligible(uid,peer))fail('native-target-binding-unavailable');
        return {uid,peer,inputPeer,kind:read(peer,'_')==='user'?'contact':'group',referencePhone:sourcePhone,referenceFresh:restored};
      };
      // Four is a local resource cap, not an original Free/Telegram default.
      // Only fixed read-only manager calls are concurrent; sends stay single.
      const limited=async(values,fn)=>{
        const results=new Array(values.length);let next=0;
        await Promise.all(Array.from({length:Math.min(4,values.length)},async()=>{while(next<values.length){if(!current())fail('login-session-changed');const index=next++;results[index]=await fn(values[index]);}}));
        if(!current())fail('login-session-changed');return results;
      };
      if(input.action==='targets'){
        const entries=Object.entries(peers);if(entries.length>10000)return blocked('chat-collection-unavailable');
        const candidates=entries.filter(([uid,peer])=>eligible(uid,peer)&&(read(peer,'_')!=='user'||uid!=='777000'&&!read(read(peer,'pFlags'),'bot')&&own(messages,uid+'_history'))).map(([uid])=>'menu_'+uid);
        const results=await limited(candidates,async raw=>{try{return await resolveTarget(raw);}catch(error){if(!current())throw error;if(['target-send-forbidden','target-requires-payment','target-contact-restricted'].includes(error?.nativeCode))return null;throw error;}});
        return {ready:true,ownerId,sessionId,targetState:'ready',targets:results.filter(Boolean).map(target=>{const title=read(target.peer,'title')||read(target.peer,'first_name')||read(target.peer,'sortName')||read(target.peer,'username')||target.uid;return {uid:'menu_'+target.uid,name:String(title).slice(0,200),kind:target.kind,selectable:true};})};
      }
      if(input.action==='resolve-targets'){
        if(!Array.isArray(input.targets)||!input.targets.length||input.targets.length>10000||input.targets.some(raw=>typeof raw!=='string'||!raw.trim()||raw.length>200||/[\0-\x1f]/.test(raw)))return blocked('invalid-target');
        const references=input.references??{};
        if(!references||typeof references!=='object'||Array.isArray(references)||Object.keys(references).length>10000||Object.entries(references).some(([uid,phone])=>!/^menu_[1-9]\d{0,15}$/.test(uid)||!id(uid.slice(5))||typeof phone!=='string'||!/^\d{1,100}$/.test(phone)))return blocked('invalid-target-reference');
        const results=await limited([...new Set(input.targets.map(raw=>raw.trim()))],raw=>resolveTarget(raw,own(references,raw)?.value)),resolvedReferences={},fresh=new Set();
        for(const target of results){const uid='menu_'+target.uid;if(target.referencePhone&&(!Object.hasOwn(resolvedReferences,uid)||target.referenceFresh&&!fresh.has(uid))){resolvedReferences[uid]=target.referencePhone;if(target.referenceFresh)fresh.add(uid);}}
        return {ready:true,resolved:true,ownerId,sessionId,submitted:false,targets:[...new Set(results.map(target=>'menu_'+target.uid))],references:resolvedReferences};
      }
      const target=await resolveTarget(input.uid,input.referencePhone),uid=target.uid;
      const appConfig=await fixed('apiManager','getAppConfig',[]);
      if(!current()||read(peers,uid)!==target.peer||!eligible(uid,target.peer))return blocked(operation.cancelled?'cancelled-before-submit':'login-session-changed');
      // This native sendText turns configured dice glyphs into media. The text
      // task must not silently change its kind or enter an ephemeral command.
      const dice=read(appConfig,'emojies_send_dice');
      if(!appConfig||dice!==undefined&&!Array.isArray(dice))return blocked('native-contract-unavailable');
      if(!input.mediaList.length&&dice?.includes(input.text.trim()))return blocked('native-text-kind-unconfirmed');
      Object.assign(operation,{prepared:true,preparedAt:Date.now(),epoch,ownerId,accountNumber,mirrors,peers,messages,self,uid,peer:target.peer,inputPeer:target.inputPeer,mediaList:input.mediaList,kind:input.kind,text:input.text,current,manager,options:{peerId:Number(uid),updateStickersetOrder:false,text:input.text,entities:[],webPage:null,webPageOptions:{},clearDraft:false,forceOrdinary:true}});
      keepOperation=true;
      return {ready:true,prepared:true,ownerId,sessionId,operationId:input.operationId,submitted:false,targetUid:'menu_'+uid};
    }catch(error){const code=error?.nativeCode;return blocked(operation?.cancelled?'cancelled-before-submit':['invalid-target','invalid-target-reference','target-reference-changed','target-not-in-confirmed-collection','native-target-binding-unavailable','target-send-forbidden','target-requires-payment','target-contact-restricted','native-contact-requirement-unconfirmed','cancelled-before-submit','login-session-changed'].includes(code)?code:'native-contract-unavailable');}
    finally{if(operation&&!keepOperation&&state?.operations.get(input.operationId)===operation)state.operations.delete(input.operationId);}
  }
  if(input.platform!=='whatsapp'||location.origin!=='https://web.whatsapp.com')return blocked('platform-origin-unconfirmed');
  const owner=()=>{try{let value=Storage.prototype.getItem.call(localStorage,'last-wid-md');try{value=JSON.parse(value);}catch{}const match=typeof value==='string'&&value.match(/^(\d{1,64})(?::\d{1,6})?@(c\.us|s\.whatsapp\.net|lid)$/);return match?match[1]+'@'+(match[2]==='s.whatsapp.net'?'c.us':match[2]):'';}catch{return '';}};
  const ownerId=owner();if(!ownerId)return blocked('login-owner-unconfirmed');
  if(input.ownerId!==undefined&&input.ownerId!==ownerId)return blocked('login-owner-changed');
  const SLOT=Symbol.for('free.rebuild.message.whatsapp.v2');let state=own(window,SLOT)?.value,operation,keepOperation=false;
  if(input.action==='cancel'){
    const pending=state?.operations.get(input.operationId);if(pending){pending.cancelled=true;try{pending.transfer?.cancelDecode?.();pending.cancelNativeUpload?.();}catch{}if(!pending.called)state.operations.delete(input.operationId);}
    return{ready:false,submitted:false,uncertain:pending?.called===true,code:pending?.called?'native-submit-result-uncertain':'cancelled-before-submit'};
  }
  if(input.action==='submit')return blocked('two-phase-submit-required');
  try{
    const loader=own(window,'require')?.value||own(window,'importFn')?.value;if(typeof loader!=='function')return blocked('native-loader-unavailable');
    const collection=read(Reflect.apply(loader,window,['WAWebChatCollection']),'ChatCollection'),models=read(collection,'_models');if(!Array.isArray(models)||models.length>10000)return blocked('chat-collection-unavailable');
    const serial=id=>{const value=read(id,'_serialized'),user=read(id,'user'),server=read(id,'server');return typeof user==='string'&&user.length<=100&&(server==='g.us'?/^\d+(?:-\d+)?$/:/^\d+$/).test(user)&&['c.us','s.whatsapp.net','lid','g.us'].includes(server)&&value===user+'@'+server?user+'@'+(server==='s.whatsapp.net'?'c.us':server):null;};
    const eligible=chat=>{const suspended=read(chat,'isSuspendedOrTerminated');return !!serial(read(chat,'__x_id')??read(chat,'id'))&&read(chat,'canSend')===true&&typeof suspended==='function'&&Reflect.apply(suspended,chat,[])===false&&(read(chat,'__x_groupType')??read(chat,'groupType'))!=='COMMUNITY';};
    let actionModule,send,resultKinds,ok;
    try{actionModule=Reflect.apply(loader,window,['WAWebSendTextMsgChatAction']);send=read(actionModule,'sendTextMsgToChat');resultKinds=read(Reflect.apply(loader,window,['WAWebSendMsgResultAction']),'SendMsgResult');ok=read(resultKinds,'OK');}catch{}
    const ready=typeof send==='function'&&ok!==undefined;
    let socket;try{socket=read(Reflect.apply(loader,window,['WAWebSocketModel']),'Socket');}catch{}
    if(socket&&typeof read(socket,'on')==='function'&&typeof read(socket,'off')==='function'){
      if(!state||state.loader!==loader||state.collection!==collection||state.socket!==socket){
        if(state)for(const [event,listener]of state.listeners)Reflect.apply(read(state.socket,'off'),state.socket,[event,listener]);
        // Same-page native module replacement invalidates prepared work, but
        // cannot settle an already invoked sender. Retain only its drain handles.
        state={loader,collection,socket,serial:(state?.serial??0)+1,epoch:0,operations:new Map(),nativeMediaOperations:state?.nativeMediaOperations??new Map(),listeners:[]};
        for(const event of ['change:state','change:hasSynced']){const listener=()=>{state.epoch++;};Reflect.apply(read(socket,'on'),socket,[event,listener]);state.listeners.push([event,listener]);}
        Object.defineProperty(window,SLOT,{value:state,writable:true,configurable:true});
      }
    }
    const sessionId=state&&state.loader===loader&&state.collection===collection&&state.socket===socket?state.serial+':'+state.epoch:'';
    if(input.action==='binding')return{ready:ready&&!!sessionId,ownerId,sessionId,...(!ready?{code:'native-text-send-unavailable'}:!sessionId?{code:'native-login-generation-unavailable'}:{})};
    if(input.action==='targets'){
      if(!sessionId)return blocked('native-login-generation-unavailable');
      const epoch=state.epoch,synced=read(socket,'state')==='CONNECTED'&&read(socket,'hasSynced')===true;
      const targets=[],seen=new Set();let pending=false,failedCount=0;
      // Listing is read-only: a confirmed group ID remains a group while its
      // metadata or permissions load. Prepare/commit keep the stricter send
      // contract below and never infer a target from a title or list position.
      for(const chat of models){
        let uid,kind,name;
        try{
          uid=serial(read(chat,'__x_id')??read(chat,'id'));if(!uid||seen.has(uid))continue;
          if((read(chat,'__x_groupType')??read(chat,'groupType'))==='COMMUNITY')continue;
          kind=uid.endsWith('@g.us')?'group':'contact';
          for(const key of ['formattedTitle','__x_formattedTitle','name']){const value=read(chat,key);if(typeof value==='string'&&value.trim()){name=value.trim().slice(0,200);break;}}
          if(!name){name=(kind==='group'?'群名未加载':'名称未加载')+' · '+uid;pending=true;}
          const canSend=read(chat,'canSend'),suspended=read(chat,'isSuspendedOrTerminated'),terminated=typeof suspended==='function'?Reflect.apply(suspended,chat,[]):undefined;
          const forbidden=canSend===false||terminated===true,unconfirmed=!forbidden&&(canSend!==true||terminated!==false);
          if(unconfirmed)pending=true;
          const reasonCode=forbidden?'target-send-forbidden':unconfirmed?'target-permission-unconfirmed':!synced?'session-not-synchronized':'';
          targets.push({uid,name,kind,selectable:!reasonCode,...(reasonCode?{reasonCode}:{})});seen.add(uid);
        }catch{
          // One broken model must not erase the other groups. Expose partial
          // failure and keep this identifiable row unavailable until re-read.
          failedCount++;
          if(uid&&!seen.has(uid)){targets.push({uid,name:name||'对象资料读取失败 · '+uid,kind:kind||(uid.endsWith('@g.us')?'group':'contact'),selectable:false,reasonCode:'target-read-failed'});seen.add(uid);}
        }
      }
      if(owner()!==ownerId||state!==own(window,SLOT)?.value||state.epoch!==epoch||(own(window,'require')?.value||own(window,'importFn')?.value)!==loader||read(Reflect.apply(loader,window,['WAWebChatCollection']),'ChatCollection')!==collection)return blocked('login-session-changed');
      const targetState=failedCount?'error':!synced||pending?'loading':'ready';
      const code=failedCount?'target-read-failed':!synced?'session-not-synchronized':pending?'target-details-pending':!ready?'native-text-send-unavailable':'';
      return{ready:ready&&synced,ownerId,sessionId,targetState,code,targets,...(failedCount?{failedCount}:{})};
    }
    // Binding needs only identity/session/callee; commit revalidates its one
    // prepared Chat below. Resolve scans identities, then checks permissions
    // only for the requested ID: an unrelated broken permission getter must
    // not prevent a healthy selected group from being saved or sent.
    const candidates=[];
    if(['prepare','resolve-targets'].includes(input.action))for(const chat of models){
      const uid=serial(read(chat,'__x_id')??read(chat,'id'));if(uid)candidates.push({uid,chat});
    }
    if(!ready)return blocked('native-text-send-unavailable');
    if(!sessionId)return blocked('native-login-generation-unavailable');
    const epoch=state.epoch,current=(allowCancelled=false)=>state===own(window,SLOT)?.value&&state.epoch===epoch&&owner()===ownerId&&(own(window,'require')?.value||own(window,'importFn')?.value)===loader&&read(Reflect.apply(loader,window,['WAWebChatCollection']),'ChatCollection')===collection&&read(Reflect.apply(loader,window,['WAWebSocketModel']),'Socket')===socket&&read(socket,'state')==='CONNECTED'&&read(socket,'hasSynced')===true&&(!operation?.cancelled||allowCancelled);
    if(input.action==='commit'){
      operation=state.operations.get(input.operationId);
      if(!operation)return blocked('prepared-operation-unavailable');
      if(operation.called)return{ready:false,submitted:false,uncertain:true,code:'native-submit-result-uncertain'};
      if(!operation.prepared||operation.ownerId!==ownerId||operation.epoch!==epoch||operation.collection!==collection||Date.now()-operation.preparedAt>15000||!current()||!read(collection,'_models').includes(operation.chat)||!eligible(operation.chat)||serial(read(operation.chat,'__x_id')??read(operation.chat,'id'))!==operation.uid)return blocked('login-session-changed');
      if(operation.mediaList.length)return blocked('media-transfer-required');
      if(actionModule!==operation.actionModule||send!==operation.send||resultKinds!==operation.resultKinds||ok!==operation.ok)return blocked('native-contract-changed');
      operation.called=true;
      try{
        // Native network/server errors can resolve with a non-OK result.
        // The call already happened: retain uncertainty and never resend here.
        const result=await Reflect.apply(send,actionModule,[operation.chat,operation.text,{quotedMsg:null,mentionedJidList:[],groupMentions:[],quotedMsgAdminGroupJid:null,botMsgBodyType:null}]);
        return current(true)&&state.operations.get(input.operationId)===operation&&read(result,'messageSendResult')===ok?{ready:true,ownerId,submitted:true,state:'submitted'}:{ready:false,ownerId,submitted:false,uncertain:true,code:'native-submit-result-uncertain'};
      }
      catch{return{ready:true,ownerId,submitted:false,uncertain:true,code:'native-submit-result-uncertain'};}
    }
    if(!['prepare','resolve-targets'].includes(input.action))return blocked('invalid-action');
    for(const [id,value]of state.operations)if(!value.called&&!value.mediaActive&&Date.now()-value.startedAt>120000)state.operations.delete(id);
    if(typeof input.operationId!=='string'||!/^[-\w]{8,100}$/.test(input.operationId)||state.operations.has(input.operationId)||state.nativeMediaOperations.has(input.operationId))return blocked('invalid-operation');
    if(input.action==='prepare'&&[...state.operations.values()].filter(value=>!value.resolveOnly).length>=20)return blocked('native-operation-capacity');
    if(input.action==='prepare'&&(typeof input.text!=='string'||input.text.length>20000||!Array.isArray(input.mediaList)||input.mediaList.length>50||input.mediaList.length&&!['broadcast','cron'].includes(input.kind)||!input.mediaList.length&&!input.text.trim()))return blocked('invalid-message');
    operation={cancelled:false,called:false,resolveOnly:input.action==='resolve-targets',startedAt:Date.now()};state.operations.set(input.operationId,operation);
    const fail=code=>{const error=new Error();error.nativeCode=code;throw error;};
    const normalize=raw=>{if(typeof raw!=='string'||raw.length>200||/[\0-\x1f]/.test(raw))fail('invalid-target');let uid=raw.trim();if(uid.startsWith('menu_'))uid=uid.slice(5);if(!uid.includes('@')){if(!/^[+\d\s().-]{1,100}$/.test(uid))fail('invalid-target');uid=uid.replace(/\D/g,'')+'@c.us';}else uid=uid.replace(/@s\.whatsapp\.net$/,'@c.us');if(!/^\d{1,100}@(c\.us|lid)$/.test(uid)&&!/^\d{1,100}(?:-\d{1,100})?@g\.us$/.test(uid))fail('invalid-target');return uid;};
    const resolve=async(raw,referencePhone,canonicalize=false)=>{
      const requestedUid=normalize(raw);let uid=requestedUid;
      if(referencePhone!==undefined&&(typeof referencePhone!=='string'||!/^\d{1,100}$/.test(referencePhone)||uid.endsWith('@g.us')))fail('invalid-target-reference');
      const phone=uid.endsWith('@c.us')?uid.slice(0,-5):referencePhone;
      // Keep the first eligible native Chat for duplicate canonical IDs, as
      // before. Errors on an actual matching candidate still fail closed.
      let target=candidates.find(value=>value.uid===uid&&eligible(value.chat));
      if(!target||canonicalize&&uid.endsWith('@c.us')){
        if(!phone)fail('target-not-in-confirmed-collection');
        // Native PN->LID resolution, rather than guessing or making a Chat.
        const factory=Reflect.apply(loader,window,['WAWebWidFactory']),findModule=Reflect.apply(loader,window,['WAWebFindChatAction']),create=read(factory,'createWid'),find=read(findModule,'findOrCreateLatestChat');
        if(typeof create!=='function'||typeof find!=='function')fail('native-target-resolver-unavailable');
        const nativeId=Reflect.apply(create,factory,[phone+'@c.us']);if(serial(nativeId)!==phone+'@c.us'||!current())fail('native-target-binding-unavailable');
        const resolved=await Reflect.apply(find,findModule,[nativeId,'createChat']);
        if(!current())fail('login-session-changed');
        const chat=read(resolved,'chat'),resolvedId=serial(read(chat,'__x_id')??read(chat,'id'));
        if(!chat||!read(collection,'_models').includes(chat)||!eligible(chat)||!/^\d{1,100}@(c\.us|lid)$/.test(resolvedId))fail('native-target-binding-unavailable');
        if(requestedUid.endsWith('@lid')&&resolvedId!==requestedUid)fail('target-reference-changed');
        target={uid:resolvedId,chat};
      }
      if(!current())fail('login-session-changed');
      return{...target,requestedUid,referencePhone:phone};
    };
    if(input.action==='resolve-targets'){
      if(typeof input.ownerId!=='string'||!Array.isArray(input.targets)||!input.targets.length||input.targets.length>10000)return blocked('invalid-target');
      const references=input.references??{};if(!references||typeof references!=='object'||Array.isArray(references)||Object.getOwnPropertySymbols(references).length||Object.keys(references).length>10000)return blocked('invalid-target-reference');
      for(const [key,descriptor]of Object.entries(Object.getOwnPropertyDescriptors(references)))if(!/^\d{1,100}@(c\.us|lid)$/.test(key)||!Object.hasOwn(descriptor,'value')||typeof descriptor.value!=='string'||!/^\d{1,100}$/.test(descriptor.value))return blocked('invalid-target-reference');
      const targets=[],mapped={},seen=new Set();
      // Resolution can create a local Chat: keep this path sequential and
      // cancel-aware. No native message or typing/read action is invoked.
      for(const raw of input.targets){const uid=normalize(raw),target=await resolve(raw,own(references,uid)?.value,true);if(!seen.has(target.uid)){seen.add(target.uid);targets.push(target.uid);}if(target.referencePhone&&!Object.hasOwn(mapped,target.uid))mapped[target.uid]=target.referencePhone;}
      return{ready:true,resolved:true,ownerId,sessionId,submitted:false,targets,references:mapped};
    }
    const target=await resolve(input.uid,input.referencePhone),uid=target.requestedUid;
    if(!current())return blocked('login-session-changed');
    Object.assign(operation,{prepared:true,preparedAt:Date.now(),ownerId,epoch,collection,chat:target.chat,uid:target.uid,requestedUid:uid,text:input.text,mediaList:input.mediaList,kind:input.kind,actionModule,send,resultKinds,ok,current});
    keepOperation=true;return{ready:true,ownerId,sessionId,operationId:input.operationId,prepared:true,submitted:false,targetUid:target.uid};
  }catch(error){return blocked(typeof error?.nativeCode==='string'&&/^[a-z0-9-]{1,80}$/.test(error.nativeCode)?error.nativeCode:'native-contract-unavailable');}
  finally{if(operation&&!keepOperation&&state?.operations.get(input.operationId)===operation)state.operations.delete(input.operationId);}
}
module.exports={normalizeMessageTargets,runMessagePlatform};
