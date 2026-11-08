'use strict';
// Production main/renderer, isolated profiles and public offline demo accounts.
// No real platform login, translator, system settings or outgoing network call.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),sourceIndex=process.argv.indexOf('--source'),sourceRoot=sourceIndex<0?root:path.resolve(process.argv[sourceIndex+1]);
const base=path.join(root,'output/translation-toggle-ui-20261101');fs.mkdirSync(base,{recursive:true});const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),runtime=path.join(output,'runtime'),entry=path.join(runtime,'resources/app');
const {Store}=require(path.join(sourceRoot,'src/core.cjs')),store=new Store(path.join(profile,'state.json'));
// Keep this offline switch/scope fixture independent of first-run defaults.
// The new Google/history/period defaults are checked by settings-defaults-ui.cjs.
store.saveSettings({translation:{provider:'none'},historyTranslation:false,removeEndpoint:false});
store.saveAccount({platform:'demo',name:'Public toggle A',translation:{incoming:true,outgoing:true,to:'zh',outgoingTo:'en'}});
store.saveAccount({platform:'demo',name:'Public toggle B',translation:{incoming:false,outgoing:true,to:'fr',outgoingTo:'es'}});
store.saveAccount({platform:'demo',name:'Public toggle C',translation:{incoming:true,outgoing:false,to:'zh',outgoingTo:'en'}});
store.saveAccount({platform:'demo',name:'Public disabled D',translation:{incoming:false,outgoing:false,to:'zh',outgoingTo:'en'}});
const[a,b,c,d]=store.state.accounts;
for(const [account,incoming,outgoing]of [[b,false,true],[c,true,false],[d,false,false]])store.saveConversationTranslation({accountId:account.id,conversationId:'demo-local',kind:'private',translation:{incoming,outgoing}});
store.saveConversationTranslation({accountId:c.id,conversationId:'demo-local',kind:'private',translation:{prohibitChinese:false}});
// This is an isolated pre-migration disk fixture, without a navigation overlay.
const legacyState=JSON.parse(fs.readFileSync(store.file,'utf8'));
delete legacyState._translationDirectionsVersion;
legacyState.selectedId=a.id;legacyState.currentPlatform='demo';legacyState.currentByPlatform.demo=a.id;
fs.writeFileSync(store.file,JSON.stringify(legacyState,null,2),'utf8');
const files=['src/core.cjs','src/renderer/index.html','src/renderer/styles.css','src/renderer/app.js','src/renderer/locales.js'],hashes=()=>Object.fromEntries(files.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(sourceRoot,file))).digest('hex')])),before=hashes();
function links(from,to){fs.mkdirSync(to,{recursive:true});for(const item of fs.readdirSync(from,{withFileTypes:true})){if(from===path.join(root,'runtime/resources')&&item.name==='app')continue;const x=path.join(from,item.name),y=path.join(to,item.name);item.isDirectory()?links(x,y):fs.copyFileSync(x,y);}}
links(path.join(root,'runtime'),runtime);fs.mkdirSync(entry,{recursive:true});fs.writeFileSync(path.join(entry,'package.json'),JSON.stringify({name:'isolated-translation-toggle',version:'1.0.0',main:'index.cjs'}));
fs.writeFileSync(path.join(entry,'index.cjs'),`'use strict';const{app}=require('electron');global.toggleBlocked=[];app.on('web-contents-created',(_event,wc)=>wc.session.webRequest.onBeforeRequest((details,callback)=>{const allowed=/^(?:file|data|about|blob):/.test(details.url);if(!allowed)global.toggleBlocked.push(new URL(details.url).origin);callback({cancel:!allowed});}));require(${JSON.stringify(path.join(sourceRoot,'src/main.cjs'))});`);
const checks=[],errors=[],screenshots=[],identities=[];let app,page,passed=false,error='';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));async function until(fn,label='condition'){const end=Date.now()+12000;let last;while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(e){last=e;}await wait(30);}throw last||Error(label+' timed out');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const account=async id=>(await state()).accounts.find(item=>item.id===id);
function pass(label){checks.push(label);console.log('PASS '+label);}
async function workspace(){await page.getByTestId('nav-workspace').click();await until(()=>page.evaluate(()=>currentView.chatStatus?.canCompose&&!!conversation().id),'demo context');if(await page.locator('#toggle-translation-quickbar').getAttribute('aria-expanded')!=='true')await page.locator('#toggle-translation-quickbar').click();await page.getByTestId('auto-translation-toggle').waitFor();}
async function launch(){
  const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('FREE_REBUILD_')||['ELECTRON_RUN_AS_NODE','NODE_OPTIONS','NODE_PATH'].includes(key))delete env[key];env.FREE_REBUILD_DATA_DIR=profile;
  app=await pw._electron.launch({executablePath:path.join(runtime,'electron.exe'),cwd:output,env,timeout:25000});page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
  await page.waitForURL('**/renderer/index.html');await page.waitForLoadState('load');await page.getByTestId('nav-home').waitFor();
  const identity=await app.evaluate(({app})=>({pid:process.pid,exe:process.execPath,appPath:app.getAppPath(),profile:app.getPath('userData'),session:app.getPath('sessionData')}));identities.push(identity);assert.equal(identity.appPath,entry);assert.equal(identity.profile,path.join(profile,'browser'));assert.equal(identity.session,path.join(profile,'browser'));await workspace();
}
async function close(){if(!app)return;assert.deepEqual(await app.evaluate(()=>global.toggleBlocked),[]);const child=app.process();await app.close();assert.equal(child.exitCode,0);app=null;}
async function select(id){await page.locator(`[data-select-account="${id}"] .account-tab-name`).click();await until(async()=>(await state()).selectedId===id);await until(()=>page.evaluate(()=>currentView.chatStatus?.canCompose&&!!conversation().id));}
async function expected(outgoing,incoming,to,outgoingTo){
  const enabled=outgoing||incoming;
  await until(async()=>{const value=await page.getByTestId('auto-translation-toggle').evaluate(input=>({checked:input.checked,mixed:input.indeterminate,aria:input.getAttribute('aria-checked')}));return value.checked===enabled&&value.mixed===false&&value.aria===String(enabled);},'combined translation state');
  assert.equal(await page.locator('#quick-translation-mixed,#account-translation-mixed').count(),0);assert.equal(await page.locator('#quick-to').inputValue(),to);assert.equal(await page.locator('#outgoing-to').inputValue(),outgoingTo);
}
async function edit(id){await page.locator(`[data-select-account="${id}"] .account-tab-name`).click({button:'right'});await page.locator('#menu-edit').click();await page.getByTestId('account-form').waitFor();}
async function saveAccount(){await page.getByTestId('account-save').click();await until(()=>page.locator('#modal').evaluate(node=>!node.open),'account saved');}
async function screenshot(name){await page.screenshot({path:path.join(output,name)});screenshots.push(name);}
async function layout(){const value=await page.locator('#translation-quickbar').evaluate(bar=>({width:bar.clientWidth,scrollWidth:bar.scrollWidth,cells:[...bar.querySelectorAll('.quick-language-cell')].map(cell=>({width:cell.clientWidth,scrollWidth:cell.scrollWidth,controls:[...cell.querySelectorAll('select,input')].map(x=>({width:x.getBoundingClientRect().width,height:x.getBoundingClientRect().height,right:x.getBoundingClientRect().right})),right:cell.getBoundingClientRect().right}))}));assert.equal(value.width,value.scrollWidth);for(const cell of value.cells){assert.ok(cell.scrollWidth<=cell.width);for(const item of cell.controls){assert.ok(item.width>=30&&item.height>=19);assert.ok(item.right<=cell.right);}}return value;}
(async()=>{
  await launch();await expected(true,true,'zh','en');
  for(const id of [b.id,c.id]){const saved=await account(id);assert.equal(saved.translation.incoming,true);assert.equal(saved.translation.outgoing,true);assert.equal(saved.chatSettings['demo-local'].translation.incoming,true);assert.equal(saved.chatSettings['demo-local'].translation.outgoing,true);}
  const disabled=await account(d.id);assert.equal(disabled.translation.incoming,false);assert.equal(disabled.translation.outgoing,false);assert.equal(disabled.chatSettings['demo-local'].translation.incoming,false);assert.equal(disabled.chatSettings['demo-local'].translation.outgoing,false);
  pass('startup-migrates-both-legacy-half-enabled-account-and-chat-settings-to-on-but-keeps-both-disabled');
  await page.getByTestId('auto-translation-toggle').uncheck();
  await until(async()=>{const saved=await account(a.id);return !saved.translation.outgoing&&!saved.translation.incoming;},'one combined switch writes both');
  await expected(false,false,'zh','en');pass('one-combined-switch-saves-incoming-and-outgoing-together');
  await page.evaluate(()=>{for(const [id,value]of [['quick-font-size','20'],['quick-font-color','#ff0000']]){const input=document.getElementById(id);input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));}});
  await until(async()=>{const saved=await state();return saved.sharedStyles.demo?.fontSize===20&&saved.sharedStyles.demo?.fontColor==='#ff0000';},'independent simultaneous style writes');
  assert.equal(await page.locator('#quick-font-size').inputValue(),'20');assert.equal(await page.locator('#quick-font-color').inputValue(),'#ff0000');pass('same-turn-size-and-color-changes-preserve-both-shared-values');
  assert.equal(await page.getByRole('checkbox',{name:'自动翻译',exact:true}).count(),1);
  assert.equal(await page.locator('#incoming-toggle,#outgoing-toggle,#setting-self-auto,#setting-self-manual').count(),0);
  for(const language of ['outgoing-to','quick-to'])assert.equal(await page.locator(`label[for="${language}"] input`).count(),0);
  assert.equal(await page.getByTestId('auto-translation-toggle').evaluate(input=>getComputedStyle(input).appearance),'none');
  assert.match(await page.locator('#quick-prohibit-chinese').evaluate(input=>input.closest('label').title),/独立生效.*日语、韩语/);
  pass('one-normal-accessible-control-without-mixed-state-language-checkboxes-or-obsolete-self-mode');
  await page.locator('#outgoing-to').selectOption('de');await until(async()=>(await account(a.id)).translation.outgoingTo==='de');await page.locator('#quick-to').selectOption('ja');await until(async()=>(await account(a.id)).translation.to==='ja');await expected(false,false,'ja','de');
  await page.getByTestId('auto-translation-toggle').check();await until(async()=>{const value=(await account(a.id)).translation;return value.incoming&&value.outgoing;});await expected(true,true,'ja','de');
  pass('language-edits-never-enable-translation-and-combined-toggle-preserves-both-languages');
  await page.locator('#translation-scope').selectOption('conversation');await expected(true,true,'ja','de');
  await page.getByTestId('auto-translation-toggle').uncheck();await until(async()=>{const value=(await account(a.id)).chatSettings['demo-local']?.translation;return value&&value.incoming===false&&value.outgoing===false;});await expected(false,false,'ja','de');
  const own=await account(a.id);assert.equal(own.translation.incoming,true);assert.equal(own.translation.outgoing,true);
  await page.locator('#translation-scope').selectOption('account');await expected(true,true,'ja','de');await page.locator('#translation-scope').selectOption('conversation');await expected(false,false,'ja','de');
  pass('combined-conversation-override-keeps-account-defaults-unchanged');
  await select(b.id);await expected(true,true,'fr','es');assert.equal(await page.locator('#quick-font-size').inputValue(),'20');assert.equal(await page.locator('#quick-font-color').inputValue(),'#ff0000');
  await page.locator('#quick-to').selectOption('de');await until(async()=>(await account(b.id)).translation.to==='de');await expected(true,true,'de','es');
  await edit(b.id);assert.equal(await page.getByTestId('account-auto-translation').evaluate(input=>input.indeterminate),false);await page.getByTestId('account-name').fill('Public migrated B renamed');await saveAccount();await expected(true,true,'de','es');
  assert.equal((await account(b.id)).translation.incoming,true);assert.equal((await account(b.id)).translation.outgoing,true);
  await select(c.id);await expected(true,true,'zh','en');await edit(c.id);assert.equal(await page.getByTestId('account-auto-translation').getAttribute('aria-checked'),'true');await page.getByTestId('account-name').fill('Public migrated C renamed');await saveAccount();await expected(true,true,'zh','en');
  pass('migrated-account-settings-stay-on-through-language-edits-and-name-only-saves');
  // Internal APIs keep the original two-field contract for adapters and fixtures.
  // Even such a runtime half value renders on and an ordinary form save unifies it.
  await page.evaluate(id=>mutate('saveAccount',{id,translation:{incoming:true,outgoing:false}}),c.id);await expected(false,true,'zh','en');await edit(c.id);assert.equal(await page.getByTestId('account-auto-translation').isChecked(),true);await page.getByTestId('account-name').fill('Public runtime C normalized');await saveAccount();assert.equal((await account(c.id)).translation.incoming,true);assert.equal((await account(c.id)).translation.outgoing,true);
  pass('internal-runtime-half-value-renders-as-on-and-name-only-form-save-unifies-both');
  await edit(c.id);await page.getByTestId('account-auto-translation').uncheck();assert.equal(await page.getByTestId('account-auto-translation').getAttribute('aria-checked'),'false');await saveAccount();await expected(false,false,'zh','en');
  pass('explicit-account-form-off-saves-both-disabled');
  assert.equal(await page.getByTestId('auto-translation-toggle').isEnabled(),true);assert.match(await page.locator('#quick-language').innerText(),/账号总开关已关闭.*所有聊天仅显示原文.*翻译区和入口隐藏.*单独设置保留/);
  await page.locator('#translation-scope').selectOption('conversation');await expected(false,false,'zh','en');assert.equal(await page.getByTestId('auto-translation-toggle').isDisabled(),true);assert.match(await page.getByTestId('auto-translation-toggle').getAttribute('title'),/账号总开关已关闭/);
  for(const id of ['quick-to','outgoing-to','quick-provider'])assert.equal(await page.locator('#'+id).isEnabled(),true,id+' remains editable');
  assert.equal(await page.locator('#quick-prohibit-chinese').isChecked(),true);assert.equal(await page.locator('#quick-prohibit-chinese').isDisabled(),true);assert.match(await page.locator('#quick-language').innerText(),/禁止发汉字：账号强制开启.*当前聊天不能关闭/);
  assert.equal((await account(c.id)).chatSettings['demo-local'].translation.prohibitChinese,false);assert.equal(await page.evaluate(()=>effectiveTranslation().prohibitChinese),true);
  const beforeBanChange=(await account(c.id)).chatSettings['demo-local'];
  await page.locator('#translation-scope').selectOption('account');assert.equal(await page.locator('#quick-prohibit-chinese').isEnabled(),true);await page.locator('#quick-prohibit-chinese').uncheck();await until(async()=>(await account(c.id)).translation.prohibitChinese===false);
  assert.deepEqual((await account(c.id)).chatSettings['demo-local'],beforeBanChange,'account ban changes retain the old chat policy and translation preferences');
  await page.locator('#translation-scope').selectOption('conversation');assert.equal(await page.locator('#quick-prohibit-chinese').isChecked(),false);assert.equal(await page.locator('#quick-prohibit-chinese').isEnabled(),true);
  await page.locator('#quick-prohibit-chinese').check();await until(async()=>(await account(c.id)).chatSettings['demo-local'].translation.prohibitChinese===true);assert.equal((await account(c.id)).translation.prohibitChinese,false);assert.equal(await page.evaluate(()=>effectiveTranslation().prohibitChinese),true);
  await page.locator('#quick-prohibit-chinese').uncheck();await until(async()=>(await account(c.id)).chatSettings['demo-local'].translation.prohibitChinese===false);
  pass('account-Chinese-ban-overrides-stored-chat-off-and-only-account-off-restores-editable-chat-strengthening');
  await page.locator('#quick-to').selectOption('fr');await until(async()=>(await account(c.id)).chatSettings['demo-local'].translation.to==='fr');await page.locator('#quick-provider').selectOption('openai');await until(async()=>(await account(c.id)).chatSettings['demo-local'].translation.provider==='openai');
  const retained=(await account(c.id)).chatSettings['demo-local'].translation;assert.equal(retained.incoming,true);assert.equal(retained.outgoing,true);await expected(false,false,'fr','en');
  pass('account-master-off-disables-only-conversation-auto-and-keeps-peer-preferences-and-other-fields-editable');
  await page.getByTestId('nav-settings').click();assert.match(await page.locator('#setting-history-note').innerText(),/仅账号自动翻译开启时生效.*关闭账号时不处理历史消息/);assert.equal(await page.locator('#setting-history').isEnabled(),true);assert.equal(await page.locator('#setting-history-manual').isEnabled(),true);await workspace();
  await page.locator('#translation-scope').selectOption('account');await expected(false,false,'zh','en');await page.getByTestId('auto-translation-toggle').check();await until(async()=>(await account(c.id)).translation.incoming&&(await account(c.id)).translation.outgoing);await page.locator('#translation-scope').selectOption('conversation');await expected(true,true,'fr','en');assert.equal(await page.getByTestId('auto-translation-toggle').isEnabled(),true);assert.equal(await page.locator('#quick-provider').inputValue(),'openai');assert.equal(await page.locator('#quick-prohibit-chinese').isChecked(),false);assert.match(await page.locator('#quick-language').innerText(),/当前聊天自动翻译开关：已开启/);
  await page.locator('#translation-scope').selectOption('account');await page.getByTestId('auto-translation-toggle').uncheck();await until(async()=>!(await account(c.id)).translation.incoming&&!(await account(c.id)).translation.outgoing);
  pass('reopening-account-master-restores-stored-peer-preference-and-history-remains-configurable-with-clear-priority');
  await select(a.id);assert.equal(await page.locator('#translation-scope').inputValue(),'account');await expected(true,true,'ja','de');await page.locator('#translation-scope').selectOption('conversation');await expected(false,false,'ja','de');pass('switching-accounts-restores-their-own-defaults-and-conversation-overrides');
  await screenshot('quickbar-switches-wide.png');
  for(const width of [1180,1080]){await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setContentSize(width,760),width);await until(()=>page.evaluate(width=>innerWidth===width,width));await layout();await screenshot('quickbar-switches-'+width+'.png');}
  await page.getByTestId('nav-ai').click();await page.locator('#page-workspace.ai-docked').waitFor();const docked=await layout();assert.ok(docked.width<700);await screenshot('quickbar-switches-ai-docked.png');await page.getByTestId('nav-workspace').click();
  pass('wide-minimum-window-and-AI-docked-container-layouts-keep-language-and-switch-controls-visible-with-no-overflow');
  await close();await launch();await page.locator('#translation-scope').selectOption('account');await expected(true,true,'ja','de');await page.locator('#translation-scope').selectOption('conversation');await expected(false,false,'ja','de');
  assert.equal(await page.locator('#quick-font-size').inputValue(),'20');assert.equal(await page.locator('#quick-font-color').inputValue(),'#ff0000');
  await page.locator('#conversation-reset').click();await until(async()=>!(await account(a.id)).chatSettings['demo-local']);await expected(true,true,'ja','de');
  await select(b.id);await expected(true,true,'de','es');await page.locator('#translation-scope').selectOption('conversation');await expected(true,true,'de','es');await select(c.id);await expected(false,false,'zh','en');await page.locator('#translation-scope').selectOption('conversation');await expected(false,false,'fr','en');assert.equal(await page.getByTestId('auto-translation-toggle').isDisabled(),true);assert.equal((await account(c.id)).chatSettings['demo-local'].translation.incoming,true);assert.equal((await account(c.id)).chatSettings['demo-local'].translation.outgoing,true);assert.equal(await page.locator('#quick-prohibit-chinese').isChecked(),false);assert.equal(await page.locator('#quick-prohibit-chinese').isEnabled(),true);assert.equal((await account(c.id)).translation.prohibitChinese,false);assert.equal((await account(c.id)).chatSettings['demo-local'].translation.prohibitChinese,false);await select(d.id);await expected(false,false,'zh','en');await page.locator('#translation-scope').selectOption('conversation');await expected(false,false,'zh','en');assert.equal(await page.locator('#quick-prohibit-chinese').isChecked(),true);assert.equal(await page.locator('#quick-prohibit-chinese').isDisabled(),true);
  pass('relaunch-keeps-migrated-account-chat-on-and-explicit-account-chat-off-values-without-cross-scope-change');
  assert.deepEqual(errors,[]);assert.deepEqual(hashes(),before);passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  try{await close();}catch(e){passed=false;error+='\n'+e.stack;process.exitCode=1;}
  const report={passed,checks,error,errors,sourceRoot,sourceBefore:before,sourceAfter:hashes(),output,profile,identities,screenshots,scope:'Production main/renderer with public offline demo and isolated profile; fixture DOM change events cover write races, Playwright clicks cover actual switch operation. No real platform login or remote API.',realDataTouched:false,externalMessages:false,installerBuilt:false};fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed,checks:checks.length,report:path.join(output,'results.json')}));
});
