'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
function harness({crashed=false}={}){
  const script=deferred(),calls=[],contents=new EventEmitter();let destroyed=false;
  Object.assign(contents,{isDestroyed:()=>destroyed,isCrashed:()=>crashed,getURL:()=>contents.url,executeJavaScript:code=>{calls.push({kind:'script',code});return script.promise;},reload:()=>calls.push({kind:'reload'})});contents.url='https://web.telegram.org/a/';
  const account={id:'public-tgz',platform:'telegram-z',isOff:false},record={id:account.id,view:{webContents:contents},chatRevision:7,navigationRevision:2};
  const scope={quitting:false,viewPromises:new Map(),proxyRouter:{isCurrent:()=>true},store:{state:{selectedId:account.id,accounts:[account]}},views:new Map([[account.id,record]]),accountById:id=>{assert.equal(id,account.id);return account;}};
  const start=source.indexOf('  navigate:async ('),end=source.indexOf('  checkProxyAvailable:',start);assert.ok(start>0&&end>start);vm.runInNewContext('this.actions={'+source.slice(start,end)+'};',scope);
  return{scope,account,record,contents,script,calls,run:input=>scope.actions.navigate({command:'reload',accountId:account.id,...input}),crash(){crashed=true;contents.emit('render-process-gone',{}, {reason:'crashed'});},destroy(){destroyed=true;contents.emit('destroyed');}};
}
test('提醒重新检测在host处理前账号已关闭或view已移除时拒绝，不恢复已关闭账号',async()=>{
  for(const mutation of ['off','removed','destroyed']){
    const h=harness();if(mutation==='off')h.account.isOff=true;else if(mutation==='removed')h.scope.views.clear();else h.destroy();
    await assert.rejects(h.run({requireOpen:true}),/账号窗口已经关闭/);assert.deepEqual(h.calls,[]);
  }
});
test('提醒重新检测等SW期间账号关闭，不再刷新旧view；普通刷新语义保持',async()=>{
  const h=harness(),pending=h.run({requireOpen:true});h.account.isOff=true;h.script.resolve(0);await assert.rejects(pending,/网页已变化/);assert.equal(h.calls.filter(call=>call.kind==='reload').length,0);
  const normal=harness(),ordinary=normal.run();normal.account.isOff=true;normal.script.resolve(0);await ordinary;assert.equal(normal.calls.filter(call=>call.kind==='reload').length,1);
});
test('TG Z已崩溃的renderer直接原生刷新，不等待不可执行的SW脚本',async()=>{
  const h=harness({crashed:true}),operation=h.run();
  // Keep baseline failures bounded: the old code has already started a script.
  if(h.calls.some(call=>call.kind==='script'))h.script.reject(Error('PUBLIC_RENDERER_GONE'));
  const result=await operation;assert.equal(result.refreshMode,'renderer-reloaded');assert.deepEqual(h.calls,[{kind:'reload'}]);
});
test('TG Z健康页面保留解绑SW后再reload的原顺序，并移除临时生命周期监听',async()=>{
  const h=harness(),operation=h.run();assert.equal(h.calls[0].kind,'script');assert.match(h.calls[0].code,/getRegistrations/);assert.equal(h.calls.filter(x=>x.kind==='reload').length,0);
  h.script.resolve(3);const result=await operation;assert.equal(result.refreshMode,'service-workers-reset');assert.equal(result.resetCount,3);assert.equal(h.calls.filter(x=>x.kind==='reload').length,1);assert.equal(h.contents.listenerCount('render-process-gone'),0);assert.equal(h.contents.listenerCount('destroyed'),0);
});
test('SW清理进行中renderer退出也能恢复，不依赖旧JS Promise结算',async()=>{
  const h=harness(),operation=h.run();h.crash();
  const outcome=await Promise.race([operation.then(value=>({value}),error=>({error})),new Promise(resolve=>setTimeout(()=>resolve({hung:true}),40))]);
  if(outcome.hung){h.script.resolve(0);await operation;assert.fail('Renderer exit must settle refresh before the old script');}
  assert.equal(outcome.value?.refreshMode,'renderer-reloaded');assert.equal(h.calls.filter(x=>x.kind==='reload').length,1);assert.equal(h.contents.listenerCount('render-process-gone'),0);assert.equal(h.contents.listenerCount('destroyed'),0);
});
test('健康页面SW清理的真实失败仍报错，不把所有脚本异常都转成成功刷新',async()=>{
  const h=harness(),operation=h.run(),problem=Error('PUBLIC_SERVICE_WORKER_FAILURE');h.script.reject(problem);await assert.rejects(operation,error=>error===problem);assert.equal(h.calls.filter(x=>x.kind==='reload').length,0);assert.equal(h.contents.listenerCount('render-process-gone'),0);assert.equal(h.contents.listenerCount('destroyed'),0);
});
for(const change of ['selected-account','record','chat-revision','navigation-revision','url','quitting','closed'])test('待刷新期间'+change+'变化后不得恢复旧窗口',async()=>{
  const h=harness(),operation=h.run();
  if(change==='selected-account')h.scope.store.state.selectedId='public-other';else if(change==='record')h.scope.views.set(h.account.id,{...h.record});else if(change==='chat-revision')h.record.chatRevision++;else if(change==='navigation-revision')h.record.navigationRevision++;else if(change==='url')h.contents.url='https://web.telegram.org/a/other';else if(change==='quitting')h.scope.quitting=true;else h.destroy();
  h.script.resolve(2);await assert.rejects(operation,/网页已变化|窗口已关闭/);assert.equal(h.calls.filter(x=>x.kind==='reload').length,0);assert.equal(h.contents.listenerCount('render-process-gone'),0);assert.equal(h.contents.listenerCount('destroyed'),0);
});
test('SW脚本拒绝时只有已确认renderer崩溃才能原生恢复',async()=>{
  const h=harness(),operation=h.run();h.crash();h.script.reject(Error('PUBLIC_RENDERER_GONE'));const result=await operation;assert.equal(result.refreshMode,'renderer-reloaded');assert.equal(h.calls.filter(x=>x.kind==='reload').length,1);
});
