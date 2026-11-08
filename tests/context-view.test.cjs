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
