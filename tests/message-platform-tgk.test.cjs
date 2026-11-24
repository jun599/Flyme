'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {runMessagePlatform}=require('../src/message-platform.cjs');
function fixture(){
  const events=new Map(),calls=[],sent=[],root={myId:123,addEventListener(name,fn){const list=events.get(name)||[];list.push(fn);events.set(name,list);},removeEventListener(name,fn){events.set(name,(events.get(name)||[]).filter(value=>value!==fn));}};
  const peers={'123':{_:'user',id:123,pFlags:{self:true}},'456':{_:'user',id:456,pFlags:{},first_name:'Public contact'},'-789':{_:'channel',id:789,pFlags:{megagroup:true},title:'Public group'},'-790':{_:'channel',id:790,pFlags:{broadcast:true}},'-791':{_:'channel',id:791,pFlags:{forum:true}},'555':{_:'user',id:555,pFlags:{bot:true}},'999':{_:'user',id:999,pFlags:{}}};
  const tab={accountNumber:3},proxy={mirrors:{peers,messages:{'456_history':{},'555_history':{}}},getTabState(){return tab;},async invoke(channel,payload,ack){calls.push({channel,...payload,ack});if(hook)await hook(payload);const uid=String(payload.args[0]);if(payload.method==='getMyId')return workerOwner;if(payload.method==='getPeer')return peers[uid];if(payload.method==='getInputPeerById')return inputPeers.get(uid)??(Number(uid)>0?{_:'inputPeerUser',user_id:Number(uid),access_hash:'1'}:{_:'inputPeerChannel',channel_id:-Number(uid),access_hash:'1'});if(payload.method==='canSendToPeer')return !forbidden.has(uid);if(payload.method==='getRequirementToContact')return requirements.get(uid)??{_:'requirementToContactEmpty'};if(payload.method==='getStarsAmount')return stars.get(uid);if(payload.method==='resolvePhone'){peers[phoneOwner]??={_:'user',id:phoneOwner,pFlags:{},first_name:'Public resolved'};return peers[phoneOwner];}if(payload.method==='getAppConfig')return {emojies_send_dice:['🎲']};if(payload.method==='sendText'){sent.push(payload);if(sendHook)await sendHook();if(reject)throw Error('Public uncertain');return;}throw Error('Unexpected callee');}};
  let hook,sendHook,reject=false,workerOwner=123,phoneOwner=456;const forbidden=new Set(),requirements=new Map(),stars=new Map(),inputPeers=new Map();
  const context=vm.createContext({window:{rootScope:root,apiManagerProxy:proxy},location:{origin:'https://web.telegram.org',pathname:'/k/'}}),run=input=>{context.input={platform:'telegram-k',operationId:'public-operation-123',...input};return vm.runInContext('('+runMessagePlatform.toString()+')(input)',context).then(value=>JSON.parse(JSON.stringify(value)));};
  return {run,root,proxy,tab,peers,calls,sent,forbidden,requirements,stars,inputPeers,context,emit:name=>{for(const fn of events.get(name)||[])fn();},setHook:value=>hook=value,setSendHook:value=>sendHook=value,setReject:value=>reject=value,setWorkerOwner:value=>workerOwner=value,setPhoneOwner:value=>phoneOwner=value};
}
function deferred(){let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};}
async function submit(h,input){const prepared=await h.run({action:'prepare',...input});return prepared.prepared?h.run({action:'commit',ownerId:input.ownerId}):prepared;}

test('TGK群来信不使已交接结果失效；取消后的晚结果仍核owner及账号代次',async()=>{
  for(const changed of ['incoming','owner','session']){
    const h=fixture(),gate=deferred(),entered=deferred();h.setSendHook(()=>{entered.resolve();return gate.promise;});
    const pending=submit(h,{ownerId:'123',uid:'menu_-789',text:'Public group text',mediaList:[]});await entered.promise;
    h.proxy.mirrors.messages['-789_history']={publicIncoming:true};h.peers['-789'].unreadCount=25;h.emit('history_append');h.emit('dialog_unread');
    await h.run({action:'cancel'});
    if(changed==='owner')h.root.myId=999;
    if(changed==='session')h.emit('account_switched');
    gate.resolve();const result=await pending;
    assert.equal(result.submitted,changed==='incoming');assert.equal(result.uncertain,changed==='incoming'?undefined:true);
    assert.equal(h.sent.length,1);assert.equal(h.sent[0].args[0].peerId,-789);
  }
});
test('TGK当前槽位3与唯一self/worker owner互证，只枚举权限确认的已载入普通对象',async()=>{
  const h=fixture();h.forbidden.add('-789');assert.deepEqual(await h.run({action:'binding'}),{ready:true,ownerId:'123',sessionId:'1:0:3'});
  assert.deepEqual((await h.run({action:'targets'})).targets.map(target=>target.uid),['menu_456','menu_-791']);assert.equal(h.sent.length,0);assert.ok(h.calls.every(call=>call.accountNumber===3&&call.channel==='manager'&&call.ack===false));
});
test('TGK文字一次固定callee等待原生完成，保留草稿且不启用特殊临时消息',async()=>{
  const h=fixture(),gate=deferred(),entered=deferred();h.setSendHook(()=>{entered.resolve();return gate.promise;});let done=false;
  const result=submit(h,{ownerId:'123',uid:'menu_-789',text:'Public group text',mediaList:[]}).then(value=>{done=true;return value;});await entered.promise;assert.equal(done,false);assert.equal(h.sent.length,1);gate.resolve();assert.equal((await result).submitted,true);
  assert.deepEqual(JSON.parse(JSON.stringify(h.sent[0].args)),[{peerId:-789,updateStickersetOrder:false,text:'Public group text',entities:[],webPage:null,webPageOptions:{},clearDraft:false,forceOrdinary:true}]);
});
test('TGK准备返回实际canonical目标及会话，15秒到期不能被排队后的commit复用',async()=>{
  const h=fixture();let clock=100000;h.context.Date={now:()=>clock};h.setPhoneOwner(456);
  const prepared=await h.run({action:'prepare',ownerId:'123',uid:'+1 (234)',text:'Public canonical target',mediaList:[]});
  assert.equal(prepared.targetUid,'menu_456');assert.equal(prepared.sessionId,'1:0:3');assert.equal(prepared.ownerId,'123');assert.equal(prepared.operationId,'public-operation-123');assert.equal(h.sent.length,0);
  clock+=15001;assert.equal((await h.run({action:'commit',ownerId:'123'})).submitted,false);assert.equal(h.sent.length,0);
  const fresh=await h.run({action:'prepare',ownerId:'123',uid:'menu_456',text:'Public fresh turn',mediaList:[]});assert.equal(fresh.prepared,true);assert.equal(fresh.targetUid,prepared.targetUid);
  assert.equal((await h.run({action:'commit',ownerId:'123'})).submitted,true);assert.equal(h.sent.length,1);
});
test('TGK只读解析不占20个发送槽，发送满载仍可解析且重复ID和容量错误有别',async()=>{
  const h=fixture(),gate=deferred(),entered=deferred();h.setHook(payload=>{if(payload.method==='resolvePhone'){entered.resolve();return gate.promise;}});
  const resolving=h.run({action:'resolve-targets',operationId:'public-resolve-pending',ownerId:'123',targets:['1234']});await entered.promise;
  for(let index=0;index<20;index++)assert.equal((await h.run({action:'prepare',operationId:'public-prepared-'+index,ownerId:'123',uid:'menu_-789',text:'Public capacity check',mediaList:[]})).prepared,true);
  assert.equal((await h.run({action:'prepare',operationId:'public-prepared-extra',ownerId:'123',uid:'menu_-789',text:'Public capacity overflow',mediaList:[]})).code,'native-operation-capacity');
  assert.equal((await h.run({action:'resolve-targets',operationId:'public-resolve-pending',ownerId:'123',targets:['menu_-789']})).code,'invalid-operation');
  const listed=await h.run({action:'resolve-targets',operationId:'public-resolve-at-full',ownerId:'123',targets:['menu_-789']});assert.equal(listed.resolved,true);assert.deepEqual(listed.targets,['menu_-789']);
  gate.resolve();assert.equal((await resolving).resolved,true);assert.equal(h.context.window[Symbol.for('free.rebuild.message.telegram.v1')].operations.size,20);assert.equal(h.sent.length,0);
});
test('TGK手输号码以固定resolvePhone原生User互证，无需预先存在history或菜单',async()=>{
  const h=fixture();h.setHook(payload=>{if(payload.method==='resolvePhone')h.peers['456']={...h.peers['456'],first_name:'Public refreshed contact'};});assert.equal((await submit(h,{ownerId:'123',uid:'+1 (234)',text:'Public phone',mediaList:[]})).submitted,true);assert.deepEqual(JSON.parse(JSON.stringify(h.calls.find(call=>call.method==='resolvePhone').args)),['1234']);
  delete h.peers['999'];h.setPhoneOwner(999);assert.equal((await submit(h,{ownerId:'123',uid:'999',text:'Public resolved new user',mediaList:[]})).submitted,true);assert.equal(h.sent.length,2);assert.equal(h.proxy.mirrors.messages['999_history'],undefined);
});
test('TGK身份不一致、错误原点/路径、媒体、骰子及未知目标都在发送前阻断',async()=>{
  for(const input of [{ownerId:'777'},{uid:'menu_1000'},{mediaList:[{id:'public-file'}]},{text:'🎲'},{uid:'menu_-790'}]){const h=fixture(),result=await submit(h,{ownerId:'123',uid:'menu_456',text:'Public text',mediaList:[],...input});assert.equal(result.submitted,false);assert.equal(h.sent.length,0);}
  const h=fixture();h.setWorkerOwner(777);assert.equal((await h.run({action:'binding'})).ready,false);h.context.location.pathname='/a/';assert.equal((await h.run({action:'binding'})).code,'platform-origin-unconfirmed');
});
test('TGK预检期间取消不晚发送，同owner切换再切回仍拒绝原会话结果',async()=>{
  for(const change of ['cancel','aba','slot','mirrors']){const h=fixture(),gate=deferred(),entered=deferred();h.setHook(payload=>{if(payload.method==='canSendToPeer'){entered.resolve();return gate.promise;}});
    const pending=h.run({action:'prepare',ownerId:'123',uid:'menu_456',text:'Public text',mediaList:[]});await entered.promise;
    if(change==='cancel')await h.run({action:'cancel'});if(change==='aba'){h.root.myId=777;h.emit('user_auth');h.root.myId=123;h.emit('user_auth');}if(change==='slot')h.tab.accountNumber=2;if(change==='mirrors')h.proxy.mirrors.peers={...h.peers};
    gate.resolve();const result=await pending;assert.equal(result.submitted,false);assert.equal(h.sent.length,0);assert.equal(result.uncertain,undefined);
  }
});
test('TGK原生拒绝/切号仍未明，取消本身不否定同身份已交接结果且绝不回退重发',async()=>{
  for(const change of ['reject','cancel','switch']){const h=fixture(),gate=deferred(),entered=deferred();h.setSendHook(()=>{entered.resolve();return gate.promise;});h.setReject(change==='reject');
    const pending=submit(h,{ownerId:'123',uid:'menu_456',text:'Public text',mediaList:[]});await entered.promise;if(change==='cancel')assert.equal((await h.run({action:'cancel'})).uncertain,true);if(change==='switch')h.emit('account_switched');gate.resolve();const result=await pending;assert.equal(result.uncertain,change==='cancel'?undefined:true);assert.equal(result.submitted,change==='cancel');assert.equal(h.sent.length,1);
  }
});
test('TGK两阶段准备绝不发送；准备后ABA/取消/替换目标使commit失效，重复commit不再调用',async()=>{
  for(const change of ['aba','cancel','target','none']){const h=fixture(),prepared=await h.run({action:'prepare',ownerId:'123',uid:'menu_456',text:'Public text',mediaList:[]});assert.equal(prepared.prepared,true);assert.equal(prepared.submitted,false);assert.equal(h.sent.length,0);
    if(change==='aba'){h.emit('account_switched');h.emit('account_switched');}if(change==='cancel')await h.run({action:'cancel'});if(change==='target')h.peers['456']={...h.peers['456']};
    const result=await h.run({action:'commit',ownerId:'123'});assert.equal(result.submitted,change==='none');assert.equal(h.sent.length,change==='none'?1:0);assert.equal((await h.run({action:'commit',ownerId:'123'})).submitted,false);assert.equal(h.sent.length,change==='none'?1:0);
  }
  const h=fixture();assert.equal((await h.run({action:'submit',ownerId:'123',uid:'menu_456',text:'Public text',mediaList:[]})).code,'two-phase-submit-required');assert.equal(h.sent.length,0);
});
test('TGK保存前只读解析按原生UID去重菜单、格式化号码和不同号码，不发送或返回native对象',async()=>{
  const h=fixture(),result=await h.run({action:'resolve-targets',ownerId:'123',targets:['menu_456','+1 (234)','1234','+9876','menu_-789']});
  assert.deepEqual(result,{ready:true,resolved:true,ownerId:'123',sessionId:'1:0:3',submitted:false,targets:['menu_456','menu_-789'],references:{menu_456:'1234'}});assert.equal(h.sent.length,0);assert.equal(h.calls.filter(call=>call.method==='resolvePhone').length,2);assert.equal(JSON.stringify(result).includes('access_hash'),false);
});
test('TGK解析任一目标失败不返回部分成功；费用/限制/未知状态在原生发送前拒绝',async()=>{
  const h=fixture();h.forbidden.add('-789');const failed=await h.run({action:'resolve-targets',ownerId:'123',targets:['menu_456','menu_-789']});assert.equal(failed.resolved,false);assert.equal(failed.targets,undefined);assert.equal(h.sent.length,0);
  for(const requirement of [{_:'requirementToContactPaidMessages',stars_amount:3},{_:'requirementToContactPremium'},{_:'unknown'},{}]){const h=fixture();h.requirements.set('456',requirement);const result=await submit(h,{ownerId:'123',uid:'+1234',text:'Public text',mediaList:[]});assert.equal(result.submitted,false);assert.equal(h.sent.length,0);}
  const paid=fixture();paid.stars.set('-789',2);assert.equal((await submit(paid,{ownerId:'123',uid:'menu_-789',text:'Public text',mediaList:[]})).code,'target-requires-payment');assert.equal(paid.sent.length,0);
});
test('TGK手输按已证原生身份处理self/bot，拒绝UserEmpty或无有效inputPeer的min用户',async()=>{
  for(const uid of [123,555]){const h=fixture();h.setPhoneOwner(uid);if(uid===123)h.setHook(payload=>{if(payload.method==='resolvePhone')h.peers[123]={...h.peers[123],pFlags:{self:true}};});assert.equal((await submit(h,{ownerId:'123',uid:'+1234',text:'Public text',mediaList:[]})).submitted,true);}
  for(const peer of [{_:'userEmpty',id:999,pFlags:{}},{_:'user',id:999,pFlags:{min:true}}]){const h=fixture();h.peers[999]=peer;h.setPhoneOwner(999);assert.equal((await submit(h,{ownerId:'123',uid:'+999',text:'Public text',mediaList:[]})).submitted,false);assert.equal(h.sent.length,0);}
  const h=fixture();h.peers[999]={_:'user',id:999,pFlags:{min:true}};h.setPhoneOwner(999);h.inputPeers.set('999',{_:'inputPeerUserFromMessage',user_id:999,msg_id:7,peer:{_:'inputPeerUser',user_id:456,access_hash:'1'}});assert.equal((await submit(h,{ownerId:'123',uid:'+999',text:'Public min user from native message',mediaList:[]})).submitted,true);
});
test('TGK目标权限与只读解析最多4项在途，按原输入稳定返回',async()=>{
  const h=fixture(),targets=[];for(let id=1000;id<1021;id++){h.peers[id]={_:'user',id,pFlags:{}};targets.push('menu_'+id);}let active=0,maxActive=0;
  h.setHook(async payload=>{if(payload.method==='canSendToPeer'){active++;maxActive=Math.max(maxActive,active);await new Promise(resolve=>setTimeout(resolve,1));active--;}});
  const result=await h.run({action:'resolve-targets',ownerId:'123',targets});assert.deepEqual(result.targets,targets);assert.equal(maxActive,4);assert.equal(active,0);assert.equal(h.sent.length,0);
});
test('TGK只读解析取消或同owner ABA后无部分返回，binding sessionId同步失效',async()=>{
  for(const change of ['cancel','aba']){const h=fixture(),gate=deferred(),entered=deferred(),before=await h.run({action:'binding'});h.setHook(payload=>{if(payload.method==='canSendToPeer'){entered.resolve();return gate.promise;}});const pending=h.run({action:'resolve-targets',ownerId:'123',targets:['menu_456']});await entered.promise;
    if(change==='cancel')await h.run({action:'cancel'});else {h.emit('user_auth');h.emit('user_auth');}gate.resolve();const result=await pending;assert.equal(result.resolved,false);assert.equal(result.targets,undefined);assert.equal(h.sent.length,0);h.setHook(undefined);const after=await h.run({action:'binding'});assert.equal(before.sessionId===after.sessionId,change==='cancel');
  }
});
test('TGK保存号码reference后跨页面缺mirror/history可恢复原canonical，解析阶段绝不发送',async()=>{
  const original=fixture(),saved=await original.run({action:'resolve-targets',ownerId:'123',targets:['menu_456','+1 (234)']});assert.deepEqual(saved.references,{menu_456:'1234'});
  const reopened=fixture();delete reopened.peers[456];delete reopened.proxy.mirrors.messages['456_history'];const resolved=await reopened.run({action:'resolve-targets',ownerId:'123',targets:saved.targets,references:saved.references});assert.deepEqual(resolved.targets,['menu_456']);assert.deepEqual(resolved.references,saved.references);assert.equal(reopened.sent.length,0);
  const restarted=fixture();delete restarted.peers[456];delete restarted.proxy.mirrors.messages['456_history'];assert.equal((await submit(restarted,{ownerId:'123',uid:'menu_456',referencePhone:saved.references.menu_456,text:'Public recovered target',mediaList:[]})).submitted,true);assert.equal(restarted.sent[0].args[0].peerId,456);
});
test('TGKreference号码换绑其他ID时解析/prepare整体拒绝，不改投新目标',async()=>{
  for(const action of ['resolve-targets','prepare']){const h=fixture();delete h.peers[456];h.setPhoneOwner(999);const input=action==='resolve-targets'?{action,ownerId:'123',targets:['menu_456'],references:{menu_456:'1234'}}:{action,ownerId:'123',uid:'menu_456',referencePhone:'1234',text:'Public old identity',mediaList:[]};const result=await h.run(input);assert.equal(result.code,'target-reference-changed');assert.equal(result.submitted,false);assert.equal(result.targets,undefined);assert.equal(h.sent.length,0);}
  const noReference=fixture();delete noReference.peers[456];assert.equal((await noReference.run({action:'prepare',ownerId:'123',uid:'menu_456',text:'Public unavailable',mediaList:[]})).code,'target-not-in-confirmed-collection');assert.equal(noReference.calls.some(call=>call.method==='resolvePhone'),false);
});
test('TGKreference只补缺失/无效原生模型，不为正常canonical额外解析或接受坏引用',async()=>{
  const warm=fixture();await warm.run({action:'prepare',ownerId:'123',uid:'menu_456',referencePhone:'1234',text:'Public warm',mediaList:[]});assert.equal(warm.calls.some(call=>call.method==='resolvePhone'),false);await warm.run({action:'cancel'});
  const coldNative=fixture();let first=true;coldNative.setHook(payload=>{if(payload.method==='getInputPeerById'&&first){first=false;throw Error('Public native cache missing');}});assert.equal((await submit(coldNative,{ownerId:'123',uid:'menu_456',referencePhone:'1234',text:'Public recovered model',mediaList:[]})).submitted,true);assert.equal(coldNative.calls.filter(call=>call.method==='resolvePhone').length,1);
  for(const references of [{menu_456:'+1234'},{'menu_-789':'1234'},{menu_456:1234},[]]){const h=fixture();const result=await h.run({action:'resolve-targets',ownerId:'123',targets:['menu_456'],references});assert.equal(result.resolved,false);assert.equal(result.code,'invalid-target-reference');assert.equal(h.sent.length,0);}
});
