'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
function harness({crashed=false}={}){
  const script=deferred(),calls=[],contents=new EventEmitter();let destroyed=false;
  Object.assign(contents,{isDestroyed:()=>destroyed,isCrashed:()=>crashed,isLoadingMainFrame:()=>false,getURL:()=>contents.url,executeJavaScript:code=>{
    if(code==='document.readyState')return Promise.resolve('complete');
    calls.push({kind:'script',code});return script.promise;
  },reload:()=>{calls.push({kind:'reload'});crashed=false;contents.emit('did-start-navigation',{isMainFrame:true});queueMicrotask(()=>contents.emit('did-finish-load'));}});contents.url='https://web.telegram.org/a/';
  const account={id:'public-tgz',platform:'telegram-z',isOff:false},record={id:account.id,view:{webContents:contents},chatRevision:7,navigationRevision:2};
  let timer;
  const scope={quitting:false,shown:false,selectionRevision:0,setTimeout(fn){timer=fn;return 1;},clearTimeout(){timer=null;},viewPromises:new Map(),proxyRouter:{isCurrent:()=>true},store:{state:{selectedId:account.id,accounts:[account]}},views:new Map([[account.id,record]]),accountById:id=>{assert.equal(id,account.id);return account;}};
  scope.destroyView=id=>{assert.equal(id,account.id);calls.push({kind:'close'});destroyed=true;contents.emit('destroyed');scope.views.delete(id);};
  Object.assign(scope,require('../src/web-refresh-step.cjs'));
  scope.sendState=()=>{};scope.getView=async id=>{
    assert.equal(id,account.id);calls.push({kind:'reopen'});
    const replacement=new EventEmitter();Object.assign(replacement,{getURL:()=>contents.url,isDestroyed:()=>false,executeJavaScript:()=>Promise.resolve('complete')});
    const next={view:{webContents:replacement},initialLoadTask:Promise.resolve()};
    scope.views.set(id,next);return next;
  };
  const start=source.indexOf('  navigate:async ('),end=source.indexOf('  checkProxyAvailable:',start);assert.ok(start>0&&end>start);
  const helper=source.slice(source.indexOf('async function refreshAccountView('),source.indexOf('const actions={'));
  vm.runInNewContext(helper+'this.actions={'+source.slice(start,end)+'};',scope);
  return{scope,account,record,contents,script,calls,timeout(){assert.ok(timer,'清理必须设有等待上限');timer();},run:input=>scope.actions.navigate({command:'reload',accountId:account.id,...input}),crash(){crashed=true;contents.emit('render-process-gone',{}, {reason:'crashed'});},destroy(){destroyed=true;contents.emit('destroyed');}};
}
test('提醒重新检测在host处理前账号已关闭或view已移除时拒绝，不恢复已关闭账号',async()=>{
  for(const mutation of ['off','removed','destroyed']){
    const h=harness();if(mutation==='off')h.account.isOff=true;else if(mutation==='removed')h.scope.views.clear();else h.destroy();
    await assert.rejects(h.run({requireOpen:true}),/账号窗口已经关闭/);assert.deepEqual(h.calls,[]);
  }
});
test('提醒和普通刷新在等待SW期间关闭会话都不再刷新旧view',async()=>{
  for(const requireOpen of [true,false]){
    const h=harness(),pending=h.run({requireOpen});h.account.isOff=true;h.script.resolve(0);await assert.rejects(pending,/网页已变化/);assert.equal(h.calls.filter(call=>call.kind==='reload').length,0);
  }
});
test('TG A脚本超时时重建同账号且迟到结果不会再次刷新',async()=>{
  const h=harness(),pending=h.run();h.timeout();const outcome=await pending;
  assert.equal(outcome.refreshMode,'recreated');h.script.resolve(2);await Promise.resolve();
  assert.deepEqual(h.calls.map(x=>x.kind),['script','close','reopen']);
});
test('TG A等待超时时已选其他账号则不关闭旧网页或恢复其他账号',async()=>{
  const h=harness(),pending=h.run();h.scope.store.state.selectedId='public-other';h.timeout();
  await assert.rejects(pending,/网页已变化/);assert.deepEqual(h.calls.map(x=>x.kind),['script']);
});
test('TG A超时前切离再回来不会恢复已经过期的刷新操作',async()=>{
  const h=harness(),pending=h.run();h.scope.selectionRevision+=2;h.timeout();
  await assert.rejects(pending,/网页已变化/);assert.deepEqual(h.calls.map(x=>x.kind),['script']);
});
test('同账号并发点击合并，但切离回来后的新刷新不加入过期请求',async()=>{
  const h=harness(),old=h.run(),duplicate=h.run();
  assert.equal(h.calls.length,1);
  h.scope.selectionRevision+=2;const fresh=h.run();
  assert.equal(h.calls.length,2);
  const cancelled=Promise.all([old,duplicate].map(p=>assert.rejects(p,/网页已变化/)));
  h.script.resolve(0);await cancelled;assert.equal((await fresh).refreshMode,'service-workers-reset');
  assert.equal(h.calls.filter(x=>x.kind==='reload').length,1);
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

test('普通网页刷新等待新文档加载和执行反馈，收到网络错误明确失败',async()=>{
  for(const fail of [false,true]){
    const h=harness(),reloading=deferred(),paint=deferred();
    h.account.platform='whatsapp';let probes=0,finished=false;
    h.contents.executeJavaScript=code=>{
      assert.equal(code,'document.readyState');
      return ++probes===1?Promise.resolve('complete'):paint.promise;
    };
    h.contents.reload=()=>reloading.resolve();
    const operation=h.run().finally(()=>{finished=true;});
    await reloading.promise;
    assert.equal(finished,false);assert.equal(probes,1);
    if(fail){
      h.contents.emit('did-fail-load',{},-105,'ERR_NAME_NOT_RESOLVED','https://example.invalid',true);
      await assert.rejects(operation,/ERR_NAME_NOT_RESOLVED/);assert.equal(probes,1);
    }else{
      h.contents.emit('did-start-navigation',{isMainFrame:true});
      h.contents.emit('did-finish-load');
      await new Promise(setImmediate);
      assert.equal(probes,2);assert.equal(finished,false);
      paint.resolve('complete');assert.equal((await operation).refreshMode,'reloaded');
    }
    for(const event of ['did-finish-load','did-fail-load','did-start-navigation','render-process-gone','destroyed'])assert.equal(h.contents.listenerCount(event),0);
  }
});

test('代理在探测期间被替换，旧请求即使超时也不重建窗口',async()=>{
  const h=harness(),operation=h.run();
  h.scope.proxyRouter.isCurrent=()=>false;h.timeout();
  await assert.rejects(operation,/网页已变化/);
  assert.deepEqual(h.calls.map(item=>item.kind),['script']);
});

test('工作台持续无响应才询问，用户确认仅恢复当前独占的外壳进程',async()=>{
  const start=source.indexOf('function listenForDesktopHang('),end=source.indexOf('\nfunction ',start+1);
  assert.ok(start>=0&&end>start);
  for(const mode of ['short','wait','reload','shared','recovered','quitting']){
    const contents=new EventEmitter(),answer=deferred(),asked=[];let timer=null,crashes=0;
    Object.assign(contents,{isDestroyed:()=>false,isCrashed:()=>false,getOSProcessId:()=>100,forcefullyCrashRenderer:()=>crashes++});
    const scope={quitting:false,AbortController,views:new Map(),lastCrashReload:new WeakMap(),showError:error=>assert.fail(error.message),
      setTimeout(fn){timer=fn;return 1;},clearTimeout(){timer=null;},dialog:{showMessageBox(_owner,options){asked.push(options);return answer.promise;}}};
    const owner={webContents:contents,isDestroyed:()=>false};
    vm.runInNewContext(source.slice(start,end)+'\nthis.listen=listenForDesktopHang',scope);scope.listen(owner);
    contents.emit('unresponsive');contents.emit('unresponsive');
    if(mode==='short')contents.emit('responsive');
    if(timer)await Promise.resolve(timer()&&undefined);
    if(mode==='recovered')contents.emit('responsive');
    if(mode==='quitting')scope.quitting=true;
    if(mode==='shared')scope.views.set('b',{view:{webContents:contents}});
    answer.resolve({response:mode==='wait'?0:1});await new Promise(setImmediate);
    assert.equal(asked.length,mode==='short'?0:1);
    assert.equal(crashes,mode==='reload'?1:0);
  }
});
