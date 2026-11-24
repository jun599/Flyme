'use strict';

// Serialized alone into the official /a/ main world. The discovered native
// API owns local message creation, uploads and API updates; no UI composer or
// currently selected chat participates. Evidence: docs/telegram-a-native-contract-20261115.md.
async function runTelegramAMessage(input) {
  const denied=code=>({ready:false,submitted:false,state:'not-submitted',code,...(input?.action==='targets'?{targetState:'error',targets:[]}:input?.action==='resolve-targets'?{resolved:false}:{})});
  const uncertain=()=>({ready:false,submitted:false,uncertain:true,code:'native-submit-result-uncertain'});
  const id=value=>typeof value==='string'&&/^-?[1-9]\d{0,19}$/.test(value)?value:'';
  if(!input||input.platform!=='telegram-z'||!['binding','targets','resolve-targets','prepare','commit','cancel','drain'].includes(input.action))return denied('invalid-action');
  if(location.origin!=='https://web.telegram.org'||!/^\/a(?:\/|$)/.test(location.pathname))return denied('platform-origin-unconfirmed');
  const SLOT=Symbol.for('flyme.telegram.a.jobs.v1'),READER=Symbol.for('flyme.telegram.native.v1');
  let operation,state,keep=false;
  try{
    // Drain/cancel address the captured operation even after logout. Cleanup
    // cannot authorize a fresh send in a different native login generation.
    state=window[SLOT];
    if(['cancel','drain'].includes(input.action)){
      operation=state?.operations.get(input.operationId);
      if(!operation)return {ready:true,submitted:false,...(input.action==='drain'?{drained:true}:{cancelled:true})};
      if(input.action==='cancel'){
        operation.cancelled=true;
        if(!operation.called&&!operation.mediaActive){operation.releaseMedia();state.operations.delete(input.operationId);}
        return {ready:true,submitted:false,cancelled:true};
      }
      if(input.ownerId!==operation.ownerId)return denied('login-owner-changed');
      operation.releasing=true;
      await Promise.allSettled([...operation.nativePending]);
      operation.releaseMedia();state.operations.delete(input.operationId);
      return {ready:true,submitted:false,drained:true,...(operation.nativeFailed?{code:'native-submit-failed-after-acceptance',failedCount:operation.nativeFailed}:{})};
    }
    const reader=window[READER],api=await reader?.load();
    if(!api?.capabilities?.jobs)return denied('native-jobs-unavailable');
    const accountSlot=()=>{const value=Number(new URL(location.href).searchParams.get('account'));return Number.isInteger(value)&&value>1?String(value):'1';};
    const owner=global=>{const uid=id(global?.currentUserId),self=global?.users?.byId?.[uid];return uid&&!uid.startsWith('-')&&self?.id===uid&&self.isSelf===true&&global.auth?.state==='authorizationStateReady'&&!global.auth.isLoggingOut&&global.isInited===true?uid:'';};
    if(!state||state.api!==api||state.reader!==reader){
      const operations=state?.operations??new Map(),media=state?.media??new Set();
      if(state){state.disposed=true;state.api.unsubscribe(state.observe);for(const listener of state.listeners)listener();for(const [key,value]of operations)if(!value.called&&!value.mediaActive){value.cancelled=true;value.releaseMedia();operations.delete(key);}}
      // Only live native operations survive module replacement, for cleanup;
      // their captured current() stays false in the new module generation.
      state={api,reader,serial:(state?.serial??0)+1,epoch:0,operations,listeners:new Set(),media,disposed:false};
      const captured=state;
      state.observe=()=>{
        if(captured.disposed)return;
        const global=api.getGlobal(),nextOwner=owner(global),slot=accountSlot();
        if(nextOwner!==captured.owner||slot!==captured.accountSlot){captured.epoch++;captured.owner=nextOwner;captured.accountSlot=slot;}
        for(const item of captured.media){
          if(!item.handed||!item.settled)continue;
          const message=global.messages?.byChatId?.[item.chatId]?.byId?.[item.messageId];
          const content=message?.content;
          if(!message||![content?.photo?.blobUrl,content?.video?.blobUrl,content?.document?.blobUrl,content?.document?.previewBlobUrl].includes(item.url)){
            URL.revokeObjectURL(item.url);captured.media.delete(item);
          }
        }
        for(const listener of captured.listeners)listener();
      };
      api.subscribe(state.observe);
      api.addActionHandler('apiUpdate',(_global,_actions,update)=>{
        if(captured.disposed)return;
        // Observe authentication events themselves, including an ABA logout /
        // login in one native render batch. Incoming messages do not bump it.
        if(update?.['@type']==='updateAuthorizationState'&&update.authorizationState!=='authorizationStateReady')captured.epoch++;
        if(update?.['@type']==='updateCurrentUser'&&id(update.currentUser?.id)!==captured.owner)captured.epoch++;
        if(['updateMessageSendSucceeded','updateMessageSendFailed'].includes(update?.['@type']))for(const op of captured.operations.values()){
          const receipt=op.uid===update.chatId&&op.localIds?.get(update.localId);if(!receipt)continue;
          if(update['@type']==='updateMessageSendSucceeded')receipt.serverId=update.message?.id;
          else if(!receipt.failed){receipt.failed=true;op.nativeFailed=(op.nativeFailed||0)+1;}
        }
        if(update?.['@type']==='updateMessageSendSucceeded')for(const item of captured.media)if(item.chatId===update.chatId&&item.messageId===update.localId)item.messageId=update.message?.id;
        queueMicrotask(captured.observe);
      });
      window.addEventListener('pagehide',()=>{captured.disposed=true;captured.epoch++;api.unsubscribe(captured.observe);for(const listener of captured.listeners)listener();for(const item of captured.media)URL.revokeObjectURL(item.url);captured.media.clear();},{once:true});
      Object.defineProperty(window,SLOT,{value:state,writable:true,configurable:true});state.observe();
    }
    state.observe();
    const ownerId=owner(api.getGlobal()),epoch=state.epoch,slot=accountSlot();
    if(!ownerId)return denied('login-owner-unconfirmed');
    if(input.ownerId!==undefined&&input.ownerId!==ownerId)return denied('login-owner-changed');
    const sessionId=state.serial+':'+epoch+':'+slot;
    const current=(allowCancelled=false)=>window[SLOT]===state&&!state.disposed&&window[READER]===reader&&state.epoch===epoch&&accountSlot()===slot&&owner(api.getGlobal())===ownerId&&(!operation||state.operations.get(input.operationId)===operation&&(!operation.cancelled||allowCancelled));
    const fail=code=>{throw Object.assign(new Error(code),{nativeCode:code});};
    const waitFor=async(predicate,timeout=5000)=>{
      const immediate=predicate();if(immediate)return immediate;
      return new Promise(resolve=>{
        const check=()=>{const value=predicate();if(value||!current(true)){clearTimeout(timer);state.listeners.delete(check);resolve(value);}};
        const timer=setTimeout(()=>{state.listeners.delete(check);resolve(predicate());},timeout);
        state.listeners.add(check);check();
      });
    };
    const fixed=async(method,...args)=>{if(!current())fail('login-session-changed');const result=await api.callApi(method,...args);if(!current())fail(operation?.cancelled?'cancelled-before-submit':'login-session-changed');return result;};
    const signature=chat=>JSON.stringify([chat.id,chat.type,chat.accessHash??null]);
    const asDocument=type=>['image/gif','image/webp','video/webm'].includes(type);
    const hasDraft=uid=>{const draft=api.getGlobal().messages?.byChatId?.[uid]?.threadsById?.[-1]?.localState?.draft;return !!(draft?.text?.text||draft?.richMessage||draft?.replyInfo||draft?.suggestedPostInfo||draft?.effectId);};
    const permission=(chat,mediaList=[],text='')=>{
      if(!chat||!id(chat.id)||!['chatTypePrivate','chatTypeBasicGroup','chatTypeSuperGroup'].includes(chat.type)||chat.isMin||chat.isRestricted||chat.isForbidden||chat.isNotJoined||chat.migratedTo||chat.isForum||chat.isMonoforum||chat.isBotForum)return false;
      if(chat.type!=='chatTypePrivate'&&!chat.id.startsWith('-')||chat.type==='chatTypePrivate'&&chat.id.startsWith('-'))return false;
      if(chat.type!=='chatTypeBasicGroup'&&chat.id!==ownerId&&(typeof chat.accessHash!=='string'||! /^-?\d{1,30}$/.test(chat.accessHash)))return false;
      if(chat.paidMessagesStars>0)return false;
      const global=api.getGlobal(),user=global.users?.byId?.[chat.id],userFull=global.users?.fullInfoById?.[chat.id];
      if(user?.paidMessagesStars>0||userFull?.paidMessagesStars>0||userFull?.isContactRequirePremium&&!global.users.byId[ownerId].isPremium||user?.type==='userTypeDeleted')return false;
      if(chat.isOwner||chat.adminRights)return true;
      const full=global.chats?.fullInfoById?.[chat.id],unrestricted=full?.boostsToUnrestrict&&(full.boostsApplied||0)>=full.boostsToUnrestrict;
      const banned=key=>chat.currentUserBannedRights?.[key]||chat.defaultBannedRights?.[key]&&!unrestricted;
      return !banned('sendMessages')&&(!text||!banned('sendPlain'))&&(!mediaList.length||!banned('sendMedia')&&mediaList.every(ref=>asDocument(ref.type)?!banned('sendDocs'):!banned(ref.type.startsWith('video/')?'sendVideos':'sendPhotos')));
    };
    const targetCurrent=()=>{const chat=api.getGlobal().chats?.byId?.[operation.uid];return current()&&signature(chat||{})===operation.signature&&permission(chat,operation.mediaList,operation.text);};
    for(const [key,value]of state.operations)if(!value.called&&!value.mediaActive&&Date.now()-(value.preparedAt??value.startedAt)>(value.prepared?15000:120000)){value.cancelled=true;value.releaseMedia?.();state.operations.delete(key);}
    if(input.action==='binding')return {ready:true,ownerId,sessionId};
    if(input.action==='commit'){
      operation=state.operations.get(input.operationId);
      if(!operation?.prepared)return denied('prepared-operation-unavailable');
      if(operation.called)return uncertain();
      keep=true;
      if(operation.sessionId!==sessionId||Date.now()-operation.preparedAt>15000||!operation.current())return denied('login-session-changed');
      if(operation.mediaList.length)return denied('media-transfer-required');
      return await operation.sendLocal(operation.text);
    }
    if(['prepare','resolve-targets'].includes(input.action)){
      if(typeof input.operationId!=='string'||!/^[-\w]{8,100}$/.test(input.operationId)||state.operations.has(input.operationId))return denied('invalid-operation');
      if(input.action==='prepare'&&[...state.operations.values()].filter(value=>!value.resolveOnly).length>=20)return denied('native-operation-capacity');
      operation={ownerId,resolveOnly:input.action==='resolve-targets',startedAt:Date.now(),called:false,cancelled:false,nativePending:new Set(),localIds:new Map(),media:new Set(),releaseMedia(){for(const item of this.media)if(!item.handed){URL.revokeObjectURL(item.url);state.media.delete(item);}this.media.clear();}};
      state.operations.set(input.operationId,operation);
    }
    const resolveTarget=async(raw,referencePhone)=>{
      if(typeof raw!=='string'||raw.length>200||/[\0-\x1f]/.test(raw))fail('invalid-target');
      raw=raw.trim();let uid=raw.startsWith('menu_')?id(raw.slice(5)):'';
      if(raw.startsWith('menu_')&&!uid)fail('invalid-target');
      let phone=referencePhone;
      if(!raw.startsWith('menu_')){if(!/^[+\d\s().-]{1,100}$/.test(raw))fail('invalid-target');phone=raw.replace(/\D/g,'');}
      if(phone!==undefined){
        if(typeof phone!=='string'||!/^\d{1,100}$/.test(phone)||uid.startsWith('-'))fail('invalid-target-reference');
        const result=await fixed('getChatByPhoneNumber',phone),resolved=id(result?.chat?.id);
        if(!resolved||resolved.startsWith('-')||result.chat.type!=='chatTypePrivate'||result.user?.id!==resolved)fail('native-target-binding-unavailable');
        if(uid&&uid!==resolved)fail('target-reference-changed');uid=resolved;
        await fixed('fetchChat',{type:'user',user:result.user});
        if(!await waitFor(()=>api.getGlobal().chats?.byId?.[uid]))fail('native-target-binding-unavailable');
      }
      const chat=api.getGlobal().chats?.byId?.[uid];
      if(!chat||chat.id!==uid)fail('target-not-in-confirmed-collection');
      if(chat.type==='chatTypeChannel'||chat.isForum||chat.isMonoforum||chat.isBotForum)fail('target-type-unavailable');
      if(!permission(chat,input.mediaList,input.text))fail('target-send-forbidden');
      return {uid,chat,phone};
    };
    if(input.action==='targets'){
      const actions=api.getActions();if(typeof actions?.loadAllChats!=='function')return denied('chat-collection-unavailable');
      for(const listType of ['active','archived']){
        if(api.getGlobal().chats?.isFullyLoaded?.[listType]!==true)await actions.loadAllChats({listType});
        if(!current())return denied('login-session-changed');
        if(api.getGlobal().chats?.isFullyLoaded?.[listType]!==true)return denied('chat-collection-incomplete');
      }
      const chats=api.getGlobal().chats,ids=[...new Set([...(chats.listIds?.active||[]),...(chats.listIds?.archived||[])])];
      if(ids.length>10000)return denied('chat-collection-unavailable');
      const knownTypes=['chatTypePrivate','chatTypeBasicGroup','chatTypeSuperGroup','chatTypeChannel'];
      if(ids.some(uid=>!id(uid)||chats.byId?.[uid]?.id!==uid||!knownTypes.includes(chats.byId[uid].type)))return denied('chat-collection-incomplete');
      const targets=ids.map(uid=>chats.byId[uid]).filter(chat=>chat.type!=='chatTypeChannel').map(chat=>{
        const selectable=permission(chat),reasonCode=chat.isForum||chat.isMonoforum||chat.isBotForum?'target-type-unavailable':'target-send-forbidden';
        return {uid:'menu_'+chat.id,name:String(chat.title||chat.id).slice(0,200),kind:chat.type==='chatTypePrivate'?'contact':'group',selectable,...(!selectable?{reasonCode}:{})};
      });
      return {ready:true,ownerId,sessionId,targetState:'ready',targets};
    }
    if(input.action==='resolve-targets'){
      if(typeof input.ownerId!=='string'||!Array.isArray(input.targets)||!input.targets.length||input.targets.length>10000)return denied('invalid-target');
      const references=input.references??{};
      if(!references||typeof references!=='object'||Array.isArray(references)||Object.entries(references).some(([uid,phone])=>!/^menu_[1-9]\d{0,19}$/.test(uid)||typeof phone!=='string'||!/^\d{1,100}$/.test(phone)))return denied('invalid-target-reference');
      const targets=[],resolvedReferences={};
      for(const raw of [...new Set(input.targets)]){const target=await resolveTarget(raw,references[raw]);targets.push('menu_'+target.uid);if(target.phone)resolvedReferences['menu_'+target.uid]=target.phone;}
      return {ready:true,resolved:true,submitted:false,ownerId,sessionId,targets:[...new Set(targets)],references:resolvedReferences};
    }
    if(typeof input.text!=='string'||input.text.length>20000||!Array.isArray(input.mediaList)||input.mediaList.length>50||input.mediaList.length&&!['broadcast','cron'].includes(input.kind)||!input.mediaList.length&&!input.text.trim())return denied('invalid-message');
    const global=api.getGlobal(),premium=global.users.byId[ownerId].isPremium===true?1:0,limitType=input.mediaList.length?'captionLength':'messageLength';
    const limit=global.appConfig?.limits?.[limitType]?.[premium]??(input.mediaList.length?[1024,4096]:[4096,8192])[premium];
    if(!Number.isSafeInteger(limit)||limit<1)return denied('native-message-limit-unavailable');
    if(input.text.length>limit)return denied(input.mediaList.length?'native-caption-too-long':'native-text-too-long');
    const target=await resolveTarget(input.uid,input.referencePhone);
    if(hasDraft(target.uid))return denied('target-draft-present');
    Object.assign(operation,{prepared:true,preparedAt:Date.now(),sessionId,uid:target.uid,targetUid:'menu_'+target.uid,signature:signature(target.chat),text:input.text,mediaList:input.mediaList,kind:input.kind});
    operation.current=(allowCancelled=false)=>current(allowCancelled)&&signature(api.getGlobal().chats?.byId?.[operation.uid]||{})===operation.signature&&permission(api.getGlobal().chats?.byId?.[operation.uid],operation.mediaList,operation.text);
    operation.sendLocal=async(text,attachment,index)=>{
      if(!targetCurrent())return denied(operation.cancelled?'cancelled-before-submit':'login-session-changed');
      if(hasDraft(operation.uid))return denied('target-draft-present');
      const chat=api.getGlobal().chats.byId[operation.uid],params={chat,text,entities:[],noWebPage:true,...(attachment?{attachment}:{})};
      operation.called=true;
      let local;
      try{
        const mediaItem=attachment&&[...operation.media].find(value=>value.attachment===attachment);
        if(attachment&&!mediaItem)return uncertain();
        // The native local-message step can publish the preview before its
        // Promise returns; cancellation must not revoke a published URL.
        if(mediaItem){mediaItem.handed=true;mediaItem.chatId=operation.uid;}
        local=await api.callApi('sendMessageLocal',params);
        const receipt={localId:local?.id};operation.localIds.set(local?.id,receipt);
        if(mediaItem)mediaItem.messageId=local?.id;
        // Creating a local message is already an irreversible native step.
        if(!operation.current()||!local||!Number.isFinite(local.id)||local.id<=0||local.chatId!==operation.uid||local.isOutgoing!==(chat.type!=='chatTypeChannel')||(chat.type!=='chatTypePrivate'&&local.senderId!==ownerId))return uncertain();
        if(hasDraft(operation.uid))return {...uncertain(),code:'target-draft-present'};
        const native=Promise.resolve(api.callApi('sendMessage',{...params,localMessage:local},()=>{}));
        const settled=()=>{for(const item of operation.media)if(item.attachment===attachment)item.settled=true;window[SLOT]?.observe();};
        const pending=native.then(settled,()=>{if(!receipt.failed){receipt.failed=true;operation.nativeFailed=(operation.nativeFailed||0)+1;}settled();});
        operation.nativePending.add(pending);pending.then(()=>operation.nativePending.delete(pending));
        const accepted=()=>{
          if(!operation.current(true))return null;
          const records=api.getGlobal().messages?.byChatId?.[operation.uid]?.byId;
          const message=records?.[local.id]||records?.[receipt.serverId];
          if(!message||message.chatId!==operation.uid||message.isOutgoing!==local.isOutgoing||message.senderId!==local.senderId||(message.content?.text?.text||'')!==text)return null;
          if(attachment){
            const content=message.content;
            const correctMedia=attachment.shouldSendAsFile?content?.document?.fileName===attachment.filename&&content.document.size===attachment.size:[content?.photo?.blobUrl,content?.video?.blobUrl].includes(attachment.blobUrl);
            if(!correctMedia&&message.id===local.id)return null;
          }
          return message;
        };
        const message=await waitFor(accepted);if(!message)return uncertain();
        const result={ready:true,submitted:true,state:'submitted',ownerId,targetUid:operation.targetUid,messageId:String(local.id),acceptance:'native-local'};
        if(attachment)Object.assign(result,{mediaSubmitted:1,receipts:[{index,assetId:operation.mediaList[index].assetId,status:'submitted',messageId:String(local.id),acceptance:'native-local'}]});
        return result;
      }catch{return uncertain();}
    };
    operation.prepareMedia=({file,ref,index,metadata})=>{
      if(!targetCurrent()||operation.mediaList[index]!==ref)fail('login-session-changed');
      const url=URL.createObjectURL(file),attachment={blob:file,blobUrl:url,filename:ref.name,mimeType:ref.type,size:ref.size,uniqueId:input.operationId+'-'+index,quick:{...metadata}};
      // Native A's inline types are PNG/JPEG and MP4/QuickTime. Keep original
      // GIF/WebP/WebM bytes as documents, without inventing a conversion API.
      if(asDocument(ref.type))attachment.shouldSendAsFile=true;
      const item={url,attachment,handed:false,settled:false};operation.media.add(item);state.media.add(item);return attachment;
    };
    operation.commitMedia=({prepared,index,caption})=>operation.sendLocal(caption,prepared,index);
    keep=true;return {ready:true,submitted:false,prepared:true,ownerId,sessionId,operationId:input.operationId,targetUid:operation.targetUid};
  }catch(error){return operation?.called?uncertain():denied(error?.nativeCode||'native-contract-unavailable');}
  finally{if(operation&&!keep&&!operation.called&&state?.operations.get(input.operationId)===operation){operation.releaseMedia?.();state.operations.delete(input.operationId);}}
}

module.exports={runTelegramAMessage};
