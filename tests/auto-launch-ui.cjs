'use strict';
// Isolated Electron integration. The alternate entry replaces BOTH login-item
// APIs before requiring main.cjs; the real Windows APIs are never called.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/auto-launch-ui');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),fixtureRuntime=path.join(output,'runtime');fs.mkdirSync(profile);
// Reuse the project's established chat-fixture hard-link layout. Only the new
// fixture entry is authored; the running runtime/resources/app is never changed.
function linkRuntime(source,destination){fs.mkdirSync(destination,{recursive:true});for(const entry of fs.readdirSync(source,{withFileTypes:true})){if(source===path.join(root,'runtime/resources')&&entry.name==='app')continue;const from=path.join(source,entry.name),to=path.join(destination,entry.name);if(entry.isDirectory())linkRuntime(from,to);else fs.linkSync(from,to);}}
linkRuntime(path.join(root,'runtime'),fixtureRuntime);
const entry=path.join(fixtureRuntime,'resources/app');fs.mkdirSync(entry,{recursive:true});
fs.writeFileSync(path.join(entry,'package.json'),JSON.stringify({name:'free-auto-launch-ui-fixture',version:'1.0.0',main:'index.cjs'}));
fs.writeFileSync(path.join(entry,'index.cjs'),`'use strict';
const {app}=require('electron'),path=require('node:path');
const samePath=(left,right)=>path.win32.normalize(left).toLowerCase()===path.win32.normalize(right).toLowerCase();
const sameArgs=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
const fake=global.__autoLaunchFixture={enabled:false,ownedName:'',items:[{name:'OtherLocalFixtureStartup',path:process.execPath,args:[],scope:'user',enabled:true}],writes:[],reads:[],failNext:'',stubbedBeforeMain:true};
Object.defineProperty(app,'getLoginItemSettings',{configurable:true,writable:true,value(options={}){
  fake.reads.push(structuredClone(options));
  const items=fake.items.filter(item=>samePath(item.path,options.path||process.execPath)&&sameArgs(item.args,options.args||[]));
  return {openAtLogin:false,wasOpenedAtLogin:false,restoreState:false,executableWillLaunchAtLogin:items.some(item=>item.enabled),launchItems:structuredClone(items)};
}});
Object.defineProperty(app,'setLoginItemSettings',{configurable:true,writable:true,value(options){
  fake.writes.push(structuredClone(options));const mode=fake.failNext;fake.failNext='';
  if(mode==='before')throw Error('fixture login-item set failure');
  fake.ownedName=options.name;
  fake.items=fake.items.filter(item=>!(item.scope==='user'&&item.name.toLowerCase()===options.name.toLowerCase()));
  if(options.openAtLogin)fake.items.push({name:options.name,path:options.path,args:[...options.args],scope:'user',enabled:options.enabled!==false});
  fake.enabled=fake.items.some(item=>item.scope==='user'&&item.name.toLowerCase()===fake.ownedName.toLowerCase()&&item.enabled);
  if(mode==='after')throw Error('fixture login-item post-write failure');
}});
require(${JSON.stringify(path.join(root,'src/main.cjs'))});
`);
function hashes(){const result={};function visit(directory){for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const file=path.join(directory,entry.name);if(entry.isDirectory())visit(file);else if(entry.isFile())result[path.relative(root,file).replaceAll('\\','/')]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');}}visit(path.join(root,'src'));return result;}
const sourceBefore=hashes(),checks=[],errors=[];let app,page,passed=false,error='',exitCode=null;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));async function until(fn){let last;for(let i=0;i<200;i++){try{const result=await fn();if(result)return result;}catch(e){last=e;}await delay(50);}throw last||Error('auto-launch UI wait timed out');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const native=()=>app.evaluate(()=>({enabled:global.__autoLaunchFixture.enabled,writes:global.__autoLaunchFixture.writes.map(item=>({openAtLogin:item.openAtLogin})),otherItems:global.__autoLaunchFixture.items.filter(item=>item.name==='OtherLocalFixtureStartup'),stubbedBeforeMain:global.__autoLaunchFixture.stubbedBeforeMain}));
async function saved(value){await until(async()=>{const s=await state();return s.settings.autoLaunch===value&&!await page.getByTestId('save-settings').isDisabled();});}
async function save(value){await page.getByTestId('save-settings').click();await saved(value);}
(async()=>{
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(fixtureRuntime,'electron.exe'),cwd:root,env,timeout:25000});page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));await page.getByTestId('platform-demo').waitFor();
  assert.equal(path.resolve((await state()).runtime.dataDir),profile);assert.equal((await native()).stubbedBeforeMain,true);assert.deepEqual((await native()).writes,[]);const otherItems=(await native()).otherItems;assert.equal(otherItems.length,1);assert.equal(otherItems[0].scope,'user');assert.equal(otherItems[0].enabled,true);assert.equal((await state()).settings.autoLaunch,false);await page.getByTestId('nav-settings').click();assert.equal(await page.getByTestId('setting-auto-launch').isChecked(),false);checks.push('isolated-default-off-with-both-native-APIs-stubbed-before-main-and-no-startup-write');
  await page.getByTestId('setting-theme').selectOption('dark');await save(false);assert.deepEqual((await native()).writes,[]);checks.push('untouched-ordinary-save-does-not-register-or-remove-login-item');
  await page.getByTestId('setting-auto-launch').check();await save(true);assert.equal((await native()).enabled,true);assert.deepEqual((await native()).writes,[{openAtLogin:true}]);await save(true);assert.equal((await native()).writes.length,1);checks.push('explicit-enable-persists-through-real-IPC-and-subsequent-save-does-not-repeat-native-write');
  await page.getByTestId('setting-auto-launch').uncheck();await page.getByTestId('setting-auto-launch').check();await save(true);assert.equal((await native()).writes.length,1);await page.getByTestId('setting-auto-launch').uncheck();await save(false);assert.deepEqual((await native()).writes,[{openAtLogin:true},{openAtLogin:false}]);checks.push('toggle-back-omits-native-write-and-explicit-disable-removes-only-fixture-item');
  await page.getByTestId('setting-auto-launch').check();await page.locator('#setting-ai-key').fill('public-fixture-key-before-failure');await app.evaluate(()=>{global.__autoLaunchFixture.failNext='after';});const writesBefore=(await native()).writes.length;await page.getByTestId('save-settings').click();await until(async()=>!await page.getByTestId('save-settings').isDisabled()&&(await native()).writes.length>writesBefore);assert.equal((await state()).settings.autoLaunch,false);assert.equal((await native()).enabled,false);assert.equal((await native()).writes.at(-1).openAtLogin,false);assert.equal(await page.getByTestId('setting-auto-launch').isChecked(),true);assert.equal(await page.locator('#setting-ai-key').inputValue(),'public-fixture-key-before-failure');assert.equal((await state()).settings.ai.hasApiKey,false);checks.push('native-post-write-failure-rolls-back-fixture-and-preserves-unsaved-checkbox-Key-and-intent');
  await save(true);assert.equal((await native()).enabled,true);assert.equal((await state()).settings.ai.hasApiKey,true);assert.equal(await page.locator('#setting-ai-key').inputValue(),'');checks.push('retry-after-failure-retains-explicit-enable-and-clears-only-successfully-saved-input');
  await page.getByTestId('setting-auto-launch').uncheck();await page.locator('#setting-ai-key').fill('public-fixture-old-key');
  await page.evaluate(()=>{window.__autoLaunchOriginalInvoke=invoke;window.__autoLaunchGateReady=false;invoke=async(action,input)=>{if(action==='saveSettings'&&!window.__autoLaunchGateReady){window.__autoLaunchGateReady=true;await new Promise(resolve=>window.__autoLaunchRelease=resolve);}return window.__autoLaunchOriginalInvoke(action,input);};});
  await page.getByTestId('save-settings').click();await until(()=>page.evaluate(()=>window.__autoLaunchGateReady));await page.getByTestId('setting-auto-launch').check();await page.locator('#setting-ai-key').fill('public-fixture-new-key');await page.evaluate(()=>window.__autoLaunchRelease());await saved(false);assert.equal((await native()).enabled,false);assert.equal(await page.getByTestId('setting-auto-launch').isChecked(),true);assert.equal(await page.locator('#setting-ai-key').inputValue(),'public-fixture-new-key');assert.equal(await page.evaluate(()=>settingsDirty),true);assert.match(await page.locator('#toast').innerText(),/新改动仍未保存/);await page.evaluate(()=>{invoke=window.__autoLaunchOriginalInvoke;delete window.__autoLaunchOriginalInvoke;delete window.__autoLaunchRelease;delete window.__autoLaunchGateReady;});checks.push('real-save-response-preserves-newer-reverse-auto-launch-and-Key-edits-as-unsaved');
  await save(true);assert.equal((await native()).enabled,true);assert.equal(await page.evaluate(()=>settingsDirty),false);assert.equal(await page.locator('#setting-ai-key').inputValue(),'');checks.push('next-save-submits-newest-intent-through-actual-IPC');
  await page.locator('#setting-ai-key').fill('public-fixture-unsaved-key');const writesBeforeLocale=(await native()).writes.length;await page.getByTestId('setting-locale').selectOption('en-US');await until(async()=>(await state()).settings.locale==='en-US');assert.equal(await page.locator('#setting-ai-key').inputValue(),'public-fixture-unsaved-key');assert.equal(await page.evaluate(()=>settingsDirty),true);assert.equal((await native()).writes.length,writesBeforeLocale);checks.push('single-key-locale-save-preserves-other-dirty-input-and-does-not-touch-login-item');
  assert.deepEqual((await native()).otherItems,otherItems);assert.deepEqual(errors,[]);assert.deepEqual(hashes(),sourceBefore);const child=app.process();await app.evaluate(({app})=>app.quit());await until(()=>child.exitCode!==null);exitCode=child.exitCode;assert.equal(exitCode,0);app=null;passed=true;
})().catch(e=>{error=e.stack;console.error(e.stack);process.exitCode=1;}).finally(async()=>{if(app)await app.close().catch(()=>{});fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,exitCode,sourceBefore,sourceAfter:hashes(),profile,originalExecuted:false,realDataTouched:false,realLoginItemReadOrWrite:false,nativeApiStubbedBeforeMain:true},null,2));console.log(JSON.stringify({passed,checks,exitCode,output},null,2));});
