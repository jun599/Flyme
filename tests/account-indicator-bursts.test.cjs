'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');

function harness() {
  const microtasks=[],tabs=new Map();let allQueries=0,sidebarRenders=0,domWrites=0;
  function element(id) {
    const classes=new Set(),attributes=new Map();let badge=null;
    return {dataset:{selectAccount:id},visits:0,
      classList:{contains:name=>classes.has(name),toggle:(name,value)=>{domWrites++;return value?classes.add(name):classes.delete(name);}},
      getAttribute:name=>attributes.get(name),setAttribute:(name,value)=>{domWrites++;attributes.set(name,String(value));},
      querySelector:selector=>selector==='.unread-badge'?badge:null,
      insertBefore:item=>{domWrites++;badge=item;item.remove=()=>{domWrites++;badge=null;};},
      get badge(){return badge;},classes,attributes};
  }
  const accounts=Array.from({length:36},(_,i)=>({id:'account-'+i,name:'Public account '+i,platform:'whatsapp',isOff:false}));
  accounts.forEach(account=>tabs.set(account.id,element(account.id)));
  const list={querySelectorAll:()=>{allQueries++;for(const item of tabs.values())item.visits++;return [...tabs.values()];},querySelector:selector=>{const id=selector.match(/="([^"]+)"/)[1],item=tabs.get(id);if(item)item.visits++;return item||null;}};
  const context=vm.createContext({state:{accounts,selectedId:'account-0',runtime:{accountStates:{},nativeUnread:{}}},accountUnread:new Map(),selectedDragAccounts:new Set(),
    window:{FreeAccountStatus:require('../src/account-status.cjs')},document:{createElement:()=>({text:'',get textContent(){return this.text;},set textContent(value){domWrites++;this.text=String(value);},attributes:new Map(),getAttribute(name){return this.attributes.get(name);},setAttribute(name,value){domWrites++;this.attributes.set(name,String(value));}})},
    $:selector=>{assert.equal(selector,'#account-list');return list;},CSS:{escape:value=>value},requestAnimationFrame:()=>assert.fail('角标提交不能依赖宿主出帧'),queueMicrotask:callback=>microtasks.push(callback),
    renderSidebarApps:()=>sidebarRenders++});
  const a=source.indexOf('function toggleClass('),b=source.indexOf('const collapsedGroups',a);
  const c=source.indexOf('function displayUnreadCount('),d=source.indexOf('function updateState(',c);
  const e=source.indexOf('window.free.onView(view => {'),f=source.indexOf('\n    });\n    updateState(await',e);
  assert.ok(a>0&&b>a&&c>0&&d>c&&e>0&&f>e);
  vm.runInContext(source.slice(a,b)+source.slice(c,d)+'\nglobalThis.receive=view=>{'+source.slice(e+'window.free.onView(view => {'.length,f)+'\n};',context);
  return {context,tabs,microtasks,receive:context.receive,flush:()=>{const pending=microtasks.splice(0);for(const callback of pending)callback();},stats:()=>({allQueries,sidebarRenders}),domWrites:()=>domWrites};
}

test('断网和重复重连期间保持原色，切换和未读立即更新，确认退出或异常立即变灰',()=>{
  const h=harness(), id='account-3', tab=h.tabs.get(id);
  const update=(state,tone)=>{h.receive({accountId:id,accountState:{state,tone,label:state,running:true}});h.flush();};
  update('connected','normal');
  update('offline','neutral');
  assert.ok(tab.classes.has('account-running'));
  assert.equal(tab.attributes.get('data-account-status'),'offline');
  assert.match(tab.attributes.get('title'),/会话已打开/);
  h.receive({accountId:id,nativeUnread:{state:'ready',count:7}});
  h.context.state.selectedId=id;h.flush();
  assert.ok(tab.classes.has('account-running-current'));assert.equal(tab.badge.textContent,'7');
  h.context.state.selectedId='account-0';
  for(let cycle=0;cycle<3;cycle++){
    for(const state of ['loading','unknown','confirming-login','offline']){
      update(state,'neutral');assert.ok(tab.classes.has('account-running'),state);
    }
    update('connected','normal');assert.ok(tab.classes.has('account-running'));
  }
  for(const state of ['login-required','error','closed','dormant']){
    update('unknown','neutral');update(state,'neutral');
    assert.ok(tab.classes.has('account-not-running'),state);
    update('offline','neutral');assert.ok(tab.classes.has('account-not-running'));
    update('running','normal');assert.ok(tab.classes.has('account-running'));
  }
});

test('网络加载失败保留就绪颜色，移除后重新打开的账号从未就绪开始',()=>{
  const h=harness(),id='account-4',tab=h.tabs.get(id);
  const receive=status=>{h.receive({accountId:id,accountState:status});h.flush();};
  const resolve=require('../src/account-status.cjs').resolveAccountStatus;
  receive(resolve({viewExists:true,pageReady:true,pageReadySource:'application-ui'}));
  receive(resolve({viewExists:true,error:'页面加载失败',networkLoadFailure:true}));
  assert.ok(tab.classes.has('account-running'));assert.equal(tab.attributes.get('data-account-status'),'error');
  const account=h.context.state.accounts.find(a=>a.id===id);
  h.context.state.accounts=h.context.state.accounts.filter(a=>a!==account);
  vm.runInContext('refreshAccountIndicators()',h.context);
  h.context.state.accounts.push(account);
  receive(resolve({viewExists:true,loading:true}));
  assert.ok(tab.classes.has('account-not-running'));
  receive(resolve({viewExists:true,pageReady:true,pageReadySource:'application-ui'}));
  receive(resolve({viewExists:true,error:'权限错误'}));
  assert.ok(tab.classes.has('account-not-running'));
});

test('36账号密集来信在无动画帧时同步更新计数，同任务只刷新变化账号和平台角标一次',()=>{
  const h=harness();
  for(let i=1;i<=250;i++)for(const id of ['account-3','account-18'])h.receive({accountId:id,observedNewMessages:i,nativeUnread:{state:'ready',source:'whatsapp-native',count:i}});
  assert.equal(h.context.accountUnread.get('account-3'),250,'数据更新不等待动画帧');
  assert.equal(h.context.state.runtime.newMessages,undefined,'不建立本地来信计数');
  assert.equal(h.microtasks.length,1);assert.equal(h.tabs.get('account-3').badge,null);
  h.flush();
  assert.deepEqual(h.stats(),{allQueries:0,sidebarRenders:1});
  for(const [id,tab]of h.tabs)assert.equal(tab.visits,['account-3','account-18'].includes(id)?1:0);
  assert.equal(h.tabs.get('account-3').badge.textContent,'99+');
  assert.match(h.tabs.get('account-3').badge.attributes.get('title'),/250/);
  assert.equal(h.tabs.get('account-18').badge.textContent,'99+');
  assert.equal(h.microtasks.length,0);
});

test('Signal 原生未读 5 和 0 更新账号角标及平台栏',()=>{
  const h=harness(),id='account-3';
  h.context.state.accounts.find(account=>account.id===id).platform='signal';
  const update=count=>{h.receive({accountId:id,nativeUnread:{source:'signal-native',state:'ready',count}});h.flush();};
  update(5);
  assert.equal(h.tabs.get(id).badge?.textContent,'5');
  assert.match(h.tabs.get(id).badge.attributes.get('title'),/Signal.*5/);
  update(0);
  assert.equal(h.tabs.get(id).badge,null);
  assert.equal(h.stats().sidebarRenders,2);
});

test('后续IPC任务仍提交最新角标，相同未读不改DOM或平台栏并保留节点',()=>{
  const h=harness(),id='account-3';
  const update=count=>h.receive({accountId:id,observedNewMessages:count,nativeUnread:{state:'ready',source:'whatsapp-native',count}});
  update(1);h.flush();const badge=h.tabs.get(id).badge,tab=h.tabs.get(id),writes=h.domWrites();
  for(let i=0;i<20;i++)update(1);
  assert.equal(h.microtasks.length,1);h.flush();
  assert.equal(h.domWrites(),writes);assert.equal(h.stats().sidebarRenders,1);
  assert.equal(h.tabs.get(id),tab);assert.equal(tab.badge,badge);
  update(2);assert.equal(h.context.accountUnread.get(id),2);assert.equal(badge.textContent,'1');h.flush();
  assert.equal(tab.badge,badge);assert.equal(badge.textContent,'2');assert.equal(h.stats().sidebarRenders,2);
});

test('平台计数不可用和待同步显示问号，不退回本地计数或伪零',()=>{
  const h=harness(),id='account-3';h.receive({accountId:id,nativeUnread:{state:'ready',source:'whatsapp-native',count:2}});h.flush();
  const tab=h.tabs.get(id),badge=tab.badge;
  h.receive({accountId:id,nativeUnread:{state:'unavailable'},observedNewMessages:8});h.flush();
  assert.equal(tab.badge,badge);assert.equal(tab.badge.textContent,'?');assert.match(tab.badge.attributes.get('title'),/未读同步暂不可用/);
  assert.equal(h.context.state.runtime.newMessages,undefined);assert.equal(h.stats().sidebarRenders,2);
  h.receive({accountId:id,nativeUnread:{state:'waiting'}});h.flush();assert.equal(tab.badge.textContent,'?');assert.match(tab.badge.attributes.get('title'),/未读同步中/);
  h.receive({accountId:id,nativeUnread:{state:'ready',source:'telegram-native',count:0}});h.flush();
  assert.equal(tab.badge,null);assert.equal(h.context.accountUnread.has(id),false);assert.equal(h.stats().sidebarRenders,3);
});

test('合并刷新以当前状态为准，关闭、删除、筛选和切换账号不恢复旧角标或选中态',()=>{
  const h=harness(),id='account-3';h.receive({accountId:id,nativeUnread:{state:'ready',count:8}});
  h.context.state.accounts.find(account=>account.id===id).isOff=true;h.context.state.selectedId=id;
  h.flush();const tab=h.tabs.get(id);assert.equal(tab.badge,null);assert.equal(tab.classes.has('active'),true);
  h.context.state.accounts=h.context.state.accounts.filter(account=>account.id!==id);
  h.context.state.selectedId='account-0';
  h.receive({accountId:id,nativeUnread:{state:'ready',count:9}});h.tabs.delete(id);h.flush();assert.equal(h.context.accountUnread.has(id),false);
  h.tabs.delete('account-18');h.receive({accountId:'account-18',nativeUnread:{state:'ready',count:4}});h.flush();assert.equal(h.context.accountUnread.get('account-18'),4);
  assert.equal(h.stats().allQueries,0);
});
