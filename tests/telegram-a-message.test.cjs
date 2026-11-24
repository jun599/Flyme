'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {telegramAFixture}=require('./helpers/telegram-a-fixture.cjs');
const ownerId='70000001',uid='menu_-1009007199254740993',other='menu_-1009007199254740995';
const prepare=(f,patch={})=>f.invoke({action:'prepare',ownerId,operationId:'public-operation-1',uid,text:'Public text',mediaList:[],kind:'broadcast',...patch});
const commit=f=>f.invoke({action:'commit',ownerId,operationId:'public-operation-1'});
const drain=f=>f.invoke({action:'drain',ownerId,operationId:'public-operation-1'});
const turn=()=>new Promise(resolve=>setImmediate(resolve));

test('A binding is tied to native self, auth and platform; no selected-chat dependency',async()=>{
  const f=telegramAFixture();const bound=await f.invoke({action:'binding'});assert.equal(bound.ready,true);assert.equal(bound.ownerId,ownerId);
  f.control.selectChat(other.slice(5));f.control.incoming(other.slice(5));assert.equal((await f.invoke({action:'binding'})).sessionId,bound.sessionId);
  f.global.auth.isLoggingOut=true;assert.equal((await f.invoke({action:'binding'})).ready,false);f.global.auth.isLoggingOut=false;
  f.global.users.byId[ownerId].isSelf=false;assert.equal((await f.invoke({action:'binding'})).ready,false);
  f.location.pathname='/k/';assert.equal((await f.invoke({action:'binding'})).code,'platform-origin-unconfirmed');
});

test('A menu awaits both complete native dialog lists and preserves long group IDs',async()=>{
  const f=telegramAFixture(),result=await f.invoke({action:'targets'});
  assert.equal(result.targetState,'ready');assert.deepEqual(Array.from(result.targets,x=>x.uid),[uid,other]);assert.ok(result.targets.every(x=>x.kind==='group'&&x.selectable));
  assert.deepEqual(f.control.snapshot().calls.map(x=>x.listType),['active','archived']);
  f.global.chats.isFullyLoaded.archived=false;f.api.getActions=()=>({loadAllChats:async()=>{}});
  assert.equal((await f.invoke({action:'targets'})).code,'chat-collection-incomplete');
});

test('A complete menu includes named disabled groups, excludes channels, refuses missing native records',async()=>{
  const f=telegramAFixture();await f.invoke({action:'targets'});
  f.global.chats.byId[uid.slice(5)].defaultBannedRights={sendMessages:true};f.global.chats.byId[other.slice(5)].isForum=true;
  let result=await f.invoke({action:'targets'});assert.equal(result.targets.length,2);assert.deepEqual(Array.from(result.targets,x=>[x.selectable,x.reasonCode]),[[false,'target-send-forbidden'],[false,'target-type-unavailable']]);
  f.global.chats.byId[other.slice(5)].type='chatTypeChannel';result=await f.invoke({action:'targets'});assert.equal(result.targets.length,1);
  f.global.chats.listIds.archived.push('-999');assert.equal((await f.invoke({action:'targets'})).code,'chat-collection-incomplete');
});

test('A native local acceptance precedes real Promise drain and never follows selected chat',async()=>{
  const f=telegramAFixture(),gate=f.control.hold(uid.slice(5)),prepared=await prepare(f);assert.equal(prepared.targetUid,uid);
  f.control.selectChat(other.slice(5));f.control.incoming(uid.slice(5));
  const result=await commit(f);assert.equal(result.submitted,true);assert.equal(result.acceptance,'native-local');assert.equal(result.targetUid,uid);assert.ok(Number(result.messageId)%1!==0);
  assert.equal(f.control.snapshot().settled.length,0);assert.equal(f.control.snapshot().sent[0].chatId,uid.slice(5));
  let done=false;const pending=drain(f).then(value=>{done=true;return value;});await turn();assert.equal(done,false);f.control.release(gate);assert.equal((await pending).drained,true);
  assert.equal(f.window[Symbol.for('flyme.telegram.a.jobs.v1')].operations.size,0);
});

test('A different groups have independent operations and same operation cannot be committed twice',async()=>{
  const f=telegramAFixture(),gate=f.control.hold(uid.slice(5));await prepare(f);await prepare(f,{operationId:'public-operation-2',uid:other});
  assert.equal((await commit(f)).submitted,true);assert.equal((await f.invoke({action:'commit',ownerId,operationId:'public-operation-2'})).submitted,true);
  assert.equal(f.control.snapshot().sent.length,2);assert.equal((await commit(f)).uncertain,true);f.control.release(gate);await drain(f);
});

test('A owner ABA events and account slot invalidate preparation while ordinary native object replacement does not',async()=>{
  const f=telegramAFixture();await prepare(f);const original=f.global.chats.byId[uid.slice(5)];f.global.chats.byId[uid.slice(5)]={...original,title:'Renamed normally'};assert.equal((await commit(f)).submitted,true);await drain(f);
  await prepare(f);f.control.identity('70000002');f.control.identity(ownerId);assert.equal((await commit(f)).code,'login-session-changed');
  const g=telegramAFixture();await prepare(g);g.location.href+='?account=2';assert.equal((await commit(g)).code,'login-session-changed');
});

test('A hash, permission, type and preparation age are rechecked before native local creation',async()=>{
  for(const change of [chat=>chat.accessHash='different',chat=>chat.defaultBannedRights={sendMessages:true},chat=>chat.isForum=true]){
    const f=telegramAFixture();await prepare(f);change(f.global.chats.byId[uid.slice(5)]);assert.equal((await commit(f)).submitted,false);assert.equal(f.control.snapshot().locals.length,0);
  }
  const f=telegramAFixture();await prepare(f);f.window[Symbol.for('flyme.telegram.a.jobs.v1')].operations.get('public-operation-1').preparedAt-=16000;assert.equal((await commit(f)).submitted,false);
});

test('A cancel or identity change during local construction cannot start native send',async()=>{
  for(const cancel of [true,false]){
    const f=telegramAFixture(),gate=f.control.holdLocal(uid.slice(5));await prepare(f);const pending=commit(f);await turn();
    if(cancel)await f.invoke({action:'cancel',operationId:'public-operation-1'});else f.control.identity('70000002');
    f.control.release(gate);assert.equal((await pending).uncertain,true);assert.equal(f.control.snapshot().sent.length,0);await drain(f);
  }
});

test('A local object alone is not acceptance: exact record must exist in the native message store',async()=>{
  const f=telegramAFixture({waitLimit:20}),native=f.api.callApi;f.api.callApi=async(name,...args)=>{const result=await native(name,...args);if(name==='sendMessageLocal')delete f.global.messages.byChatId[result.chatId].byId[result.id];return result;};
  await prepare(f);assert.equal((await commit(f)).uncertain,true);await drain(f);
});

test('A exact API success association reads local/server IDs without scanning chat history',async()=>{
  const f=telegramAFixture(),native=f.api.callApi;
  f.api.callApi=(name,...args)=>{if(name==='sendMessage'){
    const local=args[0].localMessage,records=f.global.messages.byChatId[local.chatId].byId,message={...local,id:888,previousLocalId:local.id};delete records[local.id];records[888]=message;
    Object.defineProperty(records,'unrelated',{enumerable:true,get(){throw Error('history must not be scanned');}});f.update({'@type':'updateMessageSendSucceeded',chatId:local.chatId,localId:local.id,message});return Promise.resolve();
  }return native(name,...args);};
  await prepare(f);assert.equal((await commit(f)).submitted,true);await drain(f);
});

test('A swallowed native RPC failure remains known local acceptance with a drain diagnostic',async()=>{
  const f=telegramAFixture(),native=f.api.callApi;
  f.api.callApi=(name,...args)=>{if(name==='sendMessage'){
    const message=args[0].localMessage;message.sendingState='messageSendingStateFailed';f.update({'@type':'updateMessageSendFailed',chatId:message.chatId,localId:message.id,error:'PUBLIC_FAILURE'});return Promise.resolve();
  }return native(name,...args);};
  await prepare(f);assert.equal((await commit(f)).submitted,true);const result=await drain(f);assert.equal(result.code,'native-submit-failed-after-acceptance');assert.equal(result.failedCount,1);assert.equal(f.control.snapshot().locals.length,1);
});

test('A rejected native Promise is drained without revoking the known local receipt',async()=>{
  const f=telegramAFixture(),native=f.api.callApi;f.api.callApi=(name,...args)=>name==='sendMessage'?Promise.reject(Error('public failure')):native(name,...args);
  await prepare(f);assert.equal((await commit(f)).submitted,true);assert.equal((await drain(f)).failedCount,1);
});

test('A only supports ordinary writable groups/private chats; no topic/channel or paid target fallback',async()=>{
  for(const patch of [{isForum:true},{isMonoforum:true},{type:'chatTypeChannel',isOwner:true},{paidMessagesStars:1},{isNotJoined:true},{currentUserBannedRights:{sendMessages:true}}]){
    const f=telegramAFixture();Object.assign(f.global.chats.byId[uid.slice(5)],patch);assert.equal((await prepare(f)).prepared,undefined);assert.equal(f.control.snapshot().calls.length,0);
  }
});

test('A enforces official text/caption limits before local creation without truncation',async()=>{
  const f=telegramAFixture();assert.equal((await prepare(f,{text:'x'.repeat(4097)})).code,'native-text-too-long');
  f.global.users.byId[ownerId].isPremium=true;assert.equal((await prepare(f,{text:'x'.repeat(4097)})).prepared,true);await f.invoke({action:'cancel',operationId:'public-operation-1'});
  f.global.appConfig={limits:{captionLength:[8,10]}};assert.equal((await prepare(f,{text:'x'.repeat(11),mediaList:[{type:'image/png'}]})).code,'native-caption-too-long');assert.equal(f.control.snapshot().locals.length,0);
});

test('A original GIF document path checks document permission, not GIF animation permission',async()=>{
  const f=telegramAFixture();f.global.chats.byId[uid.slice(5)].defaultBannedRights={sendDocs:true};assert.equal((await prepare(f,{mediaList:[{type:'image/gif'}]})).code,'target-send-forbidden');
});

test('A separates twenty send preparations from read-only resolution capacity',async()=>{
  const f=telegramAFixture();for(let i=0;i<20;i++)assert.equal((await prepare(f,{operationId:'public-operation-'+i})).prepared,true);
  assert.equal((await prepare(f,{operationId:'public-operation-full'})).code,'native-operation-capacity');
  const resolved=await f.invoke({action:'resolve-targets',ownerId,operationId:'public-resolve-op',targets:[uid,other]});assert.equal(resolved.resolved,true);assert.equal(resolved.targets.length,2);
});

test('A phone resolution uses official native methods and rejects changed canonical identity',async()=>{
  const f=telegramAFixture(),calls=[];f.api.callApi=async(name,value)=>{
    calls.push([name,value]);const chat={id:'90071992547409931',type:'chatTypePrivate',title:'Public phone peer',accessHash:'123'};
    if(name==='getChatByPhoneNumber')return{chat,user:{id:chat.id,accessHash:'123'}};
    assert.equal(name,'fetchChat');f.global.chats.byId[chat.id]=chat;return{chatId:chat.id};
  };
  const result=await f.invoke({action:'resolve-targets',ownerId,operationId:'public-phone-resolve',targets:['+1 555 0100']});assert.equal(result.targets[0],'menu_90071992547409931');assert.equal(result.references[result.targets[0]],'15550100');assert.deepEqual(calls.map(x=>x[0]),['getChatByPhoneNumber','fetchChat']);
  const changed=await prepare(f,{uid:'menu_90071992547409932',referencePhone:'15550100'});assert.equal(changed.code,'target-reference-changed');
});

test('A module replacement invalidates old prepare but retains in-flight drain handles',async()=>{
  const f=telegramAFixture(),gate=f.control.hold(uid.slice(5));await prepare(f);assert.equal((await commit(f)).submitted,true);
  f.replaceApi({...f.api});await f.invoke({action:'binding'});let done=false;const pending=drain(f).then(value=>{done=true;return value;});await turn();assert.equal(done,false);f.control.release(gate);assert.equal((await pending).drained,true);
});

test('A only protects the actual target draft, including reply-only and late drafts',async()=>{
  const draft=(f,target,value)=>{f.global.messages.byChatId[target.slice(5)].threadsById={[-1]:{localState:{draft:value}}};};
  for(const value of [{text:{text:'Public unfinished'}},{replyInfo:{type:'message',replyToMsgId:1}},{richMessage:{blocks:[]}}]){
    const f=telegramAFixture();draft(f,uid,value);assert.equal((await prepare(f)).code,'target-draft-present');assert.equal(f.control.snapshot().locals.length,0);
  }
  const f=telegramAFixture();draft(f,other,{text:{text:'Other target draft'}});assert.equal((await prepare(f)).prepared,true);
  draft(f,uid,{text:{text:'New target draft'}});assert.equal((await commit(f)).code,'target-draft-present');assert.equal(f.control.snapshot().locals.length,0);
  const g=telegramAFixture(),gate=g.control.holdLocal(uid.slice(5));await prepare(g);const pending=commit(g);await turn();draft(g,uid,{replyInfo:{type:'message',replyToMsgId:1}});g.control.release(gate);const result=await pending;assert.equal(result.uncertain,true);assert.equal(result.code,'target-draft-present');assert.equal(g.control.snapshot().sent.length,0);await drain(g);
});

test('A media preview URLs survive real native drain and module replacement until the native record drops them',async()=>{
  const f=telegramAFixture(),revoked=[];f.context.URL=class extends URL{static revokeObjectURL(value){revoked.push(value);super.revokeObjectURL(value);}};
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6L4sAAAAASUVORK5CYII=','base64');
  const ref={assetId:'public-png',name:'public.png',type:'image/png',size:bytes.length,sha256:'a'.repeat(64)};
  await prepare(f,{text:'',mediaList:[ref]});const oldState=f.window[Symbol.for('flyme.telegram.a.jobs.v1')],operation=oldState.operations.get('public-operation-1');
  const prepared=operation.prepareMedia({file:new File([bytes],ref.name,{type:ref.type}),ref:operation.mediaList[0],index:0,metadata:{width:1,height:1}}),gate=f.control.hold(uid.slice(5));
  const receipt=await operation.commitMedia({prepared,index:0,caption:''});assert.equal(receipt.submitted,true);assert.equal(receipt.receipts[0].assetId,ref.assetId);
  f.replaceApi({...f.api});await f.invoke({action:'binding'});const next=f.window[Symbol.for('flyme.telegram.a.jobs.v1')];assert.equal(next.media,oldState.media);assert.equal(revoked.length,0);
  f.control.release(gate);await drain(f);assert.equal(revoked.length,0);delete f.global.messages.byChatId[uid.slice(5)].byId[receipt.messageId];f.update({'@type':'updateMessage',chatId:uid.slice(5)});await turn();assert.deepEqual(revoked,[prepared.blobUrl]);assert.equal(next.media.size,0);
});

test('A unsent prepared attachment releases its URL and original-file formats use native document mode',async()=>{
  const f=telegramAFixture(),revoked=[];f.context.URL=class extends URL{static revokeObjectURL(value){revoked.push(value);super.revokeObjectURL(value);}};
  const refs=['image/gif','image/webp','video/webm'].map((type,index)=>({assetId:'public-'+index,name:'public-'+index,type,size:1,sha256:'a'.repeat(64)}));await prepare(f,{text:'Caption',mediaList:refs});
  const operation=f.window[Symbol.for('flyme.telegram.a.jobs.v1')].operations.get('public-operation-1'),urls=[];
  for(let index=0;index<refs.length;index++){const item=operation.prepareMedia({file:new File(['x'],refs[index].name,{type:refs[index].type}),ref:operation.mediaList[index],index,metadata:{width:1,height:1}});assert.equal(item.shouldSendAsFile,true);assert.equal(item.filename,refs[index].name);urls.push(item.blobUrl);}
  await f.invoke({action:'cancel',operationId:'public-operation-1'});assert.deepEqual(revoked,urls);assert.equal(f.control.snapshot().locals.length,0);
});
