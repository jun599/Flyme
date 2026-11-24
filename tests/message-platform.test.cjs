'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {normalizeMessageTargets,runMessagePlatform}=require('../src/message-platform.cjs');
function fixture({reject=false}={}){
  let owner='123@c.us',resolver;const sent=[],loaded=[],events=new Map();
  const chats=[{id:{_serialized:'456@c.us',user:'456',server:'c.us'},canSend:true,isSuspendedOrTerminated:()=>false,formattedTitle:'Public contact'},{id:{_serialized:'789@g.us',user:'789',server:'g.us'},canSend:true,isSuspendedOrTerminated:()=>false,formattedTitle:'Public group',groupMetadata:{}}];
  const collection={_models:chats},socket={state:'CONNECTED',hasSynced:true,on(name,fn){const list=events.get(name)||[];list.push(fn);events.set(name,list);},off(name,fn){events.set(name,(events.get(name)||[]).filter(value=>value!==fn));}},action={result:{messageSendResult:'OK'},async sendTextMsgToChat(chat,text,options){sent.push({chat,text,options});if(reject)throw Error('public unknown outcome');return this.result;}},resultModule={SendMsgResult:{OK:'OK'}};
  const factory={createWid(value){const [user,server]=value.split('@');return{_serialized:value,user,server};}},find={async findOrCreateLatestChat(wid,origin){if(!resolver)throw Error('No public resolver configured');return resolver(wid,origin);}};
  const scope={location:{origin:'https://web.whatsapp.com'},Storage:{prototype:{getItem(){return owner;}}},localStorage:{},window:{require(name){loaded.push(name);if(name==='WAWebChatCollection')return{ChatCollection:collection};if(name==='WAWebSendTextMsgChatAction')return action;if(name==='WAWebSendMsgResultAction')return resultModule;if(name==='WAWebSocketModel')return{Socket:socket};if(name==='WAWebWidFactory')return factory;if(name==='WAWebFindChatAction')return find;throw Error('unknown module');}}};
  const invoke=input=>{scope.input={platform:'whatsapp',operationId:'public-operation-123',...input};return vm.runInNewContext('('+runMessagePlatform.toString()+')(input)',scope).then(value=>JSON.parse(JSON.stringify(value)));};
  const run=async input=>{if(input.action!=='submit')return invoke(input);const prepared=await invoke({...input,action:'prepare'});return prepared.prepared?invoke({action:'commit',ownerId:input.ownerId}):prepared;};
  return{run,invoke,sent,chats,loaded,collection,socket,action,resultModule,scope,emit:name=>{for(const fn of events.get(name)||[])fn();},setOwner:value=>owner=value,setResolver:value=>resolver=value};
}
test('固定枚举和绑定只读；单目标只调用已确认原生文本函数，不发回退或任意脚本',async()=>{
  const h=fixture(),targets=await h.run({action:'targets'});assert.equal(targets.ownerId,'123@c.us');assert.deepEqual(targets.targets.map(v=>v.uid),['456@c.us','789@g.us']);assert.equal(h.sent.length,0);
  const result=await h.run({action:'submit',ownerId:'123@c.us',uid:'menu_456@c.us',text:'Public text',mediaList:[]});assert.equal(result.submitted,true);assert.equal(result.state,'submitted');assert.equal(h.sent.length,1);assert.deepEqual(JSON.parse(JSON.stringify(h.sent[0].options)),{quotedMsg:null,mentionedJidList:[],groupMentions:[],quotedMsgAdminGroupJid:null,botMsgBodyType:null});
});

test('WA准备返回实际canonical目标及会话，15秒到期后只接受重新准备',async()=>{
  const h=fixture();let clock=100000;h.scope.Date={now:()=>clock};
  const prepared=await h.invoke({action:'prepare',ownerId:'123@c.us',uid:'menu_789@g.us',text:'Public canonical group',mediaList:[]});
  assert.equal(prepared.targetUid,'789@g.us');assert.equal(prepared.sessionId,'1:0');assert.equal(prepared.ownerId,'123@c.us');assert.equal(prepared.operationId,'public-operation-123');assert.equal(h.sent.length,0);
  clock+=15001;assert.equal((await h.invoke({action:'commit',ownerId:'123@c.us'})).submitted,false);assert.equal(h.sent.length,0);
  assert.equal((await h.invoke({action:'prepare',ownerId:'123@c.us',uid:prepared.targetUid,text:'Public fresh turn',mediaList:[]})).prepared,true);
  assert.equal((await h.invoke({action:'commit',ownerId:'123@c.us'})).submitted,true);assert.equal(h.sent.length,1);
});

test('WA只读解析不占20个发送槽，发送满载仍可解析且重复ID和容量错误有别',async()=>{
  const h=fixture();let release,entered;const gate=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve);
  h.setResolver(async()=>{entered();await gate;return{chat:h.chats[0]};});
  const resolving=h.invoke({action:'resolve-targets',operationId:'public-resolve-pending',ownerId:'123@c.us',targets:['1234']});await started;
  for(let index=0;index<20;index++)assert.equal((await h.invoke({action:'prepare',operationId:'public-prepared-'+index,ownerId:'123@c.us',uid:'789@g.us',text:'Public capacity check',mediaList:[]})).prepared,true);
  assert.equal((await h.invoke({action:'prepare',operationId:'public-prepared-extra',ownerId:'123@c.us',uid:'789@g.us',text:'Public capacity overflow',mediaList:[]})).code,'native-operation-capacity');
  assert.equal((await h.invoke({action:'resolve-targets',operationId:'public-resolve-pending',ownerId:'123@c.us',targets:['789@g.us']})).code,'invalid-operation');
  const listed=await h.invoke({action:'resolve-targets',operationId:'public-resolve-at-full',ownerId:'123@c.us',targets:['789@g.us']});assert.equal(listed.resolved,true);assert.deepEqual(listed.targets,['789@g.us']);
  release();assert.equal((await resolving).resolved,true);assert.equal(h.scope.window[Symbol.for('free.rebuild.message.whatsapp.v2')].operations.size,20);assert.equal(h.sent.length,0);
});

test('WA群按确认的g.us身份分类，群资料延迟及联系人附带资料不改变类型',async()=>{
  const h=fixture();delete h.chats[1].groupMetadata;h.chats[0].groupMetadata={};
  const result=await h.run({action:'targets'});
  assert.equal(result.targetState,'ready');assert.equal(result.sessionId,'1:0');
  assert.deepEqual(result.targets.map(({uid,kind,selectable})=>({uid,kind,selectable})),[{uid:'456@c.us',kind:'contact',selectable:true},{uid:'789@g.us',kind:'group',selectable:true}]);
  assert.equal(h.sent.length,0);
});

test('WA群名空白仍显示固定ID和待加载提示，原生名称就绪后重读恢复',async()=>{
  const h=fixture(),group=h.chats[1];group.formattedTitle='  ';
  const first=await h.run({action:'targets'}),row=first.targets.find(value=>value.kind==='group');
  assert.equal(first.targetState,'loading');assert.equal(first.code,'target-details-pending');assert.equal(row.name,'群名未加载 · 789@g.us');assert.equal(row.uid,'789@g.us');
  group.__x_formattedTitle='Public loaded group';
  const next=await h.run({action:'targets'});assert.equal(next.targetState,'ready');assert.equal(next.targets.find(value=>value.kind==='group').name,'Public loaded group');assert.equal(h.sent.length,0);
});

test('WA权限资料延迟不隐藏群，不可发送和未就绪分别返回原因且不能提交',async()=>{
  for(const state of ['permission-pending','status-pending','forbidden','terminated']){
    const h=fixture(),group=h.chats[1];
    if(state==='permission-pending')delete group.canSend;if(state==='status-pending')delete group.isSuspendedOrTerminated;
    if(state==='forbidden')group.canSend=false;if(state==='terminated')group.isSuspendedOrTerminated=()=>true;
    const result=await h.run({action:'targets'}),row=result.targets.find(value=>value.uid==='789@g.us'),pending=state.endsWith('pending');
    assert.equal(row.kind,'group');assert.equal(row.selectable,false);assert.equal(row.reasonCode,pending?'target-permission-unconfirmed':'target-send-forbidden');assert.equal(result.targetState,pending?'loading':'ready');
    assert.equal((await h.run({action:'submit',ownerId:'123@c.us',uid:row.uid,text:'Public blocked group',mediaList:[]})).submitted,false);assert.equal(h.sent.length,0);
    group.canSend=true;group.isSuspendedOrTerminated=()=>false;
    const recovered=await h.run({action:'targets'});assert.equal(recovered.targetState,'ready');assert.equal(recovered.targets.find(value=>value.uid===row.uid).selectable,true);
  }
});

test('WA同步中不能把空集合当作加载成功；完成后重读得到晚到群',async()=>{
  const h=fixture(),group=h.chats.pop();h.chats.length=0;h.socket.hasSynced=false;
  const first=await h.run({action:'targets'});assert.equal(first.ready,false);assert.equal(first.targetState,'loading');assert.equal(first.code,'session-not-synchronized');assert.deepEqual(first.targets,[]);
  h.chats.push(group);const during=await h.run({action:'targets'});assert.equal(during.targets[0].selectable,false);assert.equal(during.targets[0].reasonCode,'session-not-synchronized');
  h.socket.hasSynced=true;h.emit('change:hasSynced');
  const after=await h.run({action:'targets'});assert.equal(after.ready,true);assert.equal(after.targetState,'ready');assert.equal(after.targets[0].uid,'789@g.us');assert.equal(after.targets[0].selectable,true);assert.equal(h.sent.length,0);
});

test('WA单条模型读取异常明确报告部分失败，保留其他对象和出错群身份',async()=>{
  const h=fixture();Object.defineProperty(h.chats[1],'canSend',{get(){throw Error('Public native getter failed');}});
  const result=await h.run({action:'targets'});
  assert.equal(result.targetState,'error');assert.equal(result.code,'target-read-failed');assert.equal(result.failedCount,1);
  assert.equal(result.targets[0].uid,'456@c.us');assert.equal(result.targets[0].selectable,true);
  assert.equal(result.targets[1].uid,'789@g.us');assert.equal(result.targets[1].kind,'group');assert.equal(result.targets[1].selectable,false);assert.equal(result.targets[1].reasonCode,'target-read-failed');assert.equal(h.sent.length,0);
});

test('WA无关群权限getter异常不妨碍健康群保存与发送，选中坏群仍明确失败',async()=>{
  const h=fixture(),bad=h.chats[1],healthy={...bad,id:{_serialized:'790@g.us',user:'790',server:'g.us'}};h.chats.push(healthy);
  let badReads=0;Object.defineProperty(bad,'canSend',{get(){badReads++;throw Error('Public broken group permission');}});
  const listed=await h.run({action:'targets'});assert.equal(listed.failedCount,1);assert.equal(listed.targets.find(value=>value.uid==='790@g.us').selectable,true);badReads=0;
  const saved=await h.invoke({action:'resolve-targets',ownerId:'123@c.us',targets:['790@g.us']});assert.equal(saved.resolved,true);assert.deepEqual(saved.targets,['790@g.us']);assert.equal(badReads,0);
  const sent=await h.run({action:'submit',ownerId:'123@c.us',uid:'790@g.us',text:'Public healthy selected group',mediaList:[]});assert.equal(sent.submitted,true);assert.equal(h.sent.length,1);assert.equal(h.sent[0].chat,healthy);assert.equal(badReads,0);
  const denied=await h.invoke({action:'prepare',operationId:'public-broken-target',ownerId:'123@c.us',uid:'789@g.us',text:'Public broken target',mediaList:[]});assert.equal(denied.prepared,undefined);assert.equal(denied.code,'native-contract-unavailable');assert.equal(badReads,1);assert.equal(h.sent.length,1);
  const rejected=await h.invoke({action:'resolve-targets',operationId:'public-broken-save',ownerId:'123@c.us',targets:['789@g.us']});assert.equal(rejected.resolved,false);assert.equal(rejected.code,'native-contract-unavailable');assert.equal(h.sent.length,1);
});

test('WA重复ID保持首个可发送原生Chat语义，身份读取异常不能被猜成无关对象',async()=>{
  const h=fixture(),original=h.chats[1],forbidden={...original,canSend:false};h.chats.unshift(forbidden);
  const result=await h.run({action:'submit',ownerId:'123@c.us',uid:'789@g.us',text:'Public first eligible native group',mediaList:[]});assert.equal(result.submitted,true);assert.equal(h.sent[0].chat,original);
  const unknown=fixture();Object.defineProperty(unknown.chats[0],'id',{get(){throw Error('Public unreadable native identity');}});
  const rejected=await unknown.invoke({action:'prepare',ownerId:'123@c.us',uid:'789@g.us',text:'Public unknown native identity',mediaList:[]});assert.equal(rejected.code,'native-contract-unavailable');assert.equal(unknown.sent.length,0);
});

test('WA群列表全局读取失败明确标错而非空成功；错误owner不返回对象',async()=>{
  const broken=fixture();broken.collection._models=null;const result=await broken.run({action:'targets'});
  assert.equal(result.targetState,'error');assert.equal(result.ready,false);assert.equal(result.code,'chat-collection-unavailable');assert.deepEqual(result.targets,[]);
  const changed=fixture(),rejected=await changed.run({action:'targets',ownerId:'999@c.us'});
  assert.equal(rejected.code,'login-owner-changed');assert.equal(rejected.targetState,'error');assert.deepEqual(rejected.targets,[]);assert.equal(changed.sent.length,0);
});

test('WA读取群名期间身份变更，不能把旧账号群列表标成当前账号结果',async()=>{
  const h=fixture();Object.defineProperty(h.chats[1],'formattedTitle',{get(){h.setOwner('999@c.us');return 'Public old group';}});
  const result=await h.run({action:'targets'});assert.equal(result.targetState,'error');assert.equal(result.code,'login-session-changed');assert.deepEqual(result.targets,[]);assert.equal(h.sent.length,0);
});

test('WA同名群、列表重排及来信不改变所选固定群ID的发送对象',async()=>{
  const h=fixture(),selected=h.chats[1],other={...selected,id:{_serialized:'790@g.us',user:'790',server:'g.us'}};delete selected.groupMetadata;h.chats.push(other);
  const before=await h.run({action:'targets'});assert.equal(before.targets.filter(value=>value.kind==='group').length,2);assert.equal(before.targets.filter(value=>value.name==='Public group').length,2);
  h.chats.reverse();selected.unreadCount=10;selected.formattedTitle='Public renamed group';
  const after=await h.run({action:'targets'});assert.equal(after.targets.find(value=>value.uid==='789@g.us').name,'Public renamed group');
  const result=await h.run({action:'submit',ownerId:before.ownerId,uid:'789@g.us',text:'Public selected group text',mediaList:[]});
  assert.equal(result.submitted,true);assert.equal(h.sent.length,1);assert.equal(h.sent[0].chat,selected);assert.notEqual(h.sent[0].chat,other);
});

test('WA热绑定不枚举一万条无关Chat，仍核owner、原生callee和Socket代次',async()=>{
 const h=fixture();let checks=0;
 for(let index=h.chats.length;index<10000;index++)h.chats.push({id:{_serialized:(100000+index)+'@c.us',user:String(100000+index),server:'c.us'},canSend:true,isSuspendedOrTerminated:()=>false});
 for(const chat of h.chats)chat.isSuspendedOrTerminated=()=>{checks++;return false;};
 const first=await h.invoke({action:'binding'}),second=await h.invoke({action:'binding'});assert.equal(first.ready,true);assert.equal(second.ready,true);assert.equal(second.sessionId,first.sessionId);assert.equal(checks,0,'binding only needs the native owner/callee/session contract');assert.equal(h.sent.length,0);
 h.emit('change:hasSynced');assert.notEqual((await h.invoke({action:'binding'})).sessionId,first.sessionId);h.setOwner('999@c.us');assert.equal((await h.invoke({action:'binding',ownerId:'123@c.us'})).code,'login-owner-changed');assert.equal(checks,0);assert.equal(h.sent.length,0);
});

test('WA已准备commit只核实际目标Chat，跳过无关Chat枚举但保留membership与可发送校验',async()=>{
 const h=fixture();let targetChecks=0,otherChecks=0;
 for(let index=h.chats.length;index<10000;index++)h.chats.push({id:{_serialized:(100000+index)+'@c.us',user:String(100000+index),server:'c.us'},canSend:true,isSuspendedOrTerminated:()=>false});
 const target=h.chats[0];for(const chat of h.chats)chat.isSuspendedOrTerminated=()=>{if(chat===target)targetChecks++;else otherChecks++;return false;};
 assert.equal((await h.invoke({action:'prepare',ownerId:'123@c.us',uid:'456@c.us',text:'Public prepared text',mediaList:[]})).prepared,true);assert.equal(h.sent.length,0);targetChecks=otherChecks=0;
 assert.equal((await h.invoke({action:'commit',ownerId:'123@c.us'})).submitted,true);assert.equal(targetChecks,1);assert.equal(otherChecks,0);assert.equal(h.sent.length,1);assert.equal(h.sent[0].chat,target);
 for(const change of ['membership','permission']){const fresh=fixture();assert.equal((await fresh.invoke({action:'prepare',ownerId:'123@c.us',uid:'456@c.us',text:'Public guarded target',mediaList:[]})).prepared,true);if(change==='membership')fresh.chats.shift();else fresh.chats[0].canSend=false;assert.equal((await fresh.invoke({action:'commit',ownerId:'123@c.us'})).submitted,false);assert.equal(fresh.sent.length,0);}
});
test('原生拒绝按结果未明停止，不伪造未提交或自动调用另一发送器',async()=>{
  const h=fixture({reject:true}),r=await h.run({action:'submit',ownerId:'123@c.us',uid:'456@c.us',text:'Public text',mediaList:[]});assert.equal(r.uncertain,true);assert.equal(h.sent.length,1);
});

test('WA原生正常resolve的非OK、空值或未知结果均不能误报已提交，也不能重发',async()=>{
  for(const result of [{messageSendResult:'ERROR_NETWORK'},{messageSendResult:'ERROR_UNKNOWN'},{messageSendResult:'ERROR_RATE_LIMIT'},undefined,null,{},'OK']){
    const h=fixture();h.action.result=result;
    const prepared=await h.invoke({action:'prepare',ownerId:'123@c.us',uid:'789@g.us',text:'Public failed group text',mediaList:[]});assert.equal(prepared.prepared,true);
    const returned=await h.invoke({action:'commit',ownerId:'123@c.us'});assert.equal(returned.submitted,false,JSON.stringify(result));assert.equal(returned.uncertain,true);assert.equal(returned.code,'native-submit-result-uncertain');assert.equal(h.sent.length,1);
    assert.equal((await h.invoke({action:'commit',ownerId:'123@c.us'})).submitted,false);assert.equal(h.sent.length,1,'The same operation cannot be replayed');
  }
});

test('WA发送结果枚举缺失时不调用原生发送；准备后合同变化也不提交',async()=>{
  const missing=fixture();delete missing.resultModule.SendMsgResult.OK;
  assert.equal((await missing.invoke({action:'binding'})).ready,false);assert.equal((await missing.run({action:'submit',ownerId:'123@c.us',uid:'789@g.us',text:'Public no receipt contract',mediaList:[]})).submitted,false);assert.equal(missing.sent.length,0);
  const changed=fixture();assert.equal((await changed.invoke({action:'prepare',ownerId:'123@c.us',uid:'789@g.us',text:'Public changed contract',mediaList:[]})).prepared,true);
  changed.resultModule.SendMsgResult={OK:'New public OK'};
  assert.equal((await changed.invoke({action:'commit',ownerId:'123@c.us'})).code,'native-contract-changed');assert.equal(changed.sent.length,0);
});

test('WA文字返回OK后仍保留owner和Socket代次校验，不能将迟到旧结果记成功',async()=>{
  for(const change of ['owner','socket']){
    const h=fixture();let release,entered;
    const gate=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve);
    h.action.sendTextMsgToChat=async(chat,text,options)=>{h.sent.push({chat,text,options});entered();await gate;return{messageSendResult:'OK'};};
    assert.equal((await h.invoke({action:'prepare',ownerId:'123@c.us',uid:'789@g.us',text:'Public delayed result',mediaList:[]})).prepared,true);
    const pending=h.invoke({action:'commit',ownerId:'123@c.us'});await started;if(change==='owner')h.setOwner('999@c.us');else h.emit('change:hasSynced');release();
    const returned=await pending;assert.equal(returned.submitted,false);assert.equal(returned.uncertain,true);assert.equal(h.sent.length,1);
  }
});

test('WA群来信、未读变化和列表重排不改变原生发送目标；超时取消后的同身份OK仍是确认回执',async()=>{
  for(const cancelled of [false,true]){
    const h=fixture();let release,entered;
    const gate=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve),target=h.chats[1];
    h.action.sendTextMsgToChat=async(chat,text,options)=>{h.sent.push({chat,text,options});entered();await gate;return{messageSendResult:'OK'};};
    const binding=await h.invoke({action:'binding'});
    assert.equal((await h.invoke({action:'prepare',ownerId:'123@c.us',uid:'789@g.us',text:'Public group send',mediaList:[]})).prepared,true);
    const pending=h.invoke({action:'commit',ownerId:'123@c.us'});await started;
    for(let i=0;i<25;i++){
      target.unreadCount=i+1;target.lastReceivedKey='public-incoming-'+i;
      h.chats.reverse();h.emit('add');h.emit('change:lastReceivedKey');h.emit('change:unreadCount');h.emit('sort');
    }
    assert.equal((await h.invoke({action:'binding'})).sessionId,binding.sessionId);
    if(cancelled)await h.invoke({action:'cancel'});
    release();const result=await pending;
    assert.equal(result.submitted,true);assert.equal(result.uncertain,undefined);
    assert.equal(h.sent.length,1);assert.equal(h.sent[0].chat,target);assert.equal(h.sent[0].text,'Public group send');
  }
});

test('WA原生非OK结果隔离当前对象，原调用结束后继续未处理对象且不重发未知项',async()=>{
  const {MessageJobs}=require('../src/message-jobs.cjs'),h=fixture();h.action.result={messageSendResult:'ERROR_NETWORK'};
  let saved={version:1,jobs:[]},timerId=0;
  const jobs=new MessageJobs({storage:{load:()=>structuredClone(saved),save:value=>{saved=structuredClone(value);}},getBinding:async accountId=>({accountId,platform:'whatsapp',ownerId:'123@c.us',ready:true}),now:()=>1700000000000,random:()=>0,setTimer:()=>++timerId,clearTimer(){},execute:async input=>{
    assert.equal(input.markPreparing(),true);
    const prepared=await h.invoke({action:'prepare',operationId:input.attemptId,ownerId:input.ownerId,uid:input.uid,text:input.text,mediaList:[]});assert.equal(prepared.prepared,true);assert.equal(input.beginSubmit(),true);
    return h.invoke({action:'commit',operationId:input.attemptId,ownerId:input.ownerId});
  }});
  try{
    const created=jobs.create({accountId:'public-account',platform:'whatsapp',ownerId:'123@c.us',targets:['789@g.us','456@c.us'],messageList:['Public blocked task'],stepMin:0,stepMax:0});jobs.resume(created.id);
    await jobs.tick();
    let current=jobs.snapshot().jobs.find(value=>value.id===created.id);assert.equal(current.status,'waiting');assert.equal(current.members[0].status,'uncertain');assert.equal(current.members[0].submitted,null);assert.equal(current.members[0].reasonCode,'native-submit-result-uncertain');assert.equal(current.members[1].status,'waiting');assert.equal(h.sent.length,1);
    h.action.result={messageSendResult:'OK'};await jobs.tick();await jobs.tick();
    current=jobs.snapshot().jobs.find(value=>value.id===created.id);assert.equal(current.status,'blocked');assert.equal(current.reasonCode,'uncertain-submission');assert.equal(current.members[0].status,'uncertain');assert.equal(current.members[1].status,'complete');assert.equal(h.sent.length,2);assert.deepEqual(h.sent.map(value=>value.chat.id._serialized),['789@g.us','456@c.us']);
  }finally{jobs.close();}
});
test('错误owner/未知目标/媒体/纯净版和TG身份缺合同都在调用前拒绝',async()=>{
  const h=fixture();for(const input of [{ownerId:'999@c.us'},{uid:'unknown@c.us'},{mediaList:[{id:'public-file'}]},{platform:'whatsapp-pure'},{platform:'telegram-k'}]){const result=await h.run({action:'submit',ownerId:'123@c.us',uid:'456@c.us',text:'Public text',mediaList:[],...input});assert.equal(result.submitted,false);}assert.equal(h.sent.length,0);
  h.setOwner('777@c.us');assert.equal((await h.run({action:'binding',ownerId:'123@c.us'})).code,'login-owner-changed');
});

test('手工号码先复用已加载对象，未确认的原生解析失败不猜LID或发送',async()=>{
 const h=fixture();const result=await h.run({action:'submit',ownerId:'123@c.us',uid:'+456',text:'Public number test',mediaList:[]});assert.equal(result.submitted,true);assert.equal(h.sent.length,1);const absent=await h.run({action:'submit',ownerId:'123@c.us',uid:'+999',text:'Public absent',mediaList:[]});assert.equal(absent.submitted,false);assert.equal(h.sent.length,1);
});

test('未载入PN通过固定原生解析得到同集合LID，prepare不发送，commit只派发该实际Chat',async()=>{
 const h=fixture(),resolved={...h.chats[0],id:{_serialized:'999000@lid',user:'999000',server:'lid'}},calls=[];
 h.setResolver((wid,origin)=>{calls.push({wid,origin});h.chats.push(resolved);return{chat:resolved,created:true};});
 const prepared=await h.invoke({action:'prepare',ownerId:'123@c.us',uid:'+1 (234)',text:'Public unloaded phone',mediaList:[]});
 assert.equal(prepared.prepared,true);assert.equal(prepared.targetUid,'999000@lid');assert.equal(h.sent.length,0);assert.deepEqual(calls,[{wid:{_serialized:'1234@c.us',user:'1234',server:'c.us'},origin:'createChat'}]);
 assert.equal((await h.invoke({action:'commit',ownerId:'123@c.us'})).submitted,true);assert.equal(h.sent.length,1);assert.equal(h.sent[0].chat,resolved);
 assert.equal((await h.invoke({action:'commit',ownerId:'123@c.us'})).submitted,false);assert.equal(h.sent.length,1);
});

test('WA解析等待期间取消、Socket代次ABA和owner变化都不晚提交',async()=>{
 for(const change of ['cancel','aba','owner']){const h=fixture();let release,entered;const gate=new Promise(resolve=>release=resolve),entry=new Promise(resolve=>entered=resolve);h.setResolver(async()=>{entered();await gate;const chat={...h.chats[0],id:{_serialized:'999@lid',user:'999',server:'lid'}};h.chats.push(chat);return{chat};});
  const pending=h.invoke({action:'prepare',ownerId:'123@c.us',uid:'999',text:'Public resolver cancellation',mediaList:[]});await entry;
  if(change==='cancel')await h.invoke({action:'cancel'});if(change==='aba'){h.emit('change:state');h.emit('change:state');}if(change==='owner')h.setOwner('777@c.us');release();assert.equal((await pending).prepared,undefined);assert.equal(h.sent.length,0);
 }
});

test('WA准备后的Chat替换、断连、Socket ABA或原生callee变化均阻断；直接submit不越过两阶段',async()=>{
 for(const change of ['chat','offline','aba','callee']){const h=fixture(),p=await h.invoke({action:'prepare',ownerId:'123@c.us',uid:'456',text:'Public prepared',mediaList:[]});assert.equal(p.prepared,true);
  if(change==='chat')h.chats[0]={...h.chats[0]};if(change==='offline')h.socket.state='OPENING';if(change==='aba')h.emit('change:hasSynced');if(change==='callee')h.action.sendTextMsgToChat=async()=>{throw Error('Must not call replacement');};
  assert.equal((await h.invoke({action:'commit',ownerId:'123@c.us'})).submitted,false);assert.equal(h.sent.length,0);
 }
 const h=fixture();assert.equal((await h.invoke({action:'submit',ownerId:'123@c.us',uid:'456',text:'Public bypass',mediaList:[]})).code,'two-phase-submit-required');assert.equal(h.sent.length,0);
});

test('WA原生解析返回外部Chat、群或不可发送对象时不接受合成结果',async()=>{
 for(const kind of ['external','group','blocked']){const h=fixture();h.setResolver(()=>{const chat={...h.chats[0],id:kind==='group'?{_serialized:'999@g.us',user:'999',server:'g.us'}:{_serialized:'999@lid',user:'999',server:'lid'},canSend:kind!=='blocked'};if(kind!=='external')h.chats.push(chat);return{chat};});assert.equal((await h.run({action:'submit',ownerId:'123@c.us',uid:'999',text:'Public rejected resolver',mediaList:[]})).submitted,false);assert.equal(h.sent.length,0);}
});

test('WA保存前原生PN/LID归一并按实际对象去重，号码来源可跨页面恢复且换绑不改投',async()=>{
 const h=fixture(),chat={...h.chats[0],id:{_serialized:'900@lid',user:'900',server:'lid'}};h.chats.push(chat);h.setResolver(()=>({chat}));
 const saved=await h.invoke({action:'resolve-targets',ownerId:'123@c.us',targets:['+1234','900@lid','1234@c.us','789@g.us']});
 assert.equal(saved.resolved,true);assert.deepEqual(saved.targets,['900@lid','789@g.us']);assert.deepEqual(saved.references,{'900@lid':'1234'});assert.equal(h.sent.length,0);
 const reopened=fixture();reopened.setResolver(()=>{const actual={...chat};reopened.chats.push(actual);return{chat:actual};});assert.equal((await reopened.run({action:'submit',ownerId:'123@c.us',uid:'900@lid',referencePhone:'1234',text:'Public restored native target',mediaList:[]})).submitted,true);assert.equal(reopened.sent[0].chat.id._serialized,'900@lid');
 const changed=fixture();changed.setResolver(()=>{const actual={...chat,id:{_serialized:'901@lid',user:'901',server:'lid'}};changed.chats.push(actual);return{chat:actual};});assert.equal((await changed.run({action:'submit',ownerId:'123@c.us',uid:'900@lid',referencePhone:'1234',text:'Public stale number reference',mediaList:[]})).code,'target-reference-changed');assert.equal(changed.sent.length,0);
});

test('WA整批解析失败不返回部分对象，坏号码来源与缺失LID不触发发送',async()=>{
 const h=fixture();h.setResolver(()=>({chat:h.chats[0]}));const failed=await h.invoke({action:'resolve-targets',ownerId:'123@c.us',targets:['1234','missing@lid']});assert.equal(failed.resolved,false);assert.equal(failed.targets,undefined);assert.equal(h.sent.length,0);
 for(const references of [{'456@c.us':'+1234'},{'789@g.us':'1234'}])assert.equal((await h.invoke({action:'resolve-targets',ownerId:'123@c.us',targets:['456@c.us'],references})).resolved,false);
});

test('WA目标在保存和分配前统一号码、原生JID与menu前缀并稳定去重',()=>{
 const input=['menu_789@g.us','456@c.us','+456','456','menu_456@c.us','456@s.whatsapp.net','  +4 (56)  ','987@lid','+987','789@g.us'],before=structuredClone(input);
 assert.deepEqual(normalizeMessageTargets({platform:'whatsapp',targets:input}),['789@g.us','456@c.us','987@lid','987@c.us']);assert.deepEqual(input,before);
 assert.deepEqual(normalizeMessageTargets({platform:'whatsapp',targets:[{uid:'menu_123-456@g.us'},'123-456@g.us']}),['123-456@g.us']);
});

test('LID与电话号码不互相推断，TG K只trim及精确去重，不猜peer或号码',()=>{
 assert.deepEqual(normalizeMessageTargets({platform:'whatsapp',targets:['123@lid','+123','123@c.us']}),['123@lid','123@c.us']);
 assert.deepEqual(normalizeMessageTargets({platform:'telegram-k',targets:[' menu_123 ','123','+123','123']}),['menu_123','123','+123']);
});

test('目标无效时整体拒绝，不过滤坏项或静默猜测未知原生标识',()=>{
 for(const value of ['',null,'abc','123@unknown','123:4@c.us','1-2@lid','1--2@g.us','menu_menu_123@c.us','123\n456','1'.repeat(201)])assert.throws(()=>normalizeMessageTargets({platform:'whatsapp',targets:['456@c.us',value]}));
 for(const platform of ['whatsapp-pure','custom',undefined])assert.throws(()=>normalizeMessageTargets({platform,targets:['456']}));
 assert.throws(()=>normalizeMessageTargets({platform:'whatsapp',targets:new Array(10001).fill('456')}));assert.deepEqual(normalizeMessageTargets({platform:'whatsapp',targets:[]}),[]);
});

test('Telegram A 长群ID保持字符串，入口只精确去重，不猜群或联系人身份',()=>{
 const group='menu_-10012345678901234567';
 assert.deepEqual(normalizeMessageTargets({platform:'telegram-z',targets:[group,' '+group+' ','menu_12345678901234567890','+123']}),[group,'menu_12345678901234567890','+123']);
});

test('规范化后同一联系人只产生一次原生调用，原生s.whatsapp.net模型仍可匹配',async()=>{
 const h=fixture(),alias={...h.chats[0],id:{_serialized:'456@s.whatsapp.net',user:'456',server:'s.whatsapp.net'}};h.chats.unshift(alias);
 const selected=normalizeMessageTargets({platform:'whatsapp',targets:['456@c.us','+456','menu_456@s.whatsapp.net']});
 assert.equal(selected.length,1);
 for(const uid of selected)assert.equal((await h.run({action:'submit',ownerId:'123@c.us',uid,text:'Public one submission',mediaList:[]})).submitted,true);
 assert.equal(h.sent.length,1);assert.equal(h.sent[0].chat,alias);assert.deepEqual((await h.run({action:'targets'})).targets.map(value=>value.uid),['456@c.us','789@g.us']);
});
