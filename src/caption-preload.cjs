'use strict';

// Independently authored gates around fixed native methods. No Node/IPC
// capability or credential is exposed to the website. Only the small pending
// caption is returned to the isolated preload after a trusted send gesture.
function reconcileManualCaptionsInMainWorld(command) {
  const SLOT=Symbol.for('free.rebuild.caption.v1'),ORIGINAL=Symbol.for('free.rebuild.caption.original.v1');
  const own=(value,key)=>value&&(typeof value==='object'||typeof value==='function')?Object.getOwnPropertyDescriptor(value,key)?.value:undefined;
  const field=(value,key)=>{const receiver=value;for(let depth=0;value&&depth<8;depth++,value=Object.getPrototypeOf(value)){const d=Object.getOwnPropertyDescriptor(value,key);if(d)return Object.hasOwn(d,'value')?d.value:typeof d.get==='function'?Reflect.apply(d.get,receiver,[]):undefined;}};
  const wid=value=>typeof value==='string'?value:field(value,'_serialized')||field(value,'$1')||'';
  const method=(object,key)=>{for(let depth=0;object&&depth<8;depth++,object=Object.getPrototypeOf(object)){const descriptor=Object.getOwnPropertyDescriptor(object,key);if(descriptor)return{owner:object,descriptor};}};
  const hookCurrent=hook=>{if(!hook||own(hook.object,hook.key)!==hook.wrapper)return false;if(hook.source.owner===hook.object)return true;const source=method(Object.getPrototypeOf(hook.object),hook.key);return source?.owner===hook.source.owner&&source.descriptor.value===hook.original;};
  let state=own(window,SLOT);
  const signalCancel=id=>{try{window.postMessage({type:'free-rebuild-caption-cancelled-v1',requestId:id},location.origin);}catch{}};
  const restoreHook=hook=>{if(own(hook.object,hook.key)!==hook.wrapper)return;if(hook.descriptor)Object.defineProperty(hook.object,hook.key,hook.descriptor);else delete hook.object[hook.key];};
  const rejectPending=reason=>{if(state)for(const request of [...state.pending.values()])if(request.phase!=='submitting'){clearTimeout(request.timer);state.pending.delete(request.id);request.reject(new Error(reason));signalCancel(request.id);}};
  const releaseHooks=()=>{if(state?.wa?.pendingHandoffs)return;for(const hook of state.hooks)restoreHook(hook);state.hooks=[];for(const [socket,event,listener]of state.socketBindings||[])try{Reflect.apply(field(socket,'off'),socket,[event,listener]);}catch{}state.socketBindings=[];state.socket=null;};
  const disable=()=>{if(!state)return;state.enabled=false;state.wa?.active?.cancel('附件页面或配置已变化');if(state.previewGuard){for(const event of ['click','keydown'])window.removeEventListener(event,state.previewGuard,true);state.previewGuard=null;}rejectPending('附件页面或配置已变化，未继续发送');releaseHooks();for(const [event,listener]of state.listeners)try{state.root.removeEventListener(event,listener);}catch{}state.listeners=[];};
  if(command?.action==='dispose'){if(state?.wa){for(const tx of state.wa.batches)clearTimeout(tx.observationTimer);state.wa.batches.clear();state.wa.approvals=new WeakMap();state.wa.pendingHandoffs=0;state.wa.disposed=true;}disable();return {state:'disposed'};}
  if(!command||command.action==='disable'){disable();return {state:'paused'};}
  if(command.action==='configure'){
    if(!['whatsapp','whatsapp-pure','telegram-k'].includes(command.platform)||typeof command.pageToken!=='string'||!/^[-\w]{8,100}$/.test(command.pageToken)||!Number.isSafeInteger(command.configRevision)||command.configRevision<1){disable();return {state:'unavailable'};}
    if(!state||state.pageToken!==command.pageToken||state.platform!==command.platform){disable();state={platform:command.platform,pageToken:command.pageToken,configRevision:0,enabled:false,pending:new Map(),hooks:[],listeners:[],socketBindings:[],gestureUntil:0,epoch:0};Object.defineProperty(window,SLOT,{value:state,configurable:true,writable:true});}
    if(state.configRevision!==command.configRevision){state.wa?.active?.cancel('附件翻译配置已变化');rejectPending('附件翻译配置已变化');state.gestureUntil=0;state.configRevision=command.configRevision;}
    state.enabled=command.enabled===true;state.outgoing=command.outgoing===true;state.prohibitChinese=command.prohibitChinese===true;state.accountProhibitChinese=command.accountProhibitChinese;state.conversationKey=typeof command.conversationKey==='string'?command.conversationKey:'';
    if(!state.enabled){disable();return {state:'paused'};}
  }
  if(!state?.enabled||command.pageToken!==state.pageToken||command.configRevision!==state.configRevision)return {state:'unavailable'};
  if(command.action==='invalidate'){
    const reason=command.adapterFailure===true?'附言接入执行异常，未继续发送；请重新打开预览后重试':'附件或附言已变化，请重新点击发送';
    if(state.wa?.active){if(command.onlyIfChanged===true&&state.wa.active.previewCurrent())return {state:'idle'};state.wa.active.cancel(reason,command.adapterFailure===true);}
    if(command.onlyIfChanged===true&&[...state.pending.values()].every(request=>request.phase==='submitting'||request.current()))return {state:'idle'};
    state.epoch++;state.gestureUntil=0;rejectPending(reason);return {state:'cancelled'};
  }
  if(command.action==='arm'){
    if(state.platform!=='telegram-k')return {state:'unavailable'};
    state.gestureUntil=Date.now()+5000;return {state:state.hooks.length?'ready':'unavailable'};
  }
  if(command.action==='next'){
    const request=[...state.pending.values()].find(value=>value.phase==='queued');
    if(!request)return {state:'idle'};
    if(!request.current()){clearTimeout(request.timer);state.pending.delete(request.id);request.reject(new Error('附件、账号或页面已变化'));signalCancel(request.id);return {state:'idle'};}
    request.phase='translating';return {state:'pending',requestId:request.id,text:request.text,conversationId:request.peer,conversationType:request.kind};
  }
  if(command.action==='resolve'){
    const request=state.pending.get(command.requestId);
    if(!request||request.phase!=='translating')return {state:'expired'};
    clearTimeout(request.timer);
    if(command.ok!==true||!request.current()||typeof command.text!=='string'||!command.text.trim()||command.text.length>12000){state.pending.delete(request.id);const detail=typeof command.error==='string'?command.error.trim().slice(0,2000):'';request.reject(new Error(request.tx?detail||'附件附言翻译未完成':'附件附言翻译未完成，原附件和附言已保留'+(detail?'：'+detail:'')));return {state:'blocked'};}
    request.phase='submitting';request.resolve(command.text);return {state:'approved'};
  }
  if(command.action!=='configure')return {state:'unavailable'};
  const wa=state.platform!=='telegram-k';
  if(wa?location.origin!=='https://web.whatsapp.com':location.origin!=='https://web.telegram.org'||!/^\/k(?:\/|$)/.test(location.pathname)){disable();return {state:'unavailable'};}
  if(wa){
    // Translate before the native Flow can dismiss its preview. Only the two
    // positively identified native manual entry points consume this batch;
    // shared Prep / forwards are never intercepted or delayed.
    const waState=state.wa&&!state.wa.disposed?state.wa:(state.wa={active:null,batches:new Set(),approvals:new WeakMap(),nativePending:new WeakMap(),nativeAttempts:new WeakMap(),statusIntents:new WeakMap(),pendingHandoffs:0,disposed:false});
    const beginAttempt=peer=>{const attemptId=crypto.randomUUID();window.postMessage({type:'free-rebuild-caption-attempt-v1',attemptId,conversationId:peer},location.origin);return attemptId;};
    const notify=(code,tx,reason)=>window.postMessage({type:'free-rebuild-caption-failed-v1',code,attemptId:tx.attemptId,conversationId:tx.peer,...(reason?{reason}:{})},location.origin);
    const notice=(tx,text)=>{const anchor=(tx.anchor||tx.button)?.parentElement;if(!anchor?.isConnected)return;let node=anchor.querySelector?.('[data-flyme-caption-status]');if(!node){node=document.createElement('p');node.dataset.flymeCaptionStatus='';node.setAttribute('role','status');node.setAttribute('style','position:fixed;top:16px;left:50%;transform:translateX(-50%);max-width:min(640px,calc(100vw - 32px));box-sizing:border-box;padding:10px 14px;border:1px solid #d9e1e8;border-radius:6px;background:#fff;color:#263238;font:14px/1.5 sans-serif;z-index:2147483647;pointer-events:none;white-space:pre-wrap;overflow-wrap:anywhere;box-shadow:0 4px 16px rgba(0,0,0,.15)');anchor.append(node);}node.textContent=text;};
    const attachProps=node=>{
      let enter;const visited=new Set();
      for(let depth=0;node&&depth<25;node=node.parentElement,depth++){
        const key=Object.getOwnPropertyNames(node).find(key=>key.startsWith('__reactFiber$'));let fiber=key&&own(node,key);
        for(let count=0;fiber&&count<100&&!visited.has(fiber);fiber=field(fiber,'return'),count++){
          visited.add(fiber);const props=field(fiber,'memoizedProps');
          if(typeof field(props,'onEnter')==='function'&&typeof field(props,'enterIsNewLine')==='boolean')enter=props;
          if(['ATTACH','STATUS'].includes(field(props,'theme'))&&typeof field(props,'onSendMedia')==='function'&&typeof field(field(props,'mediaCollection'),'getModelsArray')==='function'&&(field(props,'theme')==='STATUS'?peerOf(field(props,'chat'))==='status@broadcast':/^\d+(?:-\d+)?@(?:c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/.test(wid(field(field(props,'chat'),'id')||field(field(props,'chat'),'__x_id')))))return{props,enter};
        }
      }
      return null;
    };
    let loader,prefs,socket,modelPrototype,hdModule,statusModule,statusIsWid,statusNamedIsStatus,statusWid,statusWidPrototype,statusIsStatus,ready=false,modelHook,hdHook;
    const owner=()=>{const get=field(prefs,'getMaybeMePnUser');return typeof get==='function'?wid(Reflect.apply(get,prefs,[])):'';};
    try{loader=own(window,'require')||own(window,'importFn');modelPrototype=field(field(Reflect.apply(loader,window,['WAWebAttachMediaModel']),'AttachMedia'),'prototype');hdModule=Reflect.apply(loader,window,['WAWebSendHdImagePair']);prefs=Reflect.apply(loader,window,['WAWebUserPrefsMeUser']);socket=field(Reflect.apply(loader,window,['WAWebSocketModel']),'Socket');ready=!!modelPrototype&&typeof field(hdModule,'sendHdImagePair')==='function'&&typeof field(socket,'on')==='function'&&typeof field(socket,'off')==='function';}catch{}
    // Personal Status shares AttachMedia.sendToChat with chats, but is not the
    // last open chat. Current WA exports native predicates; older builds export
    // the Wid class. Select one complete native contract, never a duck-typed id.
    try{statusModule=Reflect.apply(loader,window,['WAWebWid']);statusIsWid=field(statusModule,'isWid');statusNamedIsStatus=field(statusModule,'isStatus');statusWid=field(statusModule,'default');statusWidPrototype=field(statusWid,'prototype');statusIsStatus=field(statusWidPrototype,'isStatus');}catch{}
    const statusUsesPredicates=typeof statusIsWid==='function'&&typeof statusNamedIsStatus==='function';
    const statusContractCurrent=()=>Reflect.apply(loader,window,['WAWebWid'])===statusModule&&(statusUsesPredicates?field(statusModule,'isWid')===statusIsWid&&field(statusModule,'isStatus')===statusNamedIsStatus:field(statusModule,'default')===statusWid&&field(statusWid,'prototype')===statusWidPrototype&&field(statusWidPrototype,'isStatus')===statusIsStatus);
    const peerOf=chat=>wid(field(chat,'id')||field(chat,'__x_id'));
    const statusChat=chat=>{const value=field(chat,'id')||field(chat,'__x_id');return peerOf(chat)==='status@broadcast'&&(statusUsesPredicates?Reflect.apply(statusIsWid,statusModule,[value])===true&&Reflect.apply(statusNamedIsStatus,statusModule,[value])===true:typeof statusIsStatus==='function'&&Object.prototype.isPrototypeOf.call(statusWidPrototype,value)&&Reflect.apply(statusIsStatus,value,[])===true);};
    const statusSignal=code=>window.postMessage({type:code?'free-rebuild-status-blocked-v1':'free-rebuild-status-attempt-v1',...(code?{code}:{})},location.origin);
    const statusReason=(model,chat,caption,intent)=>{
      try{
        if(!state.enabled||typeof state.accountProhibitChinese!=='boolean'||!statusChat(chat)||!Object.prototype.isPrototypeOf.call(modelPrototype,model)||!field(model,'mediaPrep')||!field(model,'originalAttachment')||caption!=null&&typeof caption!=='string')return'status-context-unavailable';
        if((own(window,'require')||own(window,'importFn'))!==loader||!statusContractCurrent()||!/^\d+@(?:c\.us|s\.whatsapp\.net|lid)$/.test(owner())||state.socket!==socket||field(socket,'state')!=='CONNECTED'||field(socket,'hasSynced')!==true)return'status-context-unavailable';
        // Native quality/preparation may replace mediaPrep before ui_idle. The
        // original attachment, account/session, target and final caption stay bound.
        if(intent&&(intent.chat!==chat||intent.owner!==owner()||intent.socket!==socket||intent.sessionEpoch!==state.sessionEpoch||intent.attachment!==field(model,'originalAttachment')||intent.caption!==caption||field(model,'caption')!==caption))return'status-context-unavailable';
        return state.accountProhibitChinese&&/\p{Script=Han}/u.test(caption||'')?'chinese-prohibited':'';
      }catch{return'status-context-unavailable';}
    };
    const blockStatus=(code,button)=>{const text=code==='chinese-prohibited'?'动态附言含汉字，账号已开启“禁止发中文”，未发布；请修改附言或关闭账号总开关':'动态媒体、账号或登录连接未确认，未发布；请重新打开动态编辑器再试';notice({button},text);statusSignal(code);return Object.assign(new Error(text),{code:code==='chinese-prohibited'?'STATUS_CHINESE_PROHIBITED':'STATUS_CONTEXT_UNAVAILABLE'});};
    // Existing media wrappers survive ordinary configure calls. Read the latest
    // Status contract so modules arriving after the first call can recover.
    waState.statusReason=statusReason;waState.blockStatus=blockStatus;
    const nativeAttempt=(chat,gesture=false)=>{let attempt=waState.nativeAttempts.get(chat);if(!attempt||gesture){const peer=peerOf(chat);attempt={attemptId:beginAttempt(peer),peer,translations:new Map(),armed:gesture};waState.nativeAttempts.set(chat,attempt);}if(!gesture){attempt.armed=false;Promise.resolve().then(()=>{if(waState.nativeAttempts.get(chat)===attempt&&!attempt.armed)waState.nativeAttempts.delete(chat);});}return attempt;};
    const enqueueCaption=(tx,text,current)=>{const id=crypto.randomUUID();return new Promise((resolve,reject)=>{const request={id,text,peer:tx.peer,kind:tx.peer.endsWith('@g.us')?'group':tx.peer.endsWith('@newsletter')?'channel':'private',phase:'queued',tx,current,resolve,reject};request.timer=setTimeout(()=>{if(state.pending.get(id)===request){state.pending.delete(id);reject(new Error('附件附言翻译超时'));signalCancel(id);}},45000);state.pending.set(id,request);window.postMessage({type:'free-rebuild-caption-pending-v1'},location.origin);}).finally(()=>{const request=state.pending.get(id);if(request){clearTimeout(request.timer);state.pending.delete(id);}});};
    const trackHandoff=tx=>{tx.phase='handed';waState.batches.add(tx);waState.pendingHandoffs++;tx.observationTimer=setTimeout(()=>{waState.batches.delete(tx);notice(tx,'附件已交原生处理，但发送结果未确认；请先核对聊天记录，不要整批重发');notify('caption-native-uncertain',tx);},45000);};
    const failNative=(entry,error,called,reason)=>{notice(entry.tx,called?'附件已交原生发送，但结果未确认；请先核对聊天记录，不要整批重发':'附件未交原生发送：'+String(error?.message||error));notify(called?'caption-native-uncertain':'caption-native-not-submitted',entry.tx,reason);};
    const settleEntry=entry=>{entry.settled=true;if(entry.model&&waState.approvals.get(entry.model)===entry)waState.approvals.delete(entry.model);if(entry.prep&&waState.approvals.get(entry.prep)===entry)waState.approvals.delete(entry.prep);const tx=entry.tx;if(!tx.released&&tx.entries.every(item=>item.settled)){tx.released=true;clearTimeout(tx.observationTimer);waState.batches.delete(tx);if(!waState.disposed)waState.pendingHandoffs--;if(!state.enabled)releaseHooks();}};
    const nativeReason=(entry,input,receiver,hook,kind)=>{
      try{
        const tx=entry.tx,options=field(input,'options');
        if(entry.fallback&&(!state.enabled||own(window,SLOT)!==state||state.configRevision!==tx.revision||state.epoch!==tx.epoch))return'config-changed';
        if(tx.readOwner()!==tx.owner||!/^\d+@(?:c\.us|s\.whatsapp\.net|lid)$/.test(tx.owner))return'account-changed';
        if(field(input,'chat')!==tx.chat||peerOf(tx.chat)!==tx.peer||!/^\d+(?:-\d+)?@(?:c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/.test(tx.peer)||entry.fallback&&state.conversationKey!==state.platform+':'+tx.peer)return'target-changed';
        if(state.socket!==tx.socket||state.sessionEpoch!==tx.sessionEpoch||field(tx.socket,'state')!=='CONNECTED'||field(tx.socket,'hasSynced')!==true)return'session-changed';
        if((own(window,'require')||own(window,'importFn'))!==tx.loader||!hookCurrent(hook)||kind==='model'&&(receiver!==entry.model||!Object.prototype.isPrototypeOf.call(modelPrototype,entry.model)))return'native-entry-changed';
        if(entry.model&&(field(entry.model,'mediaPrep')!==entry.prep||field(entry.model,'originalAttachment')!==entry.attachment)||field(entry.prep,'mediaData')!==entry.data||kind==='hd'&&(field(input,'childPrep')!==entry.prep||field(input,'source')!==entry.attachment))return'media-changed';
        if(!options||entry.options&&options!==entry.options||field(options,'caption')!==entry.inputCaption||entry.model&&field(entry.model,'caption')!==entry.caption)return'caption-changed';
        return'';
      }catch{return'native-entry-changed';}
    };
    const invokeNative=(entry,input,receiver,args,original)=>{let called=false,result;try{field(input,'options').caption=entry.translated;called=true;result=Reflect.apply(original,receiver,args);}catch(error){failNative(entry,error,called,called?undefined:'native-entry-changed');settleEntry(entry);throw error;}Promise.resolve(result).then(value=>{if(value?.messageSendResult!==undefined){let ok;try{ok=field(Reflect.apply(entry.tx.loader,window,['WAWebSendMsgResultAction']),'SendMsgResult')?.OK;}catch{}if(ok===undefined||value.messageSendResult!==ok)failNative(entry,new Error('原生附件发送未确认成功'),true);}settleEntry(entry);},error=>{failNative(entry,error,true);settleEntry(entry);});return result;};
    const installSync=(object,key,kind)=>{
      const existing=state.hooks.find(hook=>hook.object===object&&hook.key===key&&own(object,key)===hook.wrapper);
      if(existing){if(hookCurrent(existing))return existing;restoreHook(existing);state.hooks=state.hooks.filter(hook=>hook!==existing);}
      if(!object)return null;const descriptor=Object.getOwnPropertyDescriptor(object,key),source=method(object,key),original=source?.descriptor.value;
      if(typeof original!=='function'||descriptor&&descriptor.writable===false&&descriptor.configurable===false||!descriptor&&!Object.isExtensible(object))return null;
      const hook={object,key,descriptor,source,original,wrapper:null};
      const wrapper=function(...args){
        const input=args[0],options=field(input,'options');
        if(state.enabled&&kind==='model'&&peerOf(field(input,'chat'))==='status@broadcast'){
          const model=this,intent=waState.statusIntents.get(model),reason=waState.statusReason(model,field(input,'chat'),field(options,'caption'),intent);
          if(reason)return Promise.reject(waState.blockStatus(reason,intent?.button));
          statusSignal();return Reflect.apply(original,this,args);
        }
        if(field(options,'forwardedFromWeb')===true)return Reflect.apply(original,this,args);
        const entry=waState.approvals.get(kind==='model'?this:field(input,'childPrep'));
        if(!entry||entry.tx.phase!=='handed'){
          const chat=field(input,'chat'),caption=field(options,'caption'),key=kind==='model'?this:field(input,'childPrep'),objectKey=key&&(typeof key==='object'||typeof key==='function'),chatObject=chat&&(typeof chat==='object'||typeof chat==='function');
          const pending=objectKey&&waState.nativePending.get(key);if(pending){if(pending.receiver===this&&pending.args.length===args.length&&pending.args.every((value,index)=>value===args[index]))return pending.promise;notify('caption-native-not-submitted',pending.tx,'native-entry-changed');return Promise.reject(new Error('同一附件的另一项原生操作尚未完成，请先核对结果'));}
          const attempt=state.enabled&&chatObject?nativeAttempt(chat):null;
          if(!state.enabled||caption==null||typeof caption==='string'&&(!caption.trim()||!state.outgoing&&(!state.prohibitChinese||!/\p{Script=Han}/u.test(caption))))return Reflect.apply(original,this,args);
          const tx={...(attempt||{attemptId:beginAttempt(peerOf(chat)),peer:peerOf(chat),translations:new Map()}),chat,owner:owner(),readOwner:owner,socket:state.socket,sessionEpoch:state.sessionEpoch,loader,revision:state.configRevision,epoch:state.epoch,phase:'preparing',entries:[]},model=kind==='model'?this:null,prep=kind==='model'?field(model,'mediaPrep'):key;
          const captured={tx,model,prep,attachment:kind==='model'?field(model,'originalAttachment'):field(input,'source'),data:field(prep,'mediaData'),caption:model?field(model,'caption'):undefined,inputCaption:caption,options,fallback:true,consumed:false,settled:false};tx.entries.push(captured);
          const failure=(reason,message)=>Object.assign(new Error(message),{captionReason:reason});
          const receiver=this,record={receiver,args,tx,promise:null};
          const operation=(async()=>{
            try{
              if(!objectKey||typeof caption!=='string'||caption.length>12000)throw failure('invalid-caption','附件附言无效或超过文本长度限制');
              let reason=nativeReason(captured,input,receiver,hook,kind);if(reason)throw failure(reason,'原生附件或发送对象已变化，未提交');
              if(!state.outgoing){if(state.prohibitChinese&&/\p{Script=Han}/u.test(caption))throw failure('chinese-prohibited','附言含汉字，已阻止附件发送');captured.translated=caption;}
              else{
                if(!tx.translations.has(caption))tx.translations.set(caption,enqueueCaption(tx,caption,()=>!nativeReason(captured,input,receiver,hook,kind)));
                captured.translated=await tx.translations.get(caption);
              }
              reason=nativeReason(captured,input,receiver,hook,kind);if(reason)throw failure(reason,'原生附件或发送对象已变化，未提交');
              if(state.prohibitChinese&&/\p{Script=Han}/u.test(captured.translated))throw failure('chinese-prohibited','译文仍含汉字，已阻止附件发送');
              captured.consumed=true;trackHandoff(tx);return invokeNative(captured,input,receiver,args,original);
            }catch(error){if(tx.phase!=='handed')notify('caption-native-not-submitted',tx,error.captionReason||nativeReason(captured,input,receiver,hook,kind)||'translation-failed');throw error;}
          })();
          record.promise=operation.finally(()=>{if(objectKey&&waState.nativePending.get(key)===record)waState.nativePending.delete(key);});if(objectKey)waState.nativePending.set(key,record);return record.promise;
        }
        const tx=entry.tx;
        if(entry.consumed){const error=new Error('本批附件已交原生发送，请先核对结果');failNative(entry,error,true);return Promise.reject(error);}
        const reason=nativeReason(entry,input,this,hook,kind);
        entry.consumed=true;
        if(reason){const error=new Error('已批准的附件、账号或原生入口已变化');failNative(entry,error,false,reason);settleEntry(entry);return Promise.reject(error);}
        return invokeNative(entry,input,this,args,original);
      };
      Object.defineProperty(wrapper,ORIGINAL,{value:original});Object.defineProperty(object,key,descriptor?{...descriptor,value:wrapper}:{value:wrapper,configurable:true,writable:true});hook.wrapper=wrapper;state.hooks.push(hook);return hook;
    };
    if(ready){
      if(state.socket!==socket){waState.active?.cancel('登录连接已变化');state.sessionEpoch=(state.sessionEpoch||0)+1;for(const [old,event,listener]of state.socketBindings||[])try{Reflect.apply(field(old,'off'),old,[event,listener]);}catch{}state.socketBindings=[];state.socket=socket;for(const event of ['change:state','change:hasSynced']){const listener=()=>{state.sessionEpoch++;waState.active?.cancel('登录连接已变化');};Reflect.apply(field(socket,'on'),socket,[event,listener]);state.socketBindings.push([socket,event,listener]);}}
      modelHook=installSync(modelPrototype,'sendToChat','model');hdHook=installSync(hdModule,'sendHdImagePair','hd');ready=!!modelHook&&!!hdHook;
    }
    waState.guard=event=>{
        if(!state.enabled||!event.isTrusted)return;
        const found=attachProps(event.target);if(!found)return;
        const props=found.props,button=event.target?.closest?.('button,[role="button"]'),isSend=button&&button.querySelector?.('[data-icon="send"],[data-icon="wds-ic-send-filled"]');
        let submit=event.type==='click'&&!!isSend;
        if(event.type==='keydown'){
          if(event.isComposing||event.keyCode===229)return;
          if(isSend&&['Enter',' '].includes(event.key))submit=true;
          else if(event.key==='Enter'&&typeof field(found.enter,'onEnter')==='function'&&typeof field(found.enter,'enterIsNewLine')==='boolean'&&(event.target?.isContentEditable||event.target?.tagName==='TEXTAREA'||event.target?.closest?.('[contenteditable="true"]'))){const modified=event.ctrlKey||event.altKey||event.shiftKey;submit=field(found.enter,'enterIsNewLine')?!!(modified||event.metaKey):!modified;}
        }
        if(!submit)return;
        let models;
        try{models=Reflect.apply(field(field(props,'mediaCollection'),'getModelsArray'),field(props,'mediaCollection'),[]);if(!Array.isArray(models)||!models.length)return;}catch{return;}
        if(field(props,'theme')==='STATUS'){
          const chat=field(props,'chat'),collection=field(props,'mediaCollection');
          let reason=field(chat,'attachMediaContents')===collection?'':'status-context-unavailable';
          for(const model of models){if(reason)break;reason=statusReason(model,chat,field(model,'caption'));}
          if(reason){event.preventDefault();event.stopImmediatePropagation();blockStatus(reason,button);return;}
          for(const model of models)waState.statusIntents.set(model,{chat,owner:owner(),socket,sessionEpoch:state.sessionEpoch,attachment:field(model,'originalAttachment'),caption:field(model,'caption'),button});
          statusSignal();return;
        }
        const peer=wid(field(field(props,'chat'),'id')||field(field(props,'chat'),'__x_id'));
        if(!models.some(model=>{const text=field(model,'caption');return text!=null&&(typeof text!=='string'||state.outgoing&&!!text.trim()||state.prohibitChinese&&/\p{Script=Han}/u.test(text));})){nativeAttempt(field(props,'chat'),true);return;}
        event.preventDefault();event.stopImmediatePropagation();
        if(waState.active){notice(waState.active,'正在处理附言，请等待；原附件和附言已保留');return;}
        const matchingButton=node=>{const next=attachProps(node)?.props;return node.isConnected&&node.disabled!==true&&node.getAttribute?.('aria-disabled')!=='true'&&node.querySelector?.('[data-icon="send"],[data-icon="wds-ic-send-filled"]')&&field(next,'chat')===field(props,'chat')&&field(next,'mediaCollection')===field(props,'mediaCollection');};
        // Enter belongs to this native editor/Flow; it must not depend on the
        // optional send icon. Re-read the callback after translation so React
        // rerenders do not leave a stale native closure.
        const editor=event.type==='keydown'&&!isSend?event.target:null,enterIsNewLine=field(found.enter,'enterIsNewLine');
        const currentTrigger=()=>{if(!editor)return button&&matchingButton(button);const current=attachProps(editor);return editor.isConnected&&field(current?.props,'chat')===field(props,'chat')&&field(current?.props,'mediaCollection')===field(props,'mediaCollection')&&typeof field(current?.enter,'onEnter')==='function'&&field(current.enter,'enterIsNewLine')===enterIsNewLine;};
        const tx={attemptId:beginAttempt(peer),button,anchor:editor||button,phase:'preparing',chat:field(props,'chat'),collection:field(props,'mediaCollection'),peer,owner:owner(),readOwner:owner,socket:state.socket,sessionEpoch:state.sessionEpoch,loader,revision:state.configRevision,epoch:state.epoch,translations:new Map(),entries:models.map(model=>({model,prep:field(model,'mediaPrep'),attachment:field(model,'originalAttachment'),data:field(field(model,'mediaPrep'),'mediaData'),caption:field(model,'caption'),inputCaption:field(model,'caption'),consumed:false,settled:false}))};
        tx.entries.forEach(entry=>entry.tx=tx);
        tx.previewCurrent=()=>{try{const values=Reflect.apply(field(tx.collection,'getModelsArray'),tx.collection,[]);return state.enabled&&waState.active===tx&&state.configRevision===tx.revision&&state.epoch===tx.epoch&&tx.readOwner()===tx.owner&&state.socket===tx.socket&&state.sessionEpoch===tx.sessionEpoch&&field(tx.socket,'state')==='CONNECTED'&&field(tx.socket,'hasSynced')===true&&currentTrigger()&&state.conversationKey===state.platform+':'+tx.peer&&field(tx.chat,'attachMediaContents')===tx.collection&&hookCurrent(modelHook)&&hookCurrent(hdHook)&&Array.isArray(values)&&values.length===tx.entries.length&&tx.entries.every((entry,index)=>values[index]===entry.model&&field(entry.model,'mediaPrep')===entry.prep&&field(entry.model,'originalAttachment')===entry.attachment&&field(entry.prep,'mediaData')===entry.data&&field(entry.model,'caption')===entry.caption);}catch{return false;}};
        tx.cancel=(reason,adapterFailureReported=false)=>{if(tx.phase==='handed'||tx.phase==='cancelled')return;tx.phase='cancelled';if(waState.active===tx)waState.active=null;for(const request of [...state.pending.values()])if(request.tx===tx){clearTimeout(request.timer);state.pending.delete(request.id);request.reject(new Error(reason));signalCancel(request.id);}notice(tx,'未发送：'+String(reason)+'；原附件和附言已保留');if(!adapterFailureReported)notify('caption-prepare-failed',tx);};
        waState.active=tx;
        const process=async()=>{
          try{
            if(!ready||!/^\d+@(?:c\.us|s\.whatsapp\.net|lid)$/.test(tx.owner)||!/^\d+(?:-\d+)?@(?:c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/.test(tx.peer)||!tx.entries.every(entry=>Object.prototype.isPrototypeOf.call(modelPrototype,entry.model))||!tx.previewCurrent())throw new Error('附件发送保护尚未就绪，请稍后重试');
            for(const entry of tx.entries){
              const text=entry.caption;entry.translated=text;
              if(text==null||typeof text==='string'&&!text.trim())continue;
              if(typeof text!=='string'||text.length>12000)throw new Error('附件附言无效或超过文本长度限制');
              if(!state.outgoing){if(state.prohibitChinese&&/\p{Script=Han}/u.test(text))throw new Error('附言含汉字，已阻止发送');continue;}
              if(tx.translations.has(text)){entry.translated=tx.translations.get(text);continue;}
              notice(tx,'正在翻译附言…');
              entry.translated=await enqueueCaption(tx,text,tx.previewCurrent);
              if(state.prohibitChinese&&/\p{Script=Han}/u.test(entry.translated))throw new Error('译文仍含汉字，已阻止附件发送');
              tx.translations.set(text,entry.translated);
            }
            if(!tx.previewCurrent())throw new Error('附件、附言、账号或配置已变化');
            waState.active=null;for(const entry of tx.entries){waState.approvals.set(entry.model,entry);if(entry.prep&&(typeof entry.prep==='object'||typeof entry.prep==='function'))waState.approvals.set(entry.prep,entry);}trackHandoff(tx);
            // Native Flow may take an unobserved branch or wait for ui_idle.
            // Drop this strong retention after a bounded observation window,
            // but keep its exact approvals in WeakMap for a late native call.
            // Timeout is uncertainty, never success, cancellation or a retry.
            notice(tx,'正在交给原生附件发送，请核对聊天记录');
            if(editor)Reflect.apply(field(attachProps(editor).enter,'onEnter'),undefined,[event]);else button.click();
          }catch(error){if(tx.phase==='handed'){notify('caption-native-uncertain',tx);notice(tx,'附件已交原生处理但结果未明，请先核对聊天记录');}else tx.cancel(error.message||String(error));}
        };
        void process();
      };
    if(!state.previewGuard){state.previewGuard=event=>waState.guard(event);for(const event of ['click','keydown'])window.addEventListener(event,state.previewGuard,true);}
    state.manualReady=ready;
    return {state:ready?'ready':'unavailable'};
  }
  const install=(object,key,describe)=>{
    const existing=state.hooks.find(hook=>hook.object===object&&hook.key===key&&own(object,key)===hook.wrapper);
    if(existing){if(hookCurrent(existing)){existing.describe=describe;return existing;}restoreHook(existing);state.hooks=state.hooks.filter(hook=>hook!==existing);}
    if(!object)return false;
    const descriptor=Object.getOwnPropertyDescriptor(object,key),source=method(object,key),original=source?.descriptor.value;
    if(typeof original!=='function'||descriptor&&descriptor.writable===false&&descriptor.configurable===false||!descriptor&&!Object.isExtensible(object))return false;
    const hook={object,key,descriptor,source,original,describe,wrapper:null};
    const wrapper=function(...args){
      const info=hook.describe(this,args);if(info===null||!state.enabled)return Reflect.apply(original,this,args);
      if(info&&info.options.caption==null)return Reflect.apply(original,this,args);
      if(!info||typeof info.options.caption!=='string'||info.options.caption.length>12000)return Promise.reject(new Error('附件目标或附言未可靠识别，未继续发送'));
      if(!info.options.caption.trim())return Reflect.apply(original,this,args);
      if(!state.outgoing){
        if(state.prohibitChinese&&/\p{Script=Han}/u.test(info.options.caption))return Promise.reject(new Error('附言含汉字，已阻止发送；请修改附言或关闭“禁止发中文”'));
        return Reflect.apply(original,this,args);
      }
      if(Date.now()>state.gestureUntil||state.pending.size>=50||[...state.pending.values()].some(request=>request.kindKey===info.kindKey))return Promise.reject(new Error('请等待当前附件处理完成，再明确点击发送'));
      const text=info.options.caption,epoch=state.epoch,revision=state.configRevision,receiver=this,id=crypto.randomUUID();
      const contextCurrent=()=>own(window,SLOT)===state&&state.enabled&&state.epoch===epoch&&state.configRevision===revision&&hookCurrent(hook)&&info.current()&&(!state.conversationKey||state.conversationKey===state.platform+':'+info.peer);
      const current=()=>contextCurrent()&&info.options.caption===text;
      if(!current())return Promise.reject(new Error('附件所属账号或聊天对象已变化'));
      const request={id,text,peer:info.peer,kind:info.kind,kindKey:info.kindKey,receiver,current,phase:'queued'};
      const ready=new Promise((resolve,reject)=>{request.resolve=resolve;request.reject=reject;request.timer=setTimeout(()=>{if(state.pending.get(id)===request&&request.phase!=='submitting'){state.pending.delete(id);reject(new Error('附件附言翻译超时，未继续发送'));signalCancel(id);}},45000);});
      state.pending.set(id,request);window.postMessage({type:'free-rebuild-caption-pending-v1'},location.origin);
      return ready.then(translated=>{
        if(!current())throw new Error('附件或聊天对象已变化，未继续发送');
        if(state.prohibitChinese&&/\p{Script=Han}/u.test(translated))throw new Error('译文仍含汉字，已阻止附件发送');
        // The user's native send click is the confirmation. No fallback call or
        // automatic retry is made after this irreversible native handoff.
        info.options.caption=translated;
        return Reflect.apply(original,receiver,args);
      }).finally(()=>{clearTimeout(request.timer);if(state.pending.get(id)===request)state.pending.delete(id);});
    };
    Object.defineProperty(wrapper,ORIGINAL,{value:original});
    Object.defineProperty(object,key,descriptor?{...descriptor,value:wrapper}:{value:wrapper,configurable:true,writable:true});hook.wrapper=wrapper;state.hooks.push(hook);return hook;
  };
  try{
    const proxy=own(window,'apiManagerProxy'),root=own(window,'rootScope'),rootReady=!!root&&typeof field(root,'addEventListener')==='function';
    if(!proxy)return {state:'unavailable'};
    if(state.root!==root){state.epoch++;rejectPending('登录账号已变化');for(const [name,listener]of state.listeners)try{state.root.removeEventListener(name,listener);}catch{}state.listeners=[];state.root=root;if(rootReady)for(const event of ['user_auth','account_switched','logging_out']){const listener=()=>{state.epoch++;state.gestureUntil=0;rejectPending('登录账号已变化');};root.addEventListener(event,listener);state.listeners.push([event,listener]);}}
    const ok=install(proxy,'invoke',(_receiver,args)=>{
      const input=args[1];if(args[0]!=='manager'||field(input,'name')!=='appMessagesManager'||field(input,'method')!=='sendGrouped')return null;
      const values=field(input,'args'),options=Array.isArray(values)&&values.length===1?values[0]:null,peer=String(field(options,'peerId')??''),user=String(field(root,'myId')??'');
      if(!rootReady||typeof field(proxy,'getTabState')!=='function')return options&&(options.caption==null||typeof options.caption==='string'&&!options.caption.trim())?null:false;
      const slot=field(Reflect.apply(field(proxy,'getTabState'),proxy,[]),'accountNumber');
      if(!options||! /^-?[1-9]\d{0,19}$/.test(peer)||! /^[1-9]\d{0,19}$/.test(user)||!Number.isSafeInteger(slot)||slot<1||field(input,'accountNumber')!==slot)return false;
      const contextReader=own(window,Symbol.for('flyme.telegram.context.v1')),readContext=field(contextReader,'read');
      const context=()=>typeof readContext==='function'?Reflect.apply(readContext,contextReader,['telegram-k',peer]):null;
      const snapshot=context(),kind=snapshot?.state==='matched'&&snapshot.id===peer&&['private','group','channel'].includes(snapshot.type)?snapshot.type:'unknown';
      if(typeof options.caption==='string'&&options.caption.trim()&&kind==='unknown')return false;
      return {options,peer,kind,kindKey:'telegram-grouped',current:()=>{
        const next=context();return own(window,'apiManagerProxy')===proxy&&own(window,'rootScope')===root&&String(field(root,'myId'))===user&&field(Reflect.apply(field(proxy,'getTabState'),proxy,[]),'accountNumber')===slot&&values[0]===options&&String(field(options,'peerId'))===peer&&own(window,Symbol.for('flyme.telegram.context.v1'))===contextReader&&next?.state==='matched'&&next.id===peer&&next.type===kind;
      }};
    });return {state:ok&&rootReady&&typeof field(proxy,'getTabState')==='function'?'ready':'unavailable'};
  }catch{return {state:'unavailable'};}
}

// The deployed Web A AttachmentModal calls Composer.sendAttachments before its
// draft reset. Gate its actual UI gesture, then use the attached Tiptap editor
// command to stage text; the next user gesture remains entirely native.
function reconcileTelegramZCaptionInMainWorld(command) {
  const SLOT=Symbol.for('flyme.telegram.caption.v1');
  const own=(value,key)=>value&&(typeof value==='object'||typeof value==='function')?Object.getOwnPropertyDescriptor(value,key)?.value:undefined;
  const field=(value,key)=>{const receiver=value;for(let depth=0;value&&depth<8;depth++,value=Object.getPrototypeOf(value)){const descriptor=Object.getOwnPropertyDescriptor(value,key);if(descriptor)return Object.hasOwn(descriptor,'value')?descriptor.value:typeof descriptor.get==='function'?Reflect.apply(descriptor.get,receiver,[]):undefined;}};
  let state=own(window,SLOT);
  const invalidate=(keepApproved=false)=>{if(state){state.pending=null;if(!keepApproved)state.approved=null;}};
  if(!command||command.action==='disable'){if(state)state.enabled=false;invalidate();return{state:'paused'};}
  if(command.action==='configure'){
    if(command.platform!=='telegram-z'||typeof command.pageToken!=='string'||!/^[-\w]{8,100}$/.test(command.pageToken)||!Number.isSafeInteger(command.configRevision)||command.configRevision<1)return{state:'unavailable'};
    if(!state||state.pageToken!==command.pageToken){state={pageToken:command.pageToken,revision:0,enabled:false,native:null,loading:false,pending:null,approved:null};Object.defineProperty(window,SLOT,{value:state,configurable:true,writable:true});}
    if(state.revision!==command.configRevision)invalidate(true);
    state.revision=command.configRevision;state.enabled=command.enabled===true;state.outgoing=command.outgoing===true;state.prohibitChinese=command.prohibitChinese===true;state.conversationKey=command.conversationKey;
    if(!state.enabled){invalidate();return{state:'paused'};}
    if(!state.native&&!state.loading&&(!state.loadError||state.loadError==='native-module-not-declared')&&location.origin==='https://web.telegram.org'&&/^\/(?:a|z)(?:\/|$)/.test(location.pathname)){
      const service=own(window,Symbol.for('flyme.telegram.native.v1')),load=own(service,'load');
      if(typeof load==='function'){
        state.loading=true;const owner=state,pageURL=location.href;
        (async()=>{
          const api=await Reflect.apply(load,service,[]);
          if(own(window,SLOT)!==owner||location.href!==pageURL)return;
          if(own(own(api,'capabilities'),'context')!==true||typeof own(api,'getGlobal')!=='function'||typeof own(api,'getCurrentList')!=='function')throw Object.assign(new Error('Telegram context contract unavailable'),{code:'native-contract-unavailable'});
          owner.native=api;owner.loadError=null;
        })().catch(error=>{
          if(own(window,SLOT)===owner)owner.loadError=['native-module-not-declared','native-module-load-failed','native-contract-unavailable'].includes(error?.code)?error.code:'native-contract-unavailable';
        }).finally(()=>{owner.loading=false;});
      }
    }
    if(state.loadError)return{state:'unavailable',reason:state.loadError};
    return{state:state.native?'ready':'waiting'};
  }
  if(!state?.enabled||command.pageToken!==state.pageToken||command.configRevision!==state.revision)return{state:'unavailable'};
  if(command.action==='invalidate'){invalidate();return{state:'cancelled'};}
  const blocked=error=>({state:'blocked',error});
  const caption=()=>{
    if(location.origin!=='https://web.telegram.org'||!/^\/(?:a|z)(?:\/|$)/.test(location.pathname))return null;
    const shown=node=>node?.isConnected&&node.getClientRects().length>0;
    const inputs=[...document.querySelectorAll('#caption-input-text')].filter(node=>shown(node)&&shown(node.closest('.Modal.open')));
    if(inputs.length!==1)return null;
    const input=inputs[0],root=input.closest('.Modal.open'),elements=[...input.querySelectorAll('.ProseMirror[contenteditable="true"]')].filter(shown);
    if(elements.length!==1)return null;
    const element=elements[0],editor=own(element,'editor'),view=field(editor,'view'),getText=field(editor,'getText');
    if(!editor||field(editor,'isDestroyed')!==false||field(view,'dom')!==element||typeof getText!=='function')return null;
    const text=Reflect.apply(getText,editor,[{blockSeparator:'\n'}]);if(typeof text!=='string')return null;
    return{root,input,element,editor,text};
  };
  const preview=(draft=caption())=>{
    if(!state.native||!draft)return null;
    const {root,input,element,editor,text}=draft,button=input.nextElementSibling?.querySelector('button'),drop=root.querySelector('[data-dropzone]'),attachments=drop?.querySelector(':scope > .custom-scroll');
    if(!button||button.disabled||!attachments?.children.length)return null;
    const doc=field(field(editor,'state'),'doc'),commands=field(editor,'commands');
    if(!doc||typeof field(commands,'setContent')!=='function')return null;
    const api=state.native,global=api.getGlobal(),list=api.getCurrentList(global),ownerId=field(global,'currentUserId'),owner=field(field(field(global,'users'),'byId'),ownerId),peer=String(field(list,'chatId')??''),reader=own(window,Symbol.for('flyme.telegram.context.v1')),read=field(reader,'read'),context=typeof read==='function'?Reflect.apply(read,reader,['telegram-z',peer]):null;
    if(field(field(global,'auth'),'state')!=='authorizationStateReady'||typeof ownerId!=='string'||! /^[1-9]\d{0,19}$/.test(ownerId)||field(owner,'id')!==ownerId||field(owner,'isSelf')!==true||context?.state!=='matched'||context.id!==peer||!['private','group','channel'].includes(context.type)||state.conversationKey!=='telegram-z:'+peer)return null;
    const media=[...attachments.children].map(node=>({node,items:[...node.querySelectorAll('img[src],video[src],source[src]')].map(item=>({node:item,src:item.getAttribute('src')}))}));
    return{root,input,element,button,attachments,media,editor,doc,api,list,owner,ownerId,peer,revision:state.revision,kind:context.type,text,sendCombo:field(field(field(global,'sharedState'),'settings'),'messageSendKeyCombo')};
  };
  const same=(left,right)=>left&&right&&left.root===right.root&&left.input===right.input&&left.element===right.element&&left.button===right.button&&left.attachments===right.attachments&&left.editor===right.editor&&left.doc===right.doc&&left.api===right.api&&left.list===right.list&&left.owner===right.owner&&left.ownerId===right.ownerId&&left.peer===right.peer&&left.revision===right.revision&&left.kind===right.kind&&left.text===right.text&&left.media.length===right.media.length&&left.media.every((value,index)=>{const next=right.media[index];return value.node===next.node&&value.items.length===next.items.length&&value.items.every((item,index)=>item.node===next.items[index].node&&item.src===next.items[index].src);});
  try{
    if(command.action==='inspect'){
      const draft=caption();
      // Untouched native text needs no translation identity/module. A pending or
      // staged Flyme transaction must still pass the complete bound snapshot.
      if(draft&&!state.pending&&!state.approved&&!command.busy&&!command.repeat&&!/\p{Script=Han}/u.test(draft.text))return{state:'bypass'};
      const current=preview(draft);if(!current)return blocked('附件附言编辑器尚未就绪，请等待页面完成后再发送');
      if(command.keyboard&&current.sendCombo!=='enter'&&!(current.sendCombo==='ctrl-enter'&&command.modifier))return{state:'bypass'};
      if(command.repeat)return blocked('请松开按键后再次发送附件，长按不作为发送确认');
      if(state.pending||command.busy)return blocked('附言正在翻译，请等待译文出现后再次发送');
      if(state.approved){const approved=state.approved;state.approved=null;if(!same(approved,current))return blocked('附言回填后附件、草稿、账号、聊天对象或配置已变化；请核对后重新发送');return state.prohibitChinese&&/\p{Script=Han}/u.test(current.text)?blocked('译文仍含汉字，已阻止发送'):{state:'bypass'};}
      if(!current.text.trim())return{state:'bypass'};
      const chinese=/\p{Script=Han}/u.test(current.text);
      if(!chinese){state.approved=null;return{state:'bypass'};}
      if(!state.outgoing)return state.prohibitChinese?blocked('附言含汉字，已阻止发送；关闭翻译不会绕过禁止发中文'):{state:'bypass'};
      const id=crypto.randomUUID();state.pending={...current,id};
      return{state:'pending',requestId:id,text:current.text,conversationId:current.peer,conversationType:current.kind};
    }
    if(command.action==='stage'){
      const pending=state.pending;state.pending=null;
      if(!pending||pending.id!==command.requestId||!same(pending,preview()))return blocked('附件、附言、账号或聊天对象已变化，译文未写入');
      if(typeof command.text!=='string'||!command.text.trim()||command.text.length>12000||state.prohibitChinese&&/\p{Script=Han}/u.test(command.text))return blocked('翻译未返回可发送的有效附言，原文已保留');
      const content={type:'doc',content:command.text.split('\n').map(text=>({type:'paragraph',...(text?{content:[{type:'text',text}]}:{})}))},commands=field(pending.editor,'commands');
      if(Reflect.apply(field(commands,'setContent'),commands,[content,{emitUpdate:true}])!==true)return blocked('网页编辑器未接受译文，未发送附件');
      const current=preview();if(!current||current.text!==command.text||!same({...pending,doc:current.doc,text:current.text},current))return blocked('网页编辑器未确认译文或对象已变化，未发送附件');
      state.approved=current;return{state:'staged'};
    }
  }catch{return{...blocked('附件原生编辑器状态不可用，未继续发送'),code:'caption-adapter-error'};}
  return{state:'unavailable'};
}

(function startManualCaptionAdapter(){
  const {ipcRenderer,contextBridge}=require('electron');
  if(process.isMainFrame===false||window.top!==window)return;
  let config=null,stopped=false,busy=false,retry=null,activeRequest=null;
  const adapterFaults=new Set();
  const sameScope=snapshot=>!stopped&&snapshot?.pageToken===config?.pageToken&&snapshot?.configRevision===config?.configRevision&&snapshot?.conversationKey===config?.conversationKey;
  function adapterState(snapshot,phase,failed){
    if(!sameScope(snapshot)||!snapshot?.pageToken)return;
    if(failed===adapterFaults.has(phase))return;
    if(failed)adapterFaults.add(phase);else adapterFaults.delete(phase);
    // Fixed metadata only: native exceptions may contain private caption text.
    ipcRenderer.send('free:chat:caption-adapter-state',{pageToken:snapshot.pageToken,configRevision:snapshot.configRevision,conversationKey:snapshot.conversationKey||'',phase,state:failed?'failed':'ready'});
  }
  const outgoingEnabled=()=>config?.translation?.outgoing===true&&(!['group','channel'].includes(config?.conversationType)||config.accountGroupTranslation!==false&&config.translation.group===true);
  function native(action,extra={}){
    const snapshot=config;
    try{
      const result=contextBridge.executeInMainWorld({func:config?.platform==='telegram-z'?reconcileTelegramZCaptionInMainWorld:reconcileManualCaptionsInMainWorld,args:[{action,platform:config?.platform,pageToken:config?.pageToken,configRevision:config?.configRevision,conversationKey:config?.conversationKey,outgoing:outgoingEnabled(),prohibitChinese:config?.translation?.prohibitChinese===true,accountProhibitChinese:config?.accountProhibitChinese,enabled:(outgoingEnabled()||config?.translation?.prohibitChinese===true||config?.accountProhibitChinese===true)&&!config?.settings?.readOnlyInspection,...extra}]});
      if(result?.code==='caption-adapter-error')throw new Error('Caption adapter execution failed');
      adapterState(snapshot,action,false);return result;
    }catch{
      adapterState(snapshot,action,true);
      throw Object.assign(new Error('附件附言接入执行异常（'+action+'），请重新打开预览后重试；不要重复提交已发送的附件。'),{code:'CAPTION_ADAPTER'});
    }
  }
  const supported=()=>!stopped&&['whatsapp','whatsapp-pure','telegram-k','telegram-z'].includes(config?.platform)&&!config.settings?.readOnlyInspection&&(outgoingEnabled()||config.translation?.prohibitChinese===true||config.accountProhibitChinese===true);
  function configure(){try{return native(supported()?'configure':'disable');}catch{return{state:'failed'};}}
  function invalidatePending(snapshot=config,adapterFailure=false){
    if(!sameScope(snapshot))return;
    cancelActiveRequest();
    // Only unsent preparation is rejected; native submitting promises keep
    // their original lifetime and must never be retried by this recovery.
    try{return native('invalidate',{adapterFailure});}catch{return{state:'failed'};}
  }
  async function pump(){
    if(busy||!supported())return;busy=true;let snapshot=config;
    try{while(supported()){
      snapshot=config;
      const request=native('next');if(request?.state!=='pending')break;
      const capability={pageToken:config.pageToken,configRevision:config.configRevision,requestId:request.requestId,conversationId:request.conversationId,conversationKey:config.platform+':'+request.conversationId,conversationType:request.conversationType,text:request.text};
      activeRequest=capability;
      let response,error;try{response=await ipcRenderer.invoke('free:chat:caption',capability);}catch(reason){error=String(reason?.message||reason).replace(/^Error invoking remote method ['"]free:chat:caption['"]: (?:Error: )?/,'');}finally{if(activeRequest===capability)activeRequest=null;}
      if(snapshot.pageToken!==config?.pageToken||snapshot.configRevision!==config?.configRevision||!supported())continue;
      native('resolve',{requestId:request.requestId,ok:typeof response?.text==='string',text:response?.text,error});
    }}catch{invalidatePending(snapshot,true);}finally{busy=false;}
  }
  const cancelActiveRequest=()=>{if(activeRequest)ipcRenderer.send('free:chat:caption-cancel',{pageToken:activeRequest.pageToken,requestId:activeRequest.requestId});};
  const captionSignal=data=>{if(!config)return null;const wa=config.platform==='whatsapp'||config.platform==='whatsapp-pure';if(wa&&(typeof data.attemptId!=='string'||!/^[-\w]{8,100}$/.test(data.attemptId)||typeof data.conversationId!=='string'||!/^\d+(?:-\d+)?@(?:c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/.test(data.conversationId)))return null;if(data.reason!==undefined&&!['account-changed','target-changed','session-changed','media-changed','native-entry-changed','config-changed','caption-changed','translation-failed','chinese-prohibited','invalid-caption'].includes(data.reason))return null;const conversationKey=wa?config.platform+':'+data.conversationId:config.conversationKey||'';return{pageToken:config.pageToken,conversationKey,conversationId:wa?data.conversationId:conversationKey.startsWith(config.platform+':')?conversationKey.slice(config.platform.length+1):'',...(wa?{attemptId:data.attemptId}:{}),...(data.reason!==undefined?{reason:data.reason}:{})};};
  ipcRenderer.on('free:chat:config',(_event,payload)=>{if(activeRequest&&(payload?.pageToken!==activeRequest.pageToken||payload?.configRevision!==activeRequest.configRevision))cancelActiveRequest();if(!sameScope(payload))adapterFaults.clear();config=payload;configure();clearInterval(retry);retry=supported()?setInterval(configure,3000):null;});
  window.addEventListener('message',event=>{
    if(event.source!==window)return;
    if(['whatsapp','whatsapp-pure'].includes(config?.platform)&&!config.settings?.readOnlyInspection&&event.data?.type==='free-rebuild-status-blocked-v1'&&['chinese-prohibited','status-context-unavailable'].includes(event.data.code))ipcRenderer.send('free:chat:status-blocked',{pageToken:config.pageToken,configRevision:config.configRevision,code:event.data.code});
    else if(['whatsapp','whatsapp-pure'].includes(config?.platform)&&!config.settings?.readOnlyInspection&&event.data?.type==='free-rebuild-status-attempt-v1')ipcRenderer.send('free:chat:status-attempt',{pageToken:config.pageToken,configRevision:config.configRevision});
    else if(event.data?.type==='free-rebuild-caption-pending-v1')pump();
    else if(event.data?.type==='free-rebuild-caption-attempt-v1'){const signal=captionSignal(event.data);if(signal?.attemptId)ipcRenderer.send('free:chat:caption-attempt',signal);}
    else if(event.data?.type==='free-rebuild-caption-failed-v1'&&['caption-prepare-failed','caption-native-not-submitted','caption-native-uncertain'].includes(event.data.code)){const signal=captionSignal(event.data);if(signal)ipcRenderer.send('free:chat:blocked-send',{...signal,code:event.data.code});}
    else if(event.data?.type==='free-rebuild-caption-unavailable-v1'&&supported()){const conversationKey=config.conversationKey||'';ipcRenderer.send('free:chat:blocked-send',{pageToken:config.pageToken,conversationKey,conversationId:conversationKey.startsWith(config.platform+':')?conversationKey.slice(config.platform.length+1):'',code:'caption-protection-unavailable'});}
    else if(event.data?.type==='free-rebuild-caption-cancelled-v1'&&activeRequest?.requestId===event.data.requestId)ipcRenderer.send('free:chat:caption-cancel',{pageToken:activeRequest.pageToken,requestId:activeRequest.requestId});
  });
  const captionNotice=(root,message)=>{let node=root?.querySelector('[data-flyme-caption-status]');if(root&&!node){node=document.createElement('p');node.dataset.flymeCaptionStatus='';node.setAttribute('role','status');root.querySelector('#caption-input-text')?.parentElement?.append(node);}if(node)node.textContent=message;};
  async function stageTelegramCaption(request,root){
    if(busy)return;busy=true;const capability={pageToken:config.pageToken,configRevision:config.configRevision,requestId:request.requestId,conversationId:request.conversationId,conversationKey:config.platform+':'+request.conversationId,conversationType:request.conversationType,text:request.text},current=()=>supported()&&config.pageToken===capability.pageToken&&config.configRevision===capability.configRevision;activeRequest=capability;
    captionNotice(root,'正在翻译附言…');
    try{const response=await ipcRenderer.invoke('free:chat:caption',capability);if(!current())return;const staged=native('stage',{requestId:request.requestId,text:response?.text});captionNotice(root,staged?.state==='staged'?'译文已写入，请再次发送':staged?.error||'译文未写入，未发送附件');}
    catch(error){if(current()){invalidatePending(config,error?.code==='CAPTION_ADAPTER');captionNotice(root,String(error?.message||error));}}
    finally{if(activeRequest===capability)activeRequest=null;busy=false;}
  }
  for(const type of ['click','keydown'])window.addEventListener(type,event=>{
    if(!event.isTrusted||!supported()||type==='keydown'&&(!['Enter',' '].includes(event.key)||event.isComposing||event.keyCode===229||event.repeat&&config.platform!=='telegram-z'||event.shiftKey))return;
    if(config.platform==='telegram-z'&&type==='keydown'&&event.repeat&&!document.getElementById('caption-input-text')?.closest('.Modal.open'))return;
    configure();
    // Retry failed cleanup only on a new user gesture, never on the timer.
    // This releases unsent preparation; it does not replay a send or API call.
    if(adapterFaults.has('invalidate'))invalidatePending(config,true);
    if(config.platform==='telegram-z'){
      const input=document.getElementById('caption-input-text'),root=input?.closest('.Modal.open'),wrapper=input?.nextElementSibling,button=wrapper?.querySelector('button'),menuItem=event.target?.closest?.('.CustomSendMenu_items .MenuItem'),menuSend=menuItem&&wrapper?.contains(menuItem);
      if(!root)return;
      if(type==='click'){if(!button?.contains(event.target)&&!menuSend)return;}
      else if(!menuSend&&(event.key!=='Enter'||!input.contains(event.target)&&(event.target?.tagName==='INPUT'||event.target?.tagName==='TEXTAREA'||event.target?.isContentEditable)))return;
      if(adapterFaults.has('invalidate')){event.preventDefault();event.stopImmediatePropagation();captionNotice(root,'附言状态清理失败，未继续发送；请重新打开预览后重试');return;}
      let result;try{result=native('inspect',{keyboard:type==='keydown'&&!menuSend,modifier:event.ctrlKey||event.metaKey,repeat:type==='keydown'&&event.repeat,busy});}catch{result={state:'blocked',error:'附件附言检查失败，未发送'};}
      if(result?.state==='bypass')return;
      event.preventDefault();event.stopImmediatePropagation();
      if(result?.state==='pending')void stageTelegramCaption(result,root);else captionNotice(root,result?.error||'附件页面尚未就绪，请稍后再发送');return;
    }
    if(config.platform==='telegram-k'&&(type!=='keydown'||event.key==='Enter'))try{native('arm');}catch{invalidatePending();}
  },true);
  window.addEventListener('input',event=>{if(!event.isTrusted||!supported())return;if(config.platform.startsWith('whatsapp')){queueMicrotask(()=>{if(supported())try{native('invalidate',{onlyIfChanged:true});}catch{cancelActiveRequest();}});return;}invalidatePending();},true);
  window.addEventListener('pagehide',()=>{stopped=true;clearInterval(retry);cancelActiveRequest();try{native(config?.platform?.startsWith('whatsapp')?'dispose':'disable');}catch{}},{once:true});
})();
