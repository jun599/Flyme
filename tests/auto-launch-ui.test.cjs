'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {autoLaunchPatch}=require('../src/renderer/settings-intent.js');
const fs=require('node:fs'),vm=require('node:vm');
const rendererSource=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8').replaceAll('\r\n','\n');
// Compile our authored event handlers, with bounded DOM/native-call doubles.
// This does not load an original script, Electron, a real profile or any OS API.
function uiHarness(persisted=false){
  const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{id,value:'',checked:false,disabled:false,hidden:true,textContent:'',dataset:{},closest:()=>null});return nodes.get(id);};
  const values={'setting-theme':'light','setting-layout':'horizontal','setting-helper-style':'panel','setting-message-notice':'background','setting-client-show-type':'1','setting-client-close-type':'2','setting-translation-provider':'none','setting-ai-endpoint':'https://api.openai.com/v1','setting-locale':'zh-CN'};
  for(const[id,value]of Object.entries(values))node(id).value=value;node('setting-auto-launch').checked=persisted;
  const calls=[],toasts=[];let gate=Promise.resolve();
  const serviceSettings=require('./fixtures/service-settings-double.cjs')(node);
  const context=vm.createContext({serviceSettings,window:{FreeSettingsIntent:{autoLaunchPatch}},state:{settings:{autoLaunch:persisted,locale:'zh-CN'}},autoLaunchTouched:false,settingsDirty:false,settingsEditRevision:0,fillCount:0,$:selector=>node(selector.slice(1)),t:key=>key,toast:message=>toasts.push(message)});
  context.fillSettings=()=>{context.fillCount++;context.autoLaunchTouched=false;node('setting-auto-launch').checked=context.state.settings.autoLaunch;};
  context.mutate=async(action,input)=>{assert.equal(action,'saveSettings');const payload=JSON.parse(JSON.stringify(input));calls.push(payload);await gate;context.state.settings={...context.state.settings,...payload};return context.state;};
  context.invoke=async(action,input)=>{assert.equal(action,'setLocale');await gate;return {settings:{...context.state.settings,locale:input.locale}};};
  function compile(pattern){const match=rendererSource.match(pattern);assert.ok(match,'authored renderer event handler must remain discoverable');return vm.runInContext('('+match[1]+')',context);}
  const submit=compile(/\$\('#settings-form'\)\.onsubmit = run\((async event => \{[\s\S]*?\n  \})\);/);
  const input=compile(/\$\('#settings-form'\)\.oninput = (event => \{[\s\S]*?\n  \});/);
  const changed=compile(/\$\('#setting-auto-launch'\)\.onchange=(\(\)=>\{[^\n]*\});/);
  const localeChanged=compile(/\$\('#setting-locale'\)\.onchange=run\((async\(\)=>\{[\s\S]*?\n  \})\);/);
  return {context,node,calls,toasts,submit:()=>submit({preventDefault(){},currentTarget:{reportValidity:()=>true}}),edit(id,value){if(typeof value==='boolean')node(id).checked=value;else node(id).value=value;input({target:node(id)});if(id==='setting-auto-launch')changed();},localeChanged,delay(){let resolve,reject;gate=new Promise((a,b)=>{resolve=a;reject=b;});return {resolve,reject};}};
}
test('普通设置保存不携带系统自启字段，既有开关值不构成写系统授权',()=>{
  for(const persisted of [false,true])for(const checked of [false,true])assert.deepEqual(autoLaunchPatch({touched:false,checked,persisted}),{});
});
test('明确更改自启后只提交该意图，关和开均保留显式布尔值',()=>{
  assert.deepEqual(autoLaunchPatch({touched:true,checked:true,persisted:false}),{autoLaunch:true});
  assert.deepEqual(autoLaunchPatch({touched:true,checked:false,persisted:true}),{autoLaunch:false});
});
test('改后恢复原值不触发系统写入，不修改调用者状态',()=>{
  for(const persisted of [false,true]){const state={touched:true,checked:persisted,persisted},before=structuredClone(state);assert.deepEqual(autoLaunchPatch(state),{});assert.deepEqual(state,before);}
});
test('非法或缺失控件状态明确失败，不隐式转换成开启授权',()=>{
  for(const field of ['touched','checked','persisted'])for(const value of [undefined,null,1,'true',{}])assert.throws(()=>autoLaunchPatch({...{touched:true,checked:true,persisted:false},[field]:value}),/状态无效/);
});
test('实际保存handler普通保存不写自启；显式成功后清意图，后续普通保存不重复注册',async()=>{
  const ui=uiHarness();ui.edit('setting-theme','dark');await ui.submit();assert.equal(Object.hasOwn(ui.calls[0],'autoLaunch'),false);
  ui.edit('setting-auto-launch',true);await ui.submit();assert.equal(ui.calls[1].autoLaunch,true);assert.equal(ui.context.state.settings.autoLaunch,true);assert.equal(ui.context.autoLaunchTouched,false);assert.equal(ui.context.settingsDirty,false);
  await ui.submit();assert.equal(Object.hasOwn(ui.calls[2],'autoLaunch'),false);assert.equal(ui.node('settings-save').disabled,false);
});
test('实际保存handler失败保留checkbox、Key及意图，重试仍明确提交该更改',async()=>{
  const ui=uiHarness();ui.edit('setting-auto-launch',true);ui.edit('setting-ai-key','public-fixture-key');const gate=ui.delay(),pending=ui.submit();gate.reject(new Error('fixture native failure'));await assert.rejects(pending,/fixture native failure/);
  assert.equal(ui.context.state.settings.autoLaunch,false);assert.equal(ui.node('setting-auto-launch').checked,true);assert.equal(ui.node('setting-ai-key').value,'public-fixture-key');assert.equal(ui.context.autoLaunchTouched,true);assert.equal(ui.context.settingsDirty,true);assert.equal(ui.context.fillCount,0);assert.equal(ui.node('settings-save').disabled,false);assert.deepEqual(ui.toasts,[]);
  const retry=ui.delay(),second=ui.submit();retry.resolve();await second;assert.equal(ui.calls[1].autoLaunch,true);assert.equal(ui.context.state.settings.autoLaunch,true);
});
test('保存途中反向自启和新Key保持未保存，第二次保存提交最新意图而非旧快照',async()=>{
  const ui=uiHarness();ui.edit('setting-auto-launch',true);ui.edit('setting-ai-key','old-public-fixture-key');const gate=ui.delay(),pending=ui.submit();assert.equal(ui.calls.length,1);assert.equal(ui.calls[0].autoLaunch,true);
  ui.edit('setting-auto-launch',false);ui.edit('setting-ai-key','new-public-fixture-key');gate.resolve();await pending;
  assert.equal(ui.context.state.settings.autoLaunch,true);assert.equal(ui.node('setting-auto-launch').checked,false);assert.equal(ui.node('setting-ai-key').value,'new-public-fixture-key');assert.equal(ui.context.autoLaunchTouched,true);assert.equal(ui.context.settingsDirty,true);assert.equal(ui.context.fillCount,0);assert.match(ui.toasts.at(-1),/新改动仍未保存/);assert.equal(ui.node('settings-save').disabled,false);
  await ui.submit();assert.equal(ui.calls[1].autoLaunch,false);assert.equal(ui.calls[1].ai.apiKey,'new-public-fixture-key');assert.equal(ui.context.state.settings.autoLaunch,false);assert.equal(ui.context.settingsDirty,false);
});
test('实际事件中修改后改回省略字段，语言单key保存不清其他dirty和Key',async()=>{
  const ui=uiHarness();ui.edit('setting-auto-launch',true);ui.edit('setting-auto-launch',false);await ui.submit();assert.equal(Object.hasOwn(ui.calls[0],'autoLaunch'),false);
  ui.edit('setting-ai-key','unsaved-public-fixture-key');const revision=ui.context.settingsEditRevision;ui.edit('setting-locale','en-US');await ui.localeChanged();assert.equal(ui.context.state.settings.locale,'en-US');assert.equal(ui.node('setting-ai-key').value,'unsaved-public-fixture-key');assert.equal(ui.context.settingsDirty,true);assert.equal(ui.context.settingsEditRevision,revision);assert.equal(ui.node('setting-locale').disabled,false);
});

test('发送二次确认改说明后普通保存不回写隐藏旧字段，保留旧值与其他设置编辑',async()=>{
  for(const persisted of [false,true]){
    const ui=uiHarness();ui.context.state.settings.confirmSend=persisted;
    // A stale/disabled historical checkbox cannot overwrite the stored value.
    ui.node('setting-confirm-send').checked=!persisted;
    ui.edit('setting-theme','dark');ui.edit('setting-double-input',true);ui.edit('setting-remove-endpoint',true);
    await ui.submit();assert.equal(Object.hasOwn(ui.calls[0],'confirmSend'),false);assert.equal(ui.context.state.settings.confirmSend,persisted);assert.equal(ui.calls[0].theme,'dark');assert.equal(ui.calls[0].doubleInput,true);assert.equal(ui.calls[0].removeEndpoint,true);assert.equal(Object.hasOwn(ui.calls[0],'autoLaunch'),false);
  }
});

test('原发送确认控件复用为固定两步说明，不保留可点击的隐藏label开关',()=>{
  const html=fs.readFileSync(require.resolve('../src/renderer/index.html'),'utf8'),row=html.match(/<div class="setting-row"><div><span>发送翻译二次确认<\/span><p>([^<]+)<\/p><\/div><input id="setting-confirm-send"([^>]+)><\/div>/);assert.ok(row,'static explanation and historical control remain together');
  assert.match(row[2],/\bhidden\b/);assert.match(row[2],/\bdisabled\b/);assert.doesNotMatch(html,/<label for="setting-confirm-send"/);assert.match(row[1],/第一次发送只翻译/);assert.match(row[1],/第二次发送才提交/);assert.doesNotMatch(row[1],/关闭后.*直接提交译文/);
});
