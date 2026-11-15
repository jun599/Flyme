'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8').replaceAll('\r\n','\n');
const page=fs.readFileSync(require.resolve('../src/renderer/index.html'),'utf8');
const {autoLaunchPatch}=require('../src/renderer/settings-intent.js');
const copy=value=>JSON.parse(JSON.stringify(value));

// Execute only our renderer and authored DOM/IPC doubles: no Electron, webpages,
// Telegram scripts, network, real profiles or language-pack side effects.
function harness(settings={}) {
  const nodes=new Map(),node=selector=>{
    if(!nodes.has(selector))nodes.set(selector,{id:selector.slice(1),value:'',checked:false,disabled:false,hidden:true,textContent:'',innerHTML:'',dataset:{},closest:()=>null,querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},setAttribute(){},getAttribute(){return null;},classList:{contains:()=>false,toggle(){}}});
    return nodes.get(selector);
  };
  node('#setting-client-close-type').value='2';
  const serviceSettings=require('./fixtures/service-settings-double.cjs')(id=>node('#'+id));
  const calls=[],toasts=[];
  let saved={accounts:[{id:'A',name:'Public TG K',platform:'telegram-k',translation:{}},{id:'B',name:'Public other',platform:'whatsapp',translation:{}}],selectedId:'A',platforms:[],groups:[],quickReplies:[],runtime:{},settings:{clientShowType:1,clientCloseType:2,translation:{provider:'none'},translationTool:{from:'auto',to:'zh'},ai:{},...settings}};
  let gate=Promise.resolve();
  const tag=(strings,...values)=>strings.reduce((result,text,index)=>result+text+(values[index]??''),'');
  const context=vm.createContext({document:{querySelector:node,querySelectorAll:()=>[]},matchMedia:()=>({matches:false}),recordToast:(message,error)=>toasts.push({message,error:!!error}),window:{FreeServiceConfig:require('../src/service-config.js'),FreeServiceSettings:{create:()=>serviceSettings},FreeLocaleData:{messages:{}},FreeI18n:{createI18n:()=>({t:key=>key,ui:tag,html:value=>value})},FreeSettingsIntent:{autoLaunchPatch},free:{invoke:async(action,input)=>{
    assert.equal(action,'saveSettings');
    const payload=copy(input);calls.push({action,input:payload});await gate;
    saved={...saved,settings:{...saved.settings,...payload}};return copy(saved);
  }}}});
  assert.match(source,/\nstart\(\);\s*$/);
  vm.runInContext(fs.readFileSync(require.resolve('../src/renderer/microphone-permissions.js'),'utf8'),context);
  vm.runInContext(source.replace(/\nstart\(\);\s*$/,''),context);
  vm.runInContext(`localeInitialized=true;
    renderSidebarApps=renderPlatforms=renderAccounts=renderReplies=renderServiceStatus=renderToolLanguages=invalidateToolTranslation=renderAbout=refreshContextMenu=scheduleView=applyTheme=()=>{};
    cancelPendingChat=async()=>{};renderSelectedAccount=()=>renderTelegramLocalization();
    toast=(message,error)=>recordToast(message,error);`,context);
  function compile(pattern,wrap=false) {
    const match=source.match(pattern);assert.ok(match,'authored renderer handler must remain discoverable');
    return vm.runInContext((wrap?'run(':'(')+match[1]+')',context);
  }
  const submit=compile(/\$\('#settings-form'\)\.onsubmit = run\((async event => \{[\s\S]*?\n  \})\);/,true);
  const input=compile(/\$\('#settings-form'\)\.oninput = (event => \{[\s\S]*?\n  \});/);
  const view=compile(/window\.free\.onView\((view => \{[\s\S]*?\n    \})\);/);
  function push(next=saved){saved=copy(next);context.nextState=copy(next);vm.runInContext('updateState(nextState)',context);}
  push();
  return {node,calls,toasts,view,push,get saved(){return copy(saved);},get dirty(){return vm.runInContext('settingsDirty',context);},get revision(){return vm.runInContext('settingsEditRevision',context);},get status(){return node('#telegram-localization-status');},
    edit(id,value){const element=node('#'+id);if(typeof value==='boolean')element.checked=value;else element.value=value;if(id==='setting-tg-chinese-on')node('#setting-tg-chinese-off').checked=!value;if(id==='setting-tg-chinese-off')node('#setting-tg-chinese-on').checked=!value;input({target:element});},
    submit:()=>submit({preventDefault(){},currentTarget:{reportValidity:()=>true}}),
    delay(){let resolve,reject;gate=new Promise((a,b)=>{resolve=a;reject=b;});return {resolve,reject};}
  };
}

test('TG K汉化入口为默认关闭的布尔radio，说明官方包、保存、联网及partition范围',()=>{
  for(const[id,value]of [['on','true'],['off','false']])assert.match(page,new RegExp('id="setting-tg-chinese-'+id+'"[^>]*type="radio"[^>]*name="tg-chinese"[^>]*value="'+value+'"'));
  assert.match(page,/id="setting-tg-chinese-off"[^>]* checked/);
  assert.match(page,/保存后应用 Telegram 官方简体语言包（非 Free 历史词库），首次需联网/);
  assert.match(page,/数据分区彼此独立；同一分区内的 Telegram 多账号共享语言/);
  assert.match(page,/id="telegram-localization-status"[^>]*role="status"/);
  for(const persisted of [undefined,false,true]){
    const ui=harness(persisted===undefined?{}:{tgChinese:persisted});
    assert.equal(ui.node('#setting-tg-chinese-on').checked,persisted===true);
    assert.equal(ui.node('#setting-tg-chinese-off').checked,persisted!==true);
    assert.equal(ui.status.dataset.state,'waiting');assert.doesNotMatch(ui.status.textContent,/已确认使用/);
  }
});

test('修改radio只标记dirty，保存才提交现有tgChinese布尔键；开启关闭均可保存',async()=>{
  const ui=harness();ui.edit('setting-tg-chinese-on',true);
  assert.equal(ui.calls.length,0);assert.equal(ui.saved.settings.tgChinese,undefined);assert.equal(ui.dirty,true);
  await ui.submit();assert.equal(ui.calls[0].input.tgChinese,true);assert.equal(ui.saved.settings.tgChinese,true);assert.equal(ui.dirty,false);
  assert.equal(Object.hasOwn(ui.calls[0].input,'telegramLocalization'),false);
  ui.edit('setting-tg-chinese-off',true);assert.equal(ui.calls.length,1);await ui.submit();
  assert.equal(ui.calls[1].input.tgChinese,false);assert.equal(ui.saved.settings.tgChinese,false);assert.equal(ui.node('#setting-tg-chinese-off').checked,true);
});

test('onState及onView更新状态仍保留未保存radio、模型与Key，不将保存开关当完成',()=>{
  const ui=harness({tgChinese:false});ui.edit('setting-tg-chinese-on',true);ui.edit('setting-ai-key','public-unsaved-key');ui.edit('setting-ai-model','public-unsaved-model');
  const revision=ui.revision;ui.push({...ui.saved,runtime:{notificationFailure:{code:'public-failure'}}});
  ui.view({accountId:'A',viewId:1,navigationRevision:0,telegramLocalization:{state:'applying'}});
  assert.equal(ui.status.dataset.state,'applying');assert.match(ui.status.textContent,/正在应用/);assert.equal(ui.node('#setting-tg-chinese-on').checked,true);
  assert.equal(ui.node('#setting-ai-key').value,'public-unsaved-key');assert.equal(ui.node('#setting-ai-model').value,'public-unsaved-model');assert.equal(ui.dirty,true);assert.equal(ui.revision,revision);assert.equal(ui.calls.length,0);
  ui.view({accountId:'A',viewId:1,navigationRevision:0,telegramLocalization:{state:'ready',appliedLanguage:'zh-hans',baselineLanguage:'en',persisted:false}});
  assert.match(ui.status.textContent,/已确认使用.*简体中文/);assert.match(ui.status.textContent,/zh-hans.*基准语言：en.*尚未确认本地语言缓存保存/);assert.equal(ui.node('#setting-ai-key').value,'public-unsaved-key');
});

test('保存失败保留所有输入和dirty，解除保存按钮并明确报错，重试成功才推进状态',async()=>{
  const ui=harness({tgChinese:false});ui.edit('setting-tg-chinese-on',true);ui.edit('setting-ai-key','public-retained-key');
  const failed=ui.delay(),pending=ui.submit();assert.equal(ui.node('#settings-save').disabled,true);failed.reject(new Error('public-write-failed'));await pending;
  assert.equal(ui.saved.settings.tgChinese,false);assert.equal(ui.node('#setting-tg-chinese-on').checked,true);assert.equal(ui.node('#setting-ai-key').value,'public-retained-key');assert.equal(ui.dirty,true);assert.equal(ui.node('#settings-save').disabled,false);
  assert.deepEqual(ui.toasts,[{message:'public-write-failed',error:true}]);
  const retry=ui.delay(),second=ui.submit();retry.resolve();await second;assert.equal(ui.calls[1].input.tgChinese,true);assert.equal(ui.saved.settings.tgChinese,true);assert.equal(ui.dirty,false);
});

test('保存等待期间的新radio与Key不被返回状态覆盖，下一次保存提交最新值',async()=>{
  const ui=harness({tgChinese:false});ui.edit('setting-tg-chinese-on',true);const gate=ui.delay(),pending=ui.submit();assert.equal(ui.calls[0].input.tgChinese,true);
  ui.edit('setting-tg-chinese-off',true);ui.edit('setting-ai-key','public-new-key');
  ui.view({accountId:'A',viewId:1,navigationRevision:0,telegramLocalization:{state:'applying'}});gate.resolve();await pending;
  assert.equal(ui.saved.settings.tgChinese,true);assert.equal(ui.node('#setting-tg-chinese-on').checked,false);assert.equal(ui.node('#setting-tg-chinese-off').checked,true);assert.equal(ui.node('#setting-ai-key').value,'public-new-key');assert.equal(ui.dirty,true);assert.match(ui.toasts.at(-1).message,/新改动仍未保存/);
  await ui.submit();assert.equal(ui.calls[1].input.tgChinese,false);assert.equal(ui.calls[1].input.ai.apiKey,'public-new-key');assert.equal(ui.saved.settings.tgChinese,false);assert.equal(ui.dirty,false);
});

test('只读报告区分全部状态，未知或缺失报告不显示完成，原始原因仅按文本显示',()=>{
  const ui=harness({tgChinese:true});
  for(const state of ['waiting','applying','ready','restoring','off','manual','unavailable','error']){
    ui.view({accountId:'A',viewId:1,navigationRevision:0,telegramLocalization:{state,...(state==='ready'?{appliedLanguage:'zh-hans'}:{})}});
    assert.equal(ui.status.dataset.state,state);if(state!=='ready')assert.doesNotMatch(ui.status.textContent,/已确认使用/);
  }
  for(const report of [null,{}, {state:'constructor'},{state:'completed'}]){
    ui.view({accountId:'A',viewId:1,navigationRevision:0,telegramLocalization:report});assert.equal(ui.status.dataset.state,'waiting');assert.doesNotMatch(ui.status.textContent,/已确认使用/);
  }
  ui.view({accountId:'A',viewId:1,navigationRevision:0,telegramLocalization:{state:'error',reason:'<img src=x onerror=publicFixture>',persisted:false}});
  assert.match(ui.status.textContent,/<img src=x onerror=publicFixture>/);assert.equal(ui.status.innerHTML,'');assert.equal(ui.calls.length,0);
});

test('误报ready但缺少或不是zh-hans只显示等待；manual保留平台选择而非要求用户手动处理',()=>{
  const ui=harness({tgChinese:true});
  for(const appliedLanguage of [undefined,'en','zh','zh-Hans',null]){
    ui.view({accountId:'A',viewId:1,navigationRevision:0,telegramLocalization:{state:'ready',appliedLanguage}});
    assert.equal(ui.status.dataset.state,'waiting');assert.doesNotMatch(ui.status.textContent,/已确认使用.*简体中文/);
  }
  ui.view({accountId:'A',viewId:1,navigationRevision:0,telegramLocalization:{state:'manual',appliedLanguage:'en',persisted:false}});
  assert.equal(ui.status.dataset.state,'manual');assert.match(ui.status.textContent,/Telegram 自身的语言选择或更新，已保留；关闭再开启可重新接管/);
  assert.match(ui.status.textContent,/尚未确认本地语言缓存保存/);assert.doesNotMatch(ui.status.textContent,/需要手动处理|尚未持久保存/);
  ui.view({accountId:'A',viewId:1,navigationRevision:0,telegramLocalization:{state:'ready',appliedLanguage:'zh-hans'}});
  assert.equal(ui.status.dataset.state,'ready');assert.match(ui.status.textContent,/已确认使用.*简体中文/);
});

test('外账号报告不污染当前状态，新文档缺报告及切换账号均清除旧ready，非TGK说明支持边界',()=>{
  const ui=harness({tgChinese:true});
  const ready={accountId:'A',viewId:1,navigationRevision:0,telegramLocalization:{state:'ready',appliedLanguage:'zh-hans'}};
  ui.view(ready);assert.equal(ui.status.dataset.state,'ready');
  ui.view({accountId:'B',telegramLocalization:{state:'error'}});assert.equal(ui.status.dataset.state,'ready');
  ui.view({accountId:'A',viewId:1,navigationRevision:1});assert.equal(ui.status.dataset.state,'waiting');
  ui.view({...ready,navigationRevision:1});assert.equal(ui.status.dataset.state,'ready');
  ui.view({accountId:'A',viewId:2,navigationRevision:1});assert.equal(ui.status.dataset.state,'waiting');
  ui.view({...ready,viewId:2,navigationRevision:1});ui.push({...ui.saved,selectedId:'B'});assert.equal(ui.status.dataset.state,'unavailable');assert.match(ui.status.textContent,/仅支持 TG K版.*不适用/);
  ui.push({...ui.saved,selectedId:'A'});assert.equal(ui.status.dataset.state,'waiting');assert.doesNotMatch(ui.status.textContent,/已确认使用/);
  const closed=ui.saved;closed.accounts[0].isOff=true;ui.push(closed);ui.view(ready);assert.match(ui.status.textContent,/会话已关闭/);assert.notEqual(ui.status.dataset.state,'ready');
});
