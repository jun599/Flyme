'use strict';
// Production main/renderer in a new isolated profile. No account is saved,
// all API calls and remote page requests are rejected before main is loaded.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/settings-defaults-ui-20261103');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),runtime=path.join(output,'runtime'),entry=path.join(runtime,'resources/app');
const files=['src/core.cjs','src/main.cjs','src/preload.cjs','src/renderer/app.js','src/renderer/index.html','src/renderer/styles.css','src/renderer/locales.js'];
const hashes=()=>Object.fromEntries(files.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')])),sourceBefore=hashes();
function copyRuntime(from,to){fs.mkdirSync(to,{recursive:true});for(const item of fs.readdirSync(from,{withFileTypes:true})){if(from===path.join(root,'runtime/resources')&&item.name==='app')continue;const source=path.join(from,item.name),target=path.join(to,item.name);item.isDirectory()?copyRuntime(source,target):fs.copyFileSync(source,target);}}
copyRuntime(path.join(root,'runtime'),runtime);fs.mkdirSync(entry,{recursive:true});fs.writeFileSync(path.join(entry,'package.json'),JSON.stringify({name:'isolated-settings-defaults',version:'1.0.0',main:'index.cjs'}));
fs.writeFileSync(path.join(entry,'index.cjs'),`'use strict';const{app}=require('electron');global.defaultsBlocked=[];global.fetch=async url=>{global.defaultsBlocked.push('api:'+new URL(String(url)).origin);throw Error('Defaults fixture does not call any API');};app.on('web-contents-created',(_event,wc)=>wc.session.webRequest.onBeforeRequest((request,callback)=>{const allowed=/^(?:file|data|about|blob):/.test(request.url);if(!allowed)global.defaultsBlocked.push('page:'+new URL(request.url).origin);callback({cancel:!allowed});}));require(${JSON.stringify(path.join(root,'src/main.cjs'))});`);
const checks=[],errors=[],identities=[],processes=[],blocked=[];let app,page,passed=false,error='';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));async function until(fn,label){const end=Date.now()+12000;while(Date.now()<end){if(await fn())return;await delay(30);}throw Error(label+' timed out');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
function pass(name){checks.push(name);console.log('PASS '+name);}
async function launch(){
  const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('FREE_REBUILD_')||['ELECTRON_RUN_AS_NODE','NODE_OPTIONS','NODE_PATH'].includes(key))delete env[key];env.FREE_REBUILD_DATA_DIR=profile;
  app=await pw._electron.launch({executablePath:path.join(runtime,'electron.exe'),cwd:output,env,timeout:25000});const child=app.process();processes.push(child);page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',value=>errors.push(value.message));await page.getByTestId('nav-settings').waitFor();await page.getByTestId('nav-settings').click();
  const identity=await app.evaluate(({app})=>({pid:process.pid,appPath:app.getAppPath(),profile:app.getPath('userData')}));identities.push(identity);assert.equal(identity.appPath,entry);assert.equal(identity.profile,path.join(profile,'browser'));assert.equal((await state()).accounts.length,0);
}
async function close(){
  if(!app)return;const owned=app;app=null;try{blocked.push(...await owned.evaluate(()=>global.defaultsBlocked));}finally{await owned.close();}assert.equal(processes.at(-1).exitCode,0);
}
async function expected(provider,history,remove){
  assert.equal(await page.getByTestId('setting-translation-provider').inputValue(),provider);assert.equal(await page.locator('#setting-history').isChecked(),history);assert.equal(await page.locator('#setting-history-manual').isChecked(),!history);assert.equal(await page.locator('#setting-remove-endpoint').isChecked(),remove);
  const settings=(await state()).settings;assert.equal(settings.translation.provider,provider);assert.equal(settings.historyTranslation,history);assert.equal(settings.removeEndpoint,remove);
}
async function save(){await page.getByTestId('save-settings').click();await until(async()=>await page.getByTestId('save-settings').isEnabled()&&await page.evaluate(()=>settingsDirty===false),'settings saved');}
(async()=>{
  assert.equal(fs.existsSync(path.join(profile,'state.json')),false);await launch();await expected('google',true,true);await page.screenshot({path:path.join(output,'new-defaults.png')});pass('new-profile-displays-Google-automatic-history-and-remove-final-period-enabled');
  await page.getByTestId('nav-home').click();await page.getByTestId('platform-whatsapp').getByRole('button').click();await page.getByTestId('account-form').waitFor();assert.equal(await page.getByTestId('account-service').inputValue(),'Google 网页翻译');assert.equal(await page.getByTestId('account-channel').inputValue(),'default');await page.locator('#modal-close').click();assert.equal((await state()).accounts.length,0);pass('new-account-form-follows-global-Google-without-saving-or-opening-an-account');
  await page.getByTestId('nav-settings').click();await save();await close();await launch();await expected('google',true,true);pass('saving-and-relaunching-retains-the-three-new-defaults');
  await page.getByTestId('setting-translation-provider').selectOption('openai');await page.locator('#setting-translation-endpoint').fill('http://127.0.0.1:9/v1');await page.locator('#setting-translation-model').fill('public-explicit-model');await page.locator('#setting-history-manual').check();await page.locator('#setting-remove-endpoint').uncheck();await save();await expected('openai',false,false);await close();await launch();await expected('openai',false,false);assert.equal(await page.locator('#setting-translation-endpoint').inputValue(),'http://127.0.0.1:9/v1');assert.equal(await page.locator('#setting-translation-model').inputValue(),'public-explicit-model');pass('explicit-OpenAI-and-false-preferences-survive-save-and-relaunch');
  await page.getByTestId('nav-home').click();await page.getByTestId('platform-whatsapp').getByRole('button').click();await page.getByTestId('account-form').waitFor();assert.equal(await page.getByTestId('account-service').inputValue(),'OpenAI API');await page.locator('#modal-close').click();assert.equal((await state()).accounts.length,0);pass('new-account-form-retains-explicit-global-OpenAI-selection');
  assert.deepEqual(errors,[]);assert.deepEqual(hashes(),sourceBefore);await close();assert.deepEqual(blocked,[]);passed=true;
})().catch(value=>{error=value.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  try{await close();}catch(value){passed=false;error+='\n'+value.stack;process.exitCode=1;}
  const report={passed,checks,error,errors,blocked,identities,processes:processes.map(child=>({pid:child.pid,exitCode:child.exitCode})),sourceBefore,sourceAfter:hashes(),profile,output,realDataTouched:false,accountSaved:false,externalAPI:false,systemSettingsChanged:false,installerBuilt:false};fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed,checks:checks.length,report:path.join(output,'results.json')}));
});
