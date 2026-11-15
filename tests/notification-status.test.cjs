'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');
const index=fs.readFileSync(require.resolve('../src/renderer/index.html'),'utf8');
const defaultText='选择后立即保存；后台通知仅在未查看对应聊天时显示',blockedText='最近一次系统通知被 Windows 阻止，请检查 Windows 的系统通知设置。',failedText='最近一次系统通知未能送达，请查看本地日志。';
function harness(){
  const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',checked:false,textContent:'',hidden:false});return nodes.get(id);};
  Object.defineProperty(node('setting-message-notice-status'),'innerHTML',{set(){assert.fail('通知状态必须使用纯文本渲染');}});
  const noop=()=>{},scope={state:{accounts:[],settings:{translationTool:{from:'auto',to:'zh'}},runtime:{},selectedId:null},translationServiceKey:null,localeInitialized:true,contextMenu:null,accountUnread:new Map(),activePlatformFamily:'all',settingsDirty:false,autoLaunchTouched:false,lastSelectedId:null,blockedChatAction:null,currentView:{},renderSnapshots:new Map(),$:selector=>node(selector.slice(1)),t:value=>value,options:()=>'',selectedAccount:noop,applyTheme:noop,renderSidebarApps:noop,renderPlatforms:noop,renderAccounts:noop,renderReplies:noop,renderServiceStatus:noop,renderAbout:noop,renderSelectedAccount:noop,renderToolLanguages:noop,invalidateToolTranslation:noop,refreshContextMenu:noop,scheduleView:noop,renderTranslationProviderFields:noop,renderVoiceServiceFields:noop};
  function section(start,end){const first=source.indexOf(start),last=source.indexOf(end,first);assert.ok(first>=0&&last>first);return source.slice(first,last);}
  scope.microphonePermissions={refresh:noop};
  scope.serviceSettings=require('./fixtures/service-settings-double.cjs')(node);
  vm.runInNewContext(section('function renderChanged(','function setAttribute(')+section('function updateState(','function renderSidebarApps(')+section('function fillSettings(','function renderAbout('),scope);
  const snapshot=failure=>({accounts:[],platforms:[],groups:[],quickReplies:[],selectedId:null,settings:{messageNotice:'always',messageSound:true,theme:'light',translation:{},translationTool:{from:'auto',to:'zh'},ai:{}},runtime:{notificationFailure:failure}});
  return {scope,node,update:failure=>scope.updateState(snapshot(failure))};
}
test('现有系统通知设置说明具有独立状态节点，不增加按钮或输入项',()=>{
  assert.match(index,/<label for="setting-message-notice">新消息系统弹框通知<\/label><p id="setting-message-notice-status" role="status">选择后立即保存；后台通知仅在未查看对应聊天时显示<\/p>/);
  assert.equal((index.match(/id="setting-message-notice-status"/g)||[]).length,1);
});
test('系统通知失败按代码显示最近状态，恢复null后回到原说明且不宣称送达',()=>{
  const ui=harness();ui.update(null);assert.equal(ui.node('setting-message-notice-status').textContent,defaultText);
  ui.update({code:'HRESULT_803E0114',at:'2026-10-27T00:00:00.000Z'});assert.equal(ui.node('setting-message-notice-status').textContent,blockedText);
  for(const code of ['NOT_SUPPORTED','UNAVAILABLE','HRESULT_80070005']){ui.update({code,at:'2026-10-27T00:00:01.000Z'});assert.equal(ui.node('setting-message-notice-status').textContent,failedText);}
  ui.update(null);assert.equal(ui.node('setting-message-notice-status').textContent,defaultText);
});
test('通知状态在settingsDirty时仍更新且不覆盖未保存字段、Key或保存意图',()=>{
  const ui=harness();ui.update(null);ui.scope.settingsDirty=true;ui.scope.autoLaunchTouched=true;
  ui.node('setting-message-notice').value='off';ui.node('setting-theme').value='dark';ui.node('setting-message-sound').checked=false;ui.node('setting-ai-key').value='unsaved-public-fixture-key';
  for(const failure of [{code:'HRESULT_803E0114'},null]){
    ui.update(failure);assert.equal(ui.node('setting-message-notice-status').textContent,failure?blockedText:defaultText);
    assert.equal(ui.node('setting-message-notice').value,'off');assert.equal(ui.node('setting-theme').value,'dark');assert.equal(ui.node('setting-message-sound').checked,false);assert.equal(ui.node('setting-ai-key').value,'unsaved-public-fixture-key');assert.equal(ui.scope.settingsDirty,true);assert.equal(ui.scope.autoLaunchTouched,true);
  }
});
test('错误字符串和额外错误内容不进入HTML或界面文案',()=>{
  const ui=harness(),unsafe='<img src=x onerror="globalThis.injected=true">';
  ui.update({code:unsafe,error:unsafe,at:unsafe});assert.equal(ui.node('setting-message-notice-status').textContent,failedText);assert.equal(ui.scope.injected,undefined);
});

test('通知onchange仅提交通知字段，保存中及失败后均保留其他脏表单和编辑版本',async()=>{
  const ui=harness(),calls=[];ui.update(null);ui.scope.settingsDirty=true;ui.scope.settingsEditRevision=7;ui.scope.autoLaunchTouched=true;
  ui.node('setting-theme').value='dark';ui.node('setting-ai-key').value='public-unsaved-key';
  ui.scope.run=fn=>fn;let reject=false;
  ui.scope.mutate=async(action,payload)=>{calls.push({action,payload:{...payload}});assert.equal(ui.node('setting-message-notice').disabled,true);if(reject)throw Error('Public save rejected');ui.scope.state.settings.messageNotice=payload.messageNotice;return{settings:{messageNotice:payload.messageNotice}};};
  const start=source.indexOf("  $('#settings-form').oninput ="),end=source.indexOf("  $('#setting-auto-launch').onchange",start);assert.ok(start>=0&&end>start);vm.runInNewContext(source.slice(start,end),ui.scope);
  ui.node('setting-message-notice').value='off';ui.node('settings-form').oninput({target:{id:'setting-message-notice',closest:()=>null}});await ui.node('setting-message-notice').onchange();
  assert.deepEqual(calls,[{action:'setMessageNotice',payload:{messageNotice:'off'}}]);assert.equal(ui.scope.settingsEditRevision,7);assert.equal(ui.scope.settingsDirty,true);assert.equal(ui.scope.autoLaunchTouched,true);assert.equal(ui.node('setting-theme').value,'dark');assert.equal(ui.node('setting-ai-key').value,'public-unsaved-key');assert.equal(ui.node('setting-message-notice').disabled,false);
  reject=true;ui.node('setting-message-notice').value='always';await assert.rejects(ui.node('setting-message-notice').onchange(),/save rejected/);assert.equal(ui.node('setting-message-notice').value,'off');assert.equal(ui.node('setting-message-notice').disabled,false);assert.equal(ui.scope.settingsDirty,true);assert.equal(ui.node('setting-ai-key').value,'public-unsaved-key');
});
