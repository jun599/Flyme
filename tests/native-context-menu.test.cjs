'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createNativeContextMenus}=require('../src/native-context-menu.cjs');

function fixture() {
  const state={selectedId:'signal-a',accounts:[{id:'signal-a',platform:'signal',isOff:false},{id:'signal-b',platform:'signal',isOff:false}],groups:[{id:'default',name:'默认'},{id:'team',platform:'signal',name:'A&B'}]};
  const menus=[],window={isDestroyed:()=>false,isVisible:()=>true,isMinimized:()=>false,getContentSize:()=>[1200,800]};
  let allowed=true;
  const controller=createNativeContextMenus({getWindow:()=>window,getState:()=>state,canPopup:()=>allowed,Menu:{buildFromTemplate(template){
    const menu={template,popup(options){this.options=options;},closePopup(owner){assert.equal(owner,window);this.closed=true;this.options.callback();}};
    menus.push(menu);return menu;
  }}});
  const input={kind:'account',id:'signal-a',platform:'signal',selectedId:'signal-a',serial:1,x:300,y:70,items:[{id:'menu-edit',label:'修改窗口',enabled:true},{label:'移动到分组',submenu:[{id:'menu-group',value:'team',label:'A&B',enabled:true}]}]};
  return {state,window,menus,controller,input,disallow:()=>{allowed=false;}};
}

test('native popup returns an action only after the native menu closes',async()=>{
  const h=fixture();let resolved=false;
  const pending=h.controller.popup(h.input).then(value=>{resolved=true;return value;});
  assert.equal(h.menus[0].options.window,h.window);
  h.menus[0].template[0].click();await Promise.resolve();assert.equal(resolved,false);
  h.menus[0].options.callback();assert.deepEqual(await pending,{id:'menu-edit'});
});

test('native Escape/outside cancellation and replacing a menu resolve without an action',async()=>{
  const h=fixture(),first=h.controller.popup(h.input);
  h.menus[0].options.callback();assert.equal(await first,null);
  const second=h.controller.popup({...h.input,serial:2});
  assert.deepEqual(h.controller.close({serial:1}),{closed:false});
  const third=h.controller.popup({...h.input,serial:3});
  assert.equal(await second,null);assert.equal(h.menus[1].closed,true);
  h.controller.close({serial:3});assert.equal(await third,null);
});

test('stale selection, removed account and hidden native presentation cannot run a menu action',async()=>{
  for(const change of [h=>h.state.selectedId='signal-b',h=>h.state.accounts.shift(),h=>h.disallow(),h=>h.window.isVisible=()=>false]){
    const h=fixture(),pending=h.controller.popup(h.input);change(h);
    h.menus[0].template[0].click();h.menus[0].options.callback();assert.equal(await pending,null);
  }
});

test('native grouping preserves literal ampersands and validates current group membership',async()=>{
  const h=fixture(),pending=h.controller.popup(h.input),item=h.menus[0].template[1].submenu[0];
  assert.equal(item.label,'A&&B');item.click();h.menus[0].options.callback();assert.deepEqual(await pending,{id:'menu-group',value:'team'});
  h.input.items[1].submenu[0].value='not-a-group';assert.throws(()=>h.controller.popup(h.input),/项目无效/);
});

test('native menu refuses web backgrounds, unknown actions and arbitrary Electron menu options',()=>{
  for(const change of [h=>h.state.accounts[0].platform='whatsapp',h=>h.input.items[0].id='shell',h=>h.input.items[0].role='quit',h=>h.input.items[0].accelerator='Ctrl+Q',h=>h.input.x=NaN]){
    const h=fixture();change(h);assert.throws(()=>h.controller.popup(h.input),/原生菜单|当前账号/);assert.equal(h.menus.length,0);
  }
});

test('disabled native items do not return an action',async()=>{
  const h=fixture();h.input.items[0].enabled=false;const pending=h.controller.popup(h.input);
  h.menus[0].template[0].click();h.menus[0].options.callback();assert.equal(await pending,null);
});

function renderer(choice,{stale=false}={}) {
  const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8'),calls=[],captured=[];
  const account={id:'signal-a',platform:'signal',groupId:'default',isOff:false};
  const scope={state:{selectedId:account.id,accounts:[account,{...account,id:'signal-b'}],groups:[{id:'default',name:'默认'},{id:'team',platform:'signal',name:'工作'}],settings:{}},pageSerial:0,contextMenu:null,
    usesNativeWindow:item=>item.platform==='signal',getPlatform:()=>({available:true}),platformAccounts:()=>scope.state.accounts,groupsFor:()=>scope.state.groups,
    $:()=>null,t:s=>s,html:s=>s,ui:(strings,...values)=>strings.map((part,index)=>part+(values[index]??'')).join(''),options:()=>'',window:{},run:fn=>fn,
    openContextMenu:async(target,primary,extra,items)=>{captured.push({target,items});scope.contextMenu={serial:1,native:true,nativeChoice:choice};if(stale)scope.state.selectedId='signal-b';return 1;},
    closeContextMenu:()=>{scope.contextMenu=null;calls.push(['close']);},
    requireCurrentAccount:id=>{assert.equal(id,scope.state.selectedId);},
    invoke:async(action,input)=>calls.push([action,input]),mutate:async(action,input)=>calls.push([action,input]),
    accountModal:async(...args)=>{assert.equal(scope.contextMenu,null);calls.push(['modal',...args]);},
    confirmCloseWindow:async id=>calls.push(['confirm-close',id]),confirmCloseAllWindows:async platform=>calls.push(['confirm-all',platform]),
    groupManager:async platform=>calls.push(['groups',platform]),showWorkspace:async()=>{},setTranslationPanel:()=>{},setPage:async()=>{},
    generateSmartReply:()=>{},openWorkspaceTools:()=>{},toast:()=>{},showModal:()=>{},confirmAction:()=>{},escapeHTML:s=>s,
  };
  const begin=source.indexOf('async function accountMenu('),end=source.indexOf('\nasync function groupContextMenu(',begin);
  vm.runInNewContext(source.slice(begin,end),scope);
  return {scope,calls,captured,open:()=>scope.accountMenu(account.id,{x:30,y:40})};
}

test('Signal native menu retains primary actions, local submenu, group choices and edge disabling',async()=>{
  const h=renderer({id:'menu-edit'});await h.open();
  const items=h.captured[0].items,primary=items.filter(item=>item.id).map(item=>item.id),extra=items.at(-1).submenu;
  assert.deepEqual(JSON.parse(JSON.stringify(primary)),['menu-refresh','menu-edit','menu-suspend','menu-remove','menu-close-all']);
  assert.deepEqual(JSON.parse(JSON.stringify(extra.filter(item=>item.id).map(item=>item.id))),['menu-open','menu-up','menu-down','menu-manual-translation','menu-manage-groups']);
  assert.equal(extra.find(item=>item.id==='menu-up').enabled,false);
  assert.equal(extra.find(item=>item.id==='menu-down').enabled,true);
  assert.deepEqual(JSON.parse(JSON.stringify(extra.at(-1).submenu.map(item=>item.value))),['default','team']);
  assert.deepEqual(h.calls,[['close'],['modal','signal','signal-a']]);
});

test('native selected action reuses existing navigation, suspension and grouping paths',async()=>{
  for(const [choice,expected] of [[{id:'menu-refresh'},'navigate'],[{id:'menu-suspend'},'suspendAccount'],[{id:'menu-remove'},'confirm-close'],[{id:'menu-close-all'},'confirm-all'],[{id:'menu-open'},'selectAccount'],[{id:'menu-down'},'moveAccount'],[{id:'menu-manage-groups'},'groups'],[{id:'menu-group',value:'team'},'moveAccounts']]){
    const h=renderer(choice);await h.open();assert.equal(h.calls[0][0],'close');assert.equal(h.calls[1][0],expected);
  }
});

test('renderer rejects stale native menu actions before opening a modal or mutating an account',async()=>{
  const h=renderer({id:'menu-edit'},{stale:true});await assert.rejects(h.open(),/账号已变化/);assert.equal(h.calls.length,0);
});
