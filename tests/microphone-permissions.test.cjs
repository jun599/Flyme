'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {ViewPermissions,microphoneSystemMessage}=require('../src/permissions.cjs');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
const statusSource=source.slice(source.indexOf('function microphonePermissionStatus('),source.indexOf('const actions={',source.indexOf('function microphonePermissionStatus(')));
const actionSource=source.slice(source.indexOf('  getMicrophonePermission:'),source.indexOf('  parseProxyInput:',source.indexOf('  getMicrophonePermission:')));
function mainFixture(){
  const account={id:'a',isOff:false};let url='https://chat.example/one',reloads=0;
  const contents={id:11,isDestroyed:()=>false,getURL:()=>url,isLoadingMainFrame:()=>false,reload(){reloads++;record.navigationRevision++;}};
  const record={view:{webContents:contents},navigationRevision:1,permissions:new ViewPermissions(contents,()=>true)};
  const scope={accountById:id=>{assert.equal(id,'a');return account;},store:{state:{selectedId:'a'}},views:new Map([['a',record]]),systemPreferences:{getMediaAccessStatus:()=> 'granted'},microphoneSystemMessage,reportView(){}};
  vm.runInNewContext(statusSource+'const actions={'+actionSource+'};globalThis.actions=actions;',scope);
  return {record,status:()=>scope.actions.getMicrophonePermission({accountId:'a'}),set:input=>scope.actions.setMicrophonePermission(input),navigate(next){record.permissions.navigate(next);url=next;record.navigationRevision++;},reloads:()=>reloads};
}
const payload=(status,allowed)=>({accountId:status.accountId,viewId:status.viewId,origin:status.origin,navigationRevision:status.navigationRevision,revision:status.revision,allowed});
test('同view A→B→A不能复活旧授权表单，缺少导航版本也不能授权',()=>{
  const h=mainFixture(),old=h.status();h.navigate('https://other.example/');h.navigate('https://chat.example/one');
  assert.equal(h.status().viewId,old.viewId);assert.equal(h.status().origin,old.origin);assert.notEqual(h.status().navigationRevision,old.navigationRevision);
  assert.throws(()=>h.set(payload(old,true)),/已变化/);assert.equal(h.status().allowed,false);
  const missing=payload(h.status(),true);delete missing.navigationRevision;assert.throws(()=>h.set(missing),/已变化/);
});
test('同源导航保留既有grant，但旧允许和旧撤销操作失效；权限变化另有版本',()=>{
  const h=mainFixture(),before=h.status();h.navigate('https://chat.example/two');assert.throws(()=>h.set(payload(before,true)),/已变化/);
  h.set(payload(h.status(),true));const granted=h.status();h.navigate('https://chat.example/three');assert.equal(h.status().allowed,true);
  assert.throws(()=>h.set(payload(granted,false)),/已变化/);assert.equal(h.reloads(),0);assert.equal(h.status().allowed,true);
  const oldPermission=h.status();h.record.permissions.revokeMicrophone();assert.equal(h.status().navigationRevision,oldPermission.navigationRevision);
  assert.throws(()=>h.set(payload(oldPermission,true)),/已变化/);assert.equal(h.status().allowed,false);
  h.set(payload(h.status(),true));h.set(payload(h.status(),false));assert.equal(h.reloads(),1);assert.equal(h.status().allowed,false);
});

const rendererSource=fs.readFileSync(require.resolve('../src/renderer/microphone-permissions.js'),'utf8');
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function rendererFixture(){
  const elements=new Map(),calls=[];
  for(const id of ['microphone-permissions','microphone-account','microphone-status','microphone-system','microphone-note','microphone-error','microphone-allow','microphone-revoke','microphone-check'])elements.set('#'+id,{textContent:'',hidden:false,disabled:false,open:false,attributes:{},listeners:new Map(),setAttribute(name,value){this.attributes[name]=value;},addEventListener(name,callback){this.listeners.set(name,callback);}});
  const state={selectedId:'a',accounts:[{id:'a',name:'Account A'},{id:'b',name:'Account B'}],runtime:{openAccountIds:['a','b']}};
  let view={accountId:'a',viewId:11,navigationRevision:1,microphonePermission:{origin:'https://chat.example',revision:0,available:true,allowed:false}};
  const window={},context={window,document:{querySelector:selector=>elements.get(selector)}};vm.runInNewContext(rendererSource,context);
  const controller=window.FreeMicrophonePermissions.create({getState:()=>state,getView:()=>view,invoke(action,input){return new Promise((resolve,reject)=>calls.push({action,input:JSON.parse(JSON.stringify(input)),resolve,reject}));}});
  const element=id=>elements.get('#'+id),status=(patch={})=>({...view.microphonePermission,accountId:view.accountId,viewId:view.viewId,navigationRevision:view.navigationRevision,systemMessage:'Public system status',...patch});
  return {state,calls,controller,element,status,view:()=>view,open(value){element('microphone-permissions').open=value;element('microphone-permissions').listeners.get('toggle')();},click(id){element(id).listeners.get('click')();},busy:()=>element('microphone-permissions').attributes['aria-busy']==='true',setView(value){view=value;controller.refresh();}};
}
test('面板关闭重开后旧check成功/失败及finally不能写状态或解除新请求busy',async()=>{
  for(const failOld of [false,true]){
    const h=rendererFixture();h.open(true);h.open(false);h.open(true);assert.equal(h.calls.length,2);assert.equal(h.busy(),true);
    if(failOld)h.calls[0].reject(Error('Old check failure'));else h.calls[0].resolve(h.status({allowed:true}));await settle();
    assert.equal(h.busy(),true);assert.equal(h.element('microphone-allow').disabled,true);assert.equal(h.element('microphone-error').hidden,true);assert.match(h.element('microphone-status').textContent,/尚未允许/);
    h.calls[1].resolve(h.status());await settle();assert.equal(h.busy(),false);assert.equal(h.element('microphone-allow').disabled,false);
  }
});
test('新导航使旧check失效，UI payload包含当前导航及权限版本；相同refresh不取消有效请求',async()=>{
  const h=rendererFixture();h.open(true);const stale=h.status();h.setView({...h.view(),navigationRevision:2,microphonePermission:{...h.view().microphonePermission,revision:5}});
  h.calls[0].resolve({...stale,allowed:true});await settle();assert.match(h.element('microphone-status').textContent,/尚未允许/);
  h.click('microphone-allow');assert.deepEqual(h.calls[1].input,payload(h.status(),true));h.controller.refresh();assert.equal(h.busy(),true);
  h.calls[1].resolve(h.status({allowed:true,revision:6}));await settle();assert.equal(h.busy(),false);assert.match(h.element('microphone-status').textContent,/已允许/);
});
test('旧change回执不能覆盖新账号或解锁新change；当前失败仍明确显示',async()=>{
  const h=rendererFixture();h.click('microphone-allow');const stale=h.status();h.state.selectedId='b';h.setView({...h.view(),accountId:'b',viewId:22});h.click('microphone-allow');
  h.calls[0].resolve({...stale,allowed:true,revision:1});await settle();assert.equal(h.busy(),true);assert.match(h.element('microphone-account').textContent,/Account B/);assert.match(h.element('microphone-status').textContent,/尚未允许/);
  h.calls[1].reject(Error('Current permission failure'));await settle();assert.equal(h.busy(),false);assert.equal(h.element('microphone-error').textContent,'Current permission failure');
});
test('关闭面板只废弃UI回执，不撤回已提交授权；重开check不受旧change失败影响',async()=>{
  const h=rendererFixture();h.click('microphone-allow');h.open(false);h.open(true);assert.deepEqual(h.calls.map(call=>call.action),['setMicrophonePermission','getMicrophonePermission']);
  h.calls[0].reject(Error('Old permission failure'));await settle();assert.equal(h.busy(),true);assert.equal(h.element('microphone-error').hidden,true);
  h.calls[1].resolve(h.status({allowed:true,revision:1}));await settle();assert.equal(h.busy(),false);assert.match(h.element('microphone-status').textContent,/已允许/);
});

test('官方账号直接显示默认允许，设备与系统状态单独报告；临时停用可恢复',async()=>{
  const h=rendererFixture();h.setView({...h.view(),microphonePermission:{...h.view().microphonePermission,automatic:true,allowed:true}});
  assert.match(h.element('microphone-status').textContent,/默认允许.*无需单独授权/);assert.equal(h.element('microphone-allow').disabled,true);assert.equal(h.element('microphone-revoke').disabled,false);assert.match(h.element('microphone-note').textContent,/重新打开.*仍默认允许/);
  assert.equal(h.calls.length,0,'Showing the default permission must not start a device check or capture');
  h.open(true);h.calls[0].resolve(h.status({systemMessage:'Windows 已阻止麦克风访问'}));await settle();assert.match(h.element('microphone-system').textContent,/Windows 已阻止/);
  h.setView({...h.view(),microphonePermission:{...h.view().microphonePermission,allowed:false,revision:1}});
  assert.match(h.element('microphone-status').textContent,/本次会话已停用/);assert.equal(h.element('microphone-allow').textContent,'恢复麦克风');assert.equal(h.element('microphone-allow').disabled,false);
});
