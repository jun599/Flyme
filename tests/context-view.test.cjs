'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../src/main.cjs'),'utf8');
function harness(){
  const flags={destroyed:false,visible:true,minimized:false,url:'https://web.whatsapp.com/',empty:false},rect={x:56,y:200,width:900,height:600};
  const contents={id:23,isDestroyed:()=>flags.destroyed,getURL:()=>flags.url,capturePage:async()=>({isEmpty:()=>flags.empty,toDataURL:()=> 'data:image/png;base64,fixture'})};
  const record={id:'a',navigationRevision:2,view:{webContents:contents,getBounds:()=>({...rect})}};
  const scope={quitting:false,nativeModalDepth:0,shown:true,currentView:record,store:{state:{selectedId:'a'}},views:new Map([['a',record]]),win:{isDestroyed:()=>false,isVisible:()=>flags.visible,isMinimized:()=>flags.minimized}};
  const begin=source.indexOf('async function captureCurrentView('),end=source.indexOf('function allowNavigation(',begin);vm.runInNewContext(source.slice(begin,end)+';this.capture=captureCurrentView;',scope);return{scope,flags,rect,record,contents};
}
test('菜单只捕获当前挂载网页的内存画面，隐藏/关闭态没有图片',async()=>{
  const h=harness(),result=await h.scope.capture({accountId:'a'});assert.equal(result.accountId,'a');assert.equal(result.viewId,23);assert.equal(result.navigationRevision,2);assert.equal(result.frame,'data:image/png;base64,fixture');assert.equal(h.scope.currentView,h.record);
  h.scope.currentView=null;assert.equal((await h.scope.capture({accountId:'a'})).frame,null);await assert.rejects(h.scope.capture({accountId:'b'}),/账号已变化/);
});

test('隐藏、最小化或原生弹窗状态在截图前拒绝，不绕过窗口可见性保护',async()=>{
  for(const change of [h=>h.flags.visible=false,h=>h.flags.minimized=true,h=>h.scope.nativeModalDepth=1]){
    const h=harness();let captures=0;h.contents.capturePage=async()=>{captures++;assert.fail('不可捕获非可见窗口');};change(h);
    await assert.rejects(h.scope.capture({accountId:'a'}),/当前网页尚未就绪/);assert.equal(captures,0);assert.equal(h.scope.currentView,h.record);
  }
});
test('截图等待期间账号、网页、导航、边界或原生弹窗变化拒绝旧画面',async()=>{
  for(const change of [h=>h.scope.store.state.selectedId='b',h=>h.flags.url+='next',h=>h.record.navigationRevision++,h=>h.rect.width++,h=>h.scope.nativeModalDepth++,h=>h.scope.currentView=null,h=>h.flags.destroyed=true,h=>h.scope.quitting=true,h=>h.flags.visible=false]){
    const h=harness();let release;h.contents.capturePage=()=>new Promise(r=>release=r);const pending=h.scope.capture({accountId:'a'});change(h);release({isEmpty:()=>false,toDataURL:()=>assert.fail('不能返回旧图')});await assert.rejects(pending,/网页已变化/);
  }
});
test('空图和捕获失败明确拒绝，保留原网页，不返回假成功',async()=>{
  const h=harness();h.flags.empty=true;await assert.rejects(h.scope.capture({accountId:'a'}),/无法保留/);assert.equal(h.scope.currentView,h.record);
  h.contents.capturePage=async()=>{throw Error('capture unavailable');};await assert.rejects(h.scope.capture({accountId:'a'}),/capture unavailable/);assert.equal(h.scope.currentView,h.record);
});

function menuHarness({capture=async()=>({frame:null}),decode=async()=>{},native=false,choice={id:'menu-refresh'}}={}) {
  const ui=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8'),panels=new Map(),calls=[],errors=[];
  const node=id=>{if(!panels.has(id))panels.set(id,{hidden:true,innerHTML:'',src:'',decode,querySelector:()=>null,removeAttribute(key){delete this[key];}});return panels.get(id);};
  const scope={menuSerial:0,contextMenu:null,state:{selectedId:'a',accounts:[{id:'a'},{id:'b'}]},document:{activeElement:null},setTimeout,clearTimeout,
    Image:class{decode(){return decode();}},$:node,t:s=>s,escapeHTML:s=>s,errorMessage:e=>e.message,usesNativeWindow:()=>native,workspaceVisible:()=>true,modalActive:false,selectedAccount:()=>({isOff:false}),
    syncView:async()=>{calls.push('visibility');},invoke:async(action,input)=>{calls.push(action);return action==='popupNativeContextMenu'?choice:capture(input);},
    clearContextFrame(){node('#context-view-frame').hidden=true;node('#context-view-frame').removeAttribute('src');},
    closeContextMenu(){scope.contextMenu=null;scope.menuSerial++;node('#account-context-menu').hidden=true;},
    positionContextPanel(panel){panel.hidden=false;},requestAnimationFrame:fn=>setTimeout(fn,0)};
  const start=ui.indexOf('async function openContextMenu('),end=ui.indexOf('\nfunction showContextSubmenu(',start);
  vm.runInNewContext(ui.slice(start,end),scope);
  return{scope,node,calls,errors,open:()=>scope.openContextMenu({kind:'account',id:'a',platform:'signal',x:0,y:0},'<button>刷新窗口</button>','',[{id:'menu-refresh',label:'重新启动 Signal',enabled:true}])};
}
const tick=()=>new Promise(setImmediate);

test('Signal 原生菜单不隐藏聊天窗口、不截图、不显示 HTML 遮罩',async()=>{
  const h=menuHarness({native:true});
  await h.open();
  assert.deepEqual(h.calls,['popupNativeContextMenu']);
  assert.equal(h.node('#context-view-frame').hidden,true);
  assert.equal(h.node('#account-context-menu').hidden,true);
  assert.equal(h.scope.contextMenu.covered,false);
  assert.equal(h.scope.contextMenu.nativeChoice.id,'menu-refresh');
});

test('Signal 原生菜单 Esc 或点外取消不执行动作、不改变窗口可见性',async()=>{
  const h=menuHarness({native:true,choice:null});
  assert.equal(await h.open(),null);
  assert.deepEqual(h.calls,['popupNativeContextMenu']);
  assert.equal(h.scope.contextMenu,null);
});

test('账号菜单在画面捕获失败后仍提供恢复操作，不等待网页重新加载',async()=>{
  const h=menuHarness({capture:async()=>{throw Error('public screenshot failure');}});
  const result=await h.open();assert.ok(result);assert.equal(h.node('#account-context-menu').hidden,false);
  assert.match(h.node('#account-context-menu').innerHTML,/刷新窗口/);assert.match(h.node('#account-context-menu').innerHTML,/预览/);
  assert.equal(h.node('#context-view-frame').hidden,true);assert.equal(h.scope.contextMenu.covered,true);
});

test('账号菜单在捕获或解码无响应时有界打开，迟到画面不覆盖新状态',async()=>{
  for(const phase of ['capture','decode']){
    let release,finished=false;const gate=new Promise(resolve=>{release=resolve;}),picture={frame:'data:image/png;base64,public',accountId:'a',viewId:1,url:'https://public.invalid',navigationRevision:1};
    const h=menuHarness({capture:()=>phase==='capture'?gate:Promise.resolve(picture),decode:()=>phase==='decode'?gate:Promise.resolve()});
    const pending=h.open().then(value=>{finished=true;return value;});
    try{await new Promise(resolve=>setTimeout(resolve,650));assert.equal(finished,true,phase+' must not block recovery menu');assert.equal(h.node('#account-context-menu').hidden,false);}
    finally{release(picture);await pending;}
    await tick();assert.equal(h.node('#context-view-frame').hidden,true);assert.equal(h.node('#context-view-frame').src,undefined);
  }
});

test('账号菜单打开不等待激活中的网页，账号变化和取消仍拒绝迟到菜单',async()=>{
  for(const change of ['account','cancel']){
    let release;const h=menuHarness({capture:()=>new Promise(resolve=>{release=resolve;})});const pending=h.open();await tick();
    assert.deepEqual(h.calls,['captureView'],'preview must not reactivate a loading account');
    if(change==='account')h.scope.state.selectedId='b';else h.scope.closeContextMenu();
    release({frame:null});await pending;assert.equal(h.node('#account-context-menu').hidden,true);
  }
});
