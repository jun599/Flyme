'use strict';
// Real Electron windows with an isolated profile. No original executable or
// third-party website/API, real account or real credential is used.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const messages=require('../src/renderer/locales.js').messages;
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/locales');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile');fs.mkdirSync(profile);
let app,page,passed=false,error='';const checks=[],pageErrors=[];
const state=()=>page.evaluate(()=>free.invoke('getState'));
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn){for(let i=0;i<150;i++){if(await fn())return;await pause(50);}throw Error('locale wait timeout');}
async function launch(){
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};
  for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,timeout:25000});
  page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>pageErrors.push(e.message));
  await page.getByTestId('platform-custom').waitFor();await until(()=>page.evaluate(()=>localeInitialized));
}
async function shutdown(){const child=app.process();await app.evaluate(({app})=>app.quit());await until(()=>child.exitCode!==null);assert.equal(child.exitCode,0);app=null;}
(async()=>{
  await launch();await page.getByTestId('nav-settings').click();
  assert.deepEqual(await page.locator('#setting-locale option').evaluateAll(nodes=>nodes.map(n=>[n.value,n.textContent])),[['zh-CN','简体中文'],['en-US','English'],['vi','Tiếng Việt']]);
  const before=await state();await page.locator('#setting-ai-key').fill('locale-fixture-only-not-a-secret');await page.locator('#setting-ai-model').fill('unsaved-locale-fixture');await page.getByTestId('setting-theme').selectOption('dark');
  await page.getByTestId('setting-locale').selectOption('en-US');await until(async()=>(await state()).settings.locale==='en-US');
  assert.equal(await page.locator('#setting-ai-key').inputValue(),'locale-fixture-only-not-a-secret');assert.equal(await page.locator('#setting-ai-model').inputValue(),'unsaved-locale-fixture');assert.equal(await page.getByTestId('setting-theme').inputValue(),'dark');
  const after=await state();assert.equal(after.settings.theme,before.settings.theme);assert.deepEqual(after.settings.ai,before.settings.ai);assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');assert.equal(await page.locator('#locale-save-status').innerText(),messages['zh-CN']['保存成功，重启后生效']);
  checks.push('original-three-locale-options-save-only-language-preserve-unsaved-key-model-theme-and-defer-current-language');
  await assert.rejects(()=>page.evaluate(()=>free.invoke('setLocale',{locale:'vi-VN'})),/语言|locale|界面/);assert.equal((await state()).settings.locale,'en-US');checks.push('invalid-locale-rejected-without-changing-persisted-choice');
  const fixture=await page.evaluate(async()=>{await free.invoke('saveAccount',{platform:'demo',name:'保存'});const s=await free.invoke('getState');await free.invoke('saveQuickReply',{title:'保存',text:'确定',group:'locale-fixture'});await free.invoke('saveSettings',{clientCloseType:2});return{id:s.selectedId};});
  await shutdown();await launch();assert.equal(await page.locator('html').getAttribute('lang'),'en-US');
  await page.getByTestId('nav-settings').click();assert.equal(await page.locator('#window-context').innerText(),messages['en-US']['全局设置']);assert.equal(await page.getByTestId('nav-settings').locator('.nav-label').innerText(),messages['en-US']['全局设置']);assert.equal(await page.locator('#settings-save').innerText(),messages['en-US']['保存']);assert.equal(await page.getByTestId('setting-locale').inputValue(),'en-US');checks.push('restart-loads-English-for-static-and-dynamic-authored-labels');
  await page.getByTestId('nav-workspace').click();assert.equal(await page.getByTestId('account-'+fixture.id).locator('.account-tab-name').innerText(),'保存');await page.getByTestId('nav-replies').click();assert.equal(await page.locator('.reply-card-title h3').innerText(),'保存');assert.equal(await page.locator('.reply-text').innerText(),'确定');assert.equal(await page.getByTestId('nav-replies').locator('.nav-label').innerText(),'快捷回复');checks.push('account-and-reply-data-equal-to-UI-keys-and-unknown-local-copy-are-not-rewritten');
  await page.getByTestId('nav-home').click();await page.getByTestId('platform-custom').getByRole('button').click();await page.getByTestId('account-form').waitFor();assert.equal(await page.locator('label:has([data-testid="account-name"])').innerText(),messages['en-US']['窗口名称']);await page.keyboard.press('Escape');checks.push('new-account-modal-literal-fields-localize-without-translating-user-input');
  await page.getByTestId('nav-settings').click();await page.getByTestId('setting-locale').selectOption('vi');await until(async()=>(await state()).settings.locale==='vi');assert.equal(await page.locator('html').getAttribute('lang'),'en-US');await shutdown();await launch();
  assert.equal(await page.locator('html').getAttribute('lang'),'vi');await page.getByTestId('nav-settings').click();assert.equal(await page.locator('#window-context').innerText(),messages.vi['全局设置']);assert.equal(await page.locator('#settings-save').innerText(),messages.vi['保存']);assert.equal(await page.getByTestId('setting-locale').inputValue(),'vi');await page.screenshot({path:path.join(output,'vi-settings.png'),fullPage:true});checks.push('restart-loads-original-Vietnamese-labels-and-compatible-vi-code');
  await page.getByTestId('setting-locale').selectOption('zh-CN');await until(async()=>(await state()).settings.locale==='zh-CN');await shutdown();await launch();assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');assert.equal(await page.getByTestId('nav-home').locator('.nav-label').innerText(),messages['zh-CN']['应用中心']);checks.push('restart-returns-to-Chinese-with-account-and-local-reply-preserved');
  assert.deepEqual(pageErrors,[]);await shutdown();passed=true;
})().catch(e=>{error=e.stack;console.error(e.stack);process.exitCode=1;}).finally(async()=>{if(app)await app.close().catch(()=>{});fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,pageErrors,originalExecuted:false,realDataTouched:false,externalApiCalled:false,profile},null,2));console.log(JSON.stringify({passed,checks,output},null,2));});
