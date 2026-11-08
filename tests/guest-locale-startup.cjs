'use strict';
// Production main + Store + ChatBridge + unmodified sandbox preload + loopback
// HTTP. Only the project's offline demo data is authored as a public fixture.
// This complements guest-button-locales.cjs; it never supplies bubble states.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/guest-locale-startup');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile');fs.mkdirSync(profile);
const original=Object.fromEntries(JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/guest-locale-literals.json'),'utf8')).entriesInOriginalOrder);
const checks=[],errors=[],blocked=[],requests=[],pids=[];let app,page,server,endpoint='',mode='fail',passed=false,error='';
const protectedPid=8624,delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn){let last;for(let i=0;i<200;i++){try{const value=await fn();if(value)return value;}catch(e){last=e;}await delay(50);}throw last||Error('Production guest locale wait timed out');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const label=(locale,key)=>locale==='zh-CN'?key:original[key][locale];
const count=route=>requests.filter(value=>value.route===route).length;
function pass(value){checks.push(value);console.log('PASS '+value);}
async function launch(){
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION','FREE_CHAT_TEST_PROFILE'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,timeout:25000});
  assert.notEqual(app.process().pid,protectedPid);pids.push(app.process().pid);
  // Guard the new process's Node fetch boundary as well as renderer requests.
  // Responses still come from the real loopback HTTP server below.
  await app.evaluate((_electron,origin)=>{
    const nativeFetch=globalThis.fetch;globalThis.__localeStartupBlocked=[];
    globalThis.fetch=(input,...args)=>{const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);if(url.origin!==origin){globalThis.__localeStartupBlocked.push(url.origin);return Promise.reject(new Error('Fixture blocks non-loopback API'));}return Reflect.apply(nativeFetch,globalThis,[input,...args]);};
  },new URL(endpoint).origin);
  await app.context().route('**/*',route=>{const url=new URL(route.request().url());if(['file:','data:','about:'].includes(url.protocol)||url.origin===new URL(endpoint).origin)return route.continue();blocked.push(url.origin);return route.abort('blockedbyclient');});
  page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
  await page.getByTestId('platform-demo').waitFor();await until(()=>page.evaluate(()=>localeInitialized));
  assert.equal(path.resolve((await state()).runtime.dataDir),profile);assert.equal((await state()).runtime.readOnlyInspection,false);
  await page.evaluate(()=>{window.__localeStartupViews={};free.onView(value=>{if(value.accountId)window.__localeStartupViews[value.accountId]=value;});});
}
async function shutdown(){
  assert.notEqual(app.process().pid,protectedPid);const child=app.process();
  blocked.push(...await app.evaluate(()=>globalThis.__localeStartupBlocked));await app.evaluate(({app})=>app.quit());await until(()=>child.exitCode!==null);assert.equal(child.exitCode,0);app=null;
}
async function saveLocale(locale,current){
  await page.getByTestId('nav-settings').click();await page.getByTestId('setting-locale').selectOption(locale);await until(async()=>(await state()).settings.locale===locale);
  assert.equal(await page.locator('html').getAttribute('lang'),current);
}
async function setService(provider){
  await page.evaluate(({endpoint,provider})=>free.invoke('saveSettings',{historyTranslation:true,messageSound:false,messageNotice:'off',translation:provider==='libretranslate'?{provider,endpoint}:{provider,endpoint:endpoint+'/v1',model:'public-locale-fixture-model',apiKey:'public-locale-fixture-not-a-secret'}}),{endpoint,provider});
  assert.equal((await state()).settings.translation.provider,provider);assert.ok((await state()).settings.translation.endpoint.startsWith(endpoint));
}
async function incoming(id,value){await page.evaluate(({id,value})=>free.invoke('saveAccount',{id,translation:{incoming:value,outgoing:false,from:'en',to:'zh',group:false}}),{id,value});}
async function disableAllIncoming(){for(const account of (await state()).accounts)if(account.platform==='demo')await incoming(account.id,false);}
async function addDemo(name){
  await page.evaluate(name=>free.invoke('saveAccount',{platform:'demo',name,translation:{incoming:false,outgoing:false,from:'en',to:'zh',group:false}}),name);const id=(await state()).selectedId;
  await page.getByTestId('nav-workspace').click();
  const view=await until(async()=>{const value=await page.evaluate(id=>window.__localeStartupViews[id],id);return value&&!value.loading&&value.viewId&&typeof value.url==='string'&&value.url.startsWith('file:')&&new URL(value.url).pathname.endsWith('/src/demo.html')?value:null;});
  await app.evaluate(async({webContents},{viewId,id})=>{const contents=webContents.fromId(viewId);if(!contents||contents.isDestroyed()||contents.isLoading())throw Error('Fixture view changed');await contents.executeJavaScript('window.__localeStartupAccount='+JSON.stringify(id));},{viewId:view.viewId,id});
  const guest=await until(async()=>{for(const candidate of app.context().pages())if(candidate!==page&&!candidate.isClosed()){try{if(await candidate.evaluate(()=>window.__localeStartupAccount)===id)return candidate;}catch{}}return null;});
  guest.setDefaultTimeout(12000);guest.on('pageerror',e=>errors.push(e.message));
  await guest.locator('#message').waitFor();
  await guest.evaluate(id=>{
    const data=[{text:'手动翻译',mine:false},{text:'公开己方消息',mine:true}];localStorage.setItem('demo-messages',JSON.stringify(data));
    const list=document.querySelector('#messages');list.replaceChildren();for(const [index,item]of data.entries()){const node=document.createElement('div');node.className='message'+(item.mine?' mine':'');node.dataset.id='locale-'+index;node.textContent=item.text;list.append(node);}
    document.body.dataset.freeConversation='locale-fixture-'+id;document.querySelector('#message').value='智能回复';
  },id);
  // The authored DOM changes conversation identity. Wait for the real guest
  // scan and host binding before issuing context-bound clear-cache commands.
  await until(()=>page.evaluate(id=>{const view=window.__localeStartupViews[id],key='demo:locale-fixture-'+id;return view?.conversationKey===key&&view.chatStatus?.conversationKey===key&&view.chatStatus.canRead&&view.chatStatus.canCompose;},id));
  return {id,guest};
}
async function checkProtectedText(guest){
  assert.equal(await guest.locator('#messages .message:not(.mine)').innerText(),'手动翻译');
  assert.equal(await guest.locator('#messages .message.mine').innerText(),'公开己方消息');
  assert.equal(await guest.locator('#message').inputValue(),'智能回复');
  assert.equal(await guest.locator('.hg-translate-res').innerText(),'刷新');
}
async function failedThenDone(account,locale){
  const {id,guest}=account;await setService('libretranslate');await page.evaluate(()=>free.invoke('clearTranslationCache'));mode='fail';const before=count('/translate');await incoming(id,true);
  const failed=guest.getByRole('button',{name:label(locale,'翻译失败，点击重试'),exact:true});await failed.waitFor();assert.equal(count('/translate'),before+1);
  assert.equal(await guest.locator('#messages .message:not(.mine)').innerText(),'手动翻译');assert.equal(await guest.locator('#message').inputValue(),'智能回复');
  mode='ok';const retryBefore=count('/translate');await failed.click();await until(async()=>await guest.locator('.hg-translate-res').count()===1);assert.equal(count('/translate'),retryBefore+1,'One trusted retry must make exactly one loopback translation request');
  await checkProtectedText(guest);assert.equal(await guest.locator('.lw-auto-reply-btn').innerText(),label(locale,'智能回复'));
  // Libre's refresh is the original image-only control. Use the same loopback
  // server's OpenAI-compatible route to exercise the visible fixed refresh key.
  await page.evaluate(()=>free.invoke('clearTranslationCache'));const openBefore=count('/v1/chat/completions');await setService('openai');await until(async()=>await guest.locator('.lw-translate-refresh-more').count()===1);assert.equal(count('/v1/chat/completions'),openBefore+1);
  assert.equal((await guest.locator('.lw-translate-refresh-more').textContent()).replace('⏷',''),label(locale,'刷新'));assert.equal(await guest.locator('.lw-auto-reply-btn').innerText(),label(locale,'智能回复'));await checkProtectedText(guest);
  pass(locale+'-production-scan-Bridge-loopback-failure-one-retry-and-original-labels-with-user-text-protected');
}
(async()=>{
  server=http.createServer((req,res)=>{const chunks=[];let size=0;req.on('data',chunk=>{size+=chunk.length;if(size>100000){req.destroy();return;}chunks.push(chunk);});req.on('end',()=>{try{
    const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));assert.equal(req.method,'POST');
    if(req.url==='/translate'){assert.equal(body.q,'手动翻译');requests.push({route:req.url,mode,queryMatched:true});res.writeHead(mode==='fail'?503:200,{'Content-Type':'application/json'});res.end(JSON.stringify(mode==='fail'?{error:'Public loopback fixture failure'}:{translatedText:'刷新'}));}
    else if(req.url==='/v1/chat/completions'){assert.equal(body.model,'public-locale-fixture-model');assert.ok(JSON.stringify(body.messages).includes('手动翻译'));assert.equal(req.headers.authorization,'Bearer public-locale-fixture-not-a-secret');requests.push({route:req.url,queryMatched:true,authMatched:true});res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:'刷新'}}]}));}
    else throw Error('Unexpected loopback route');
  }catch(e){errors.push(e.message);if(!res.headersSent)res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Fixture assertion failed'}));}});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));endpoint='http://127.0.0.1:'+server.address().port;
  await launch();assert.equal((await state()).accounts.length,0);assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');await saveLocale('en-US','zh-CN');
  const chinese=await addDemo('locale-Chinese-startup');await failedThenDone(chinese,'zh-CN');await disableAllIncoming();await shutdown();
  await launch();assert.equal(await page.locator('html').getAttribute('lang'),'en-US');const english=await addDemo('locale-English-startup');await failedThenDone(english,'en-US');
  await saveLocale('vi','en-US');assert.equal((await english.guest.locator('.lw-translate-refresh-more').textContent()).replace('⏷',''),label('en-US','刷新'));assert.equal(await english.guest.locator('.lw-auto-reply-btn').textContent(),label('en-US','智能回复'));
  await incoming(english.id,false);const stillEnglish=await addDemo('locale-new-guest-after-saving-vi');await failedThenDone(stillEnglish,'en-US');pass('saving-Vietnamese-keeps-existing-and-new-production-guests-English-until-restart');
  await disableAllIncoming();await shutdown();await launch();assert.equal(await page.locator('html').getAttribute('lang'),'vi');const vietnamese=await addDemo('locale-Vietnamese-restart');await failedThenDone(vietnamese,'vi');
  await vietnamese.guest.screenshot({path:path.join(output,'vi-production-bubble.png')});await disableAllIncoming();assert.deepEqual(errors,[]);await shutdown();assert.deepEqual(blocked,[]);assert.ok(pids.every(pid=>pid!==protectedPid));passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app&&app.process().pid!==protectedPid){try{blocked.push(...await app.evaluate(()=>globalThis.__localeStartupBlocked||[]));}catch{}await app.close().catch(()=>{});}
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,blocked,requests,pids,protectedPids:[protectedPid],profile,originalExecuted:false,realDataTouched:false,externalApiCalled:false,productionMainLocaleRestartCovered:passed,bubbleStatesInjected:false,refreshTextRequiresLoopbackOpenAI:true},null,2));console.log(JSON.stringify({passed,checks,output}));
});
