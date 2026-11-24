'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {createHash,webcrypto,randomUUID}=require('node:crypto');
const {runMessagePlatform}=require('../src/message-platform.cjs');
const {SEND_TYPES,supportsTaskMedia,runTaskMediaPlatform,executeTaskMedia:executeMedia}=require('../src/task-media-submit.cjs');
const executeTaskMedia=options=>executeMedia({recordMediaProgress:()=>true,...options});
const {TaskMediaStore}=require('../src/task-media-store.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
const gif=Buffer.from('47494638396101000100800000000000ffffff21f904000a0000002c000000000100010000020244010021f90400140000002c00000000010001000002024401003b','hex');
const ref=(patch={})=>{const bytes=patch.type==='image/gif'?gif:png;return{id:randomUUID(),assetId:randomUUID(),name:'public.png',type:'image/png',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),...patch};};
const deferred=()=>{let resolve;return{promise:new Promise(done=>resolve=done),get resolve(){return resolve;}};};
function telegramAMediaHarness(){
  const h={prepares:[],commits:[],requests:[],progress:[],metrics:{hashes:0,decodes:0,reads:0},hook:async()=>{},receipt:value=>value,owner:'123'},state={epoch:1,operations:new Map(),mediaFiles:new Map(),localUpdates:new Map()};
  const context=vm.createContext({window:{[Symbol.for('flyme.telegram.a.jobs.v1')]:state},location:{origin:'https://web.telegram.org',pathname:'/a/'},File,Blob,Map,Uint8Array,atob,setTimeout,clearTimeout,
    crypto:{subtle:{digest(...args){h.metrics.hashes++;return webcrypto.subtle.digest(...args);}}},createImageBitmap:async()=>{h.metrics.decodes++;return{width:1,height:1,close(){}};},
    URL:{createObjectURL:()=> 'blob:public-a-video',revokeObjectURL(){}},document:{createElement(){return{videoWidth:32,videoHeight:32,duration:1,set src(value){h.metrics.decodes++;queueMicrotask(()=>this.onloadedmetadata());},removeAttribute(){},load(){}};}}});
  h.prepare=(mediaList,{uid='menu_-10012345678901234567',kind='broadcast',mediaResults=[]}={})=>{
    const attemptId=randomUUID(),epoch=state.epoch,ownerId=h.owner,operation={ownerId,prepared:true,preparedAt:Date.now(),mediaList,kind,text:'Public A caption',uid:uid.slice(5),targetUid:uid,cancelled:false,called:false,nativePending:new Set()};
    operation.current=(allowCancelled=false)=>h.owner===ownerId&&state.epoch===epoch&&state.operations.get(attemptId)===operation&&(!operation.cancelled||allowCancelled);
    operation.prepareMedia=async value=>{h.prepares.push({...value,uid});await h.hook('prepare',value,operation);return value;};
    operation.commitMedia=async value=>{operation.called=true;h.commits.push({...value,uid});await h.hook('commit',value,operation);return h.receipt({ready:true,ownerId,targetUid:uid,submitted:true,state:'submitted',mediaSubmitted:1,receipts:[{index:value.index,assetId:mediaList[value.index].assetId,status:'submitted',messageId:'public-a-'+attemptId+'-'+value.index}]});};
    state.operations.set(attemptId,operation);
    return{accountId:'public-account',jobId:'public-a-job',attemptId,ownerId,platform:'telegram-z',kind,uid,mediaList,mediaResults,signal:new AbortController().signal};
  };
  h.invoke=async input=>{h.requests.push(input);context.input={platform:'telegram-z',...input};return JSON.parse(JSON.stringify(await vm.runInContext('('+runTaskMediaPlatform.toString()+')(input)',context)));};
  h.chunks=async function*(input){const skipped=new Set(input.mediaResults.filter(value=>value.status==='submitted').map(value=>value.index));for(let index=0;index<input.mediaList.length;index++){
    if(skipped.has(index))continue;
    const reuse=yield{kind:'start',index,ref:input.mediaList[index],identity:'f'.repeat(64)};
    if(reuse?.reuse!==true){h.metrics.reads++;yield{kind:'chunk',index,chunk:input.mediaList[index].type==='image/gif'?gif:png};}
    yield{kind:'finish',index,ref:input.mediaList[index]};
  }};
  h.execute=(input,extra={})=>executeMedia({input,chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,recordMediaProgress:async value=>{h.progress.push(value);return true;},...extra});
  return Object.assign(h,{state,context});
}

for(const kind of ['broadcast','cron'])test('Telegram A公共媒体逐项发送并仅首项附言：'+kind,async()=>{
  const h=telegramAMediaHarness(),media=[ref(),ref({type:'image/gif',name:'public.gif'}),ref({type:'video/mp4',name:'public.mp4'})],input=h.prepare(media,{kind});
  const result=await h.execute(input);assert.equal(result.submitted,true);assert.equal(result.mediaSubmitted,3);
  assert.deepEqual(h.commits.map(value=>value.caption),['Public A caption','','']);assert.ok(h.commits.every(value=>value.uid===input.uid));assert.equal(h.requests.some(value=>value.action==='commit-album'),false);
  assert.deepEqual(h.prepares.map(value=>value.index),[0,1,2]);assert.ok(h.prepares.every(value=>value.file instanceof File&&value.metadata.width>0));assert.equal(h.prepares[1].metadata.isAnimated,true);assert.equal(h.prepares[2].metadata.duration,1);
  assert.deepEqual(h.progress.filter(value=>value.status==='submitted').map(value=>value.index),[0,1,2]);assert.equal(h.state.operations.size,0);
});

test('Telegram A准备未结束即取消不能提交，缺失native回调与hash不符明确拒绝',async()=>{
  const h=telegramAMediaHarness(),gate=deferred(),entered=deferred(),input=h.prepare([ref()]),controller=new AbortController();input.signal=controller.signal;
  h.hook=async phase=>{if(phase==='prepare'){entered.resolve();await gate.promise;}};
  const work=h.execute(input);await entered.promise;controller.abort();gate.resolve();const result=await work;assert.equal(result.submitted,false);assert.equal(result.state,'not-submitted');assert.equal(h.commits.length,0);
  const missing=telegramAMediaHarness(),noCallback=missing.prepare([ref()]);delete missing.state.operations.get(noCallback.attemptId).prepareMedia;assert.equal((await missing.execute(noCallback)).code,'native-media-contract-unavailable');assert.equal(missing.commits.length,0);
  const bad=telegramAMediaHarness();assert.equal((await bad.execute(bad.prepare([ref({sha256:'0'.repeat(64)})]))).code,'media-digest-unconfirmed');assert.equal(bad.prepares.length,0);
});

test('Telegram A只接受当前target、index、asset与owner关联的单项receipt，失配不提交下一附件',async()=>{
  for(const change of [value=>({...value,ownerId:'other'}),value=>({...value,targetUid:'menu_-100999'}),value=>({...value,targetUid:undefined}),value=>({...value,receipts:[{...value.receipts[0],index:1}]}),value=>({...value,receipts:[{...value.receipts[0],assetId:'foreign'}]}),value=>({...value,receipts:[]}),value=>({...value,receipts:[{...value.receipts[0],messageId:''}]})]){
    const h=telegramAMediaHarness();h.receipt=change;const result=await h.execute(h.prepare([ref(),ref()]));assert.equal(result.uncertain,true);assert.equal(result.submitted,false);assert.equal(h.commits.length,1);assert.equal(h.progress.some(value=>value.status==='submitted'),false);
  }
});

test('Telegram A首项ACK后尾项明确拒绝保留逐项结果，不把成功项重标为未提交',async()=>{
  const h=telegramAMediaHarness();h.receipt=value=>value.receipts[0].index===1?{ready:false,submitted:false,state:'not-submitted',code:'public-native-declined'}:value;
  const result=await h.execute(h.prepare([ref(),ref(),ref()]));assert.equal(result.submitted,false);assert.equal(result.mediaSubmitted,1);assert.equal(result.uncertain,false);
  assert.deepEqual(result.receipts.map(value=>value.status),['submitted','not-submitted']);assert.equal(h.commits.length,2);assert.deepEqual(h.progress.filter(value=>value.status!=='uncertain').map(value=>[value.index,value.status]),[[0,'submitted'],[1,'not-submitted']]);
});

test('Telegram A原生交付后的取消仍保存同身份迟到ACK，owner变化则保持未明',async()=>{
  for(const changedOwner of [false,true]){
    const h=telegramAMediaHarness(),gate=deferred(),entered=deferred(),controller=new AbortController(),input=h.prepare([ref()]);input.signal=controller.signal;
    h.hook=async phase=>{if(phase==='commit'){entered.resolve();await gate.promise;}};
    const work=h.execute(input);await entered.promise;controller.abort();h.state.operations.get(input.attemptId).cancelled=true;if(changedOwner)h.owner='456';gate.resolve();const result=await work;
    assert.equal(result.submitted,!changedOwner);assert.equal(h.progress.some(value=>value.status==='submitted'),!changedOwner);if(changedOwner)assert.equal(result.uncertain,true);assert.equal(h.commits.length,1);
  }
});

test('Telegram A跨群复用已核对File与metadata，恢复只提交未确认项且不重复首项附言',async()=>{
  const h=telegramAMediaHarness(),media=[ref(),ref()];const first=h.prepare(media);assert.equal((await h.execute(first)).submitted,true);
  const second=h.prepare(media,{uid:'menu_-10098765432109876543'});assert.equal((await h.execute(second)).submitted,true);assert.equal(h.metrics.reads,2);assert.equal(h.metrics.hashes,2);assert.equal(h.metrics.decodes,2);assert.equal(h.prepares[0].file,h.prepares[2].file);
  const resumed=h.prepare(media,{mediaResults:[{index:0,assetId:media[0].assetId,status:'submitted',messageId:'public-known-first'}]});const before=h.commits.length;assert.equal((await h.execute(resumed)).submitted,true);assert.deepEqual(h.commits.slice(before).map(value=>[value.index,value.caption]),[[1,'']]);assert.ok(h.requests.some(value=>value.action==='restore-progress'));
});

test('Telegram A已获完整ACK后release仍等所有真实Promise，即使其中一个先拒绝',async()=>{
  const h=telegramAMediaHarness(),gate=deferred();let reject,released=0;
  const failed=new Promise((_,no)=>{reject=no;});failed.catch(()=>{});
  h.hook=async(phase,value,operation)=>{if(phase==='commit'){operation.nativePending.add(failed);operation.nativePending.add(gate.promise);failed.catch(()=>{operation.nativeFailed=true;});}};
  const input=h.prepare([ref()]);h.state.operations.get(input.attemptId).releaseMedia=()=>{released++;};let ended=false,releaseResult;const work=h.execute(input,{invoke:async value=>{const result=await h.invoke(value);if(value.action==='release')releaseResult=result;return result;}}).then(value=>{ended=true;return value;});
  while(!h.progress.some(value=>value.status==='submitted'))await new Promise(setImmediate);
  reject(Error('Public late native failure'));await new Promise(setImmediate);assert.equal(ended,false);assert.equal(released,0);assert.equal(h.state.operations.has(input.attemptId),true);
  gate.resolve();assert.equal((await work).submitted,true);assert.equal(releaseResult.code,'native-submit-failed-after-acceptance');assert.equal(released,1);assert.equal(h.state.operations.size,0);assert.equal(h.commits.length,1);
});

test('Telegram A不同群operation并行且原生准备对象不串用',async()=>{
  const h=telegramAMediaHarness(),gate=deferred(),entered=deferred(),media=[ref()],first=h.prepare(media),second=h.prepare(media,{uid:'menu_-10098765432109876543'});
  h.hook=async(phase,value,operation)=>{if(phase==='commit'&&operation.uid===first.uid.slice(5)){entered.resolve();await gate.promise;}};
  const held=h.execute(first);await entered.promise;const result=await h.execute(second);assert.equal(result.submitted,true);assert.equal(h.state.operations.has(first.attemptId),true);assert.equal(h.state.operations.has(second.attemptId),false);
  assert.equal(h.commits[0].uid,first.uid);assert.equal(h.commits[1].uid,second.uid);assert.notEqual(h.commits[0].prepared,h.commits[1].prepared);gate.resolve();assert.equal((await held).submitted,true);
});

test('Telegram A公共媒体入口拒绝K和外站页面，不访问原生callback',async()=>{
  for(const location of [{origin:'https://web.telegram.org',pathname:'/k/'},{origin:'https://public.invalid',pathname:'/a/'}]){
    const h=telegramAMediaHarness();h.context.location=location;const result=await h.execute(h.prepare([ref()]));assert.equal(result.code,'platform-origin-unconfirmed');assert.equal(h.prepares.length,0);assert.equal(h.commits.length,0);
  }
});
function harness(platform='whatsapp',kind='cron'){
  const calls=[],sends=[],requests=[],metrics={hashes:0,decodes:0,nativeFiles:[]},events=new Map(),wid=(user,server='c.us')=>({user:String(user),server,_serialized:user+'@'+server}),target={id:wid(456),canSend:true,isSuspendedOrTerminated:()=>false,formattedTitle:'Public target'},collection={_models:[target]},socket={state:'CONNECTED',hasSynced:true,on(name,fn){const list=events.get(name)||[];list.push(fn);events.set(name,list);},off(name,fn){events.set(name,(events.get(name)||[]).filter(value=>value!==fn));}},pn=wid(123),lid=wid(124,'lid');
  let owner='123@c.us',hook=async()=>{},resultMode='ok',sender='123',editReceipt=value=>value,mediaSequence=900,messageSequence=998;
  class MsgKey{#wire;constructor({fromMe,remote,id,wire,self,participant}){this.fromMe=fromMe;this.remote=remote;this.id=id;if(self!==undefined)this.self=self;if(participant!==undefined)this.participant=participant;this.#wire=wire;}toString(){return this.#wire;}clone(){return new MsgKey({fromMe:this.fromMe,remote:this.remote,id:this.id,wire:this.#wire,self:this.self,participant:this.participant});}equals(other){return other instanceof MsgKey&&this.toString()===other.toString();}}
  const rawModule={async genOutgoingMsgData(chat,type){await hook('raw');const key=new MsgKey({wire:'true_'+chat.id._serialized+'_public-key',id:'public-key',fromMe:true,remote:chat.id});assert.equal(key._serialized,undefined);return{id:key,from:pn,to:chat.id,type};}},modules={
    WAWebChatCollection:{ChatCollection:collection},WAWebSocketModel:{Socket:socket},WAWebSendTextMsgChatAction:{async sendTextMsgToChat(){throw Error('Text fallback forbidden');}},WAWebUserPrefsMeUser:{getMaybeMePnUser(){return pn;},getMaybeMeLidUser(){return lid;}},WAWebMsgDataUtils:rawModule,WAWebMsgKey:MsgKey,
    WAWebMediaOpaqueData:class MediaOpaqueData{static async createFromData(file,type){calls.push('opaque');metrics.nativeFiles.push(file);await hook('opaque');return{file,type};}},WAWebPrepRawMedia:{prepRawMedia(opaque){calls.push('prep');return{async waitForPrep(){await hook('wait');return{type:'image'};}}}},WAWebSendMsgResultAction:{SendMsgResult:{OK:'OK'}},
    WAWebMediaPrepSendToChat:async function mediaPrepSendToChat({chat,prep,options}){calls.push('send');sends.push({chat,prep,options});await hook('send');options.onMsgKeyCreated(options.productMsgOptions.id.clone());if(resultMode==='reject')throw Error('Public unknown');if(resultMode==='error')return{messageSendResult:'ERROR_UNKNOWN'};return{messageSendResult:'OK',msg:{id:options.productMsgOptions.id.clone(),from:options.productMsgOptions.from,to:options.productMsgOptions.to}};}
  };
  const peers={123:{_:'user',id:123,pFlags:{self:true}},456:{_:'user',id:456,pFlags:{}}},root={myId:123,addEventListener(name,fn){const list=events.get(name)||[];list.push(fn);events.set(name,list);},removeEventListener(name,fn){events.set(name,(events.get(name)||[]).filter(value=>value!==fn));}},proxy={mirrors:{peers,messages:{}},getTabState(){return{accountNumber:1};},async invoke(channel,payload){
    calls.push(payload.method);await hook(payload.method);
    if(payload.method==='getMyId')return Number(sender);
    if(payload.method==='getPeer')return peers[payload.args[0]];
    if(payload.method==='getInputPeerById'){const uid=payload.args[0],peer=peers[uid];return uid>0?{_:'inputPeerUser',user_id:uid,access_hash:'77'}:peer._==='channel'?{_:'inputPeerChannel',channel_id:-uid,access_hash:'77'}:{_:'inputPeerChat',chat_id:-uid};}
    if(payload.method==='canSendToPeer')return true;
    if(payload.method==='getRequirementToContact')return{_:'requirementToContactEmpty'};
    if(payload.method==='getStarsAmount')return 0;
    if(payload.method==='getAppConfig')return{};
    if(payload.method==='uploadRichMessageMedia'){const details=payload.args[0].sendFileDetails,file=details.file,photo=file.type.startsWith('image/')&&file.type!=='image/gif';metrics.nativeFiles.push(file);if(file.type==='image/gif'){assert.equal(details.isAnimated,true);assert.equal(details.duration,1);}return{type:photo?'photo':'video',[photo?'photo':'document']:{_:photo?'photo':'document',id:String(++mediaSequence),access_hash:'77',file_reference:new Uint8Array([1,2]),...(details.isAnimated?{attributes:[{_:'documentAttributeAnimated'}]}:{})}};}
    if(payload.method==='invokeApi'){
      sends.push(payload);const params=payload.args[1];if(resultMode==='reject')throw Error('Public unknown');if(resultMode==='error')return{};
      const peer=params.peer,peerId=peer._==='inputPeerChannel'?{_:'peerChannel',channel_id:peer.channel_id}:peer._==='inputPeerChat'?{_:'peerChat',chat_id:peer.chat_id}:{_:'peerUser',user_id:peer.user_id};
      assert.ok(['messages.sendMedia','messages.sendMultiMedia'].includes(payload.args[0]));
      const grouped=payload.args[0]==='messages.sendMultiMedia',items=grouped?params.multi_media:[params],updates=[];
      if(grouped)assert.ok(items.length>=2&&items.length<=10);
      for(const item of items){const id=++messageSequence,photo=item.media._==='inputMediaPhoto';updates.push({_:'updateMessageID',random_id:item.random_id,id},{_:peer._==='inputPeerChannel'?'updateNewChannelMessage':'updateNewMessage',message:{id,pFlags:{out:true},from_id:{_:'peerUser',user_id:resultMode==='wrong-owner'?777:123},peer_id:{...peerId},media:{_:photo?'messageMediaPhoto':'messageMediaDocument',[photo?'photo':'document']:{id:item.media.id.id}},...(grouped?{grouped_id:String(700+sends.length)}:{})}});}
      return editReceipt({_:'updates',updates},params);
    }
    if(payload.method==='processUpdateMessage'){if(resultMode==='local-update-error')throw Error('Public local update failure');return;}
    throw Error('Unexpected native method '+payload.method);
  }};
  const crypto={subtle:{digest(...args){metrics.hashes++;return webcrypto.subtle.digest(...args);}},getRandomValues:value=>webcrypto.getRandomValues(value)};
  const context=vm.createContext({window:{require(name){const mod=modules[name];if(!mod)throw Error('Missing '+name);return mod;},rootScope:root,apiManagerProxy:proxy},location:{origin:platform==='whatsapp'?'https://web.whatsapp.com':'https://web.telegram.org',pathname:'/k/'},Storage:{prototype:{getItem(){return owner;}}},localStorage:{},crypto,File,Blob,Uint8Array,Uint32Array,atob,setTimeout,clearTimeout,createImageBitmap:async()=>{metrics.decodes++;return{width:1,height:1,close(){}};},URL:{createObjectURL:()=> 'blob:public-video',revokeObjectURL(){}},document:{createElement(){return{videoWidth:32,videoHeight:32,duration:1,set src(value){queueMicrotask(()=>this.onloadedmetadata());},removeAttribute(){},load(){}};}}});
  const run=async(fn,input)=>{context.input={platform,...input};return JSON.parse(JSON.stringify(await vm.runInContext('('+fn.toString()+')(input)',context)));};
  const attemptId='public-media-attempt-123',ownerId=platform==='whatsapp'?'123@c.us':'123';
  const prepare=async(mediaList,uid=platform==='whatsapp'?'456@c.us':'menu_456',taskKind=kind,operationId=attemptId)=>run(runMessagePlatform,{action:'prepare',operationId,ownerId,uid,text:'Public final caption',mediaList,kind:taskKind});
  const invoke=input=>{requests.push(input);return run(runTaskMediaPlatform,{operationId:attemptId,ownerId,...input});};
  const input=(mediaList,uid=platform==='whatsapp'?'456@c.us':'menu_456')=>({accountId:'public-account',jobId:'public-job',attemptId,ownerId,platform,kind,uid,mediaList,signal:new AbortController().signal});
  const chunks=async function*(request){for(let index=0;index<request.mediaList.length;index++){yield{kind:'start',index,ref:request.mediaList[index]};yield{kind:'chunk',index,chunk:request.mediaList[index].type==='image/gif'?gif:png};yield{kind:'finish',index,ref:request.mediaList[index]};}};
  return{calls,sends,requests,metrics,modules,root,peers,context,socket,prepare,invoke,input,chunks,attemptId,ownerId,binding:()=>run(runMessagePlatform,{action:'binding'}),setReceipt:value=>editReceipt=value,setHook:value=>hook=value,setMode:value=>resultMode=value,setOwner:value=>owner=value,setWorkerOwner:value=>sender=value,emit:event=>{for(const fn of events.get(event)||[])fn();},cancel:()=>run(runMessagePlatform,{action:'cancel',operationId:attemptId,ownerId})};
}

test('TGK活动校验、解码和上传超过15秒时身份查询不取消，返回后仍可提交',async t=>{
 for(const phase of ['digest','decode','upload'])await t.test(phase,async()=>{
  const h=harness('telegram-k'),media=[ref()],gate=deferred(),entered=deferred();let clock=100000;
  h.context.Date={now:()=>clock};await h.prepare(media);
  const pause=async()=>{entered.resolve();await gate.promise;};
  if(phase==='digest'){const digest=h.context.crypto.subtle.digest;h.context.crypto.subtle.digest=async(...args)=>{await pause();return digest(...args);};}
  else if(phase==='decode'){const decode=h.context.createImageBitmap;h.context.createImageBitmap=async(...args)=>{await pause();return decode(...args);};}
  else h.setHook(async name=>{if(name==='uploadRichMessageMedia')await pause();});
  const state=h.context.window[Symbol.for('free.rebuild.message.telegram.v1')];
  const pending=executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:async()=>{
   assert.equal(state.operations.get(h.attemptId).mediaActive,false);
   assert.equal((await h.binding()).ready,true);assert.equal(state.operations.has(h.attemptId),true);return true;
  }});
  await entered.promise;assert.equal(state.operations.get(h.attemptId).mediaActive,true);clock+=15001;
  assert.equal((await h.binding()).ready,true);assert.equal(state.operations.has(h.attemptId),true);
  gate.resolve();const result=await pending;assert.equal(result.submitted,true);assert.equal(h.sends.length,1);assert.equal(state.operations.size,0);
 });
});

test('TGK闲置准备仍在15秒后清理，包括已上传但未提交的媒体',async t=>{
 for(const uploaded of [false,true])await t.test(uploaded?'uploaded':'prepared',async()=>{
  const h=harness('telegram-k'),media=[ref()];let clock=100000;h.context.Date={now:()=>clock};await h.prepare(media);
  if(uploaded){
   await h.invoke({action:'allocate',index:0});await h.invoke({action:'append',index:0,base64:png.toString('base64')});
   clock+=15001;assert.equal((await h.invoke({action:'finish',index:0})).finished,true);
   assert.equal((await h.binding()).ready,true);
  }
  const state=h.context.window[Symbol.for('free.rebuild.message.telegram.v1')];assert.equal(state.operations.has(h.attemptId),true);
  clock+=15001;assert.equal((await h.binding()).ready,true);assert.equal(state.operations.has(h.attemptId),false);
  assert.equal((await h.invoke({action:'commit-item',index:0})).code,'prepared-operation-unavailable');assert.equal(h.sends.length,0);
 });
});

test('WA活动校验和原生准备超过120秒时，另一operation准备不能清理它',async t=>{
 for(const phase of ['digest','raw','wait'])await t.test(phase,async()=>{
  const h=harness('whatsapp'),media=[ref()],gate=deferred(),entered=deferred();let clock=100000;
  h.context.Date={now:()=>clock};await h.prepare(media);
  const pause=async()=>{entered.resolve();await gate.promise;};
  if(phase==='digest'){const digest=h.context.crypto.subtle.digest;h.context.crypto.subtle.digest=async(...args)=>{await pause();return digest(...args);};}
  else h.setHook(async name=>{if(name===phase)await pause();});
  const state=h.context.window[Symbol.for('free.rebuild.message.whatsapp.v2')],pending=executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});
  await entered.promise;assert.equal(state.operations.get(h.attemptId).mediaActive,true);clock+=120001;
  const other=await h.prepare(media,'456@c.us','cron','public-other-operation');assert.equal(other.prepared,true);assert.equal(state.operations.has(h.attemptId),true);
  gate.resolve();const result=await pending;assert.equal(result.submitted,true);assert.equal(h.sends.length,1);
  assert.equal(state.operations.has(h.attemptId),false);assert.equal((await h.invoke({action:'release',operationId:'public-other-operation'})).released,true);
 });
});

test('同账号两群媒体可同时在途，各operation的游标、相册与资产回执独立',async t=>{
 for(const platform of ['whatsapp','telegram-k'])await t.test(platform,async()=>{
  const {NativeSubmitGuard}=require('../src/native-submit-guard.cjs'),guard=new NativeSubmitGuard(),view={},h=harness(platform,'broadcast'),gate=deferred(),entered=deferred();let nativeCalls=0;
  const targets=platform==='whatsapp'?['111@g.us','222@g.us']:['menu_-111','menu_-222'];
  if(platform==='whatsapp'){
   const models=h.modules.WAWebChatCollection.ChatCollection._models;
   models.splice(0,models.length,...['111','222'].map(user=>({id:{user,server:'g.us',_serialized:user+'@g.us'},canSend:true,isSuspendedOrTerminated:()=>false})));
  }else for(const id of [111,222])h.peers[-id]={_:'channel',id,pFlags:{megagroup:true}};
  const media=[Array.from({length:2},()=>ref()),Array.from({length:2},()=>ref())],ids=['public-parallel-first','public-parallel-second'];
  for(let index=0;index<2;index++)assert.equal((await h.prepare(media[index],targets[index],'broadcast',ids[index])).targetUid,targets[index]);
  h.setHook(stage=>{if(stage===(platform==='whatsapp'?'send':'invokeApi')){if(++nativeCalls===2)entered.resolve();return gate.promise;}});
  const executions=targets.map((target,index)=>guard.run('public-account',target,view,()=>executeTaskMedia({input:{...h.input(media[index],target),attemptId:ids[index]},chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true})));
  await entered.promise;
  const state=h.context.window[Symbol.for(platform==='whatsapp'?'free.rebuild.message.whatsapp.v2':'free.rebuild.message.telegram.v1')];
  const operations=ids.map(id=>state.operations.get(id));assert.notEqual(operations[0],operations[1]);
  for(let index=0;index<2;index++){
   assert.equal(guard.pending('public-account',targets[index]),true);assert.equal(operations[index].mediaActive,true);
   assert.deepEqual(Array.from(operations[index].mediaList,ref=>ref.assetId),media[index].map(ref=>ref.assetId));
   const denied=await h.invoke({action:'allocate',operationId:ids[index],index:49});assert.equal(denied.ready,false);
  }
  gate.resolve();const results=await Promise.all(executions);assert.equal(guard.pending('public-account'),false);
  for(let index=0;index<2;index++){assert.equal(results[index].submitted,true);assert.deepEqual(results[index].receipts.map(value=>value.assetId),media[index].map(ref=>ref.assetId));}
  const destinations=h.sends.map(value=>platform==='whatsapp'?value.chat.id._serialized:'menu_-'+value.args[1].peer.channel_id);
  for(const target of targets)assert.equal(destinations.filter(value=>value===target).length,platform==='whatsapp'?2:1);
  assert.equal(state.operations.size,0);
 });
});

// Model the retained native ordering: key callback -> local model -> uploaded
// media fields -> network send result. No DOM or synthetic delivery ticks.
function localMediaHarness(){
  const h=harness('whatsapp','broadcast'),waiters=new Map(),messages=new Map(),chatMessages=new Map(),entries=[];
  const eventModel=object=>{const listeners=new Map();return Object.assign(object,{
    on(event,fn){const set=listeners.get(event)||new Set();set.add(fn);listeners.set(event,set);},
    off(event,fn){listeners.get(event)?.delete(fn);if(this.throwOff)throw Error('Public cleanup failure');},
    emit(event,...args){for(const fn of [...(listeners.get(event)||[])])fn(...args);},
    listenerCount(){return [...listeners.values()].reduce((sum,set)=>sum+set.size,0);}
  });};
  const collection=eventModel({get:key=>messages.get(key.toString())}),target=h.modules.WAWebChatCollection.ChatCollection._models[0];
  target.msgs={get:key=>chatMessages.get(key.toString())};
  h.modules.WAWebMsgCollection={MsgCollection:collection};h.modules.WAWebMediaTypes={UploadStage:{UPLOADED:'UPLOADED'}};h.modules.WAWebAck={ACK:{FAILED:-1}};
  const raw=h.modules.WAWebMsgDataUtils.genOutgoingMsgData;let sequence=0;
  h.modules.WAWebMsgDataUtils.genOutgoingMsgData=async function(chat,type){const data=await raw(chat,type),id='public-native-key-'+ ++sequence;return{...data,id:new h.modules.WAWebMsgKey({fromMe:true,remote:chat.id,id,wire:'true_'+chat.id._serialized+'_'+id})};};
  h.modules.WAWebPrepRawMedia.prepRawMedia=opaque=>({waitForPrep:async()=>({type:opaque.type.startsWith('image/')?'image':'video',filehash:'public-native-filehash'})});
  h.modules.WAWebMediaPrepSendToChat=async function({chat,prep,options}){
    h.calls.push('send');h.sends.push({chat,prep,options});
    const gate=deferred(),data=options.productMsgOptions,message=eventModel({...data,id:data.id.clone(),caption:options.caption,ack:0,filehash:'public-native-filehash',mediaData:eventModel({}),mediaObject:{filehash:'public-native-filehash',size:png.length,uploadStage:'UPLOADING'}});
    collection.emit('change',{get id(){throw Error('Unrelated native event getter');}});
    options.onMsgKeyCreated(data.id.clone());messages.set(data.id.toString(),message);collection.emit('add',message);chatMessages.set(data.id.toString(),message);
    const entry={message,options,gate,nativeSettled:false};entries.push(entry);waiting(entries.length-1).resolve(entry);
    const mode=await gate.promise;entry.nativeSettled=true;
    if(mode==='fail'||mode==='reject'){message.ack=-1;message.isSendFailure=true;message.emit('change',message);if(mode==='reject')throw Error('Public native send failure');return{messageSendResult:'ERROR_UNKNOWN',msg:message};}
    message.ack=1;message.emit('change',message);return{messageSendResult:'OK',msg:message};
  };
  const waiting=index=>{if(!waiters.has(index))waiters.set(index,deferred());return waiters.get(index);};
  const uploaded=(entry,{stage=true,event='change'}={})=>{
    Object.assign(entry.message,{directPath:'/public/uploaded',mediaKey:'public-media-key',encFilehash:'public-encrypted-hash',size:png.length});
    if(stage)entry.message.mediaObject.uploadStage='UPLOADED';
    if(event==='media-data')entry.message.mediaData.emit('change',entry.message.mediaData);else entry.message.emit(event,entry.message);
  };
  return{...h,entries,messages,chatMessages,collection,target,started:index=>waiting(index).promise,uploaded};
}

test('WA本地媒体确认先落盘并推进本operation，目标锁仍等全部原生Promise；迟到失败不重发', {timeout:5000}, async()=>{
  const {NativeSubmitGuard}=require('../src/native-submit-guard.cjs'),guard=new NativeSubmitGuard(),view={},h=localMediaHarness(),media=[ref(),ref()],progress=[];let settled=false,nextStarted=false;await h.prepare(media);
  const pending=guard.run('public-account','456@c.us',view,()=>executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,recordMediaProgress:receipt=>{progress.push(receipt);return true;}})).then(value=>{settled=true;return value;});
  const first=await h.started(0);h.uploaded(first);const second=await h.started(1);
  assert.equal(first.nativeSettled,false);assert.equal(first.message.ack,0);assert.equal(progress.some(value=>value.index===0&&value.status==='submitted'),true);
  assert.equal(h.collection.listenerCount(),0);h.uploaded(second);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(progress.filter(value=>value.status==='submitted').length,2);assert.equal(settled,false);assert.equal(guard.pending('public-account','456@c.us'),true);
  const next=guard.run('public-account','456@c.us',view,()=>{nextStarted=true;return true;});assert.equal(nextStarted,false);
  assert.equal(await guard.run('public-account','789@g.us',view,()=>true),true);assert.equal(nextStarted,false);
  assert.deepEqual(h.sends.map(value=>value.options.caption),['Public final caption','']);
  for(const entry of h.entries){assert.equal(entry.nativeSettled,false);assert.equal(entry.message.listenerCount(),0);assert.equal(entry.message.mediaData.listenerCount(),0);}
  first.gate.resolve('fail');await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);assert.equal(nextStarted,false);
  second.gate.resolve('ok');const result=await pending;assert.equal(await next,true);
  assert.equal(result.submitted,true);assert.equal(result.mediaSubmitted,2);assert.deepEqual(result.receipts.map(value=>value.index),[0,1]);assert.equal(guard.pending('public-account'),false);
  assert.equal(first.message.ack,-1);assert.equal(first.message.isSendFailure,true);assert.equal(second.message.ack,1);assert.equal(h.sends.length,2);
});

test('WA key和预览入列不算媒体完成，仅本条mediaData上传状态事件也可完成确认', {timeout:5000}, async()=>{
  const h=localMediaHarness(),media=[ref()],progress=[];await h.prepare(media);let settled=false;
  const pending=executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,recordMediaProgress:receipt=>{progress.push(receipt);return true;}}).then(value=>{settled=true;return value;});
  const entry=await h.started(0);await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);
  h.uploaded(entry,{stage:false});await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);
  entry.message.mediaObject.uploadStage='UPLOADED';entry.message.mediaData.emit('change',entry.message.mediaData);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(progress.at(-1).status,'submitted');assert.equal(settled,false);assert.equal(entry.nativeSettled,false);
  entry.gate.resolve('ok');assert.equal((await pending).submitted,true);
});

test('WA同页面模块替换后仍等待旧原生在途；drain句柄不提供旧身份提交许可', {timeout:5000}, async()=>{
  const h=localMediaHarness(),media=[ref()],persist=deferred(),ack=deferred();let settled=false;await h.prepare(media);
  const old=h.context.window[Symbol.for('free.rebuild.message.whatsapp.v2')];
  const pending=executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,async recordMediaProgress(receipt){if(receipt.status==='submitted'){ack.resolve();await persist.promise;}return true;}}).then(value=>{settled=true;return value;});
  const entry=await h.started(0);h.uploaded(entry);await ack.promise;
  h.modules.WAWebChatCollection.ChatCollection={_models:[h.target]};assert.equal((await h.binding()).ready,true);
  const next=h.context.window[Symbol.for('free.rebuild.message.whatsapp.v2')];assert.notEqual(next,old);assert.equal(next.operations.size,0);assert.equal(next.nativeMediaOperations,old.nativeMediaOperations);assert.equal(next.nativeMediaOperations.size,1);
  assert.equal((await h.prepare(media)).code,'invalid-operation');assert.equal((await h.invoke({action:'commit-item',index:0})).code,'prepared-operation-unavailable');
  persist.resolve();await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);
  entry.gate.resolve('reject');assert.equal((await pending).submitted,true);assert.equal(next.nativeMediaOperations.size,0);assert.equal(h.sends.length,1);
});

test('WA本地媒体确认拒绝错目标、作者、附言、资产、失败上传和未入目标会话', {timeout:10000}, async t=>{
  const corruptions={
    target:(h,e)=>e.message.to={user:'999',server:'g.us',_serialized:'999@g.us'},
    author:(h,e)=>e.message.from={user:'999',server:'c.us',_serialized:'999@c.us'},
    caption:(h,e)=>e.message.caption='Different caption',
    asset:(h,e)=>e.message.mediaObject.filehash='different-native-filehash',
    model:(h,e)=>h.chatMessages.set(e.message.id.toString(),{...e.message}),
    key:(h,e)=>e.message.id.fromMe=false,
    failure:(h,e)=>e.message.isSendFailure=true
  };
  for(const[name,corrupt]of Object.entries(corruptions))await t.test(name,async()=>{
    const h=localMediaHarness(),media=[ref()];await h.prepare(media);let settled=false;
    const pending=executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true}).then(value=>{settled=true;return value;});
    const entry=await h.started(0);corrupt(h,entry);h.uploaded(entry);await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);
    entry.gate.resolve('fail');const result=await pending;assert.equal(result.submitted,false);assert.equal(result.uncertain,true);assert.equal(h.sends.length,1);
    assert.equal(h.collection.listenerCount(),0);assert.equal(entry.message.listenerCount(),0);assert.equal(entry.message.mediaData.listenerCount(),0);
  });
  await t.test('failed upload',async()=>{
    const h=localMediaHarness(),media=[ref()];await h.prepare(media);let settled=false;
    const pending=executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true}).then(value=>{settled=true;return value;});
    const entry=await h.started(0);entry.message.mediaObject.uploadStage='ERROR_TOO_LARGE';h.uploaded(entry,{stage:false});await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);
    entry.gate.resolve('fail');assert.equal((await pending).submitted,false);
  });
});

test('WA缺少本地观察能力仍等原生结果，清理异常不覆盖已经取得的提交回执', {timeout:5000}, async t=>{
  await t.test('no collection capability',async()=>{
    const h=localMediaHarness(),media=[ref()];delete h.modules.WAWebMediaTypes;await h.prepare(media);let settled=false;
    const pending=executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true}).then(value=>{settled=true;return value;});
    const entry=await h.started(0);h.uploaded(entry);await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);
    entry.gate.resolve('ok');assert.equal((await pending).submitted,true);
  });
  await t.test('native cleanup throws after unsubscribe',async()=>{
    const h=localMediaHarness(),media=[ref()];await h.prepare(media);
    const pending=executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});
    const entry=await h.started(0);entry.message.throwOff=true;entry.message.mediaData.throwOff=true;h.uploaded(entry);
    await new Promise(resolve=>setImmediate(resolve));assert.equal(entry.message.listenerCount(),0);assert.equal(entry.message.mediaData.listenerCount(),0);entry.gate.resolve('ok');assert.equal((await pending).submitted,true);
  });
});

function hostMediaHarness(platform,kind='cron',count=1){
  const native=harness(platform,kind),media=Array.from({length:count},()=>ref()),progress=[],policyReads=[],requests=[],timings=[];
  const account={id:'a',platform,isOff:false,translation:{prohibitChinese:false,outgoing:false}};
  const record={navigationRevision:1,view:{webContents:{isDestroyed:()=>false,executeJavaScript:program=>{
    const prefix='('+runTaskMediaPlatform.toString()+')(';
    if(program.startsWith(prefix))requests.push(JSON.parse(program.slice(prefix.length,-1)));
    return vm.runInContext(program,native.context);
  }}}};
  const {NativeSubmitGuard}=require('../src/native-submit-guard.cjs'),{prohibitsChinese}=require('../src/core.cjs');
  const scope={readOnlyInspection:false,quitting:false,accountById:()=>account,views:new Map([['a',record]]),nativeSubmits:new NativeSubmitGuard(),
    store:{effectiveTranslation:(id,peer)=>{policyReads.push({id,peer,enabled:account.translation.prohibitChinese});return account.translation;}},
    prohibitsChinese,runMessagePlatform,runTaskMediaPlatform,executeTaskMedia:executeMedia,require,JSON,performance,messageJobMetrics:{record:value=>timings.push(value)},
    requireTaskMedia:()=>({submissionChunks:native.chunks}),recordDiagnostic(){},diagnosticErrorCode:()=> 'ISOLATED_NATIVE_MEDIA_FAILURE'};
  const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
  vm.runInNewContext(source.slice(source.indexOf('async function messagePlatform('),source.indexOf('function diagnosticErrorCode('))+';this.submit=messagePlatform;',scope);
  const controller=new AbortController();
  return{native,account,record,progress,policyReads,requests,timings,scope,controller,submit:(patch={})=>scope.submit('a','submit',{
    platform,ownerId:native.ownerId,uid:platform==='whatsapp'?'456@c.us':'menu_456',text:'公开中文附言',mediaList:media,kind,
    attemptId:native.attemptId,signal:controller.signal,beforeCommit:()=>true,recordMediaProgress:receipt=>{progress.push(receipt);return true;},...patch
  })};
}

test('媒体原生准备/上传期间开启实际目标禁中文，最终send前复核且明确未提交',async t=>{
  for(const platform of ['whatsapp','telegram-k'])for(const kind of ['broadcast','cron'])await t.test(platform+' '+kind,async()=>{
    const h=hostMediaHarness(platform,kind);let changed=false;
    h.native.setHook(async stage=>{if(stage===(platform==='whatsapp'?'wait':'uploadRichMessageMedia')){h.account.translation={...h.account.translation,prohibitChinese:true};changed=true;}});
    const result=await h.submit();assert.equal(changed,true);assert.equal(h.native.sends.length,0);assert.equal(result.submitted,false);assert.equal(result.state,'not-submitted');assert.equal(result.code,'chinese-prohibited');assert.equal(result.uncertain,undefined);assert.deepEqual(h.progress,[]);
    assert.equal(h.policyReads.at(-1).enabled,true);assert.equal(h.requests.some(value=>value.action==='commit-item'),false);assert.equal(h.scope.nativeSubmits.pending('a'),false);
  });
});

test('媒体原生准备/上传期间取消，未调用send并释放等待中的原生提交守卫',async()=>{
  for(const platform of ['whatsapp','telegram-k']){
    const h=hostMediaHarness(platform),gate=deferred(),entered=deferred();
    h.native.setHook(async stage=>{if(stage===(platform==='whatsapp'?'wait':'uploadRichMessageMedia')){entered.resolve();await gate.promise;}});
    const pending=h.submit();await entered.promise;h.controller.abort();assert.equal(h.scope.nativeSubmits.pending('a'),true);gate.resolve();
    const result=await pending;assert.equal(result.submitted,false);assert.equal(result.state,'not-submitted');assert.equal(result.uncertain,undefined);assert.equal(h.native.sends.length,0);assert.deepEqual(h.progress,[]);assert.equal(h.scope.nativeSubmits.pending('a'),false);
  }
});

test('TGK长上传保留操作不影响真实调度超时和暂停，结束前保持原生锁且不发送',async t=>{
 for(const action of ['timeout','pause'])await t.test(action,async()=>{
  const {MessageJobs}=require('../src/message-jobs.cjs'),h=hostMediaHarness('telegram-k'),gate=deferred(),entered=deferred(),timers=new Set();
  let clock=100000,execution,request,saved={version:1,jobs:[]};h.native.context.Date={now:()=>clock};
  const manager=new MessageJobs({now:()=>clock,storage:{load:()=>saved,save:value=>{saved=structuredClone(value);}},supportsMedia:true,
   getBinding:accountId=>({accountId,platform:'telegram-k',ownerId:h.native.ownerId,ready:true}),
   setTimer:(fn,delay)=>{const timer={fn,due:clock+delay,unref(){}};timers.add(timer);return timer;},clearTimer:timer=>timers.delete(timer),
   execute:value=>{request=value;assert.equal(request.markPreparing(),true);execution=h.submit({...request,beforeCommit:request.beginSubmit});return execution;}
  });
  try{
   const job=manager.create({accountId:'a',platform:'telegram-k',ownerId:h.native.ownerId,targets:['menu_456'],messageList:['Public caption'],mediaList:[ref()],stepMin:0,stepMax:0});manager.resume(job.id);
   h.native.setHook(async name=>{if(name==='uploadRichMessageMedia'){entered.resolve();await gate.promise;}});
   const ticking=manager.tick();await entered.promise;clock+=15001;
   const state=h.native.context.window[Symbol.for('free.rebuild.message.telegram.v1')];
   assert.equal((await h.native.binding()).ready,true);assert.equal(state.operations.has(request.attemptId),true);
   if(action==='timeout'){clock+=45000;const due=[...timers].filter(timer=>timer.due<=clock);assert.equal(due.length,1);for(const timer of due)timer.fn();}
   else await manager.pause(job.id);
   await ticking;assert.equal(request.signal.aborted,true);assert.equal(state.operations.has(request.attemptId),false);
   assert.equal(h.scope.nativeSubmits.pending('a'),true);assert.equal(h.native.sends.length,0);
   const member=manager.find(job.id).members[0];assert.equal(member.submitted,false);assert.equal(member.status,action==='timeout'?'fail':'waiting');
   if(action==='timeout')assert.equal(member.reasonCode,'execution-timeout');
   gate.resolve();const result=await execution;await new Promise(setImmediate);
   assert.equal(result.submitted,false);assert.equal(result.uncertain,undefined);assert.equal(h.native.sends.length,0);assert.equal(h.scope.nativeSubmits.pending('a'),false);
  }finally{gate.resolve();await manager.close();}
 });
});

test('宿主保留同身份的媒体超时晚ACK；发送中来信和群列表重排不改投目标',async()=>{
  const h=hostMediaHarness('whatsapp','broadcast'),gate=deferred(),entered=deferred();
  const collection=h.native.modules.WAWebChatCollection.ChatCollection,target=collection._models[0];
  target.id={user:'789',server:'g.us',_serialized:'789@g.us'};target.groupMetadata={};
  h.native.setHook(async stage=>{if(stage==='send'){entered.resolve();await gate.promise;}});
  const pending=h.submit({uid:'789@g.us',text:'Public late media caption'});await entered.promise;
  for(let i=0;i<25;i++){
    target.unreadCount=i+1;target.lastReceivedKey='public-incoming-'+i;target.pin=!!(i%2);
    collection._models.reverse();h.native.emit('add');h.native.emit('change:unreadCount');h.native.emit('sort');
  }
  h.controller.abort(new Error('execution-timeout'));assert.equal(h.scope.nativeSubmits.pending('a'),true);
  gate.resolve();const result=await pending;
  assert.equal(result.submitted,true);assert.equal(result.mediaSubmitted,1);assert.equal(result.receipts[0].status,'submitted');
  assert.equal(h.native.sends.length,1);assert.equal(h.native.sends[0].chat,target);assert.equal(h.progress.at(-1).status,'submitted');
  assert.equal(h.scope.nativeSubmits.pending('a'),false);
});

test('最终有效策略保留允许的中文和禁中文下非汉字发送，不增加媒体原生调用次数',async()=>{
  for(const platform of ['whatsapp','telegram-k'])for(const prohibitChinese of [false,true]){
    const h=hostMediaHarness(platform);h.account.translation.prohibitChinese=prohibitChinese;
    const text=prohibitChinese?'Public allowed caption':'允许的中文附言',result=await h.submit({text});
    assert.equal(result.submitted,true);assert.equal(h.native.sends.length,1);assert.equal(platform==='whatsapp'?h.native.sends[0].options.caption:h.native.sends[0].args[1].message,text);
    assert.deepEqual(h.requests.map(value=>value.action),['allocate','append','finish','commit-item','release']);
    assert.deepEqual(h.timings.map(value=>value.phase),['media-queue','read-verify','media-transfer','native-prepare','durable-intent','native-submit','durable-ack']);assert.ok(h.timings.every(value=>Number.isFinite(value.durationMs)&&value.durationMs>=0));
    if(platform==='whatsapp')assert.deepEqual(h.native.calls,['opaque','prep','send']);else assert.equal(h.native.calls.filter(value=>value==='uploadRichMessageMedia').length,1);
  }
});

test('首项或首相册ACK后下项准备中开启禁中文，保留已有回执并禁止后项重放',async()=>{
  for(const platform of ['whatsapp','telegram-k']){
    const firstCount=platform==='whatsapp'?1:10,h=hostMediaHarness(platform,'cron',firstCount+1);let prepared=0;
    h.native.setHook(async stage=>{if(stage===(platform==='whatsapp'?'wait':'uploadRichMessageMedia')&&++prepared===firstCount+1)h.account.translation={...h.account.translation,prohibitChinese:true};});
    const result=await h.submit();assert.equal(result.code,'chinese-prohibited');assert.equal(result.submitted,false);assert.equal(result.uncertain,false);assert.equal(result.mediaSubmitted,firstCount);assert.equal(h.native.sends.length,1);
    assert.equal(result.receipts.length,firstCount);assert.equal(result.receipts[0].index,0);assert.equal(result.receipts[0].status,'submitted');assert.equal(h.progress.at(-1).status,'submitted');assert.equal(h.requests.filter(value=>value.action===(platform==='whatsapp'?'commit-item':'commit-album')).length,1);
  }
});

test('首项上传完成后写入发送前耐久记录期间开启禁中文，未交付保持明确未提交',async()=>{
  for(const platform of ['whatsapp','telegram-k']){
    const h=hostMediaHarness(platform),result=await h.submit({recordMediaProgress:async()=>{h.account.translation={...h.account.translation,prohibitChinese:true};return true;}});
    assert.equal(h.native.sends.length,0);assert.equal(result.code,'chinese-prohibited');assert.equal(result.state,'not-submitted');assert.equal(result.uncertain,undefined);assert.equal(result.submitted,false);
  }
});

test('每项原生finish只准备，commit无异步预检且已交付未明项不能再次commit',async()=>{
  for(const platform of ['whatsapp','telegram-k']){
    const h=harness(platform),media=[ref()];await h.prepare(media);
    await h.invoke({action:'allocate',index:0});await h.invoke({action:'append',index:0,base64:png.toString('base64')});
    assert.equal((await h.invoke({action:'commit-item',index:0})).code,'media-transfer-unavailable');
    const prepared=await h.invoke({action:'finish',index:0});assert.equal(prepared.itemPrepared,true);assert.equal(h.sends.length,0);
    h.setMode('reject');h.setHook(async stage=>{assert.equal(stage,platform==='whatsapp'?'send':'invokeApi','commit must invoke the sender before any asynchronous native preflight');});
    const first=await h.invoke({action:'commit-item',index:0});assert.equal(first.uncertain,true);assert.equal(h.sends.length,1);
    const repeated=await h.invoke({action:'commit-item',index:0});assert.equal(repeated.uncertain,true);assert.equal(h.sends.length,1);
  }
});

test('媒体能力按已接平台与有限格式判定，未知旧引用/SVG不被静默发送',()=>{
 assert.equal(SEND_TYPES.length,7);for(const platform of ['whatsapp','telegram-k','telegram-z'])assert.equal(supportsTaskMedia(platform,[ref()]),true);
 for(const [platform,refs]of [['whatsapp-pure',[ref()]],['unknown',[ref()]],['whatsapp',[{id:'legacy'}]],['whatsapp',[ref({type:'image/svg+xml'})]],['whatsapp',[]]])assert.equal(supportsTaskMedia(platform,refs),false);
});

test('普通WA附言首项、定时WA末项，TG相册首项；提交参数不能改写已准备任务类型',async()=>{
 for(const platform of ['whatsapp','telegram-k'])for(const kind of ['broadcast','cron']){
  const h=harness(platform,kind),media=[ref(),ref()];assert.equal((await h.prepare(media)).prepared,true);
  const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:input=>h.invoke({...input,kind:kind==='broadcast'?'cron':'broadcast'}),beginSubmit:()=>true});
  assert.equal(result.submitted,true);assert.equal(h.sends.length,platform==='whatsapp'?2:1);
  const captions=platform==='whatsapp'?h.sends.map(value=>value.options.caption):Array.from(h.sends[0].args[1].multi_media,value=>value.message);
  assert.deepEqual(captions,platform==='telegram-k'||kind==='broadcast'?['Public final caption','']:['','Public final caption']);
 }
 const one=harness('whatsapp','broadcast'),media=[ref()];await one.prepare(media);const sent=await executeTaskMedia({input:one.input(media),chunks:one.chunks,invoke:one.invoke,beginSubmit:()=>true});assert.equal(sent.submitted,true);assert.equal(one.sends.length,1);assert.equal(one.sends[0].options.caption,'Public final caption');
});

test('媒体准备必须有已知任务类型，未知类型不进入文件传输或原生发送',async()=>{
 for(const platform of ['whatsapp','telegram-k']){
  const h=harness(platform),result=await h.prepare([ref()],undefined,null);assert.equal(result.prepared,undefined);assert.equal(result.submitted,false);assert.equal(result.code,'invalid-message');assert.equal(h.sends.length,0);
 }
});
test('WA媒体流先完整准备和hash核对，持久beginSubmit之后才调用最终send，末项带附言',async()=>{
 const h=harness(),media=[ref(),ref()],request=h.input(media),progress=[];assert.equal((await h.prepare(media)).prepared,true);let begun=0;
 assert.equal(typeof h.modules.WAWebMediaOpaqueData,'function');assert.equal(h.modules.WAWebMediaOpaqueData.default,undefined);assert.equal(typeof h.modules.WAWebMediaOpaqueData.createFromData,'function');assert.equal(typeof h.modules.WAWebMediaPrepSendToChat,'function');assert.equal(h.modules.WAWebMediaPrepSendToChat.default,undefined);
 h.setHook(async stage=>{if(stage==='send'){assert.equal(begun,h.sends.length);assert.equal(progress.at(-1).status,'uncertain');}else if(['raw','opaque','wait'].includes(stage)){assert.equal(begun,h.sends.length);assert.equal(progress.length,h.sends.length*2);}});
 const result=await executeTaskMedia({input:request,chunks:h.chunks,invoke:h.invoke,beginSubmit(){begun++;return true;},recordMediaProgress(value){progress.push(value);return true;}});
 assert.equal(result.submitted,true);assert.equal(result.mediaSubmitted,2);assert.equal(result.receipts.length,2);assert.equal(h.sends.length,2);assert.deepEqual(h.sends.map(value=>value.options.caption),['','Public final caption']);assert.equal(h.sends[0].options.productMsgOptions.to,h.sends[0].chat.id);
 assert.equal((await h.invoke({action:'commit-item',index:0})).submitted,false);assert.equal(h.sends.length,2);
 assert.deepEqual(progress.map(value=>[value.index,value.status]),[[0,'uncertain'],[0,'submitted'],[1,'uncertain'],[1,'submitted']]);
});
test('不匹配摘要、次序、大小、非法块在原生准备前阻断；主进程拒绝最终发送时保留未提交',async()=>{
 for(const mode of ['digest','begin','order','size','chunk']){const h=harness(),media=[ref(mode==='digest'?{sha256:'0'.repeat(64)}:mode==='size'?{size:png.length+1}:{})];await h.prepare(media);
  let input=h.input(media),invoke=h.invoke;if(mode==='order')invoke=value=>h.invoke({...value,index:1});if(mode==='chunk')invoke=value=>h.invoke(value.action==='append'?{...value,base64:'not!base64'}:value);
  const result=await executeTaskMedia({input,chunks:h.chunks,invoke,beginSubmit:()=>mode!=='begin'});assert.equal(result.submitted,false);assert.equal(result.state,'not-submitted');assert.equal(result.uncertain,undefined);assert.equal(h.sends.length,0);assert.equal(h.calls.includes('opaque'),mode==='begin');
 }
});

test('缺少原生媒体callee在只读能力预检中明确未提交，不进入beginSubmit或伪报未知',async()=>{
 for(const missing of ['opaque','send','namespace-shape','key-class','key-method','key-generic-string']){
  const h=harness(),media=[ref()];await h.prepare(media);
  if(missing==='opaque')delete h.modules.WAWebMediaOpaqueData.createFromData;
  else if(missing==='send')delete h.modules.WAWebMediaPrepSendToChat;
  else if(missing==='namespace-shape'){h.modules.WAWebMediaOpaqueData={default:h.modules.WAWebMediaOpaqueData};h.modules.WAWebMediaPrepSendToChat={default:h.modules.WAWebMediaPrepSendToChat};}
  else if(missing==='key-class')delete h.modules.WAWebMsgKey;
  else if(missing==='key-method')delete h.modules.WAWebMsgKey.prototype.toString;
  else{h.context.keyClass=h.modules.WAWebMsgKey;vm.runInContext('keyClass.prototype.toString=Object.prototype.toString',h.context);}
  let begun=0;const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit(){begun++;return true;}});assert.equal(result.state,'not-submitted');assert.equal(result.code,'native-media-contract-unavailable');assert.equal(result.uncertain,undefined);assert.equal(begun,0);assert.equal(h.calls.includes('opaque'),false);assert.equal(h.sends.length,0);
 }
});
test('WA原生媒体Promise未结算时保持等待，拒绝/fulfilled错误不伪报成功或回退文字',async()=>{
 for(const mode of ['reject','error']){const h=harness(),media=[ref()],gate=deferred(),entered=deferred();await h.prepare(media);h.setMode(mode);h.setHook(async stage=>{if(stage==='send'){entered.resolve();await gate.promise;}});let settled=false;
  const pending=executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true}).then(value=>{settled=true;return value;});await entered.promise;assert.equal(settled,false);assert.equal(h.sends.length,1);gate.resolve();const result=await pending;assert.equal(result.uncertain,true);assert.equal(result.mediaSubmitted,0);assert.equal(h.sends.length,1);
 }
});
test('WA原生准备中取消或账号变化不继续最终send，明确未交付且不进入持久提交阶段',async()=>{
 for(const mode of ['cancel','owner','aba','send-export','key-class','key-method']){const h=harness(),media=[ref()],gate=deferred(),entered=deferred();await h.prepare(media);h.setHook(async stage=>{if(stage==='opaque'){entered.resolve();await gate.promise;}});
  let begun=0;const pending=executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>{begun++;return true;}});await entered.promise;if(mode==='cancel')await h.cancel();if(mode==='owner')h.setOwner('777@c.us');if(mode==='aba')h.emit('change:state');if(mode==='send-export')h.modules.WAWebMediaPrepSendToChat=async()=>{throw Error('Changed native callee must not run');};if(mode==='key-class')h.modules.WAWebMsgKey=class ChangedMsgKey{};if(mode==='key-method')h.modules.WAWebMsgKey.prototype.toString=()=>{throw Error('Changed key method must not run');};gate.resolve();const result=await pending;assert.equal(result.state,'not-submitted');assert.equal(result.uncertain,undefined);assert.equal(h.sends.length,0);assert.equal(begun,0);
 }
});

test('WA三个键边界拒绝伪对象且不调用其toString，原生实例使用捕获的类方法',async()=>{
 for(const stage of ['raw','callback','result']){
  const h=harness(),media=[ref()],raw=h.modules.WAWebMsgDataUtils.genOutgoingMsgData;let foreignCalls=0;
  const foreign=key=>({_serialized:h.modules.WAWebMsgKey.prototype.toString.call(key),fromMe:true,remote:key.remote,id:key.id,toString(){foreignCalls++;throw Error('Foreign key must not run');}});
  if(stage==='raw')h.modules.WAWebMsgDataUtils.genOutgoingMsgData=async(...args)=>{const data=await raw(...args);return{...data,id:foreign(data.id)};};
  else h.modules.WAWebMediaPrepSendToChat=async({chat,prep,options})=>{h.sends.push({chat,prep,options});const key=options.productMsgOptions.id;options.onMsgKeyCreated(stage==='callback'?foreign(key):key);return{messageSendResult:'OK',msg:{id:stage==='result'?foreign(key):key,from:options.productMsgOptions.from,to:options.productMsgOptions.to}};};
  await h.prepare(media);const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});assert.equal(result.uncertain,stage==='raw'?undefined:true);if(stage==='raw')assert.equal(result.state,'not-submitted');assert.equal(result.submitted,false);assert.equal(foreignCalls,0);assert.equal(h.sends.length,stage==='raw'?0:1);if(stage==='raw')assert.equal(h.calls.includes('opaque'),false);
 }
 const h=harness(),media=[ref()],raw=h.modules.WAWebMsgDataUtils.genOutgoingMsgData;let overriddenCalls=0;
 h.modules.WAWebMsgDataUtils.genOutgoingMsgData=async(...args)=>{const data=await raw(...args);data.id.toString=()=>{overriddenCalls++;throw Error('Per-object replacement must not run');};return data;};
 await h.prepare(media);const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});assert.equal(result.submitted,true);assert.equal(overriddenCalls,0);assert.equal(h.sends.length,1);
});

test('WA原生MsgKey仍须为我方发送且指向本次目标，不以可序列化替代身份检查',async()=>{
 for(const mode of ['wrong-author','wrong-target']){const h=harness(),media=[ref()],raw=h.modules.WAWebMsgDataUtils.genOutgoingMsgData;
  h.modules.WAWebMsgDataUtils.genOutgoingMsgData=async(...args)=>{const data=await raw(...args);if(mode==='wrong-author')data.id.fromMe=false;else data.id.remote={user:'999',server:'c.us',_serialized:'999@c.us'};return data;};
  await h.prepare(media);const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});assert.equal(result.code,'native-media-key-unconfirmed');assert.equal(result.state,'not-submitted');assert.equal(result.uncertain,undefined);assert.equal(h.sends.length,0);assert.equal(h.calls.includes('opaque'),false);
 }
});

test('WA自己的聊天与群参与者键完整保留原生toString结果，不手工裁剪或拼接回执',async()=>{
 for(const value of [{uid:'123@c.us',self:'out',wire:'true_123@c.us_public-key_out'},{uid:'789@g.us',participant:true,wire:'true_789@g.us_public-key_124@lid'}]){
  const h=harness(),media=[ref()],collection=h.modules.WAWebChatCollection.ChatCollection,[user,server]=value.uid.split('@'),remote={user,server,_serialized:value.uid},chat={...collection._models[0],id:remote,...(value.participant?{groupMetadata:{isLidAddressingMode:true}}:{})};collection._models.push(chat);
  const raw=h.modules.WAWebMsgDataUtils.genOutgoingMsgData;
  h.modules.WAWebMsgDataUtils.genOutgoingMsgData=async(...args)=>{const data=await raw(...args),participant=value.participant?h.modules.WAWebUserPrefsMeUser.getMaybeMeLidUser():undefined;return{...data,from:participant||data.from,id:new h.modules.WAWebMsgKey({id:'public-key',fromMe:true,remote,wire:value.wire,self:value.self,participant})};};
  assert.equal((await h.prepare(media,value.uid)).prepared,true);const result=await executeTaskMedia({input:h.input(media,value.uid),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});assert.equal(result.submitted,true);assert.equal(result.receipts[0].messageId,value.wire);assert.equal(h.sends.length,1);
 }
});
test('部分成功后后项失败保留每项回执，不将已提交项恢复为零发送',async()=>{
 const h=harness(),media=[ref(),ref()];await h.prepare(media);h.setHook(async stage=>{if(stage==='send'&&h.sends.length===2)throw Error('Second public result unknown');});
 const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});assert.equal(result.uncertain,true);assert.equal(result.mediaSubmitted,1);assert.equal(result.receipts[0].status,'submitted');assert.equal(result.receipts[1].status,'uncertain');assert.equal(h.sends.length,2);
});
test('TGK单图上传后的实际sendMedia Updates与randomId、owner、peer、媒体ID互证，不等待丢失的nestedPromise',async()=>{
 const h=harness('telegram-k'),media=[ref()];await h.prepare(media);
 const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});assert.equal(result.submitted,true);assert.equal(result.mediaSubmitted,1);assert.equal(result.receipts[0].messageId,'999');assert.equal(h.sends.length,1);assert.equal(h.sends[0].args[0],'messages.sendMedia');assert.equal(h.sends[0].args[1].message,'Public final caption');assert.equal(h.calls.includes('processUpdateMessage'),true);assert.equal(h.calls.includes('sendFile'),false);
});
test('TGK原生相册按十项上限分组，首组首项附言一次且逐项真实ACK耐久化',async t=>{
 for(const count of [2,10,11,20,21,50])for(const kind of ['broadcast','cron'])await t.test(count+' '+kind,async()=>{
  const h=harness('telegram-k',kind),media=Array.from({length:count},()=>ref()),progress=[];await h.prepare(media);
  h.setHook(async stage=>{if(stage==='invokeApi'){const count=Math.min(h.sends.length*10,media.length);assert.equal(progress.filter(value=>value.status==='submitted').length,count);assert.equal(progress.filter(value=>value.status==='uncertain').length,Math.min(count+10,media.length));}});
  const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,recordMediaProgress(value){progress.push(value);return true;}});
  assert.equal(result.submitted,true);assert.equal(result.mediaSubmitted,count);assert.equal(h.sends.length,Math.ceil(count/10));assert.equal(h.metrics.nativeFiles.length,count);
  const items=h.sends.flatMap(call=>call.args[0]==='messages.sendMultiMedia'?Array.from(call.args[1].multi_media):[call.args[1]]);
  assert.deepEqual(items.map(item=>item.message),['Public final caption',...Array(count-1).fill('')]);assert.equal(new Set(items.map(item=>item.random_id)).size,count);
  assert.deepEqual(result.receipts.map(value=>value.index),Array.from({length:count},(_,index)=>index));assert.equal(new Set(result.receipts.map(value=>value.messageId)).size,count);
  assert.equal(progress.filter(value=>value.status==='submitted').length,count);assert.equal(h.calls.filter(value=>value==='processUpdateMessage').length,Math.ceil(count/10));
  for(let start=0;start<count;start+=10){const size=Math.min(10,count-start),call=h.sends[start/10];assert.equal(call.args[0],size===1?'messages.sendMedia':'messages.sendMultiMedia');const receipts=result.receipts.slice(start,start+size);if(size>1){assert.ok(receipts.every(value=>value.groupedId===receipts[0].groupedId));assert.match(receipts[0].groupedId,/^[1-9]\d*$/);}else assert.equal(receipts[0].groupedId,undefined);}
 });
});
test('TGK图片、视频与混合相册均使用已上传的原生InputMedia，保留其顺序和类型',async()=>{
 for(const types of [['image/png','image/jpeg'],['video/mp4','video/webm'],['video/webm','image/png']]){
  const h=harness('telegram-k'),media=types.map((type,index)=>ref({type,name:'public-'+index+(type.startsWith('image/')?'.png':'.webm')}));await h.prepare(media);
  const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});assert.equal(result.submitted,true);assert.equal(h.sends.length,1);
  assert.deepEqual(Array.from(h.sends[0].args[1].multi_media,value=>value.media._),types.map(type=>type.startsWith('image/')?'inputMediaPhoto':'inputMediaDocument'));
  assert.deepEqual(h.metrics.nativeFiles.map(file=>file.type),types);assert.equal(result.receipts.length,2);
 }
});
test('TGK GIF单项及混选依原生动画规则整选择逐项提交，首项附言仅一次',async()=>{
 for(const types of [['image/gif'],['image/png','image/gif','video/webm'],['image/gif','image/png'],['video/mp4','image/gif']]){
  const h=harness('telegram-k'),media=types.map((type,index)=>ref({type,name:'public-'+index+(type==='image/gif'?'.gif':type.startsWith('image/')?'.png':'.mp4')}));await h.prepare(media);
  const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});assert.equal(result.submitted,true);assert.equal(result.mediaSubmitted,types.length);assert.equal(h.sends.length,types.length);assert.ok(h.sends.every(call=>call.args[0]==='messages.sendMedia'));assert.deepEqual(h.sends.map(call=>call.args[1].message),['Public final caption',...types.slice(1).map(()=> '')]);
  assert.deepEqual(h.sends.map(call=>call.args[1].media._),types.map(type=>type.startsWith('image/')&&type!=='image/gif'?'inputMediaPhoto':'inputMediaDocument'));assert.ok(result.receipts.every(value=>value.status==='submitted'&&value.groupedId===undefined));
 }
});
test('TGK GIF混选取消或部分原生失败保留已提交项，后续不回退相册或重放',async()=>{
 for(const mode of ['cancel','reject']){
  const h=harness('telegram-k'),media=[ref(),ref({type:'image/gif',name:'public.gif'}),ref({type:'video/webm',name:'public.webm'})],controller=new AbortController(),progress=[];let uploads=0;await h.prepare(media);
  h.setHook(async stage=>{if(stage==='uploadRichMessageMedia'&&++uploads===2){if(mode==='cancel')controller.abort();else h.setMode('reject');}});
  const result=await executeTaskMedia({input:{...h.input(media),signal:controller.signal},chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,recordMediaProgress(value){progress.push(value);return true;}});
  assert.equal(result.uncertain,mode==='reject');assert.equal(result.mediaSubmitted,1);assert.equal(result.receipts[0].status,'submitted');assert.equal(h.metrics.nativeFiles.length,2);assert.equal(h.sends.length,mode==='cancel'?1:2);assert.ok(h.sends.every(call=>call.args[0]==='messages.sendMedia'));assert.equal(progress.filter(value=>value.status==='submitted').length,1);
 }
});
test('TGK相册缺项或错误grouped_id不伪报完整成功，已确认项仍耐久保存且不能重交',async()=>{
 for(const mode of ['missing','wrong-owner','wrong-peer','wrong-media','missing-group','different-group','duplicate-id']){
  const h=harness('telegram-k'),media=Array.from({length:11},()=>ref()),progress=[];await h.prepare(media);
  h.setReceipt(result=>{const message=result.updates[3].message;if(mode==='missing')result.updates.splice(2,2);if(mode==='wrong-owner')message.from_id.user_id=777;if(mode==='wrong-peer')message.peer_id.user_id=777;if(mode==='wrong-media')message.media.photo.id='wrong';if(mode==='missing-group')delete message.grouped_id;if(mode==='different-group')message.grouped_id='999999';if(mode==='duplicate-id')result.updates[2].id=result.updates[0].id;return result;});
  const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,recordMediaProgress(value){progress.push(value);return true;}});
  const known=['missing-group','different-group'].includes(mode)?10:9;assert.equal(result.submitted,false);assert.equal(result.uncertain,true);assert.equal(result.mediaSubmitted,known,mode+' '+JSON.stringify(result));assert.equal(h.sends.length,1);assert.equal(h.metrics.nativeFiles.length,10);assert.equal(result.receipts.filter(value=>value.status==='submitted').length,known);assert.equal(progress.filter(value=>value.status==='submitted').length,known);
  assert.equal((await h.invoke({action:'commit-album',index:9})).submitted,false);assert.equal(h.sends.length,1);
 }
});
test('TGK相册准备或意图保存期间取消/账号切换不发送，已发首组后取消不进入下一组',async()=>{
 for(const phase of ['upload','intent','ack','owner']){
  const h=harness('telegram-k'),media=Array.from({length:11},()=>ref()),controller=new AbortController(),progress=[];await h.prepare(media);let uploads=0;
  h.setHook(async stage=>{if(stage==='uploadRichMessageMedia'&&++uploads===2){if(phase==='upload')controller.abort();if(phase==='owner')h.root.myId=777;}});
  const result=await executeTaskMedia({input:{...h.input(media),signal:controller.signal},chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,recordMediaProgress(value){progress.push(value);if(value.index===1&&value.status==='uncertain'&&phase==='intent'||value.status==='submitted'&&phase==='ack')controller.abort();return true;}});
  assert.equal(result.submitted,false);assert.equal(h.sends.length,phase==='ack'?1:0);assert.equal(result.mediaSubmitted,phase==='ack'?10:0);if(phase==='ack')assert.equal(progress.filter(value=>value.status==='submitted').length,10);else assert.equal(result.uncertain,undefined);
 }
});
test('TGK相册所有意图先持久化，任一意图或ACK失败停止后组并保留确证',async()=>{
 for(const status of ['uncertain','submitted']){
  const h=harness('telegram-k'),media=Array.from({length:11},()=>ref());await h.prepare(media);
  const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,recordMediaProgress(value){if(value.status===status&&value.index===4)return false;return true;}});
  assert.equal(result.code,'media-progress-storage-unavailable');assert.equal(h.sends.length,status==='submitted'?1:0);assert.equal(result.mediaSubmitted,status==='submitted'?10:0);assert.equal(h.metrics.nativeFiles.length,10);if(status==='submitted')assert.equal(result.receipts.filter(value=>value.status==='submitted').length,10);
 }
});
test('真实MessageJobs相册预上传中暂停后可明确继续，零发送准备不变成未明且每项只提交一次',async()=>{
 const {MessageJobs}=require('../src/message-jobs.cjs'),h=harness('telegram-k'),media=[ref(),ref()],writes=[],upload=deferred();let saved={version:1,jobs:[]},paused=false,uploads=0,execution,executions=0;
 const manager=new MessageJobs({storage:{load:()=>structuredClone(saved),save:value=>{saved=structuredClone(value);writes.push(saved);}},supportsMedia:true,getBinding:accountId=>({accountId,platform:'telegram-k',ownerId:h.ownerId,ready:true}),execute:request=>{
  executions++;assert.equal(request.markPreparing(),true);execution=(async()=>{assert.equal((await h.prepare(request.mediaList,request.uid,request.kind,request.attemptId)).prepared,true);return executeTaskMedia({input:request,chunks:h.chunks,invoke:h.invoke,beginSubmit:request.beginSubmit,recordMediaProgress:request.recordMediaProgress});})();return execution;
 },setTimer:()=>({unref(){}}),clearTimer(){}});
 const job=manager.create({accountId:'public-account',platform:'telegram-k',ownerId:h.ownerId,targets:['menu_456'],messageList:['Public caption'],mediaList:media,stepMin:0,stepMax:0});manager.resume(job.id);
 h.setHook(async stage=>{if(stage==='uploadRichMessageMedia'&&++uploads===2&&!paused){paused=true;await manager.pause(job.id);await upload.promise;}});
 await manager.tick();assert.equal(paused,true);manager.resume(job.id);await manager.tick();assert.equal(manager.accountBusy('public-account'),true);assert.equal(h.sends.length,0);assert.equal(executions,1);
 upload.resolve();await execution;await new Promise(resolve=>setImmediate(resolve));assert.equal(manager.accountBusy('public-account'),false);assert.equal(h.sends.length,0);assert.equal(manager.find(job.id).status,'waiting');assert.equal(manager.find(job.id).members[0].status,'waiting');
 await manager.tick();await execution;assert.equal(executions,2);assert.equal(h.sends.length,1);assert.equal(h.sends[0].args[0],'messages.sendMultiMedia');assert.equal(h.sends[0].args[1].multi_media.length,2);const complete=writes.find(value=>value.jobs[0]?.members[0].status==='complete');assert.equal(complete.jobs[0].members[0].mediaResults.length,2);assert.ok(complete.jobs[0].members[0].mediaResults.every(value=>value.groupedId));await manager.close();
});
test('TGK错误对象、错误owner回执及原生reject都未明；worker owner变化不调用上传',async()=>{
 for(const mode of ['error','reject','wrong-owner']){const h=harness('telegram-k'),media=[ref()];await h.prepare(media);h.setMode(mode);const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});assert.equal(result.uncertain,true);assert.equal(result.submitted,false);assert.equal(h.sends.length,1);}
 const h=harness('telegram-k'),media=[ref()];await h.prepare(media);h.setWorkerOwner(777);assert.equal((await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true})).submitted,false);assert.equal(h.calls.includes('uploadRichMessageMedia'),false);assert.equal(h.sends.length,0);
});

test('TGK已证匿名群接受owner、目标群或省略作者的ACK，非匿名及错误作者仍未明且不重试',async()=>{
 for(const anonymous of [false,true])for(const author of ['owner','group','absent','other-user','other-group','null']){
  const h=harness('telegram-k'),media=[ref()],uid='menu_-789';h.peers[-789]={_:'channel',id:789,pFlags:{megagroup:true},admin_rights:{pFlags:{anonymous}}};
  h.setReceipt(result=>{const message=result.updates[1].message;if(author==='group')message.from_id={_:'peerChannel',channel_id:789};else if(author==='absent')delete message.from_id;else if(author==='other-user')message.from_id={_:'peerUser',user_id:777};else if(author==='other-group')message.from_id={_:'peerChannel',channel_id:999};else if(author==='null')message.from_id=null;return result;});
  assert.equal((await h.prepare(media,uid)).prepared,true);const result=await executeTaskMedia({input:h.input(media,uid),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true}),allowed=author==='owner'||anonymous&&['group','absent'].includes(author);
  assert.equal(result.submitted,allowed,JSON.stringify({anonymous,author,result}));assert.equal(h.sends.length,1);assert.equal(result.receipts[0].status,allowed?'submitted':'uncertain');if(!allowed)assert.equal(result.uncertain,true);
 }
});

test('TGK匿名作者不放宽randomId、message ID、目标、媒体、out或当前登录绑定',async()=>{
 for(const invalid of ['random','message','peer','media','out','owner']){
  const h=harness('telegram-k'),media=[ref()],uid='menu_-789';h.peers[-789]={_:'channel',id:789,pFlags:{megagroup:true},admin_rights:{pFlags:{anonymous:true}}};
  h.setReceipt(result=>{const message=result.updates[1].message;delete message.from_id;if(invalid==='random')result.updates[0].random_id='different-random';if(invalid==='message')message.id=1000;if(invalid==='peer')message.peer_id={_:'peerChannel',channel_id:999};if(invalid==='media')message.media.photo.id='wrong-media';if(invalid==='out')message.pFlags.out=false;if(invalid==='owner')h.root.myId=777;return result;});
  assert.equal((await h.prepare(media,uid)).prepared,true);const result=await executeTaskMedia({input:h.input(media,uid),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});assert.equal(result.submitted,false,invalid);assert.equal(result.uncertain,true,invalid);assert.equal(h.sends.length,1);assert.equal(h.calls.includes('processUpdateMessage'),false);
 }
 const broadcast=harness('telegram-k'),media=[ref()];broadcast.peers[-789]={_:'channel',id:789,pFlags:{broadcast:true},admin_rights:{pFlags:{anonymous:true}}};assert.equal((await broadcast.prepare(media,'menu_-789')).prepared,undefined);assert.equal(broadcast.sends.length,0);
});
test('TGK已获匹配服务器结果后本地更新失败不伪报发送失败诱导重发',async()=>{
 const h=harness('telegram-k'),media=[ref()];await h.prepare(media);h.setMode('local-update-error');const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});assert.equal(result.submitted,true);assert.equal(h.sends.length,1);
});

test('媒体耐久进度回调缺失或ACK持久失败时停止后项，保留已获单项ACK',async()=>{
 const missing=harness(),one=[ref()];await missing.prepare(one);const absent=await executeMedia({input:missing.input(one),chunks:missing.chunks,invoke:missing.invoke,beginSubmit:()=>true});assert.equal(absent.code,'media-progress-storage-unavailable');assert.equal(missing.sends.length,0);
 const h=harness(),media=[ref(),ref()];await h.prepare(media);const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,recordMediaProgress(value){if(value.status==='submitted')throw Error('Public disk failure');return true;}});assert.equal(result.code,'media-progress-storage-unavailable');assert.equal(result.uncertain,false);assert.equal(result.mediaSubmitted,1);assert.equal(result.receipts[0].status,'submitted');assert.equal(h.sends.length,1);
});

test('异步beginSubmit和逐项回执必须落盘完成后才交接或发送下一附件',async()=>{
 const h=harness(),media=[ref(),ref()],handoff=deferred(),beforeSend=deferred(),ack=deferred(),beginEntered=deferred(),beforeEntered=deferred(),ackEntered=deferred(),stages=[];await h.prepare(media);let settled=false;
 const pending=executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,async beginSubmit(){stages.push('begin');beginEntered.resolve();await handoff.promise;return true;},async recordMediaProgress(receipt){stages.push(receipt.index+':'+receipt.status);if(receipt.index===0){(receipt.status==='uncertain'?beforeEntered:ackEntered).resolve();await(receipt.status==='uncertain'?beforeSend.promise:ack.promise);}return true;}}).then(value=>{settled=true;return value;});
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 try{
  await beginEntered.promise;await flush();assert.equal(settled,false);assert.equal(h.sends.length,0);assert.deepEqual(stages,['begin']);handoff.resolve();await beforeEntered.promise;assert.equal(h.sends.length,0);assert.deepEqual(stages,['begin','0:uncertain']);
  beforeSend.resolve();await ackEntered.promise;assert.equal(h.sends.length,1);assert.deepEqual(stages,['begin','0:uncertain','0:submitted']);assert.equal(settled,false);
  ack.resolve();const result=await pending;assert.equal(result.submitted,true);assert.equal(h.sends.length,2);assert.deepEqual(stages,['begin','0:uncertain','0:submitted','begin','1:uncertain','1:submitted']);
 }finally{handoff.resolve();beforeSend.resolve();ack.resolve();await pending;}
});

test('异步未明回执保存期间取消不触发原生发送，ACK保存拒绝保留已提交项并阻止后项',async()=>{
 const paused=harness(),media=[ref()],gate=deferred(),started=deferred(),input=paused.input(media),controller=new AbortController();input.signal=controller.signal;await paused.prepare(media);
 const pending=executeTaskMedia({input,chunks:paused.chunks,invoke:paused.invoke,beginSubmit:()=>true,async recordMediaProgress(){started.resolve();await gate.promise;return true;}});await started.promise;await paused.cancel();controller.abort();gate.resolve();const cancelled=await pending;assert.equal(cancelled.submitted,false);assert.equal(paused.sends.length,0);
 const h=harness(),two=[ref(),ref()];await h.prepare(two);const result=await executeTaskMedia({input:h.input(two),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,async recordMediaProgress(receipt){if(receipt.status==='submitted')throw Error('Public asynchronous disk failure');return true;}});assert.equal(result.code,'media-progress-storage-unavailable');assert.equal(result.uncertain,false);assert.equal(result.mediaSubmitted,1);assert.equal(result.receipts[0].status,'submitted');assert.equal(h.sends.length,1);
});

test('TGK本地更新RPC挂起不挂住已匹配ACK，并保留真实pending/失败状态可查询',async()=>{
 const h=harness('telegram-k'),media=[ref()],gate=deferred(),entered=deferred();await h.prepare(media);h.setMode('local-update-error');h.setHook(async stage=>{if(stage==='processUpdateMessage'){entered.resolve();await gate.promise;}});
 const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});await entered.promise;assert.equal(result.submitted,true);assert.equal(result.receipts[0].localUpdateState,'pending');assert.deepEqual((await h.invoke({action:'sync-status'})).updates.map(value=>value.state),['pending']);gate.resolve();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual((await h.invoke({action:'sync-status'})).updates.map(value=>value.state),['failed']);assert.equal(h.sends.length,1);
});

test('native交接后仅取消意图不丢弃同身份迟到ACK；真正owner变化仍不能冒认成功',async()=>{
 for(const platform of ['whatsapp','telegram-k']){const h=harness(platform),media=[ref()],gate=deferred(),entered=deferred(),progress=[];await h.prepare(media);h.setHook(async stage=>{if(stage===(platform==='whatsapp'?'send':'invokeApi')){entered.resolve();await gate.promise;}});
  const pending=executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,recordMediaProgress(value){progress.push(value);return true;}});await entered.promise;await h.cancel();gate.resolve();const result=await pending;assert.equal(result.receipts[0].status,'submitted');assert.equal(progress.at(-1).status,'submitted');assert.equal(h.sends.length,1);
 }
});

test('1MiB完整块传输不依赖大量分组正则或逐字符回调；native挂起重复commit仍未明',async()=>{
 const bytes=Buffer.alloc(1024*1024);png.copy(bytes);const h=harness(),media=[ref({size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')})],gate=deferred(),entered=deferred();await h.prepare(media);h.setHook(async stage=>{if(stage==='send'){entered.resolve();await gate.promise;}});
 const chunks=async function*(){yield{kind:'start',index:0};yield{kind:'chunk',index:0,chunk:bytes};yield{kind:'finish',index:0};};const pending=executeTaskMedia({input:h.input(media),chunks,invoke:h.invoke,beginSubmit:()=>true});await entered.promise;assert.equal((await h.invoke({action:'commit-item',index:0})).uncertain,true);assert.equal(h.sends.length,1);gate.resolve();assert.equal((await pending).submitted,true);
});
test('自有媒体提交流在最后hash失败时抛错；活动读取租约阻止GC，取消后释放',async t=>{
 const base=path.resolve('output/task-media-submit-units'),root=fs.mkdtempSync((fs.mkdirSync(base,{recursive:true}),path.join(base,'run-')));t.after(()=>{assert.ok(root.startsWith(base+path.sep));fs.rmSync(root,{recursive:true,force:true});});const source=path.join(root,'public.png');fs.writeFileSync(source,png);const store=new TaskMediaStore({directory:path.join(root,'media')}),draft=store.beginDraft({accountId:'public'});await store.importFile(draft.draftId,source);const refs=store.references(draft.draftId);store.close(draft.draftId);
 const generator=store.submissionChunks(refs[0]);assert.deepEqual((await generator.next()).value,png);assert.deepEqual(store.collect([]).removed,[]);await generator.return();assert.equal(store.submitLeases.size,0);
 const file=store.assetPath(refs[0].assetId),corrupt=Buffer.from(png);corrupt[corrupt.length-1]^=1;fs.writeFileSync(file,corrupt);await assert.rejects(async()=>{for await(const chunk of store.submissionChunks(refs[0]))assert.equal(chunk.length,png.length);},/摘要/);assert.equal(store.submitLeases.size,0);assert.deepEqual(store.collect([]).removed,[refs[0].assetId]);
});

function reusableChunks({identity='a'.repeat(64),read=()=>{}}={}){
  return async function*(request){for(let index=0;index<request.mediaList.length;index++){
    const feedback=yield{kind:'start',index,identity};
    if(feedback?.reuse!==true){read();yield{kind:'chunk',index,chunk:png};}
    yield{kind:'finish',index};
  }};
}
const cacheSize=h=>vm.runInContext('window[Symbol.for(input.platform===\'whatsapp\'?\'free.rebuild.message.whatsapp.v2\':\'free.rebuild.message.telegram.v1\')].mediaFiles.size',h.context);

test('同任务跨目标复用已验证File，不再传chunks/hash/解码，每目标仍各自原生prepare和commit',async()=>{
  for(const platform of ['whatsapp','telegram-k']){
    const h=harness(platform),media=[ref()],timings=[];let reads=0,ticks=0;const chunks=reusableChunks({read:()=>reads++}),options={chunks,invoke:h.invoke,beginSubmit:()=>true,onTiming:value=>timings.push(value),now:()=>ticks++};
    await h.prepare(media);assert.equal((await executeTaskMedia({...options,input:h.input(media)})).submitted,true);
    const firstRequestCount=h.requests.length;
    const uid=platform==='whatsapp'?'789@c.us':'menu_789';
    if(platform==='whatsapp'){const collection=h.modules.WAWebChatCollection.ChatCollection;collection._models.push({...collection._models[0],id:{user:'789',server:'c.us',_serialized:'789@c.us'}});}else h.peers[789]={_:'user',id:789,pFlags:{}};
    await h.prepare(media,uid);assert.equal((await executeTaskMedia({...options,input:h.input(media,uid)})).submitted,true);
    assert.deepEqual(h.requests.slice(firstRequestCount).map(value=>value.action),['allocate','finish','commit-item','release']);
    assert.equal(reads,1);assert.equal(h.metrics.hashes,1);assert.equal(h.metrics.decodes,platform==='telegram-k'?1:0);assert.equal(h.metrics.nativeFiles.length,2);assert.equal(h.metrics.nativeFiles[0],h.metrics.nativeFiles[1]);assert.equal(h.sends.length,2);assert.equal(cacheSize(h),1);
    if(platform==='whatsapp'){assert.equal(h.calls.filter(value=>value==='prep').length,2);assert.notEqual(h.sends[0].options.productMsgOptions,h.sends[1].options.productMsgOptions);}else assert.equal(h.calls.filter(value=>value==='uploadRichMessageMedia').length,2);
    assert.deepEqual(timings.filter(value=>value.phase==='media-transfer').map(({cacheHit,bytes})=>({cacheHit,bytes})),[{cacheHit:false,bytes:png.length},{cacheHit:true,bytes:0}]);
    assert.deepEqual(timings.filter(value=>value.phase==='read-verify').map(value=>value.readSkipped),[false,true]);
    assert.deepEqual(timings.map(value=>value.phase),Array(2).fill(['read-verify','media-transfer','native-prepare','durable-intent','native-submit','durable-ack']).flat());
    assert.ok(timings.every(value=>Number.isFinite(value.durationMs)&&value.durationMs>=0));assert.equal(JSON.stringify(timings).includes(media[0].assetId),false);
  }
});

test('文件身份、完整资产元数据、任务、登录epoch、TG账号槽与页面隔离缓存，clear释放复用引用',async()=>{
  for(const platform of ['whatsapp','telegram-k'])for(const changed of ['identity','metadata','job','epoch','account','page','clear']){
    if(changed==='account'&&platform==='whatsapp')continue;
    let h=harness(platform),media=[ref()],reads=0;const options=()=>({input:h.input(media),chunks:reusableChunks({read:()=>reads++}),invoke:h.invoke,beginSubmit:()=>true});
    await h.prepare(media);assert.equal((await executeTaskMedia(options())).submitted,true);
    if(changed==='metadata')media=[{...media[0],name:'renamed.png'}];
    if(changed==='epoch')h.emit(platform==='whatsapp'?'change:state':'account_switched');
    if(changed==='account')h.context.window.apiManagerProxy.getTabState=()=>({accountNumber:2});
    if(changed==='page')h=harness(platform);
    if(changed==='clear'){assert.equal((await h.invoke({action:'clear-cache'})).cacheCleared,true);assert.equal(cacheSize(h),0);}
    await h.prepare(media);const next=options();if(changed==='identity')next.chunks=reusableChunks({identity:'b'.repeat(64),read:()=>reads++});if(changed==='job')next.input.jobId='other-public-job';
    assert.equal((await executeTaskMedia(next)).submitted,true,platform+' '+changed);assert.equal(reads,2,platform+' '+changed);
  }
});

test('任务引用变更清缓存且阻止在途异步验证重新挂回已移除媒体，活动File由operation持有到release',async()=>{
  for(const platform of ['whatsapp','telegram-k']){
    const h=harness(platform),media=[ref()],input=h.input(media),gate=deferred(),entered=deferred();let reads=0;
    const options={input,chunks:reusableChunks({read:()=>reads++}),invoke:h.invoke,beginSubmit:()=>true};
    await h.prepare(media);await executeTaskMedia(options);assert.equal(cacheSize(h),1);
    await h.invoke({action:'retain-cache',operationId:undefined,references:[{jobId:input.jobId,ownerId:input.ownerId,mediaList:media}]});assert.equal(cacheSize(h),1);
    await h.invoke({action:'retain-cache',operationId:undefined,references:[{jobId:input.jobId,ownerId:'other-owner',mediaList:media}]});assert.equal(cacheSize(h),0);
    await h.invoke({action:'retain-cache',references:[{jobId:input.jobId,ownerId:input.ownerId,mediaList:media}]});
    await h.prepare(media);h.setHook(async stage=>{if(stage===(platform==='whatsapp'?'opaque':'uploadRichMessageMedia')){entered.resolve();await gate.promise;}});
    const pending=executeTaskMedia(options);await entered.promise;assert.equal(cacheSize(h),1);
    await h.invoke({action:'retain-cache',operationId:undefined,references:[]});assert.equal(cacheSize(h),0);gate.resolve();assert.equal((await pending).submitted,true);assert.equal(cacheSize(h),0);assert.equal(h.sends.length,2);
    assert.equal(vm.runInContext('window[Symbol.for(input.platform===\'whatsapp\'?\'free.rebuild.message.whatsapp.v2\':\'free.rebuild.message.telegram.v1\')].operations.size',h.context),0);
  }
  const h=harness(),media=[ref()],input=h.input(media),gate=deferred(),entered=deferred(),digest=h.context.crypto.subtle.digest;
  h.context.crypto.subtle.digest=async(...args)=>{entered.resolve();await gate.promise;return digest(...args);};await h.prepare(media);
  const pending=executeTaskMedia({input,chunks:reusableChunks(),invoke:h.invoke,beginSubmit:()=>true});await entered.promise;
  await h.invoke({action:'retain-cache',operationId:undefined,references:[]});gate.resolve();assert.equal((await pending).submitted,true);assert.equal(cacheSize(h),0);assert.equal(h.sends.length,1);
});

test('缓存命中后仍校验当前登录、原生契约并保留耐久ACK，诊断回调失败不能诱导重发',async()=>{
  const h=harness(),media=[ref()],chunks=reusableChunks();await h.prepare(media);await executeTaskMedia({input:h.input(media),chunks,invoke:h.invoke,beginSubmit:()=>true});
  await h.prepare(media);delete h.modules.WAWebMediaOpaqueData.createFromData;let begun=0;
  const denied=await executeTaskMedia({input:h.input(media),chunks,invoke:h.invoke,beginSubmit:()=>{begun++;return true;},onTiming(){throw Error('Public diagnostics unavailable');}});
  assert.equal(denied.code,'native-media-contract-unavailable');assert.equal(begun,0);assert.equal(h.sends.length,1);assert.equal(h.metrics.hashes,1);
  const safe=harness(),progress=[];await safe.prepare(media);const result=await executeTaskMedia({input:safe.input(media),chunks,invoke:safe.invoke,beginSubmit:()=>true,recordMediaProgress:receipt=>{progress.push(receipt.status);return true;},onTiming(){throw Error('Public diagnostics unavailable');}});
  assert.equal(result.submitted,true);assert.deepEqual(progress,['uncertain','submitted']);assert.equal(safe.sends.length,1);
});

test('缓存管理动作限已确认平台origin，非法identity和缺失operation不读取字节或发送',async()=>{
  const h=harness(),media=[ref()];await h.prepare(media);
  assert.equal((await h.invoke({action:'allocate',index:0,jobId:'public-job',identity:'bad'})).code,'invalid-media-identity');
  assert.equal((await h.invoke({action:'allocate',index:0,jobId:'public-job',identity:'a'.repeat(64),operationId:undefined})).code,'invalid-media-operation');
  assert.equal((await h.invoke({action:'retain-cache',references:[{jobId:'public-job',ownerId:'public-owner',mediaList:null}]})).code,'invalid-media-references');
  h.context.location.origin='https://public.invalid';assert.equal((await h.invoke({action:'clear-cache',operationId:undefined})).code,'platform-origin-unconfirmed');assert.equal(h.sends.length,0);
});

test('真实媒体库与bridge复用仅流读一次，stat变化使缓存失效并在原生准备前拒绝内容篡改',async t=>{
  const base=path.resolve('output/task-media-reuse-units');fs.mkdirSync(base,{recursive:true});const root=fs.mkdtempSync(path.join(base,'public-'));
  t.after(()=>{assert.ok(root.startsWith(base+path.sep));fs.rmSync(root,{recursive:true,force:true});});
  const source=path.join(root,'public.png');fs.writeFileSync(source,png);const store=new TaskMediaStore({directory:path.join(root,'owned')}),draft=store.beginDraft({accountId:'public-account'});await store.importFile(draft.draftId,source);
  const {TaskMediaBridge}=require('../src/task-media-bridge.cjs'),h=harness(),media=store.references(draft.draftId),input=h.input(media),job={id:input.jobId,accountId:input.accountId,platform:input.platform,ownerId:input.ownerId,status:'waitSending',mediaList:media,members:[{uid:input.uid,status:'sending',attemptId:input.attemptId}]};
  const bridge=new TaskMediaBridge({store,getAccount:id=>({id,platform:input.platform}),getJobs:()=>({jobs:[job]})}),stream=store.submissionChunks.bind(store);let reads=0;
  store.submissionChunks=async function*(...args){reads++;yield* stream(...args);};const options={input,chunks:request=>bridge.submissionChunks(request),invoke:h.invoke,beginSubmit:()=>true};
  for(let target=0;target<2;target++){await h.prepare(media);assert.equal((await executeTaskMedia(options)).submitted,true);}
  assert.equal(reads,1);assert.equal(h.metrics.hashes,1);assert.equal(h.requests.filter(value=>value.action==='append').length,1);assert.equal(h.sends.length,2);
  const file=store.assetPath(media[0].assetId),before=fs.statSync(file),corrupted=Buffer.from(png);corrupted[corrupted.length-1]^=1;fs.writeFileSync(file,corrupted);
  // Force the stat change that invalidates reuse; same-timestamp writes are
  // a distinct cache case covered below, not guaranteed to change identity.
  fs.utimesSync(file,before.atime,new Date(before.mtimeMs+1000));assert.notEqual(fs.statSync(file).mtimeMs,before.mtimeMs);await h.prepare(media);
  const denied=await executeTaskMedia(options);assert.equal(denied.code,'media-transfer-failed');assert.equal(denied.state,'not-submitted');assert.equal(denied.uncertain,undefined);assert.equal(reads,2);assert.equal(h.sends.length,2);assert.equal(h.metrics.hashes,1);assert.equal(cacheSize(h),0);assert.equal(store.submitLeases.size,0);
});

test('模拟磁盘改写但stat时间戳碰撞，缓存仍只提交先前SHA确认的不可变File',async t=>{
  const base=path.resolve('output/task-media-reuse-units');fs.mkdirSync(base,{recursive:true});const root=fs.mkdtempSync(path.join(base,'stat-collision-'));
  t.after(()=>{assert.ok(root.startsWith(base+path.sep));fs.rmSync(root,{recursive:true,force:true});});
  const source=path.join(root,'public.png');fs.writeFileSync(source,png);const store=new TaskMediaStore({directory:path.join(root,'owned')}),draft=store.beginDraft({accountId:'public-account'});await store.importFile(draft.draftId,source);
  const {TaskMediaBridge}=require('../src/task-media-bridge.cjs'),h=harness(),media=store.references(draft.draftId),input=h.input(media),job={id:input.jobId,accountId:input.accountId,platform:input.platform,ownerId:input.ownerId,status:'waitSending',mediaList:media,members:[{uid:input.uid,status:'sending',attemptId:input.attemptId}]};
  const bridge=new TaskMediaBridge({store,getAccount:id=>({id,platform:input.platform}),getJobs:()=>({jobs:[job]})}),stream=store.submissionChunks.bind(store);let reads=0;
  store.submissionChunks=async function*(...args){reads++;yield* stream(...args);};const options={input,chunks:request=>bridge.submissionChunks(request),invoke:h.invoke,beginSubmit:()=>true};
  await h.prepare(media);assert.equal((await executeTaskMedia(options)).submitted,true);
  const file=store.assetPath(media[0].assetId),before=fs.lstatSync(file,{bigint:true}),identity=store.submissionIdentity(media[0]),corrupted=Buffer.from(png);corrupted[corrupted.length-1]^=1;fs.writeFileSync(file,corrupted);
  assert.notEqual(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),media[0].sha256);
  // Replay the coalesced timestamps observed on Windows deterministically.
  // Keep real inode, size, ownership and all other file checks intact.
  const lstat=fs.lstatSync,mocked=t.mock.method(fs,'lstatSync',function(target,options){const stat=Reflect.apply(lstat,this,[target,options]);if(target===file&&options?.bigint){stat.mtimeNs=before.mtimeNs;stat.ctimeNs=before.ctimeNs;}return stat;});
  try{
    assert.equal(store.submissionIdentity(media[0]),identity);await h.prepare(media);assert.equal((await executeTaskMedia(options)).submitted,true);
    assert.equal(reads,1);assert.equal(h.metrics.hashes,1);assert.equal(h.sends.length,2);assert.equal(h.metrics.nativeFiles[1],h.metrics.nativeFiles[0]);
    const submitted=Buffer.from(await h.metrics.nativeFiles[1].arrayBuffer());assert.deepEqual(submitted,png);assert.equal(createHash('sha256').update(submitted).digest('hex'),media[0].sha256);
    assert.deepEqual(fs.readFileSync(file),corrupted);
  }finally{mocked.mock.restore();}
});

test('首图或首相册确认后暂停只保留未发送尾部，恢复按原index发送且附言只出现一次',async()=>{
 for(const platform of ['whatsapp','telegram-k'])for(const kind of ['broadcast','cron']){
  const h=harness(platform,kind),count=platform==='whatsapp'?3:12,first=platform==='whatsapp'?1:10,media=Array.from({length:count},()=>ref()),progress=[];
  let paused=false;await h.prepare(media);
  const stopped=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>!paused,recordMediaProgress(receipt){progress.push(receipt);if(receipt.status==='submitted'&&receipt.index===first-1)paused=true;return true;}});
  assert.equal(stopped.code,'cancelled-before-submit');assert.equal(stopped.uncertain,false);assert.equal(stopped.mediaSubmitted,first);assert.equal(h.sends.length,1);assert.ok(stopped.receipts.every(receipt=>receipt.status==='submitted'));
  assert.equal((await h.prepare(media)).prepared,true);const restoredRequests=h.requests.length;
  const result=await executeTaskMedia({input:{...h.input(media),mediaResults:stopped.receipts},chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,recordMediaProgress:receipt=>{progress.push(receipt);return true;}});
  assert.equal(result.submitted,true);assert.equal(result.mediaSubmitted,count);assert.deepEqual(result.receipts.map(receipt=>receipt.index),Array.from({length:count},(_,index)=>index));
  assert.deepEqual(h.requests.slice(restoredRequests).filter(request=>request.action==='allocate').map(request=>request.index),Array.from({length:count-first},(_,index)=>index+first));
  assert.equal(h.sends.length,platform==='whatsapp'?3:2);
  const captions=platform==='whatsapp'?h.sends.map(value=>value.options.caption):h.sends.flatMap(value=>value.args[1].multi_media?.map(item=>item.message)||[value.args[1].message]);
  assert.equal(captions.filter(value=>value==='Public final caption').length,1);assert.equal(captions[platform==='whatsapp'&&kind==='cron'?count-1:0],'Public final caption');
 }
});

test('TG续发允许稀疏已确认索引并保留批次上限，未明项不能恢复后重交',async()=>{
 const h=harness('telegram-k'),media=Array.from({length:13},()=>ref()),known=[0,2,12].map(index=>({index,assetId:media[index].assetId,status:'submitted',messageId:'public-prior-'+index}));await h.prepare(media);
 const result=await executeTaskMedia({input:{...h.input(media),mediaResults:known},chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true});
 assert.equal(result.submitted,true);assert.equal(result.mediaSubmitted,13);assert.equal(h.sends.length,1);assert.equal(h.sends[0].args[1].multi_media.length,10);assert.ok(h.sends[0].args[1].multi_media.every(item=>item.message===''));
 assert.deepEqual(h.requests.filter(request=>request.action==='allocate').map(value=>value.index),[1,3,4,5,6,7,8,9,10,11]);
 const unknown=harness(),other=[ref(),ref()];await unknown.prepare(other);
 const refused=await executeTaskMedia({input:{...unknown.input(other),mediaResults:[{index:0,assetId:other[0].assetId,status:'uncertain'}]},chunks:unknown.chunks,invoke:unknown.invoke,beginSubmit:()=>true});
 assert.equal(refused.uncertain,true);assert.equal(unknown.sends.length,0);assert.equal(unknown.requests.some(value=>value.action==='allocate'),false);
});

test('暂停与原生明确拒绝均回收未交付intent，真正写盘失败仍单独报错',async()=>{
 for(const mode of ['pause-return','pause-throw','native-denied','disk']){
  const h=harness('telegram-k'),media=[ref(),ref()],progress=[];await h.prepare(media);
  const result=await executeTaskMedia({input:h.input(media),chunks:h.chunks,invoke:value=>mode==='native-denied'&&value.action==='commit-album'?{ready:false,submitted:false,state:'not-submitted',code:'chinese-prohibited'}:h.invoke(value),beginSubmit:()=>true,recordMediaProgress(receipt){
   progress.push(receipt);if(receipt.index===1&&receipt.status==='uncertain'){if(mode==='pause-return')return{code:'cancelled-before-submit'};if(mode==='pause-throw')throw Object.assign(Error('Paused'),{code:'cancelled-before-submit'});if(mode==='disk')throw Error('Public disk failure');}return true;
  }});
  assert.equal(h.sends.length,0);assert.equal(result.submitted,false);
  if(mode==='disk'){assert.equal(result.code,'media-progress-storage-unavailable');assert.ok(result.receipts.some(value=>value.status==='uncertain'));}
  else{assert.equal(result.code,mode==='native-denied'?'chinese-prohibited':'cancelled-before-submit');assert.equal(result.state,'not-submitted');assert.ok(result.receipts.every(value=>value.status==='not-submitted'));assert.equal(progress.at(-1).status,'not-submitted');}
 }
});

test('媒体阶段只在每项真实阶段入口通知一次，重复分块不无限续期',async()=>{
 const h=harness(),media=[ref()],phases=[];await h.prepare(media);
 const chunks=async function*(){yield{kind:'start',index:0};for(const chunk of [png.subarray(0,10),png.subarray(10,20),png.subarray(20)])yield{kind:'chunk',index:0,chunk};yield{kind:'finish',index:0};};
 const result=await executeTaskMedia({input:h.input(media),chunks,invoke:h.invoke,beginSubmit:()=>true,onPhase:value=>phases.push(value)});
 assert.equal(result.submitted,true);assert.deepEqual(phases.map(value=>value.phase),['read-verify','media-transfer','native-prepare','durable-intent','native-submit','durable-ack']);assert.ok(phases.every(value=>value.index===0));
});

test('真实MessageJobs首图或首相册ACK后暂停，恢复同attempt只送剩余项且没有存储假错',async()=>{
 const {MessageJobs}=require('../src/message-jobs.cjs');
 for(const platform of ['whatsapp','telegram-k']){
  const h=harness(platform,'broadcast'),count=platform==='whatsapp'?3:12,first=platform==='whatsapp'?1:10,media=Array.from({length:count},()=>ref()),writes=[],requests=[],results=[];
  let saved={version:1,jobs:[]},paused=false,execution;
  const manager=new MessageJobs({storage:{load:()=>structuredClone(saved),save:value=>{saved=structuredClone(value);writes.push(saved);}},supportsMedia:true,getBinding:accountId=>({accountId,platform,ownerId:h.ownerId,ready:true}),execute:request=>{
   requests.push(request);assert.equal(request.markPreparing(),true);
   execution=(async()=>{
    assert.equal((await h.prepare(request.mediaList,request.uid,request.kind,request.attemptId)).prepared,true);
    const result=await executeTaskMedia({input:request,chunks:h.chunks,invoke:h.invoke,beginSubmit:request.beginSubmit,onPhase:request.markMediaPhase,recordMediaProgress:async receipt=>{
     const written=await request.recordMediaProgress(receipt);
     if(written===true&&!paused&&receipt.status==='submitted'&&receipt.index===first-1){paused=true;await manager.pause(request.jobId);}
     return written;
    }});results.push(result);return result;
   })();return execution;
  },setTimer:()=>({unref(){}}),clearTimer(){}});
  try{
   const job=manager.create({accountId:'public-account',platform,ownerId:h.ownerId,targets:[platform==='whatsapp'?'456@c.us':'menu_456'],messageList:['Public final caption'],mediaList:media,stepMin:0,stepMax:0});
   manager.resume(job.id);await manager.tick();await execution;await new Promise(resolve=>setImmediate(resolve));
   assert.equal(results[0].code,'cancelled-before-submit');assert.equal(results[0].uncertain,false);assert.equal(results[0].mediaSubmitted,first);assert.equal(h.sends.length,1);
   assert.equal(manager.snapshot().runtime.halted,false);assert.equal(manager.find(job.id).status,'paused');
   assert.ok(writes.some(value=>value.jobs[0]?.members[0].mediaResults?.filter(receipt=>receipt.status==='submitted').length===first));
   await manager.resume(job.id);await manager.tick();await execution;await new Promise(resolve=>setImmediate(resolve));
   assert.equal(results[1].submitted,true);assert.equal(requests[1].attemptId,requests[0].attemptId);assert.equal(requests[1].mediaResults.filter(receipt=>receipt.status==='submitted').length,first);
   assert.equal(h.sends.length,platform==='whatsapp'?3:2);assert.equal(manager.snapshot().runtime.halted,false);
   const complete=writes.find(value=>value.jobs[0]?.members[0].status==='complete');assert.equal(complete.jobs[0].members[0].mediaResults.length,count);
   const captions=platform==='whatsapp'?h.sends.map(value=>value.options.caption):h.sends.flatMap(value=>value.args[1].multi_media?.map(item=>item.message)||[value.args[1].message]);
   assert.equal(captions.filter(value=>value==='Public final caption').length,1);
  }finally{await manager.close();}
 }
});

test('原生交付中暂停后仍接纳迟到首批ACK，未开始尾部明确未提交而不伪造未知',async()=>{
 for(const platform of ['whatsapp','telegram-k']){
  const h=harness(platform,'broadcast'),count=platform==='whatsapp'?2:11,first=platform==='whatsapp'?1:10,media=Array.from({length:count},()=>ref()),gate=deferred(),entered=deferred(),controller=new AbortController(),progress=[];
  await h.prepare(media);h.setHook(async stage=>{if(stage===(platform==='whatsapp'?'send':'invokeApi')){entered.resolve();await gate.promise;}});
  const pending=executeTaskMedia({input:{...h.input(media),signal:controller.signal},chunks:h.chunks,invoke:h.invoke,beginSubmit:()=>true,recordMediaProgress:receipt=>{progress.push(receipt);return true;}});
  await entered.promise;controller.abort();await h.cancel();gate.resolve();const result=await pending;
  assert.equal(result.code,'cancelled-before-submit');assert.equal(result.uncertain,false);assert.equal(result.mediaSubmitted,first);assert.equal(h.sends.length,1);
  assert.ok(result.receipts.every(receipt=>receipt.status==='submitted'));assert.equal(progress.filter(receipt=>receipt.status==='submitted').length,first);
 }
});
