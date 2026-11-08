'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{randomUUID}=require('node:crypto');
const source=fs.readFileSync(require.resolve('../src/caption-preload.cjs'),'utf8'),pageSource=source.slice(0,source.indexOf('(function startManualCaptionAdapter'));
const contextSource=fs.readFileSync(require.resolve('../src/telegram-context-preload.cjs'),'utf8'),contextPageSource=contextSource.slice(0,contextSource.indexOf('(function startTelegramContextAdapter'));
const plain=value=>JSON.parse(JSON.stringify(value));
function fixture(t,platform='whatsapp',{inheritedInvoke=false,inheritedModel=false,mediaExport='direct',peerKind='private'}={}){
  const calls=[],notifications=[],events=new Map(),pageEvents=new Map(),owner={value:'16660000000@c.us'},peer=platform==='telegram-k'?(peerKind==='private'?'123456':'-123456'):'15550000000@lid';
  class Prep{constructor(){this.mediaData={};}sendToChat(input){calls.push({receiver:this,input,caption:input.options.caption});return Promise.resolve({sent:true});}}
  const prep=new Prep(),chat={id:{_serialized:peer}},options={caption:'公开附言'};
  const originalAttachment={},modelCalls=[];
  class AttachMedia{constructor(){this.mediaPrep=prep;this.caption=options.caption;this.originalAttachment=originalAttachment;}sendToChat(input){modelCalls.push({receiver:this,input});return this.mediaPrep.sendToChat(input);}}
  if(inheritedModel){const sendToChat=AttachMedia.prototype.sendToChat;delete AttachMedia.prototype.sendToChat;Object.setPrototypeOf(AttachMedia.prototype,{sendToChat});}
  const mediaModel=new AttachMedia(),mediaModels=[mediaModel],attachMediaContents={getModelsArray:()=>mediaModels};
  if(platform!=='telegram-k')chat.attachMediaContents=attachMediaContents;
  const nativePeer={_:peerKind==='private'?'user':'channel',id:123456,pFlags:peerKind==='group'?{megagroup:true}:peerKind==='channel'?{broadcast:true}:{}};
  const proxy={mirrors:{peers:{[peer]:nativePeer}},getTabState:()=>({accountNumber:1}),invoke(...args){calls.push({args,caption:args[1]?.args?.[0]?.caption});return Promise.resolve({sent:true});}};
  if(inheritedInvoke){const invoke=proxy.invoke;delete proxy.invoke;Object.setPrototypeOf(proxy,{invoke});}
  const root={myId:987654,addEventListener(name,fn){events.set(name,fn);},removeEventListener(name,fn){if(events.get(name)===fn)events.delete(name);}};
  const socketEvents=new Map(),socket={state:'CONNECTED',hasSynced:true,on(name,fn){socketEvents.set(name,fn);},off(name,fn){if(socketEvents.get(name)===fn)socketEvents.delete(name);}};
  const window={require:name=>name==='WAWebAttachMediaModel'?{AttachMedia}:name==='WAWebMediaPrep'?(mediaExport==='direct'?Prep:{default:Prep}):name==='WAWebCollections'?{Chat:{get:()=>chat}}:name==='WAWebSocketModel'?{Socket:socket}:name==='WAWebUserPrefsMeUser'?{getMaybeMePnUser:()=>({_serialized:owner.value})}:(()=>{throw Error('Unknown native module');})(),apiManagerProxy:proxy,rootScope:root,postMessage:value=>notifications.push(value),addEventListener(name,listener){if(!pageEvents.has(name))pageEvents.set(name,[]);pageEvents.get(name).push(listener);},removeEventListener(name,listener){pageEvents.set(name,(pageEvents.get(name)||[]).filter(value=>value!==listener));}};window.top=window;
  const context=vm.createContext({window,location:{origin:platform==='telegram-k'?'https://web.telegram.org':'https://web.whatsapp.com',pathname:platform==='telegram-k'?'/k/':'/'},crypto:{randomUUID},setTimeout,clearTimeout,console});
  vm.runInContext(contextPageSource,context);context.installTelegramContextReaderInMainWorld();vm.runInContext(pageSource,context);const page=context.reconcileManualCaptionsInMainWorld;
  const command=(action,extra={})=>page({action,platform,pageToken:'caption-test-page',configRevision:1,conversationKey:platform+':'+peer,enabled:true,outgoing:true,prohibitChinese:false,...extra});
  assert.equal(command('configure').state,'ready');
  t.after(()=>command('disable'));
  const invoke=()=>platform==='telegram-k'?proxy.invoke('manager',{name:'appMessagesManager',method:'sendGrouped',args:[{peerId:Number(peer),caption:options.caption,sendFileDetails:[]}],accountNumber:1},false):prep.sendToChat({chat,options});
  const invokeModel=()=>mediaModel.sendToChat({chat,options});
  return {command,page,window,context,owner,proxy,root,events,pageEvents,calls,notifications,prep,chat,options,peer,invoke,invokeModel,Prep,AttachMedia,modelCalls,socket,socketEvents,nativePeer,mediaModel,mediaModels,attachMediaContents,originalAttachment};
}

function startupFixture(t,platform='whatsapp'){
  const h=fixture(t,platform),listeners=h.pageEvents,ipcListeners=new Map(),nativeCommands=[],requests=[],sent=[],intervals=new Map();let sequence=0;
  const dispatch=(type,event)=>{for(const listener of listeners.get(type)||[]){listener(event);if(event.stopped)break;}};
  h.window.addEventListener=(type,listener)=>{if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(listener);};
  h.window.postMessage=value=>{h.notifications.push(value);queueMicrotask(()=>dispatch('message',{source:h.window,data:value}));};
  const electron={ipcRenderer:{on:(channel,listener)=>ipcListeners.set(channel,listener),send:(channel,payload)=>sent.push({channel,payload:plain(payload)}),invoke:(channel,payload)=>new Promise((resolve,reject)=>requests.push({channel,payload:plain(payload),resolve,reject}))},contextBridge:{executeInMainWorld:({func,args})=>{nativeCommands.push(plain(args[0]));return Reflect.apply(func,undefined,args);}}};
  Object.assign(h.context,{process:{isMainFrame:true},queueMicrotask,require:name=>{assert.equal(name,'electron');return electron;},setInterval:listener=>{const id=++sequence;intervals.set(id,listener);return id;},clearInterval:id=>intervals.delete(id)});
  // The production startup and main-world function both run unchanged. These
  // explicit callback inputs exercise event filtering, not real trusted input.
  vm.runInContext(source.slice(source.indexOf('(function startManualCaptionAdapter')),h.context);
  const config={platform,pageToken:'caption-test-page',configRevision:1,conversationKey:platform+':'+h.peer,translation:{outgoing:true,prohibitChinese:false},settings:{readOnlyInspection:false}};
  ipcListeners.get('free:chat:config')({},config);
  t.after(()=>{dispatch('pagehide',{});assert.equal(intervals.size,0);});
  return {...h,dispatch,nativeCommands,requests,sent,ipcListeners,config};
}

test('双WA无附言共享调用在owner与多目标识别前严格透传原Promise、receiver及args',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const caption of [undefined,null,'',' \n\t'])for(const shape of ['missing-owner','multiple-targets'])await t.test(`${platform}/${String(caption)}/${shape}`,async t=>{
    const h=fixture(t,platform),nativeCalls=[],nativePromise=Promise.resolve({native:true});
    h.command('disable');h.Prep.prototype.sendToChat=function(...args){nativeCalls.push({receiver:this,args});return nativePromise;};h.command('configure');
    const input={chat:shape==='multiple-targets'?[h.chat,{id:{_serialized:'19990000000@g.us'}}]:h.chat,options:{caption}},extra={publicNativeExtra:true},args=[input,extra,123];
    if(shape==='missing-owner')h.owner.value='';
    const result=h.prep.sendToChat(...args);result?.catch(()=>{});
    assert.equal(result,nativePromise,'无附言必须返回完全相同的原生Promise');await result;
    assert.equal(nativeCalls.length,1);assert.equal(nativeCalls[0].receiver,h.prep);
    for(let index=0;index<args.length;index++)assert.equal(nativeCalls[0].args[index],args[index]);
    assert.equal(input.options.caption,caption);assert.equal(h.command('next').state,'idle');assert.equal(h.notifications.length,0,'无附言不得排队或请求翻译');
  });
});

test('双WA生产startup保留IPC具体错误到resolve及原生拒绝，原附言不变且不发送',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])await t.test(platform,async t=>{
    const h=startupFixture(t,platform),detail='Public fixture provider 429: request limit reached';h.command('arm');
    const operation=h.invoke(),rejection=assert.rejects(operation,error=>{assert.ok(error.message.includes(detail),error.message);return true;});
    await new Promise(setImmediate);assert.equal(h.requests.length,1);assert.equal(h.requests[0].channel,'free:chat:caption');
    h.requests[0].reject(new Error(detail));await rejection;
    const resolved=h.nativeCommands.find(command=>command.action==='resolve');assert.equal(resolved.ok,false);assert.equal(resolved.error,detail);
    assert.equal(h.calls.length,0);assert.equal(h.options.caption,'公开附言');assert.equal(h.window[Symbol.for('free.rebuild.caption.v1')].pending.size,0);
  });
});

test('双WA附言IPC等待时重发等价配置仍按pageToken和revision完成一次原生提交',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])await t.test(platform,async t=>{
    const h=startupFixture(t,platform);h.command('arm');const operation=h.invoke(),settled=operation.then(result=>({result}),error=>({error}));
    try{
      await new Promise(setImmediate);assert.equal(h.requests.length,1);
      h.ipcListeners.get('free:chat:config')({},plain(h.config));
      h.requests[0].resolve({text:'Approved after equivalent config'});await new Promise(setImmediate);
      assert.equal(h.nativeCommands.filter(command=>command.action==='resolve').length,1,'等价配置不能丢失附言响应');
      assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'Approved after equivalent config');assert.deepEqual(await settled,{result:{sent:true}});
      assert.equal(h.window[Symbol.for('free.rebuild.caption.v1')].pending.size,0);
    }finally{h.command('disable');await settled;}
  });
});

test('双WA原生转发即使有附言、目标不同、owner未知、未arm或另有pending也严格透传',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const mode of ['foreign-target','unknown-owner','unarmed','other-pending'])await t.test(`${platform}/${mode}`,async t=>{
    const h=startupFixture(t,platform),nativeCalls=[],nativePromise=Promise.resolve({forwarded:true});let pending;
    h.command('disable');h.Prep.prototype.sendToChat=function(...args){nativeCalls.push({receiver:this,args});return nativePromise;};h.command('configure');
    try{
      if(mode==='other-pending'){h.command('arm');pending=h.invoke().then(result=>({result}),error=>({error}));await new Promise(setImmediate);assert.equal(h.requests.length,1);}
      if(mode==='unknown-owner')h.owner.value='';
      const before=h.requests.length,input={chat:mode==='foreign-target'?{id:{_serialized:'19990000000@g.us'}}:h.chat,options:{caption:'Public forwarded caption',forwardedFromWeb:true}},extra={originalForwardArgument:true},args=[input,extra];
      const result=h.prep.sendToChat(...args);result?.catch(()=>{});
      assert.equal(result,nativePromise,'原生转发不得被手动附言Promise替换');await result;await new Promise(setImmediate);
      assert.equal(nativeCalls.length,1);assert.equal(nativeCalls[0].receiver,h.prep);for(let index=0;index<args.length;index++)assert.equal(nativeCalls[0].args[index],args[index]);
      assert.equal(input.options.caption,'Public forwarded caption');assert.equal(h.requests.length,before,'转发不得新增附言IPC');
    }finally{h.command('disable');if(pending)await pending;for(const request of h.requests)request.resolve({text:'Discarded after cleanup'});await new Promise(setImmediate);}
  });
});

test('双WA不属于当前原生手动附件collection的Prep调用保留原Promise且不请求翻译',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const mode of ['foreign-prep','foreign-chat','empty-collection'])await t.test(`${platform}/${mode}`,async t=>{
    const h=startupFixture(t,platform),nativeCalls=[],nativePromise=Promise.resolve({native:true});
    h.command('disable');h.Prep.prototype.sendToChat=function(...args){nativeCalls.push({receiver:this,args});return nativePromise;};h.command('configure');
    if(mode==='empty-collection')h.mediaModels.length=0;
    const receiver=mode==='foreign-prep'?new h.Prep():h.prep,input={chat:mode==='foreign-chat'?{id:{_serialized:'19990000000@g.us'}}:h.chat,options:{caption:'Unrelated native caption'}},args=[input,{sameNativeArgument:true}];
    const result=receiver.sendToChat(...args);result?.catch(()=>{});
    assert.equal(result,nativePromise);await result;await new Promise(setImmediate);
    assert.equal(nativeCalls.length,1);assert.equal(nativeCalls[0].receiver,receiver);for(let index=0;index<args.length;index++)assert.equal(nativeCalls[0].args[index],args[index]);
    assert.equal(input.options.caption,'Unrelated native caption');assert.equal(h.requests.length,0);
  });
});

test('双WA没有活动原生附件collection时普通页面点击不会授予手动附言发送',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const mode of ['missing','empty'])await t.test(`${platform}/${mode}`,async t=>{
    const h=startupFixture(t,platform),state=h.window[Symbol.for('free.rebuild.caption.v1')];
    if(mode==='missing')h.chat.attachMediaContents=null;else h.mediaModels.length=0;
    h.dispatch('click',{isTrusted:true,target:{tagName:'BUTTON',id:'public-normal-page-action'}});
    assert.equal(state.gestureUntil,0);assert.equal(state.manualScope??null,null);assert.equal(h.requests.length,0);assert.equal(h.calls.length,0);
  });
});

test('双WA手动附言pending期间无关search input不取消请求，仍只提交一次',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])await t.test(platform,async t=>{
    const h=startupFixture(t,platform),state=h.window[Symbol.for('free.rebuild.caption.v1')];h.command('arm');const operation=h.invoke(),settled=operation.then(result=>({result}),error=>({error}));
    try{
      await new Promise(setImmediate);assert.equal(h.requests.length,1);const epoch=state.epoch,scope=state.manualScope;
      h.dispatch('input',{isTrusted:true,target:{tagName:'INPUT',id:'public-unrelated-search',value:'Public search'}});await new Promise(setImmediate);
      assert.equal(state.epoch,epoch);assert.equal(state.manualScope,scope);assert.equal(state.pending.size,1);assert.equal(h.sent.filter(entry=>entry.channel==='free:chat:caption-cancel').length,0);
      assert.ok(h.nativeCommands.some(command=>command.action==='invalidate'&&command.onlyIfChanged===true));
      h.requests[0].resolve({text:'Approved despite unrelated search'});assert.deepEqual(await settled,{result:{sent:true}});
      assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'Approved despite unrelated search');assert.equal(h.nativeCommands.filter(command=>command.action==='resolve').length,1);
    }finally{h.command('disable');await settled;for(const request of h.requests)request.resolve({text:'Discarded after cleanup'});}
  });
});

test('双WA原生附件model的caption、prep或originalAttachment实际变化后input取消旧请求',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const mode of ['caption','prep','attachment'])await t.test(`${platform}/${mode}`,async t=>{
    const h=startupFixture(t,platform),state=h.window[Symbol.for('free.rebuild.caption.v1')];h.command('arm');const operation=h.invoke(),settled=operation.then(result=>({result}),error=>({error}));
    try{
      await new Promise(setImmediate);assert.equal(h.requests.length,1);
      if(mode==='caption')h.mediaModel.caption=h.options.caption='User edited public caption';else if(mode==='prep')h.mediaModel.mediaPrep=new h.Prep();else h.mediaModel.originalAttachment={changedPublicAttachment:true};
      const retained=h.options.caption;h.dispatch('input',{isTrusted:true,target:{tagName:'DIV',isContentEditable:true,id:'public-native-caption-editor'}});await new Promise(setImmediate);
      const outcome=await settled;assert.match(outcome.error?.message??'',/附件或附言已变化/);assert.equal(state.pending.size,0);assert.equal(state.manualScope,null);assert.equal(h.calls.length,0);
      assert.equal(h.sent.filter(entry=>entry.channel==='free:chat:caption-cancel').length,1);h.requests[0].resolve({text:'Late obsolete translation'});await new Promise(setImmediate);
      assert.equal(h.calls.length,0);assert.equal(h.options.caption,retained,'取消后不能覆盖用户附言或调用原生发送');
    }finally{h.command('disable');await settled;for(const request of h.requests)request.resolve({text:'Discarded after cleanup'});}
  });
});

test('双WA原生合法清空attachMediaContents后captured模型未变仍可完成附言与提交',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])await t.test(platform,async t=>{
    const h=startupFixture(t,platform),state=h.window[Symbol.for('free.rebuild.caption.v1')];h.command('arm');const scope=state.manualScope,operation=h.invoke(),settled=operation.then(result=>({result}),error=>({error}));
    try{
      h.chat.attachMediaContents=null;await new Promise(setImmediate);assert.equal(h.requests.length,1);
      h.dispatch('input',{isTrusted:true,target:{tagName:'INPUT',id:'public-other-search'}});await new Promise(setImmediate);assert.equal(state.manualScope,scope);assert.equal(state.pending.size,1);
      h.requests[0].resolve({text:'Approved after native UI handoff'});assert.deepEqual(await settled,{result:{sent:true}});assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'Approved after native UI handoff');assert.equal(state.pending.size,0);
    }finally{h.command('disable');await settled;for(const request of h.requests)request.resolve({text:'Discarded after cleanup'});}
  });
});

test('双WA出现新非空附件batch时不能继续提交旧captured模型，即使旧模型自身未变',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const replacement of ['collection','models'])await t.test(`${platform}/${replacement}`,async t=>{
    const h=startupFixture(t,platform),state=h.window[Symbol.for('free.rebuild.caption.v1')];h.command('arm');const operation=h.invoke(),settled=operation.then(result=>({result}),error=>({error}));
    try{
      await new Promise(setImmediate);assert.equal(h.requests.length,1);
      const next={mediaPrep:new h.Prep(),originalAttachment:{publicReplacement:true},caption:'Public next batch caption'};
      if(replacement==='collection')h.chat.attachMediaContents={getModelsArray:()=>[next]};else h.mediaModels.splice(0,h.mediaModels.length,next);
      // A different active batch is not the documented native clear-to-null.
      // The old model, Prep and attachment remain intact, but no longer own UI.
      h.dispatch('input',{isTrusted:true,target:{tagName:'INPUT',id:'public-unrelated-search'}});await new Promise(setImmediate);
      assert.equal(state.pending.size,0,'a new nonempty native batch must invalidate the prior pending scope');assert.equal(state.manualScope,null);assert.equal(h.calls.length,0);assert.equal(h.sent.filter(entry=>entry.channel==='free:chat:caption-cancel').length,1);
      h.requests[0].resolve({text:'Late obsolete batch translation'});const outcome=await settled;assert.match(outcome.error?.message??'',/附件或附言已变化/);assert.equal(h.calls.length,0);assert.equal(h.options.caption,'公开附言');assert.equal(next.caption,'Public next batch caption');
    }finally{h.command('disable');await settled;for(const request of h.requests)request.resolve({text:'Discarded after cleanup'});}
  });
});

test('TGK附言与生产metadata reader共用私聊/群/频道类型，未知不靠负号放行',async t=>{
  for(const peerKind of ['private','group','channel']){
    const h=fixture(t,'telegram-k',{peerKind});h.command('arm');const operation=h.invoke(),request=h.command('next');assert.equal(request.conversationType,peerKind);assert.equal(h.calls.length,0);h.command('resolve',{requestId:request.requestId,ok:true,text:'Approved native caption'});await operation;assert.equal(h.calls.length,1);
  }
  const h=fixture(t,'telegram-k');delete h.window[Symbol.for('flyme.telegram.context.v1')];h.command('arm');await assert.rejects(h.invoke(),/未可靠识别/);assert.equal(h.calls.length,0);assert.equal(h.options.caption,'公开附言');h.options.caption=undefined;assert.deepEqual(await h.invoke(),{sent:true});assert.equal(h.calls.length,1);
});

test('实机直接构造导出和历史default命名空间均绑定同一附言门，未批准不透传',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const mediaExport of ['direct','namespace']){
    const h=fixture(t,platform,{mediaExport});h.command('arm');
    const operation=h.invoke(),rejection=assert.rejects(operation,/翻译未完成/);
    assert.equal(h.calls.length,0);const request=h.command('next');assert.equal(request.state,'pending');
    h.command('resolve',{requestId:request.requestId,ok:false});await rejection;
    assert.equal(h.calls.length,0);assert.equal(h.options.caption,'公开附言');
  }
});

test('关闭翻译仍独立拦截WA/TGK汉字附言，原文原附件不变；英文和无附言不排队',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k']){
    const h=fixture(t,platform);h.command('configure',{outgoing:false,prohibitChinese:true});
    await assert.rejects(h.invoke(),/含汉字/);assert.equal(h.calls.length,0);assert.equal(h.options.caption,'公开附言');assert.equal(h.command('next').state,'idle');
    h.options.caption='Public caption 😀';await h.invoke();assert.equal(h.calls.at(-1).caption,'Public caption 😀');assert.equal(h.command('next').state,'idle');
    h.options.caption=undefined;await h.invoke();assert.equal(h.calls.length,2);
    h.command('configure',{outgoing:false,prohibitChinese:false});h.options.caption='中文';await h.invoke();assert.equal(h.calls.at(-1).caption,'中文');
  }
});

test('双WA正向AttachMedia模型入口在活动collection缺失、为空或不匹配时仍独立阻止中文',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const shape of ['missing','empty','other-model']){
    const h=fixture(t,platform);h.command('configure',{outgoing:false,prohibitChinese:true});
    if(shape==='missing')delete h.chat.attachMediaContents;else if(shape==='empty')h.mediaModels.length=0;else h.mediaModels.splice(0,1,new h.AttachMedia());
    await assert.rejects(h.invokeModel(),/汉字/);assert.equal(h.modelCalls.length,0,shape);assert.equal(h.calls.length,0);assert.equal(h.options.caption,'公开附言');assert.equal(h.command('next').state,'idle');
  }
});

test('双WA模型门在Prep、owner或Socket依赖缺失时仍装入并拒绝手动中文，未知共享Prep仍透传',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const missing of ['WAWebMediaPrep','WAWebUserPrefsMeUser','WAWebSocketModel']){
    const h=fixture(t,platform);h.command('disable');const loader=h.window.require;
    h.window.require=name=>{if(name===missing)throw Error('public fixture native dependency unavailable');return loader(name);};
    assert.equal(h.command('configure',{outgoing:false,prohibitChinese:true}).state,'unavailable');
    await assert.rejects(h.invokeModel(),/未可靠识别|保护|汉字/);assert.equal(h.modelCalls.length,0,missing);assert.equal(h.calls.length,0);
    const other=new h.Prep();await other.sendToChat({chat:h.chat,options:{caption:'未知共享Prep中文'}});assert.equal(h.calls.length,1);
  }
});

test('双WA模型和Prep共用一次翻译批准，不在嵌套交接时重排队；配置、model与方法owner变化使批准失效',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const inheritedModel of [false,true]){
    const h=fixture(t,platform,{inheritedModel});h.command('configure',{prohibitChinese:true});h.command('arm');
    const operation=h.invokeModel(),request=h.command('next');assert.equal(request.state,'pending');assert.equal(h.modelCalls.length,0);assert.equal(h.calls.length,0);
    h.command('resolve',{requestId:request.requestId,ok:true,text:'One approved caption'});assert.deepEqual(await operation,{sent:true});
    assert.equal(h.modelCalls.length,1);assert.equal(h.calls.length,1);assert.equal(h.calls[0].receiver,h.prep);assert.equal(h.calls[0].caption,'One approved caption');assert.equal(h.command('next').state,'idle');
    h.command('disable');assert.equal(Object.hasOwn(h.AttachMedia.prototype,'sendToChat'),!inheritedModel);
  }
  for(const change of ['model','model-method','inherited-owner','prep-method','config']){
    const h=fixture(t,'whatsapp',{inheritedModel:change==='inherited-owner'});h.command('configure',{prohibitChinese:true});h.command('arm');const operation=h.invokeModel(),rejection=assert.rejects(operation,/变化|未完成|保护/),request=h.command('next');
    if(change==='model')h.mediaModel.originalAttachment={newPublicAttachment:true};
    else if(change==='model-method')h.AttachMedia.prototype.sendToChat=()=>Promise.resolve({mustNotSend:true});
    else if(change==='inherited-owner')Object.getPrototypeOf(h.AttachMedia.prototype).sendToChat=()=>Promise.resolve({mustNotSend:true});
    else if(change==='prep-method')h.Prep.prototype.sendToChat=()=>Promise.resolve({mustNotSend:true});
    else h.command('configure',{configRevision:2,prohibitChinese:true});
    h.command('resolve',{requestId:request.requestId,ok:true,text:'Stale approval'});await rejection;assert.equal(h.modelCalls.length,0,change);assert.equal(h.calls.length,0);assert.equal(h.options.caption,'公开附言');
  }
});

test('双WA模型原生转发仍完整透传原Promise和参数；独立模型批准不能提交中文译文',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure']){
    const h=fixture(t,platform),originalPromise=Promise.resolve({nativeForward:true}),input={chat:h.chat,options:{caption:'原生转发中文',forwardedFromWeb:true}},extra={publicExtra:true};let received;
    h.command('disable');h.AttachMedia.prototype.sendToChat=function(...args){received={receiver:this,args};return originalPromise;};h.command('configure',{prohibitChinese:true});
    assert.equal(h.mediaModel.sendToChat(input,extra),originalPromise);assert.equal(received.receiver,h.mediaModel);assert.equal(received.args[0],input);assert.equal(received.args[1],extra);assert.equal(h.command('next').state,'idle');
  }
  const h=fixture(t);h.command('configure',{prohibitChinese:true});h.command('arm');const operation=h.invokeModel(),rejection=assert.rejects(operation,/汉字|未完成/),request=h.command('next');h.command('resolve',{requestId:request.requestId,ok:true,text:'中文译文'});await rejection;assert.equal(h.calls.length,0);assert.equal(h.modelCalls.length,0);
});

test('WA手动ATTACH预览保护未装入时阻止发送，普通正文、转发、裁剪取消及英文不受图标误拦',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure']){
    const h=startupFixture(t,platform),loader=h.window.require;
    h.command('disable');h.window.require=name=>{if(name==='WAWebAttachMediaModel')throw Error('public fixture model module absent');return loader(name);};
    h.config.translation={outgoing:false,prohibitChinese:true};h.ipcListeners.get('free:chat:config')({},h.config);
    const send=()=>{},props={theme:'ATTACH',chat:h.chat,onSendMedia:send,mediaCollection:h.attachMediaContents};
    const createTarget=(nativeProps=props,{sendIcon=true,input=false,onEnter,enterIsNewLine=false}={})=>{
      const target={tagName:input?'DIV':'BUTTON',isContentEditable:input,parentElement:null,closest:()=>input?null:target,querySelector:()=>sendIcon?{}:null};
      target.__reactFiber$public={memoizedProps:onEnter?{onEnter,enterIsNewLine}:nativeProps,return:onEnter?{memoizedProps:nativeProps,return:null}:null};return target;
    };
    const fire=(type,target,extra={})=>{const event={isTrusted:true,type,target,key:type==='keydown'?'Enter':undefined,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra};h.dispatch(type,event);return event;};
    assert.equal(fire('click',createTarget()).prevented,true);await new Promise(setImmediate);
    assert.deepEqual(h.sent.find(value=>value.channel==='free:chat:blocked-send')?.payload,{pageToken:h.config.pageToken,conversationId:h.peer,conversationKey:platform+':'+h.peer,code:'caption-protection-unavailable'});assert.equal(h.requests.length,0);assert.equal(h.calls.length,0);
    assert.equal(fire('keydown',createTarget(),{key:' '}).prevented,true);
    assert.equal(fire('keydown',createTarget(props,{input:true,onEnter:send})).prevented,true);
    assert.equal(fire('keydown',createTarget(props,{input:true,onEnter:()=>{}})).prevented,undefined,'unknown editor Enter is not assumed to send');
    assert.equal(fire('click',createTarget({theme:'FORWARD',chat:h.chat,onSendMedia:send,mediaCollection:h.attachMediaContents})).prevented,undefined);
    assert.equal(fire('click',createTarget({chat:h.chat,onSendText:send})).prevented,undefined);
    assert.equal(fire('click',createTarget(props,{sendIcon:false})).prevented,undefined,'crop/cancel controls are not sends');
    assert.equal(fire('click',createTarget(),{isTrusted:false}).prevented,undefined);
    h.mediaModel.caption='Public caption';assert.equal(fire('click',createTarget()).prevented,undefined);
    h.mediaModel.caption='中文';const before=h.pageEvents.get('click').length;h.config.translation.prohibitChinese=false;h.ipcListeners.get('free:chat:config')({},h.config);assert.equal(h.pageEvents.get('click').length,before-1);assert.equal(fire('click',createTarget()).prevented,undefined);
  }
});

test('TGK root或槽位读取器未就绪时固定sendGrouped门仍拒绝中文，其他RPC和无附言保持原生路径',async t=>{
  for(const missing of ['root','getTabState']){
    const h=fixture(t,'telegram-k');h.command('disable');if(missing==='root')h.window.rootScope=null;else delete h.proxy.getTabState;
    assert.equal(h.command('configure',{outgoing:false,prohibitChinese:true}).state,'unavailable');
    await assert.rejects(h.invoke(),/未可靠识别/);assert.equal(h.calls.length,0);
    await h.proxy.invoke('manager',{name:'appMessagesManager',method:'getMessage',args:[],accountNumber:1},false);assert.equal(h.calls.length,1);
    h.options.caption=undefined;await h.invoke();assert.equal(h.calls.length,2);h.command('disable');
  }
});

test('WA模型放行后原生错误保持原错误，缺集合未arm时拒绝翻译而不落回未知Prep',async t=>{
  const h=fixture(t),nativeError=Error('public fixture upload rejected');h.command('disable');h.Prep.prototype.sendToChat=()=>Promise.reject(nativeError);h.command('configure');h.command('arm');
  const operation=h.invokeModel(),rejection=assert.rejects(operation,error=>error===nativeError),request=h.command('next');h.command('resolve',{requestId:request.requestId,ok:true,text:'Approved caption'});await rejection;assert.equal(h.modelCalls.length,1);assert.equal(h.command('next').state,'idle');
  const noScope=fixture(t);delete noScope.chat.attachMediaContents;await assert.rejects(noScope.invokeModel(),/明确点击/);assert.equal(noScope.modelCalls.length,0);assert.equal(noScope.calls.length,0);
});
test('双WA原生合同fixture等待门控，译文批准前不调用，成功只替换caption并保留receiver',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure']){
    const h=fixture(t,platform);h.command('arm');const operation=h.invoke();assert.equal(h.calls.length,0);assert.equal(h.options.caption,'公开附言');
    const request=h.command('next');assert.equal(request.state,'pending');assert.equal(request.text,'公开附言');assert.equal(request.conversationId,h.peer);
    assert.equal(h.command('resolve',{requestId:request.requestId,ok:true,text:'Public caption'}).state,'approved');
    assert.deepEqual(await operation,{sent:true});assert.equal(h.calls.length,1);assert.equal(h.calls[0].receiver,h.prep);assert.equal(h.calls[0].caption,'Public caption');
    assert.equal(h.command('resolve',{requestId:request.requestId,ok:true,text:'again'}).state,'expired');assert.equal(h.calls.length,1);
  }
});
test('附言翻译失败、编辑、对象变化、owner变化与配置变化均不触发原生发送或替换原文',async t=>{
  for(const mutation of ['failed','input','peer','owner','config','disable']){
    const h=fixture(t);h.command('arm');const operation=h.invoke();const rejection=assert.rejects(operation,/变化|未完成|保留/);const request=h.command('next');
    if(mutation==='input')h.command('invalidate');
    else if(mutation==='peer')h.chat.id={_serialized:'19990000000@lid'};
    else if(mutation==='owner')h.owner.value='18880000000@c.us';
    else if(mutation==='config')h.command('configure',{configRevision:2});
    else if(mutation==='disable')h.command('disable');
    h.command('resolve',{requestId:request.requestId,ok:mutation!=='failed',text:'Should not send'});
    await rejection;assert.equal(h.calls.length,0,mutation);assert.equal(h.options.caption,'公开附言');
  }
});
test('没有可信发送手势时不提交；无附言保持原平台路径，关闭时恢复原方法',async t=>{
  const h=fixture(t);await assert.rejects(h.invoke(),/明确点击/);assert.equal(h.calls.length,0);
  h.options.caption=undefined;assert.deepEqual(await h.invoke(),{sent:true});assert.equal(h.calls.length,1);
  const wrapped=h.Prep.prototype.sendToChat;assert.equal(typeof wrapped[Symbol.for('free.rebuild.caption.original.v1')],'function');
  h.command('disable');assert.notEqual(h.Prep.prototype.sendToChat,wrapped);
});
test('原生提交已经触发后保留真实Promise；晚配置变化不自动重试或声称撤回',async t=>{
  const h=fixture(t);let resolve;h.command('disable');h.Prep.prototype.sendToChat=function(input){h.calls.push(input.options.caption);return new Promise(yes=>resolve=yes);};h.command('configure');h.command('arm');
  const operation=h.invoke(),request=h.command('next');h.command('resolve',{requestId:request.requestId,ok:true,text:'One native handoff'});await new Promise(setImmediate);assert.deepEqual(h.calls,['One native handoff']);
  h.command('configure',{configRevision:2});assert.equal(h.window[Symbol.for('free.rebuild.caption.v1')].pending.size,1,'in-flight native operation must remain tracked');
  resolve({sent:true});assert.deepEqual(await operation,{sent:true});assert.equal(h.calls.length,1);assert.equal(h.window[Symbol.for('free.rebuild.caption.v1')].pending.size,0);
});
test('TGK仅固定sendGrouped门控，其他RPC透传；后台任务可使用明确original方法',async t=>{
  const h=fixture(t,'telegram-k');await h.proxy.invoke('manager',{name:'appMessagesManager',method:'getMessage',args:[],accountNumber:1},false);assert.equal(h.calls.length,1);
  h.command('arm');const operation=h.invoke();assert.equal(h.calls.length,1);const request=h.command('next');assert.equal(request.conversationId,h.peer);
  h.command('resolve',{requestId:request.requestId,ok:true,text:'Translated media caption'});await operation;assert.equal(h.calls[1].caption,'Translated media caption');
  const original=h.proxy.invoke[Symbol.for('free.rebuild.caption.original.v1')];await Reflect.apply(original,h.proxy,['manager',{name:'appMessagesManager',method:'sendGrouped',args:[{caption:'Task raw caption'}],accountNumber:1},false]);assert.equal(h.calls[2].caption,'Task raw caption');
});

test('TGK实例继承的invoke也接手动门控，关闭后恢复继承关系不遗留自有方法',async t=>{
  const h=fixture(t,'telegram-k',{inheritedInvoke:true});h.command('arm');const operation=h.invoke(),request=h.command('next');assert.equal(h.calls.length,0);assert.equal(request.state,'pending');h.command('resolve',{requestId:request.requestId,ok:true,text:'Inherited native caption'});await operation;assert.equal(h.calls[0].caption,'Inherited native caption');h.command('disable');assert.equal(Object.hasOwn(h.proxy,'invoke'),false);
});
test('TGK账号切换事件及slot变化使已翻译的旧附件提交失效',async t=>{
  for(const mutation of ['event','slot','owner']){
    const h=fixture(t,'telegram-k');h.command('arm');const operation=h.invoke(),rejection=assert.rejects(operation,/变化|未完成|保留/),request=h.command('next');
    if(mutation==='event')h.events.get('account_switched')();else if(mutation==='slot')h.proxy.getTabState=()=>({accountNumber:2});else h.root.myId=654321;
    h.command('resolve',{requestId:request.requestId,ok:true,text:'Old owner'});await rejection;assert.equal(h.calls.length,0);
  }
});

test('WA同owner连接离开又恢复也使旧附言失效，关闭移除Socket监听',async t=>{
  const h=fixture(t);h.command('arm');const operation=h.invoke(),rejection=assert.rejects(operation,/变化/),request=h.command('next');
  h.socket.state='UNPAIRED';h.socketEvents.get('change:state')();h.socket.state='CONNECTED';h.socketEvents.get('change:state')();
  h.command('resolve',{requestId:request.requestId,ok:true,text:'Old auth result'});await rejection;assert.equal(h.calls.length,0);assert.equal(h.options.caption,'公开附言');h.command('disable');assert.equal(h.socketEvents.size,0);
});

test('原生编辑/配置失效发有限取消标识，不把caption内容送到页面消息事件',async t=>{
  const h=fixture(t);h.command('arm');const operation=h.invoke(),rejection=assert.rejects(operation,/变化/),request=h.command('next');h.command('invalidate');await rejection;
  const event=h.notifications.find(value=>value.type==='free-rebuild-caption-cancelled-v1');assert.deepEqual(plain(event),{type:'free-rebuild-caption-cancelled-v1',requestId:request.requestId});assert.equal(Object.values(event).some(value=>String(value).includes('公开附言')),false);
});
test('无可靠owner、错误来源、过期token与未登记resolve不得授予发送',async t=>{
  const h=fixture(t);h.owner.value='';h.command('arm');await assert.rejects(h.invoke(),/未可靠识别/);assert.equal(h.calls.length,0);
  assert.equal(h.command('next',{pageToken:'not-this-page'}).state,'unavailable');assert.equal(h.command('resolve',{requestId:'unknown-request',ok:true,text:'unapproved'}).state,'expired');
  h.context.location.origin='https://untrusted.invalid';assert.equal(h.command('configure').state,'unavailable');
});

test('原生中文URL附言串到生产ChatBridge时免API但仍阻断，原附言与原附件不变',async t=>{
  const {ChatBridge}=require('../src/chat-bridge.cjs'),{EventEmitter}=require('node:events');
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k']){
    const h=fixture(t,platform);h.options.caption='https://example.invalid/中文';h.command('arm');const operation=h.invoke(),rejection=assert.rejects(operation,/未完成|保留/),request=h.command('next');
    const handlers=new Map(),ipcMain=new EventEmitter();ipcMain.handle=(key,value)=>handlers.set(key,value);let apiCalls=0;
    const webContents={mainFrame:{url:platform==='telegram-k'?'https://web.telegram.org/k/':'https://web.whatsapp.com/'},isDestroyed:()=>false};
    const account={id:'caption-test-account',platform,translation:{outgoing:true,incoming:true,to:'zh',outgoingTo:'en',prohibitChinese:true}},record={id:account.id,view:{webContents},pageToken:'caption-test-page',chatRevision:1,chatConfigRevision:1,context:{conversationId:h.peer,conversationKey:platform+':'+h.peer,conversationType:'private'}};
    const bridge=new ChatBridge({ipcMain,views:new Map([[record.id,record]]),getAccount:()=>account,getService:()=>({provider:'google'}),getSelectedId:()=>record.id,translate:async()=>{apiCalls++;return{text:'Should not call'};},getSettings:()=>({readOnlyInspection:false}),send(){},report(){}});
    const event={sender:webContents,senderFrame:webContents.mainFrame},payload={pageToken:record.pageToken,configRevision:1,requestId:request.requestId,conversationId:h.peer,conversationKey:platform+':'+h.peer,conversationType:'private',text:request.text};
    await assert.rejects(handlers.get('free:chat:caption')(event,payload),/汉字/);h.command('resolve',{requestId:request.requestId,ok:false});await rejection;bridge.close();assert.equal(apiCalls,0);assert.equal(h.calls.length,0);assert.equal(h.options.caption,'https://example.invalid/中文');
  }
});
