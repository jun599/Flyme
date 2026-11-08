'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),{randomUUID}=require('node:crypto');
const {runTelegramLocalization}=require('../src/telegram-localization.cjs');
const intentId='11111111-1111-4111-8111-111111111111';
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const pack=code=>({lang_code:code,version:3,localVersion:9,strings:[{key:'Public.Label',value:code}]});
function fixture({markers=new Map(),disk=pack('en'),writeGate,writeReject=false,markerFailure=false,appliedCode='en',autoEcho=true,rpcGate,storageGate}={}){
  let requested=appliedCode,applied=appliedCode,persisted=disk,active=0,maxActive=0,closed=false;const calls=[],writes=[],echoes=[],timers=[],listeners=new Map(),cache={langPack:disk?structuredClone(disk):undefined};
  const nativeStorage={save(keys,values){const index=keys.indexOf('langPack');writes.push(values[index]);return Promise.resolve().then(()=>writeGate?.promise).then(()=>{if(writeReject)throw Error('Public disk error');persisted=structuredClone(values[index]);});}};
  const common={savingFreezed:false,isAvailable:()=>true,getStorage:async()=>{if(storageGate)await storageGate.promise;return nativeStorage;},getFromCache:key=>cache[key],set(object){Object.assign(cache,object);const ack=deferred();queueMicrotask(()=>{try{Promise.resolve(nativeStorage.save(Object.keys(object),Object.values(object))).catch(()=>{});}finally{ack.resolve();}});return ack.promise;}};
  const root={dispatchEvent(name,...args){for(const listener of listeners.get(name)||[])listener(...args);}};
  const proxy={invoke(channel,payload){assert.equal(channel,'manager');assert.equal(payload.name,'appLangPackManager');assert.equal(payload.method,'getLangPack');const code=payload.args[0];calls.push(code);active++;maxActive=Math.max(maxActive,active);return Promise.resolve().then(()=>rpcGate?.promise).then(()=>structuredClone(pack(code))).finally(()=>active--);}};
  const apply=value=>{if(value.lang_code!==requested)return;const changed=applied!==value.lang_code;applied=value.lang_code;if(changed)root.dispatchEvent('language_change',applied);};
  // Authored fixture intentionally preserves the native lexical save/apply
  // chain: replacing the exported save/apply properties alone cannot gate it.
  const save=(value,shouldApply)=>shouldApply?common.set({langPack:value}).then(()=>{apply(value);return value;}):value;
  const originalGet=(code)=>{const previous=requested;requested=code;return proxy.invoke('manager',{name:'appLangPackManager',method:'getLangPack',args:[code,'web']},false).catch(error=>{if(requested===code)requested=previous;throw error;}).then(value=>save(value,true));};
  const I18n={getLangPackAndApply:originalGet,saveLangPack:save,getCacheLangPackAndApply:async()=>{const value=cache.langPack||pack('en');requested=value.lang_code;apply(value);return value;},getLastRequestedLangCode:()=>requested,getLastAppliedLangCode:()=>applied};
  if(autoEcho)listeners.set('language_change',[code=>{const echo={code,status:'pending'};echoes.push(echo);I18n.getLangPackAndApply(code).then(()=>{echo.status='fulfilled';},error=>{echo.status='rejected';echo.reason=error.localizationCode||error.message;});}]);
  const indexedDB={databases:async()=>persisted?[{name:'tweb-common'}]:[],open(name){assert.equal(name,'tweb-common');const request={};queueMicrotask(()=>{request.result={objectStoreNames:{contains:name=>name==='session'},close(){closed=true;},transaction(names,mode){assert.deepEqual(Array.from(names),['session']);assert.equal(mode,'readonly');const transaction={objectStore(name){assert.equal(name,'session');return {get(key){assert.equal(key,'langPack');const get={};queueMicrotask(()=>{get.result=structuredClone(persisted);get.onsuccess?.();queueMicrotask(()=>transaction.oncomplete?.());});return get;}};},abort(){transaction.onabort?.();}};return transaction;}};request.onsuccess?.();});return request;}};
  const localStorage={};function Storage(){}Storage.prototype.getItem=function(key){return markers.get(key)??null;};Storage.prototype.setItem=function(key,value){if(markerFailure)throw Error('Public marker error');markers.set(key,value);};
  const window={I18n,commonStateStorage:common,apiManagerProxy:proxy,rootScope:root,addEventListener(name,fn){listeners.set(name,[...(listeners.get(name)||[]),fn]);}};window.top=window;
  const context=vm.createContext({window,location:{origin:'https://web.telegram.org',pathname:'/k/'},Storage,localStorage,indexedDB,crypto:{randomUUID},setTimeout(fn){const token={fn};timers.push(token);return token;},clearTimeout(token){token.cleared=true;},queueMicrotask});
  const run=async(input={})=>{context.input={action:'configure',accountId:'public-account',intentId,revision:1,enabled:true,bootstrap:true,...input};return JSON.parse(JSON.stringify(await vm.runInContext('('+runTelegramLocalization.toString()+')(input)',context)));};
  const settle=async(predicate=()=>true)=>{for(let i=0;i<100;i++){await new Promise(resolve=>setImmediate(resolve));const value=await run({action:'status'});if(predicate(value))return value;}throw Error('Fixture state did not settle');};
  return {run,settle,I18n,common,proxy,window,markers,calls,writes,echoes,timers,get applied(){return applied;},get requested(){return requested;},get disk(){return persisted;},get maxActive(){return maxActive;},get closed(){return closed;},setMarkerFailure(value){markerFailure=value;},setWriteReject(value){writeReject=value;},setWriteGate(value){writeGate=value;},setRpcGate(value){rpcGate=value;},replaceNative(){window.I18n={...I18n};}};
}
test('TGK语言actor快速返回，真实IDB写结束前不apply/ready，local echo不夺权且重复configure幂等',async()=>{
  const gate=deferred(),h=fixture({writeGate:gate});const first=await h.run();assert.equal(first.state,'waiting');await h.settle(()=>h.writes.length>0);assert.equal(h.applied,'en');assert.equal((await h.run({action:'status'})).state,'applying');
  await h.run();await h.run();assert.equal(h.calls.length,1);gate.resolve();const result=await h.settle(value=>value.state==='ready');assert.equal(result.persisted,true);assert.equal(result.baselineLanguage,'en');assert.equal(h.disk.lang_code,'zh-hans');assert.equal(h.maxActive,1);assert.equal(h.closed,true);assert.ok(h.calls.length<=2);
});
test('TGK原生manual同码请求同步撤ownership，关闭不得恢复旧baseline',async()=>{
  const h=fixture();await h.run();await h.settle(value=>value.state==='ready');await h.I18n.getLangPackAndApply('zh-hans',true);const manual=await h.run({action:'status'});assert.equal(manual.state,'manual');const record=JSON.parse([...h.markers.values()][0]);assert.equal(record.owned,false);assert.equal(record.phase,'manual');
  await h.run({revision:2,enabled:false});await h.settle(value=>value.state==='off');assert.equal(h.applied,'zh-hans');assert.equal(h.calls.filter(code=>code==='en').length,0);
});

test('TGK人工RPC或真实写在途时保存On/Off/再On，不撤销人工请求或假称人工完成',async t=>{
  for(const stage of ['rpc','idb'])for(const intent of ['same-on','off','off-on'])await t.test(stage+' / '+intent,async()=>{
    const h=fixture();await h.run();await h.settle(value=>value.state==='ready');for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));
    const gate=deferred(),beforeCalls=h.calls.length,beforeWrites=h.writes.length;
    if(stage==='rpc')h.setRpcGate(gate);else h.setWriteGate(gate);
    let humanSettled=false;const human=h.I18n.getLangPackAndApply('fr',true).finally(()=>{humanSettled=true;});human.catch(()=>{});
    await h.settle(()=>stage==='rpc'?h.calls.length>beforeCalls:h.writes.length>beforeWrites);
    if(intent==='same-on')await h.run({bootstrap:false});
    else {await h.run({revision:2,enabled:false,bootstrap:false});if(intent==='off-on')await h.run({revision:3,enabled:true,bootstrap:false});}
    for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.equal(humanSettled,false);assert.equal(h.applied,'zh-hans');assert.equal(h.disk.lang_code,'zh-hans');assert.equal(h.calls.filter(code=>code==='fr').length,1);
    gate.resolve();assert.equal((await human).lang_code,'fr');
    const final=await h.settle(value=>value.state===(intent==='same-on'?'manual':intent==='off'?'off':'ready'));
    assert.equal(humanSettled,true);assert.equal(h.maxActive,1);assert.equal(h.calls.includes('en'),false,'Off不得恢复已被人工选择释放的旧baseline');
    assert.equal(h.applied,intent==='off-on'?'zh-hans':'fr');assert.equal(h.requested,h.applied);assert.equal(h.disk.lang_code,h.applied);
    if(intent==='off-on')assert.equal(final.baselineLanguage,'fr','显式再On从人工最终选择建立新baseline');
    else assert.equal(h.writes.slice(beforeWrites).every(value=>value.lang_code==='fr'),true);
  });
});
test('TGK保留的人工在途请求仍受marker及页面失效保护，Off不让旧apply绕过',async t=>{
  for(const stage of ['rpc','idb'])for(const invalidation of ['marker-missing','page-disposed'])await t.test(stage+' / '+invalidation,async()=>{
    const h=fixture();await h.run();await h.settle(value=>value.state==='ready');for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));
    const gate=deferred(),beforeCalls=h.calls.length,beforeWrites=h.writes.length;
    if(stage==='rpc')h.setRpcGate(gate);else h.setWriteGate(gate);
    const human=h.I18n.getLangPackAndApply('fr',true);human.catch(()=>{});
    await h.settle(()=>stage==='rpc'?h.calls.length>beforeCalls:h.writes.length>beforeWrites);
    await h.run({revision:2,enabled:false,bootstrap:false});
    if(invalidation==='marker-missing')h.markers.clear();else h.replaceNative();
    const invalid=await h.run({action:'status'}),journal=[...h.markers.values()][0];assert.equal(invalid.state,'unavailable');
    gate.resolve();await assert.rejects(human);for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.applied,'zh-hans');assert.equal([...h.markers.values()][0],journal);assert.equal((await h.run({action:'status'})).state,'unavailable');assert.equal(h.calls.includes('en'),false);
    // A physical write already started may finish, but cannot authorize apply.
    assert.equal(h.disk.lang_code,stage==='rpc'?'zh-hans':'fr');
  });
});

test('TGK在途旧RPC遇manual新选择，旧包不能进入cache/IDB且不会晚覆盖manual',async()=>{
  const gate=deferred(),h=fixture({rpcGate:gate});await h.run();await h.settle(()=>h.calls.length===1);const manual=h.I18n.getLangPackAndApply('fr',true);gate.resolve();await manual;await h.settle(value=>value.state==='manual');assert.equal(h.applied,'fr');assert.equal(h.disk.lang_code,'fr');assert.equal(h.writes.some(value=>value.lang_code==='zh-hans'),false);assert.equal(h.maxActive,1);
});
test('TGK正常Off通过原生方法恢复baseline且不把submitted保存ack当持久',async()=>{
  const h=fixture();await h.run();await h.settle(value=>value.state==='ready');await h.run({revision:2,enabled:false});const result=await h.settle(value=>value.state==='off'&&value.code==='baseline-restored');assert.equal(result.persisted,true);assert.equal(h.applied,'en');assert.equal(h.disk.lang_code,'en');
});
test('TGK真实native挂起超时仍占guard，不因Off或重复configure发送第二个RPC',async()=>{
  const gate=deferred(),h=fixture({rpcGate:gate});await h.run();await h.settle(()=>h.calls.length===1);for(const timer of h.timers)if(!timer.cleared)timer.fn();assert.equal((await h.run({action:'status'})).code,'native-request-pending');await h.run({revision:2,enabled:false});await h.run({revision:2,enabled:false});assert.equal(h.calls.length,1);gate.resolve();await h.settle(()=>h.calls.length>=1);assert.equal(h.maxActive,1);
});

test('TGK原生挂起时人工新选择合并为最新排队项，旧调用显式结算而非累积Promise',async()=>{
  const gate=deferred(),h=fixture({rpcGate:gate});await h.run();await h.settle(()=>h.calls.length===1);
  const results=[];
  for(let i=0;i<100;i++)h.I18n.getLangPackAndApply(i===99?'de':'fr',true).then(()=>results.push('fulfilled'),error=>results.push(error.localizationCode));
  for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));
  const actor=h.window[Symbol.for('free.rebuild.telegram-localization.v1')];
  assert.equal(actor.queue.length,1);assert.equal(results.length,99);assert.equal(results.every(value=>value==='native-choice-superseded'),true);assert.equal(h.calls.length,1);
  for(const timer of h.timers)if(!timer.cleared)timer.fn();assert.ok(actor.running);assert.equal(h.calls.length,1,'超时不释放真实在途请求');
  await h.run({revision:2,enabled:false});assert.equal(actor.queue.length,1,'Off保留最新人工选择');gate.resolve();await h.settle(value=>value.state==='off'&&h.applied==='de');
  assert.equal(results.length,100);assert.equal(results.at(-1),'fulfilled');assert.equal(h.disk.lang_code,'de');assert.equal(h.calls.includes('fr'),false);assert.equal(h.maxActive,1);
});

test('TGK维护调用队列有界并明确判忙，预留echo可正常完成，挂起时不积累无限未结算调用',async()=>{
  const gate=deferred(),h=fixture({writeGate:gate});await h.run();await h.settle(()=>h.writes.length===1);
  const results=[];
  for(let i=0;i<100;i++)h.I18n.getCacheLangPackAndApply().then(()=>results.push('fulfilled'),error=>results.push(error.localizationCode));
  for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));
  const actor=h.window[Symbol.for('free.rebuild.telegram-localization.v1')];
  assert.equal(actor.queue.length,7);assert.equal(results.length,93);assert.equal(results.every(value=>value==='native-language-busy'),true);assert.ok(actor.running);assert.equal(h.calls.length,1);
  gate.resolve();await h.settle(value=>value.state==='ready'&&results.length===100&&h.echoes.every(echo=>echo.status==='fulfilled'));
  assert.equal(results.filter(value=>value==='fulfilled').length,7);assert.equal(h.echoes.length,1);assert.equal(h.applied,'zh-hans');assert.equal(h.disk.lang_code,'zh-hans');assert.equal(h.maxActive,1);assert.equal(actor.queue.length,0);
});
test('TGK重启复用原baseline；无marker不bootstrap、损坏或pending journal不猜恢复',async()=>{
  const original=fixture();await original.run();await original.settle(value=>value.state==='ready');const reopened=fixture({markers:original.markers,disk:original.disk,appliedCode:'zh-hans'});await reopened.run({bootstrap:false});const ready=await reopened.settle(value=>value.state==='ready');assert.equal(ready.baselineLanguage,'en');assert.equal(reopened.calls.length,0);
  const missing=fixture();await missing.run({bootstrap:false});assert.equal((await missing.settle(value=>value.state==='unavailable')).code,'marker-missing');assert.equal(missing.calls.length,0);
  const bad=fixture({markers:new Map([['free.rebuild.telegram-language.v1:public-account','{bad']])});await bad.run({bootstrap:false});assert.equal((await bad.settle(value=>value.state==='unavailable')).code,'marker-invalid');assert.equal(bad.calls.length,0);
  const record=JSON.parse([...original.markers.values()][0]);record.phase='pending';const pending=fixture({markers:new Map([['free.rebuild.telegram-language.v1:public-account',JSON.stringify(record)]]),disk:original.disk,appliedCode:'zh-hans'});await pending.run({bootstrap:false});assert.equal((await pending.settle(value=>value.state==='unavailable')).code,'ownership-unconfirmed');assert.equal(pending.calls.length,0);
});
test('TGK腐坏marker初始化失败保持明确unavailable，Off/On不重置等待或偷偷bootstrap',async()=>{
  const key='free.rebuild.telegram-language.v1:public-account',raw='{bad-original-marker',h=fixture({markers:new Map([[key,raw]])});
  const starting=h.run(),queuedCache=h.I18n.getCacheLangPackAndApply(),queuedSave=h.I18n.saveLangPack(pack('fr'),true),earlyChoice=h.I18n.getLangPackAndApply('fr',true);
  const settled=Promise.allSettled([queuedCache,queuedSave,earlyChoice]);await starting;
  const initial=await h.settle(value=>value.state==='unavailable');assert.equal(initial.code,'marker-invalid');
  const results=await settled;assert.deepEqual(results.map(value=>value.status),['rejected','rejected','rejected']);assert.equal(results[0].reason.localizationCode,'marker-invalid');assert.equal(results[1].reason.localizationCode,'marker-invalid');assert.equal(results[2].reason.localizationCode,'native-not-ready');
  for(const command of [{revision:2,enabled:false},{revision:3,enabled:true,bootstrap:true},{revision:4,enabled:false}]){
    const status=await h.run(command);assert.equal(status.state,'unavailable');assert.equal(status.code,'marker-invalid');assert.equal(status.revision,command.revision);
    const later=await Promise.allSettled([h.I18n.getCacheLangPackAndApply(),h.I18n.getLangPackAndApply('de',true),h.I18n.saveLangPack(pack('de'),true),h.I18n.saveLangPack(pack('de'),false),h.common.set({langPack:pack('de')})]);
    assert.equal(later.every(value=>value.status==='rejected'&&value.reason.localizationCode==='marker-invalid'),true);
  }
  const actor=h.window[Symbol.for('free.rebuild.telegram-localization.v1')];assert.equal(actor.queue.length,0);assert.equal(actor.initialized,false);assert.equal(actor.bootstrap,false);
  assert.equal(h.markers.get(key),raw);assert.equal(h.calls.length,0);assert.equal(h.writes.length,0);assert.equal(h.applied,'en');assert.equal(h.disk.lang_code,'en');
});

test('TGK初始化storage拒绝会结算先前排队调用；后续toggle保留失败不伪装native等待',async()=>{
  const gate=deferred(),h=fixture({storageGate:gate});await h.run();const cache=h.I18n.getCacheLangPackAndApply(),save=h.I18n.saveLangPack(pack('fr'),true),settled=Promise.allSettled([cache,save]);
  const actor=h.window[Symbol.for('free.rebuild.telegram-localization.v1')];assert.equal(actor.queue.length,2);gate.reject(new Error('public-init-storage-failure'));
  const failed=await h.settle(value=>value.state==='unavailable');assert.equal(failed.code,'native-contract-unavailable');assert.equal((await settled).every(value=>value.status==='rejected'),true);assert.equal(actor.queue.length,0);
  for(const command of [{revision:2,enabled:false},{revision:3,enabled:true,bootstrap:true}]){const status=await h.run(command);assert.equal(status.state,'unavailable');assert.equal(status.code,'native-contract-unavailable');}
  assert.equal(actor.bootstrap,false);assert.equal(h.calls.length,0);assert.equal(h.writes.length,0);assert.equal(h.markers.size,0);
});

test('TGK已有中文不造ownership；marker/真实写失败明确失败且不报ready',async()=>{
  const chinese=fixture({disk:pack('zh-hans'),appliedCode:'zh-hans'});await chinese.run();const result=await chinese.settle(value=>value.state==='ready');assert.equal(result.code,'already-target-language');assert.equal(JSON.parse([...chinese.markers.values()][0]).owned,false);assert.equal(chinese.calls.length,0);
  const marker=fixture({markerFailure:true});await marker.run();assert.equal((await marker.settle(value=>value.state==='unavailable')).code,'marker-unavailable');assert.equal(marker.calls.length,0);
  const disk=fixture({writeReject:true});await disk.run();const failed=await disk.settle(value=>value.state==='error');assert.equal(failed.persisted,false);assert.equal(failed.code,'storage-write-failed');assert.equal(disk.applied,'en');
});
test('TGK页面/native对象变化后旧结果不回写ready；status不启动操作',async()=>{
  const h=fixture({rpcGate:deferred()});await h.run({action:'status'});assert.equal(h.calls.length,0);await h.run();await h.settle(()=>h.calls.length===1);h.replaceNative();const changed=await h.run({action:'status'});assert.equal(changed.state,'unavailable');assert.equal(changed.code,'page-changed');assert.equal(h.calls.length,1);
});
test('TGK旧RPC/真实IDB已开始后Off：等实际尾settle，再恢复同页已知baseline，不永久waiting',async()=>{
  for(const stage of ['rpc','idb']){const gate=deferred(),h=fixture(stage==='rpc'?{rpcGate:gate}:{writeGate:gate});await h.run();await h.settle(()=>stage==='rpc'?h.calls.length===1:h.writes.length===1);assert.equal(h.requested,'zh-hans');assert.equal(h.applied,'en');
    await h.run({revision:2,enabled:false});assert.equal(h.calls.length,1);gate.resolve();const off=await h.settle(value=>value.state==='off'&&value.code==='baseline-restored');assert.equal(off.baselineLanguage,'en');assert.equal(h.applied,'en');assert.equal(h.requested,'en');assert.equal(h.disk.lang_code,'en');assert.equal(h.maxActive,1);
  }
});
test('TGK旧进程pending/unknown遇新revision Off仅放弃ownership，绝不猜原baseline并写回',async()=>{
  for(const phase of ['pending','unknown']){const record={version:1,accountId:'public-account',intentId,revision:1,baselineLanguage:'fr',owned:true,phase,manualEpoch:0,ownerNonce:randomUUID()};const h=fixture({markers:new Map([['free.rebuild.telegram-language.v1:public-account',JSON.stringify(record)]]),disk:pack('zh-hans'),appliedCode:'zh-hans'});await h.run({revision:2,enabled:false,bootstrap:false});const off=await h.settle(value=>value.state==='off');assert.equal(off.code,'off-no-ownership');assert.equal(h.applied,'zh-hans');assert.equal(h.disk.lang_code,'zh-hans');assert.equal(h.calls.length,0);assert.equal(JSON.parse([...h.markers.values()][0]).owned,false);}
});
test('TGK人工en→fr→zh同码ABA优先于旧我方包，真实写在途也不会晚覆盖人工',async()=>{
  const gate=deferred(),h=fixture({writeGate:gate});await h.run();await h.settle(()=>h.writes.length===1);const french=h.I18n.getLangPackAndApply('fr',true),sameChinese=h.I18n.getLangPackAndApply('zh-hans',true);const journal=JSON.parse([...h.markers.values()][0]);assert.equal(journal.phase,'manual');assert.equal(journal.owned,false);assert.equal(journal.manualEpoch,2);assert.equal(h.calls.length,1);
  gate.resolve();const results=await Promise.allSettled([french,sameChinese]);assert.equal(results[0].status,'rejected');assert.equal(results[1].status,'fulfilled');await h.settle(value=>value.state==='manual');assert.equal(h.applied,'zh-hans');assert.equal(h.disk.lang_code,'zh-hans');assert.equal(h.maxActive,1);assert.equal(h.calls.includes('fr'),false);
  await h.run({revision:2,enabled:false});await h.settle(value=>value.state==='off');assert.equal(h.applied,'zh-hans');
});
test('TGKdispose后旧我方包仍在cache前拒绝，但新平台合法写不再动journal或被永久阻断',async()=>{
  const gate=deferred(),h=fixture({rpcGate:gate});await h.run();await h.settle(()=>h.calls.length===1);h.replaceNative();await h.run({action:'status'});const marker=[...h.markers.values()][0];gate.resolve();await h.settle(value=>value.code==='page-changed');await new Promise(resolve=>setImmediate(resolve));assert.equal(h.writes.some(value=>value.lang_code==='zh-hans'),false);assert.equal([...h.markers.values()][0],marker);
  await h.I18n.getLangPackAndApply('de',true);await new Promise(resolve=>setImmediate(resolve));assert.equal(h.applied,'de');assert.equal(h.disk.lang_code,'de');assert.equal([...h.markers.values()][0],marker);assert.equal((await h.run({action:'status'})).code,'page-changed');
});
test('TGK未归属旧包在管理期间拒绝且要求重载，归还平台后合法非我方set允许通过',async()=>{
  const h=fixture();await h.run();await h.settle(value=>value.state==='ready');await assert.rejects(h.common.set({langPack:pack('fr')}));assert.equal((await h.run({action:'status'})).code,'native-pack-unattributed');const marker=[...h.markers.values()][0];assert.equal(h.disk.lang_code,'zh-hans');
  await h.common.set({langPack:pack('de')});await new Promise(resolve=>setImmediate(resolve));assert.equal(h.disk.lang_code,'de');assert.equal([...h.markers.values()][0],marker);await h.run({revision:2,enabled:false});assert.equal((await h.run({action:'status'})).state,'unavailable');assert.equal(h.calls.filter(code=>code==='en').length,0);
});
test('TGK真实写失败不自动重试；同页明确Off可恢复已知baseline，export save(false)/cache返回语义保留',async()=>{
  const h=fixture({writeReject:true});await h.run();await h.settle(value=>value.state==='error');const attempts=h.calls.length;await h.run();await new Promise(resolve=>setImmediate(resolve));assert.equal(h.calls.length,attempts);h.setWriteReject(false);await h.run({revision:2,enabled:false});await h.settle(value=>value.code==='baseline-restored');assert.equal(h.disk.lang_code,'en');
  const value=pack('fr');assert.equal(h.I18n.saveLangPack(value,false),value);const result=h.I18n.getCacheLangPackAndApply();assert.equal(typeof result.then,'function');assert.equal(await result,h.common.getFromCache('langPack'));
});
test('TGK平台接管后的合法native写未完成，再On须等待真实写尾而非仅set ack',async()=>{
  const h=fixture();await h.run();await h.settle(value=>value.state==='ready');await h.I18n.getLangPackAndApply('fr',true);await h.settle(value=>value.state==='manual');const gate=deferred();h.setWriteGate(gate);await h.common.set({langPack:pack('fr')});const before=h.calls.length;
  await h.run({revision:3,enabled:true,bootstrap:false});await new Promise(resolve=>setImmediate(resolve));assert.equal(h.calls.length,before);gate.resolve();await h.settle(value=>value.state==='ready');assert.equal(h.disk.lang_code,'zh-hans');assert.equal(h.applied,'zh-hans');assert.equal(JSON.parse([...h.markers.values()][0]).baselineLanguage,'fr');
});
test('TGK同页marker丢失或被外部替换后Off不再凭内存ownership恢复',async()=>{
  for(const change of ['missing','replaced']){const h=fixture();await h.run();await h.settle(value=>value.state==='ready');const key=[...h.markers.keys()][0];if(change==='missing')h.markers.delete(key);else h.markers.set(key,'{}');const before=h.calls.length;const result=await h.run({revision:2,enabled:false});assert.equal(result.state,'unavailable');assert.equal(result.code,change==='missing'?'marker-missing':'marker-invalid');await new Promise(resolve=>setImmediate(resolve));assert.equal(h.calls.length,before);assert.equal(h.applied,'zh-hans');assert.equal(h.disk.lang_code,'zh-hans');}
});
