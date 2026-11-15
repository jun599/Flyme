'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');

function harness() {
  const frames=[],tabs=new Map();let allQueries=0,sidebarRenders=0;
  function element(id) {
    const classes=new Set(),attributes=new Map();let badge=null;
    return {dataset:{selectAccount:id},visits:0,
      classList:{contains:name=>classes.has(name),toggle:(name,value)=>value?classes.add(name):classes.delete(name)},
      getAttribute:name=>attributes.get(name),setAttribute:(name,value)=>attributes.set(name,String(value)),
      querySelector:selector=>selector==='.unread-badge'?badge:null,
      insertBefore:item=>{badge=item;item.remove=()=>{badge=null;};},
      get badge(){return badge;},classes,attributes};
  }
  const accounts=Array.from({length:36},(_,i)=>({id:'account-'+i,name:'Public account '+i,platform:'whatsapp',isOff:false}));
  accounts.forEach(account=>tabs.set(account.id,element(account.id)));
  const list={querySelectorAll:()=>{allQueries++;for(const item of tabs.values())item.visits++;return [...tabs.values()];},querySelector:selector=>{const id=selector.match(/="([^"]+)"/)[1],item=tabs.get(id);if(item)item.visits++;return item||null;}};
  const context=vm.createContext({state:{accounts,selectedId:'account-0',runtime:{accountStates:{},newMessages:{},nativeUnread:{}}},accountUnread:new Map(),selectedDragAccounts:new Set(),
    window:{FreeAccountStatus:require('../src/account-status.cjs')},document:{createElement:()=>({textContent:'',attributes:new Map(),getAttribute(name){return this.attributes.get(name);},setAttribute(name,value){this.attributes.set(name,String(value));}})},
    $:selector=>{assert.equal(selector,'#account-list');return list;},CSS:{escape:value=>value},requestAnimationFrame:callback=>{frames.push(callback);return frames.length-1;},
    renderSidebarApps:()=>sidebarRenders++});
  const a=source.indexOf('function toggleClass('),b=source.indexOf('const collapsedGroups',a);
  const c=source.indexOf('function displayUnreadCount('),d=source.indexOf('async function playMessageSound(',c);
  const e=source.indexOf('window.free.onView(view => {'),f=source.indexOf('\n    });\n    updateState(await',e);
  assert.ok(a>0&&b>a&&c>0&&d>c&&e>0&&f>e);
  vm.runInContext(source.slice(a,b)+source.slice(c,d)+'\nglobalThis.receive=view=>{'+source.slice(e+'window.free.onView(view => {'.length,f)+'\n};',context);
  return {context,tabs,frames,receive:context.receive,flush:()=>{const pending=frames.splice(0);for(const callback of pending)callback();},stats:()=>({allQueries,sidebarRenders})};
}

test('36账号密集来信同步更新真实计数，同帧只刷新变化账号，平台角标只合并一次',()=>{
  const h=harness();
  for(let i=1;i<=250;i++)for(const id of ['account-3','account-18'])h.receive({accountId:id,observedNewMessages:i,nativeUnread:{state:'ready',source:'whatsapp-native',count:i}});
  assert.equal(h.context.accountUnread.get('account-3'),250,'数据更新不等待动画帧');
  assert.equal(h.context.state.runtime.newMessages['account-18'],250);
  assert.equal(h.frames.length,1);assert.equal(h.tabs.get('account-3').badge,null);
  h.flush();
  assert.deepEqual(h.stats(),{allQueries:0,sidebarRenders:1});
  for(const [id,tab]of h.tabs)assert.equal(tab.visits,['account-3','account-18'].includes(id)?1:0);
  assert.equal(h.tabs.get('account-3').badge.textContent,'99+');
  assert.match(h.tabs.get('account-3').badge.attributes.get('title'),/250/);
  assert.equal(h.tabs.get('account-18').badge.textContent,'99+');
});

test('相同计数的未读来源和账号检测状态变化仍刷新，不重新生成平台栏',()=>{
  const h=harness(),id='account-3';h.receive({accountId:id,observedNewMessages:2,nativeUnread:{state:'ready',source:'whatsapp-native',count:2}});h.flush();
  h.receive({accountId:id,nativeUnread:{state:'unavailable'},accountState:{...require('../src/account-status.cjs').resolveAccountStatus({viewExists:true,pageReady:true,pageReadySource:'application-ui'}),messageDetectionPaused:true}});h.flush();
  const tab=h.tabs.get(id);assert.match(tab.badge.attributes.get('title'),/本地观察到的 2/);assert.match(tab.attributes.get('title'),/未读同步暂不可用/);
  assert.equal(tab.attributes.get('data-message-detection'),'paused');assert.equal(tab.classes.has('account-message-paused'),true);
  assert.equal(h.stats().sidebarRenders,1);
  h.receive({accountId:id,nativeUnread:{state:'ready',source:'telegram-native',count:0}});h.flush();
  assert.equal(tab.badge,null);assert.equal(h.context.accountUnread.has(id),false);assert.equal(h.stats().sidebarRenders,2);
});

test('合并刷新以当前状态为准，关闭、删除、筛选和切换账号不恢复旧角标或选中态',()=>{
  const h=harness(),id='account-3';h.receive({accountId:id,observedNewMessages:8});
  h.context.state.accounts.find(account=>account.id===id).isOff=true;h.context.state.selectedId=id;
  h.flush();const tab=h.tabs.get(id);assert.equal(tab.badge,null);assert.equal(tab.classes.has('active'),true);
  h.context.state.accounts=h.context.state.accounts.filter(account=>account.id!==id);
  h.context.state.selectedId='account-0';
  h.receive({accountId:id,observedNewMessages:9});h.tabs.delete(id);h.flush();assert.equal(h.context.accountUnread.has(id),false);
  h.tabs.delete('account-18');h.receive({accountId:'account-18',observedNewMessages:4});h.flush();assert.equal(h.context.accountUnread.get('account-18'),4);
  assert.equal(h.stats().allQueries,0);
});
