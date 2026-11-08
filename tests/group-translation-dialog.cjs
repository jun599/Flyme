'use strict';
// Production renderer/main with an isolated local-demo profile. This exercises
// dialog lifecycle and persistence; it never contacts a platform or translator.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/group-translation-dialog');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),checks=[],errors=[],blockedNetwork=[],screenshots=[];
const sourceFiles=['src/main.cjs','src/core.cjs','src/preload.cjs','src/renderer/app.js','src/renderer/index.html','src/renderer/styles.css','src/renderer/i18n.js','src/renderer/locales.js'];
const hashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')])),sourceBefore=hashes();
let app,page,passed=false,error='';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label='group dialog condition',timeout=14000){let last;const end=Date.now()+timeout;while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(e){last=e;}await delay(30);}throw last||Error(label+' timed out');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const group=()=>page.getByTestId('account-group-translation');
const prompt=()=>page.getByTestId('account-group-dialog');
function pass(label){checks.push(label);console.log('PASS '+label);}
async function shot(name){await page.screenshot({path:path.join(output,name)});screenshots.push(name);}
async function closed(){await until(()=>page.locator('#modal').evaluate(node=>!node.open),'parent modal closed');}
async function promptClosed(){await until(()=>prompt().count().then(count=>count===0),'temporary group dialog removed');}
async function openAdd(){await page.getByTestId('nav-home').click();await page.getByTestId('platform-demo').getByRole('button').click();await page.getByTestId('account-form').waitFor();}
async function edit(id){await page.locator('[data-select-account="'+id+'"] .account-tab-name').click({button:'right'});await page.locator('#menu-edit').click();await page.getByTestId('account-form').waitFor();}
async function opening(){await group().click();await prompt().waitFor();assert.equal(await prompt().evaluate(node=>node.open),true);assert.equal(await page.locator('#modal').evaluate(node=>node.open),true);assert.equal(await page.getByTestId('account-form').count(),1);assert.equal(await group().isChecked(),false);}
async function fillPublicDraft(){
  await page.getByTestId('account-name').fill('Public unsaved group dialog');
  await page.getByTestId('account-outgoing-to').selectOption('en');await page.locator('#account-form [name=to]').selectOption('fr');
  await page.getByTestId('account-auto-translation').check();
  await page.getByTestId('proxy-enabled').check();await page.getByTestId('proxy-host').fill('127.0.0.1');await page.getByTestId('proxy-port').fill('45678');
  await page.locator('#account-form [name=proxyUsername]').fill('public-user');await page.locator('#account-form [name=proxyPassword]').fill('public-password');
}
const draftSnapshot=()=>page.locator('#account-form').evaluate(form=>Object.fromEntries(['name','outgoingTo','to','autoTranslation','proxyEnabled','proxyProtocol','proxyHost','proxyPort','proxyUsername','proxyPassword'].map(name=>{const field=form.elements[name];return[name,field.type==='checkbox'?field.checked:field.value];})));
(async()=>{
  const env={...process.env};for(const name of Object.keys(env))if(name.startsWith('FREE_REBUILD_')||['ELECTRON_RUN_AS_NODE','NODE_OPTIONS','NODE_PATH'].includes(name))delete env[name];env.FREE_REBUILD_DATA_DIR=profile;
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,timeout:25000});page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
  await app.context().route('**/*',route=>{const url=new URL(route.request().url());if(['file:','data:','blob:'].includes(url.protocol))return route.continue();blockedNetwork.push(url.origin+url.pathname);return route.abort();});
  await page.getByTestId('platform-demo').waitFor();assert.equal((await state()).accounts.length,0);
  await openAdd();await fillPublicDraft();const originalDraft=await draftSnapshot();
  await page.evaluate(()=>{window.publicGroupForm=document.querySelector('#account-form');});
  await opening();assert.equal(await page.getByTestId('account-form').evaluate(form=>form===window.publicGroupForm),true);
  assert.match(await prompt().innerText(),/群聊与频道文字.*所选翻译服务.*API 用量/s);
  assert.equal(await page.locator('#account-group-warning').count(),0);assert.equal((await state()).accounts.length,0);
  await shot('add-group-dialog-over-original-form.png');pass('new-account-opens-a-second-real-dialog-preserving-the-parent-form-and-not-saving');
  await page.keyboard.press('Escape');assert.equal(await prompt().evaluate(node=>node.open),true);assert.equal(await page.locator('#modal').evaluate(node=>node.open),true);assert.equal((await state()).accounts.length,0);
  pass('Escape-cannot-dismiss-or-accept-the-group-confirmation');
  await page.getByTestId('account-group-cancel').click();await promptClosed();assert.equal(await group().isChecked(),false);assert.deepEqual(await draftSnapshot(),originalDraft);assert.equal((await state()).accounts.length,0);
  pass('cancel-keeps-group-off-retains-name-language-translation-switch-and-public-proxy-drafts-and-saves-nothing');
  await opening();await page.getByTestId('account-group-accept').click();await promptClosed();assert.equal(await group().isChecked(),true);assert.deepEqual(await draftSnapshot(),originalDraft);assert.equal((await state()).accounts.length,0);
  pass('confirm-only-checks-the-form-switch-and-still-requires-account-save');
  await group().click();assert.equal(await group().isChecked(),false);assert.equal(await prompt().count(),0);await opening();await page.getByTestId('account-group-cancel').click();await promptClosed();assert.equal(await group().isChecked(),false);
  pass('turning-off-is-immediate-and-every-subsequent-off-to-on-transition-requires-confirmation');
  await page.locator('#modal-close').click();await closed();assert.equal((await state()).accounts.length,0);pass('closing-the-unsaved-parent-after-group-dialog-does-not-create-an-account');
  await openAdd();await page.getByTestId('account-name').fill('Public stale close draft');await opening();const closedAccept=await page.getByTestId('account-group-accept').elementHandle();
  await page.evaluate(()=>closeModal());await promptClosed();await closed();await closedAccept.evaluate(node=>node.click());assert.equal((await state()).accounts.length,0);
  pass('programmatic-parent-close-cleans-the-child-dialog-and-a-stale-accept-cannot-save-or-reopen-it');
  await openAdd();await page.getByTestId('account-name').fill('Public replaced draft');await opening();const replacedAccept=await page.getByTestId('account-group-accept').elementHandle();
  await page.evaluate(()=>showModal('Public replacement','<div class="modal-body" data-testid="public-replacement">Public replacement content</div>'));
  await promptClosed();assert.equal(await page.getByTestId('account-form').count(),0);await page.getByTestId('public-replacement').waitFor();await replacedAccept.evaluate(node=>node.click());
  assert.equal(await page.getByTestId('public-replacement').count(),1);assert.equal((await state()).accounts.length,0);await page.locator('#modal-close').click();await closed();
  pass('replacing-the-parent-modal-cleans-the-child-and-stale-accept-does-not-change-the-replacement');
  await openAdd();await page.getByTestId('account-name').fill('Public saved group account');await page.getByTestId('account-outgoing-to').selectOption('en');await page.locator('#account-form [name=to]').selectOption('fr');
  await opening();await page.getByTestId('account-group-accept').click();await promptClosed();assert.equal((await state()).accounts.length,0);await page.getByTestId('account-save').click();await closed();
  let saved=await state();const id=saved.selectedId;assert.equal(saved.accounts.length,1);assert.equal(saved.accounts[0].translation.group,true);assert.equal(saved.accounts[0].translation.to,'fr');assert.equal(saved.accounts[0].translation.outgoingTo,'en');assert.equal(saved.accounts[0].translation.from,'auto');
  pass('explicit-Save-persists-the-confirmed-group-setting-and-language-values-once-with-existing-auto-source-logic');
  await page.getByTestId('nav-workspace').click();await until(()=>page.evaluate(()=>currentView.chatStatus?.canCompose),'local demo ready');
  assert.equal(await page.locator('#outgoing-to').getAttribute('aria-label'),'对方语言');assert.equal(await page.locator('#quick-to').getAttribute('aria-label'),'我方语言');
  assert.equal(await page.getByRole('checkbox',{name:'自动翻译',exact:true}).count(),1);
  pass('quickbar-shows-counterparty-and-own-language-with-one-automatic-translation-switch');
  await edit(id);assert.equal(await group().isChecked(),true);assert.equal(await prompt().count(),0);await group().click();assert.equal(await group().isChecked(),false);await opening();await page.getByTestId('account-group-cancel').click();await promptClosed();
  assert.equal(await group().isChecked(),false);assert.equal((await state()).accounts.find(account=>account.id===id).translation.group,true);await page.locator('#modal-close').click();await closed();
  pass('editing-an-already-enabled-account-does-not-prompt-on-load-but-off-to-on-prompts-and-cancelling-edit-keeps-saved-state');
  await page.getByTestId('quick-group').click();await until(async()=>(await state()).accounts.find(account=>account.id===id).translation.group===false,'quickbar disabled');
  await page.getByTestId('quick-group').click();await page.locator('#confirm-cancel').waitFor();assert.equal(await prompt().count(),0);assert.equal((await state()).accounts.find(account=>account.id===id).translation.group,false);await page.locator('#confirm-cancel').click();await closed();assert.equal(await page.getByTestId('quick-group').isChecked(),false);
  pass('quickbar-retains-the-existing-confirm-dialog-and-cancel-does-not-enable-or-save-group-translation');
  await page.getByTestId('quick-group').click();await page.locator('#confirm-accept').waitFor();await shot('quickbar-group-confirmation.png');await page.locator('#confirm-accept').click();await closed();
  await until(async()=>(await state()).accounts.find(account=>account.id===id).translation.group===true,'quickbar confirmed setting saved');assert.equal(await page.getByTestId('quick-group').isChecked(),true);
  pass('quickbar-confirm-accept-saves-the-current-account-group-setting');
  saved=await state();assert.equal(saved.accounts.length,1);assert.equal(saved.accounts[0].translation.to,'fr');assert.equal(saved.accounts[0].translation.outgoingTo,'en');assert.equal(saved.accounts[0].translation.from,'auto');
  assert.deepEqual(errors,[]);assert.deepEqual(blockedNetwork,[]);assert.deepEqual(hashes(),sourceBefore);passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app)await app.close().catch(e=>{passed=false;error+=(error?'\n':'')+'Owned Electron close failed: '+e.message;process.exitCode=1;});
  const report={passed,checks,error,errors,blockedNetwork,screenshots,profile,sourceBefore,sourceAfter:hashes(),productionMainAndRenderer:true,fixture:'local demo only; public draft proxy values are cancelled without saving or connecting',realDataTouched:false,realPlatformMessageSent:false,externalApiCalled:false,originalExecuted:false};
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed,checks:checks.length,output}));
});
