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
  const sameMedia=(a,b)=>a?.chat===b?.chat&&a?.collection===b?.collection&&a?.peer===b?.peer&&a?.items.length===b?.items.length&&a?.items.every((item,index)=>{const next=b.items[index];return item.model===next.model&&item.prep===next.prep&&item.attachment===next.attachment&&item.caption===next.caption;});
  let state=own(window,SLOT);
  const signalCancel=id=>{try{window.postMessage({type:'free-rebuild-caption-cancelled-v1',requestId:id},location.origin);}catch{}};
  const restoreHook=hook=>{if(own(hook.object,hook.key)!==hook.wrapper)return;if(hook.descriptor)Object.defineProperty(hook.object,hook.key,hook.descriptor);else delete hook.object[hook.key];};
  const rejectPending=reason=>{if(state)for(const request of [...state.pending.values()])if(request.phase!=='submitting'){clearTimeout(request.timer);state.pending.delete(request.id);request.reject(new Error(reason));signalCancel(request.id);}};
  const disable=()=>{if(!state)return;state.enabled=false;state.manualScope=null;state.readManualScope=null;state.handoffs=new WeakMap();if(state.previewGuard){for(const event of ['click','keydown'])window.removeEventListener(event,state.previewGuard,true);state.previewGuard=null;}state.manualReady=false;rejectPending('附件页面或配置已变化，未继续发送');for(const hook of state.hooks)restoreHook(hook);state.hooks=[];for(const [event,listener]of state.listeners)try{state.root.removeEventListener(event,listener);}catch{}state.listeners=[];for(const [socket,event,listener]of state.socketBindings||[])try{Reflect.apply(field(socket,'off'),socket,[event,listener]);}catch{}state.socketBindings=[];state.socket=null;};
  if(!command||command.action==='disable'){disable();return {state:'paused'};}
  if(command.action==='configure'){
    if(!['whatsapp','whatsapp-pure','telegram-k'].includes(command.platform)||typeof command.pageToken!=='string'||!/^[-\w]{8,100}$/.test(command.pageToken)||!Number.isSafeInteger(command.configRevision)||command.configRevision<1){disable();return {state:'unavailable'};}
    if(!state||state.pageToken!==command.pageToken||state.platform!==command.platform){disable();state={platform:command.platform,pageToken:command.pageToken,configRevision:0,enabled:false,pending:new Map(),handoffs:new WeakMap(),hooks:[],listeners:[],socketBindings:[],gestureUntil:0,epoch:0};Object.defineProperty(window,SLOT,{value:state,configurable:true,writable:true});}
    if(state.configRevision!==command.configRevision){rejectPending('附件翻译配置已变化');state.gestureUntil=0;state.manualScope=null;state.configRevision=command.configRevision;}
    state.enabled=command.enabled===true;state.outgoing=command.outgoing===true;state.prohibitChinese=command.prohibitChinese===true;state.conversationKey=typeof command.conversationKey==='string'?command.conversationKey:'';
    if(!state.enabled){disable();return {state:'paused'};}
  }
  if(!state?.enabled||command.pageToken!==state.pageToken||command.configRevision!==state.configRevision)return {state:'unavailable'};
  if(command.action==='invalidate'){
    if(command.onlyIfChanged===true&&[...state.pending.values()].every(request=>request.phase==='submitting'||request.current()))return {state:'idle'};
    state.epoch++;state.gestureUntil=0;state.manualScope=null;rejectPending('附件或附言已变化，请重新点击发送');return {state:'cancelled'};
  }
  if(command.action==='arm'){
    if(state.platform!=='telegram-k'){
      const scope=state.readManualScope?.();if(!scope)return {state:'unavailable'};
      if(state.manualScope&&!sameMedia(state.manualScope,scope)){state.epoch++;rejectPending('附件或附言已变化，请重新点击发送');}
      if(!sameMedia(state.manualScope,scope))state.manualScope=scope;
    }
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
    if(command.ok!==true||!request.current()||typeof command.text!=='string'||!command.text.trim()||command.text.length>12000){state.pending.delete(request.id);request.reject(new Error('附件附言翻译未完成，原附件和附言已保留'+(typeof command.error==='string'&&command.error.trim()?'：'+command.error.slice(0,2000):'')));return {state:'blocked'};}
    request.phase='submitting';request.resolve(command.text);return {state:'approved'};
  }
  if(command.action!=='configure')return {state:'unavailable'};
  const wa=state.platform!=='telegram-k';
  if(wa?location.origin!=='https://web.whatsapp.com':location.origin!=='https://web.telegram.org'||!/^\/k(?:\/|$)/.test(location.pathname)){disable();return {state:'unavailable'};}
  if(wa){
    state.manualReady=false;
    if(!state.previewGuard){
      const guard=event=>{
        if(!state.enabled||!event.isTrusted||state.manualReady&&hookCurrent(state.modelHook)&&hookCurrent(state.prepHook))return;
        let props,enterProps;const visited=new Set();
        for(let node=event.target,depth=0;node&&depth<25;node=node.parentElement,depth++){
          const key=Object.getOwnPropertyNames(node).find(key=>key.startsWith('__reactFiber$'));let fiber=key&&own(node,key);
          for(let count=0;fiber&&count<100&&!visited.has(fiber);fiber=field(fiber,'return'),count++){
            visited.add(fiber);const current=field(fiber,'memoizedProps');
            if(typeof field(current,'onEnter')==='function'&&typeof field(current,'enterIsNewLine')==='boolean')enterProps=current;
            if(field(current,'theme')==='ATTACH'&&typeof field(current,'onSendMedia')==='function'&&typeof field(field(current,'mediaCollection'),'getModelsArray')==='function'&&/^\d+(?:-\d+)?@(?:c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/.test(wid(field(field(current,'chat'),'id')||field(field(current,'chat'),'__x_id')))){props=current;break;}
          }
          if(props)break;
        }
        if(!props)return;
        const button=event.target?.closest?.('button,[role="button"]'),sendButton=button&&button.querySelector?.('[data-icon="send"],[data-icon="wds-ic-send-filled"]');
        let submit=event.type==='click'&&!!sendButton;
        if(event.type==='keydown'){
          if(sendButton&&['Enter',' '].includes(event.key))submit=true;
          else if(event.key==='Enter'&&field(enterProps,'onEnter')===field(props,'onSendMedia')){const modified=event.ctrlKey||event.altKey||event.shiftKey;submit=field(enterProps,'enterIsNewLine')?!!(modified||event.metaKey):!modified;}
        }
        if(!submit)return;
        let needsProtection=true;
        try{const collection=field(props,'mediaCollection'),models=Reflect.apply(field(collection,'getModelsArray'),collection,[]);if(!Array.isArray(models))throw new Error('附件集合不可用');needsProtection=models.some(model=>{const caption=field(model,'caption');return caption!=null&&(typeof caption!=='string'||state.outgoing&&!!caption.trim()||state.prohibitChinese&&/\p{Script=Han}/u.test(caption));});}catch{}
        if(!needsProtection)return;
        event.preventDefault();event.stopImmediatePropagation();window.postMessage({type:'free-rebuild-caption-unavailable-v1'},location.origin);
      };
      state.previewGuard=guard;for(const event of ['click','keydown'])window.addEventListener(event,guard,true);
    }
  }
  const install=(object,key,describe,kind='prep')=>{
    const existing=state.hooks.find(hook=>hook.object===object&&hook.key===key&&own(object,key)===hook.wrapper);
    if(existing){if(hookCurrent(existing)){existing.describe=describe;return existing;}restoreHook(existing);state.hooks=state.hooks.filter(hook=>hook!==existing);}
    if(!object)return false;
    const descriptor=Object.getOwnPropertyDescriptor(object,key),source=method(object,key),original=source?.descriptor.value;
    if(typeof original!=='function'||descriptor&&descriptor.writable===false&&descriptor.configurable===false||!descriptor&&!Object.isExtensible(object))return false;
    const hook={object,key,descriptor,source,original,describe,wrapper:null};
    const wrapper=function(...args){
      if(wa){const options=field(args[0],'options'),caption=field(options,'caption');if(field(options,'forwardedFromWeb')===true||caption==null||typeof caption==='string'&&!caption.trim())return Reflect.apply(original,this,args);}
      if(wa&&kind==='prep'){
        const options=field(args[0],'options'),approval=options&&state.handoffs.get(options);
        if(approval){state.handoffs.delete(options);if(!approval.current(this,args[0]))return Promise.reject(new Error('手动附件批准、原生方法或聊天对象已变化，未继续发送'));return Reflect.apply(original,this,args);}
      }
      const info=hook.describe(this,args);if(info===null||!state.enabled)return Reflect.apply(original,this,args);
      if(info&&info.options.caption==null)return Reflect.apply(original,this,args);
      if(!info||typeof info.options.caption!=='string'||info.options.caption.length>12000)return Promise.reject(new Error('附件目标或附言未可靠识别，未继续发送'));
      if(!info.options.caption.trim())return Reflect.apply(original,this,args);
      if(!state.outgoing){
        if(state.prohibitChinese&&/\p{Script=Han}/u.test(info.options.caption))return Promise.reject(new Error('附言含汉字，已阻止发送；请修改附言或关闭“禁止发中文”'));
        return Reflect.apply(original,this,args);
      }
      if((wa?!info.armed:Date.now()>state.gestureUntil)||state.pending.size>=50||[...state.pending.values()].some(request=>request.kindKey===info.kindKey))return Promise.reject(new Error('请等待当前附件处理完成，再明确点击发送'));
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
        const cleanup=info.handoff?.(translated,contextCurrent);
        try{return Reflect.apply(original,receiver,args);}finally{cleanup?.();}
      }).finally(()=>{clearTimeout(request.timer);if(state.pending.get(id)===request)state.pending.delete(id);});
    };
    Object.defineProperty(wrapper,ORIGINAL,{value:original});
    Object.defineProperty(object,key,descriptor?{...descriptor,value:wrapper}:{value:wrapper,configurable:true,writable:true});hook.wrapper=wrapper;state.hooks.push(hook);return hook;
  };
  try{
    if(wa){
      const loader=own(window,'require')||own(window,'importFn');if(typeof loader!=='function')return {state:'unavailable'};
      let modelPrototype,prepPrototype,prefs,socket,dependencies=false,modelHook,prepHook;
      try{modelPrototype=field(field(Reflect.apply(loader,window,['WAWebAttachMediaModel']),'AttachMedia'),'prototype');}catch{}
      try{const prepModule=Reflect.apply(loader,window,['WAWebMediaPrep']);prepPrototype=field(typeof prepModule==='function'?prepModule:field(prepModule,'default'),'prototype');prefs=Reflect.apply(loader,window,['WAWebUserPrefsMeUser']);socket=field(Reflect.apply(loader,window,['WAWebSocketModel']),'Socket');dependencies=!!socket&&typeof field(socket,'on')==='function'&&typeof field(socket,'off')==='function';}catch{}
      if(dependencies&&state.socket!==socket){
        state.epoch++;state.gestureUntil=0;state.manualScope=null;rejectPending('登录连接已变化');
        for(const [old,event,listener]of state.socketBindings)try{Reflect.apply(field(old,'off'),old,[event,listener]);}catch{}
        for(const hook of state.hooks)restoreHook(hook);state.hooks=[];state.socketBindings=[];state.socket=socket;
        for(const event of ['change:state','change:hasSynced']){const listener=()=>{state.epoch++;state.gestureUntil=0;state.manualScope=null;rejectPending('登录连接已变化');};Reflect.apply(field(socket,'on'),socket,[event,listener]);state.socketBindings.push([socket,event,listener]);}
      }
      const owner=()=>{const fn=field(prefs,'getMaybeMePnUser');return typeof fn==='function'?wid(Reflect.apply(fn,prefs,[])):'';};
      state.readManualScope=()=>{
        const peer=state.conversationKey.slice(state.platform.length+1),chats=field(Reflect.apply(loader,window,['WAWebCollections']),'Chat'),get=field(chats,'get');
        if(typeof get!=='function')return null;
        const chat=Reflect.apply(get,chats,[peer]),collection=field(chat,'attachMediaContents'),models=field(collection,'getModelsArray');if(typeof models!=='function')return null;
        const values=Reflect.apply(models,collection,[]);if(!Array.isArray(values)||!values.length)return null;
        return {chat,collection,peer,items:values.map(model=>({model,prep:field(model,'mediaPrep'),attachment:field(model,'originalAttachment'),caption:field(model,'caption')}))};
      };
      // AttachMedia is the positive manual source even when its active UI
      // collection has already disappeared. Unknown shared Prep calls remain
      // native; they never acquire this one-use model -> Prep approval.
      modelHook=install(modelPrototype,'sendToChat',(receiver,args)=>{
        const input=args[0],options=field(input,'options'),chat=field(input,'chat'),peer=wid(field(chat,'id')||field(chat,'__x_id')),user=owner(),prep=field(receiver,'mediaPrep'),attachment=field(receiver,'originalAttachment'),caption=field(receiver,'caption'),data=field(prep,'mediaData');
        if(!dependencies||!hookCurrent(prepHook)||!Object.prototype.isPrototypeOf.call(modelPrototype,receiver)||!input||!options||!/^\d+(?:-\d+)?@(?:c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/.test(peer)||!/^\d+@(?:c\.us|s\.whatsapp\.net|lid)$/.test(user)||!prep||!data)return false;
        const scope=state.manualScope,bound=scope?.chat===chat&&scope.items.find(item=>item.model===receiver&&item.prep===prep&&item.attachment===attachment&&item.caption===caption);
        const current=()=>{const next=state.readManualScope();return state.manualScope===scope&&(!next||sameMedia(scope,next))&&hookCurrent(modelHook)&&hookCurrent(prepHook)&&field(receiver,'sendToChat')===modelHook.wrapper&&field(prep,'sendToChat')===prepHook.wrapper&&field(receiver,'mediaPrep')===prep&&field(receiver,'originalAttachment')===attachment&&field(receiver,'caption')===caption&&field(prep,'mediaData')===data&&owner()===user&&(own(window,'require')||own(window,'importFn'))===loader&&field(Reflect.apply(loader,window,['WAWebSocketModel']),'Socket')===socket&&field(socket,'state')==='CONNECTED'&&field(socket,'hasSynced')===true&&field(input,'chat')===chat&&field(input,'options')===options&&wid(field(chat,'id')||field(chat,'__x_id'))===peer;};
        return{options,peer,armed:!!bound,kind:peer.endsWith('@g.us')?'group':peer.endsWith('@newsletter')?'channel':'private',kindKey:prep,current,handoff:(text,contextCurrent)=>{
          const approval={current:(target,next)=>target===prep&&field(next,'chat')===chat&&field(next,'options')===options&&options.caption===text&&contextCurrent()&&!(state.prohibitChinese&&/\p{Script=Han}/u.test(text))};state.handoffs.set(options,approval);
          return()=>{if(state.handoffs.get(options)===approval)state.handoffs.delete(options);};
        }};
      },'model');
      state.modelHook=modelHook;state.prepHook=null;
      if(!dependencies)return {state:'unavailable'};
      prepHook=install(prepPrototype,'sendToChat',(receiver,args)=>{
        const input=args[0],options=field(input,'options'),chat=field(input,'chat'),peer=wid(field(chat,'id')||field(chat,'__x_id')),user=owner(),data=field(receiver,'mediaData');
        const scope=state.manualScope,active=state.readManualScope(),bound=scope?.chat===chat&&scope.items.find(item=>item.prep===receiver),media=bound||active?.chat===chat&&active.items.find(item=>item.prep===receiver);
        if(!media)return null;
        if(!input||!options||!/^\d+(?:-\d+)?@(?:c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/.test(peer)||!/^\d+@(?:c\.us|s\.whatsapp\.net|lid)$/.test(user)||!data)return false;
        // The native AttachMediaFlow clears chat.attachMediaContents after its
        // synchronous handoff. Bind the captured models, never require that UI
        // collection to remain active while a translation is in flight.
        const batchCurrent=()=>{const next=state.readManualScope();return !next||sameMedia(scope,next);};
        return {options,peer,armed:!!bound,kind:peer.endsWith('@g.us')?'group':peer.endsWith('@newsletter')?'channel':'private',kindKey:receiver,current:()=>state.manualScope===scope&&batchCurrent()&&field(media.model,'mediaPrep')===receiver&&field(media.model,'originalAttachment')===media.attachment&&field(media.model,'caption')===media.caption&&owner()===user&&(own(window,'require')||own(window,'importFn'))===loader&&field(Reflect.apply(loader,window,['WAWebSocketModel']),'Socket')===socket&&field(socket,'state')==='CONNECTED'&&field(socket,'hasSynced')===true&&field(receiver,'mediaData')===data&&field(input,'chat')===chat&&field(input,'options')===options&&wid(field(chat,'id')||field(chat,'__x_id'))===peer};
      });state.prepHook=prepHook;state.manualReady=!!modelHook&&!!prepHook;return {state:state.manualReady?'ready':'unavailable'};
    }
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
    if(!state.native&&!state.loading&&location.origin==='https://web.telegram.org'&&/^\/(?:a|z)(?:\/|$)/.test(location.pathname)){
      const declared=(selector,attribute,path)=>[...document.querySelectorAll(selector)].some(node=>{const value=node.getAttribute(attribute);return value&&new URL(value,location.href).href===location.origin+path;});
      const entry='/a/assets/index-NeLJdjHU.js',module='/a/assets/InputText-uDC29-rO.js';
      if(declared('script[type="module"][src]','src',entry)&&declared('link[rel="modulepreload"][href]','href',module)){
        state.loading=true;const owner=state;
        (async()=>{const namespace=await import(location.origin+module);if(own(window,SLOT)===owner&&typeof own(namespace,'Xp')==='function'&&typeof own(namespace,'Po')==='function')owner.native=namespace;})().catch(()=>{}).finally(()=>{owner.loading=false;});
      }
    }
    return{state:state.native?'ready':'waiting'};
  }
  if(!state?.enabled||command.pageToken!==state.pageToken||command.configRevision!==state.revision)return{state:'unavailable'};
  if(command.action==='invalidate'){invalidate();return{state:'cancelled'};}
  const blocked=error=>({state:'blocked',error});
  const preview=()=>{
    if(location.origin!=='https://web.telegram.org'||!/^\/(?:a|z)(?:\/|$)/.test(location.pathname)||!state.native)return null;
    const input=document.getElementById('caption-input-text'),root=input?.closest('.Modal.open'),element=input?.querySelector('.ProseMirror[contenteditable="true"]'),button=input?.nextElementSibling?.querySelector('button'),drop=root?.querySelector('[data-dropzone]'),attachments=drop?.querySelector(':scope > .custom-scroll');
    if(!root||!element||!button||button.disabled||!attachments?.children.length||!element.getClientRects().length)return null;
    const editor=own(element,'editor'),view=field(editor,'view'),doc=field(field(editor,'state'),'doc'),getText=field(editor,'getText'),commands=field(editor,'commands');
    if(!editor||field(editor,'isDestroyed')!==false||field(view,'dom')!==element||!doc||typeof getText!=='function'||typeof field(commands,'setContent')!=='function')return null;
    const api=state.native,global=api.Xp(),list=api.Po(global),ownerId=field(global,'currentUserId'),owner=field(field(field(global,'users'),'byId'),ownerId),peer=String(field(list,'chatId')??''),reader=own(window,Symbol.for('flyme.telegram.context.v1')),read=field(reader,'read'),context=typeof read==='function'?Reflect.apply(read,reader,['telegram-z',peer]):null;
    if(field(field(global,'auth'),'state')!=='authorizationStateReady'||typeof ownerId!=='string'||! /^[1-9]\d{0,19}$/.test(ownerId)||field(owner,'id')!==ownerId||field(owner,'isSelf')!==true||context?.state!=='matched'||context.id!==peer||!['private','group','channel'].includes(context.type)||state.conversationKey!=='telegram-z:'+peer)return null;
    const media=[...attachments.children].map(node=>({node,items:[...node.querySelectorAll('img[src],video[src],source[src]')].map(item=>({node:item,src:item.getAttribute('src')}))}));
    return{root,input,element,button,attachments,media,editor,doc,api,list,owner,ownerId,peer,revision:state.revision,kind:context.type,text:Reflect.apply(getText,editor,[{blockSeparator:'\n'}]),sendCombo:field(field(field(global,'sharedState'),'settings'),'messageSendKeyCombo')};
  };
  const same=(left,right)=>left&&right&&left.root===right.root&&left.input===right.input&&left.element===right.element&&left.button===right.button&&left.attachments===right.attachments&&left.editor===right.editor&&left.doc===right.doc&&left.api===right.api&&left.list===right.list&&left.owner===right.owner&&left.ownerId===right.ownerId&&left.peer===right.peer&&left.revision===right.revision&&left.kind===right.kind&&left.text===right.text&&left.media.length===right.media.length&&left.media.every((value,index)=>{const next=right.media[index];return value.node===next.node&&value.items.length===next.items.length&&value.items.every((item,index)=>item.node===next.items[index].node&&item.src===next.items[index].src);});
  try{
    if(command.action==='inspect'){
      const current=preview();if(!current)return blocked('附件附言编辑器尚未就绪，请等待页面完成后再发送');
      if(command.keyboard&&current.sendCombo!=='enter'&&!(current.sendCombo==='ctrl-enter'&&command.modifier))return{state:'bypass'};
      if(state.approved){const approved=state.approved;state.approved=null;if(!same(approved,current))return blocked('附言回填后附件、草稿、账号、聊天对象或配置已变化；请核对后重新发送');return state.prohibitChinese&&/\p{Script=Han}/u.test(current.text)?blocked('译文仍含汉字，已阻止发送'):{state:'bypass'};}
      if(!current.text.trim())return{state:'bypass'};
      const chinese=/\p{Script=Han}/u.test(current.text);
      if(state.pending||command.busy)return blocked('附言正在翻译，请等待译文出现后再次发送');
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
  }catch{return blocked('附件原生编辑器状态不可用，未继续发送');}
  return{state:'unavailable'};
}

(function startManualCaptionAdapter(){
  const {ipcRenderer,contextBridge}=require('electron');
  if(process.isMainFrame===false||window.top!==window)return;
  let config=null,stopped=false,busy=false,retry=null,activeRequest=null;
  const native=(action,extra={})=>contextBridge.executeInMainWorld({func:config?.platform==='telegram-z'?reconcileTelegramZCaptionInMainWorld:reconcileManualCaptionsInMainWorld,args:[{action,platform:config?.platform,pageToken:config?.pageToken,configRevision:config?.configRevision,conversationKey:config?.conversationKey,outgoing:config?.translation?.outgoing===true,prohibitChinese:config?.translation?.prohibitChinese===true,enabled:(config?.translation?.outgoing===true||config?.translation?.prohibitChinese===true)&&!config?.settings?.readOnlyInspection,...extra}]});
  const supported=()=>!stopped&&['whatsapp','whatsapp-pure','telegram-k','telegram-z'].includes(config?.platform)&&!config.settings?.readOnlyInspection&&(config.translation?.outgoing===true||config.translation?.prohibitChinese===true);
  function configure(){if(!supported()){try{native('disable');}catch{}return;}try{native('configure');}catch{}}
  async function pump(){
    if(busy||!supported())return;busy=true;
    try{while(supported()){
      const request=native('next');if(request?.state!=='pending')break;
      const snapshot=config,capability={pageToken:config.pageToken,configRevision:config.configRevision,requestId:request.requestId,conversationId:request.conversationId,conversationKey:config.platform+':'+request.conversationId,conversationType:request.conversationType,text:request.text};
      activeRequest=capability;
      let response,error;try{response=await ipcRenderer.invoke('free:chat:caption',capability);}catch(reason){error=String(reason?.message||reason);}finally{if(activeRequest===capability)activeRequest=null;}
      if(snapshot.pageToken!==config?.pageToken||snapshot.configRevision!==config?.configRevision||!supported())continue;
      native('resolve',{requestId:request.requestId,ok:typeof response?.text==='string',text:response?.text,error});
    }}catch{}finally{busy=false;}
  }
  const cancelActiveRequest=()=>{if(activeRequest)ipcRenderer.send('free:chat:caption-cancel',{pageToken:activeRequest.pageToken,requestId:activeRequest.requestId});};
  ipcRenderer.on('free:chat:config',(_event,payload)=>{if(activeRequest&&(payload?.pageToken!==activeRequest.pageToken||payload?.configRevision!==activeRequest.configRevision))cancelActiveRequest();config=payload;configure();clearInterval(retry);retry=supported()?setInterval(configure,3000):null;});
  window.addEventListener('message',event=>{
    if(event.source!==window)return;
    if(event.data?.type==='free-rebuild-caption-pending-v1')pump();
    else if(event.data?.type==='free-rebuild-caption-unavailable-v1'&&supported()){const conversationKey=config.conversationKey||'';ipcRenderer.send('free:chat:blocked-send',{pageToken:config.pageToken,conversationKey,conversationId:conversationKey.startsWith(config.platform+':')?conversationKey.slice(config.platform.length+1):'',code:'caption-protection-unavailable'});}
    else if(event.data?.type==='free-rebuild-caption-cancelled-v1'&&activeRequest?.requestId===event.data.requestId)ipcRenderer.send('free:chat:caption-cancel',{pageToken:activeRequest.pageToken,requestId:activeRequest.requestId});
  });
  const captionNotice=(root,message)=>{let node=root?.querySelector('[data-flyme-caption-status]');if(root&&!node){node=document.createElement('p');node.dataset.flymeCaptionStatus='';node.setAttribute('role','status');root.querySelector('#caption-input-text')?.parentElement?.append(node);}if(node)node.textContent=message;};
  async function stageTelegramCaption(request,root){
    if(busy)return;busy=true;const capability={pageToken:config.pageToken,configRevision:config.configRevision,requestId:request.requestId,conversationId:request.conversationId,conversationKey:config.platform+':'+request.conversationId,conversationType:request.conversationType,text:request.text},current=()=>supported()&&config.pageToken===capability.pageToken&&config.configRevision===capability.configRevision;activeRequest=capability;
    captionNotice(root,'正在翻译附言…');
    try{const response=await ipcRenderer.invoke('free:chat:caption',capability);if(!current())return;const staged=native('stage',{requestId:request.requestId,text:response?.text});captionNotice(root,staged?.state==='staged'?'译文已写入，请再次发送':staged?.error||'译文未写入，未发送附件');}
    catch(error){if(current()){native('invalidate');captionNotice(root,String(error?.message||error));}}
    finally{if(activeRequest===capability)activeRequest=null;busy=false;}
  }
  for(const type of ['click','keydown'])window.addEventListener(type,event=>{
    if(!event.isTrusted||!supported()||type==='keydown'&&(!['Enter',' '].includes(event.key)||event.isComposing||event.keyCode===229||event.repeat||event.shiftKey))return;
    configure();
    if(config.platform==='telegram-z'){
      const input=document.getElementById('caption-input-text'),root=input?.closest('.Modal.open'),wrapper=input?.nextElementSibling,button=wrapper?.querySelector('button'),menuItem=event.target?.closest?.('.CustomSendMenu_items .MenuItem'),menuSend=menuItem&&wrapper?.contains(menuItem);
      if(!root)return;
      if(type==='click'){if(!button?.contains(event.target)&&!menuSend)return;}
      else if(!menuSend&&(event.key!=='Enter'||!input.contains(event.target)&&(event.target?.tagName==='INPUT'||event.target?.tagName==='TEXTAREA'||event.target?.isContentEditable)))return;
      let result;try{result=native('inspect',{keyboard:type==='keydown'&&!menuSend,modifier:event.ctrlKey||event.metaKey,busy});}catch{result={state:'blocked',error:'附件附言检查失败，未发送'};}
      if(result?.state==='bypass')return;
      event.preventDefault();event.stopImmediatePropagation();
      if(result?.state==='pending')void stageTelegramCaption(result,root);else captionNotice(root,result?.error||'附件页面尚未就绪，请稍后再发送');return;
    }
    if(type!=='keydown'||event.key==='Enter')try{native('arm');}catch{}
  },true);
  window.addEventListener('input',event=>{if(!event.isTrusted||!supported())return;if(config.platform.startsWith('whatsapp')){queueMicrotask(()=>{if(supported())try{native('invalidate',{onlyIfChanged:true});}catch{}});return;}try{native('invalidate');if(config.platform==='telegram-z')cancelActiveRequest();}catch{}},true);
  window.addEventListener('pagehide',()=>{stopped=true;clearInterval(retry);cancelActiveRequest();try{native('disable');}catch{}},{once:true});
})();
