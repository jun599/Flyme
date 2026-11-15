'use strict';
// Real sandboxed product preload/DOM/clicks with the existing local chat harness.
// Five visual states are staged by a test-only listener appended to the copied
// preload. No original app, real account, remote API, or real data is used.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/guest-button-locales');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),runtime=path.join(output,'runtime');fs.mkdirSync(profile);
function linkRuntime(from,to){fs.mkdirSync(to,{recursive:true});for(const item of fs.readdirSync(from,{withFileTypes:true})){if(from===path.join(root,'runtime/resources')&&item.name==='app')continue;const src=path.join(from,item.name),dest=path.join(to,item.name);if(item.isDirectory())linkRuntime(src,dest);else fs.linkSync(src,dest);}}
linkRuntime(path.join(root,'runtime'),runtime);const entry=path.join(runtime,'resources/app');fs.mkdirSync(entry,{recursive:true});
fs.writeFileSync(path.join(entry,'package.json'),JSON.stringify({name:'guest-button-locales-fixture',version:'1.0.0',main:'index.cjs'}));
fs.writeFileSync(path.join(entry,'index.cjs'),`require(${JSON.stringify(path.join(root,'tests/fixtures/chat-main.cjs'))});\n`);
const evidence=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/guest-locale-literals.json'),'utf8')),dictionary=Object.fromEntries(evidence.entriesInOriginalOrder);
const checks=[],errors=[],blocked=[];let app,passed=false,error='';
const locales=process.env.FREE_GUEST_TEST_LOCALES?.split(',')||['zh-CN','en-US','vi'];
assert.ok(locales.length&&locales.every(locale=>['zh-CN','en-US','vi'].includes(locale)));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn){let last;for(let i=0;i<160;i++){try{const result=await fn();if(result)return result;}catch(e){last=e;}await delay(50);}throw last||Error('Guest locale fixture timed out');}
const events=(id,channel)=>app.evaluate((_electron,{id,channel})=>global.chatFixture.events.filter(x=>x.guest===id&&x.channel===channel).map(x=>x.payload),{id,channel});
const translations=id=>app.evaluate((_electron,id)=>global.chatFixture.translations.filter(x=>x.guest===id),id);
const configure=(id,locale)=>app.evaluate((_electron,{id,locale})=>global.chatFixture.config(id,{platform:'demo',translation:{incoming:true,outgoing:false,from:'en',to:'zh',group:false},settings:{locale,historyTranslation:false,confirmSend:true},serviceReady:true,serviceProvider:'openai'}),{id,locale});
async function stage(id,page,state){
  await app.evaluate(({BrowserWindow},{id,state})=>BrowserWindow.getAllWindows().find(w=>w.webContents.id===id).webContents.send('fixture:locale-case',{state}),{id,state});
  await page.waitForFunction(state=>document.querySelector('[data-fixture-locale-case]')?.dataset.fixtureLocaleCase===state,state);
  await until(async()=>await page.locator('[data-free-translation]').count()>0);
  return page.locator('[data-free-translation]').first();
}
function pass(value){checks.push(value);console.log('PASS '+value);}
(async()=>{
  const env={...process.env,FREE_CHAT_TEST_PROFILE:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_DATA_DIR'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(runtime,'electron.exe'),cwd:root,env,timeout:25000});
  await app.firstWindow();await until(()=>fs.existsSync(path.join(profile,'controlled-chat-preload.cjs')));
  await app.context().route('**/*',route=>{const protocol=new URL(route.request().url()).protocol;if(['file:','data:','about:'].includes(protocol))return route.continue();blocked.push(route.request().url());return route.abort('blockedbyclient');});
  // Only the isolated fixture copy gains this ability to stage presentation states.
  fs.appendFileSync(path.join(profile,'controlled-chat-preload.cjs'),`\nipcRenderer.on('fixture:locale-case',(_event,{state})=>{
    const element=document.querySelector('#messages .message:not(.mine)');
    element.textContent='手动翻译';element.dataset.fixtureLocaleCase=state;
    const record={id:messageId(element),text:messageText(element),self:false,isOld:true,state,result:state==='done'?'刷新':'',provider:'openai',generation:incomingGeneration,manual:'old'};
    messages.get(element)?.node?.remove();messages.set(element,record);showTranslation(element,record);
  });\n`);
  for(const locale of locales){
    const prior=new Set(app.windows());const id=await app.evaluate(()=>global.chatFixture.open('demo'));
    const page=await until(()=>app.windows().find(candidate=>!prior.has(candidate)));page.setDefaultTimeout(9000);page.on('pageerror',e=>errors.push(e.message));
    // The shared chat harness creates hidden windows. Screenshots require an
    // actual painted window; show only this isolated fixture without focus.
    await app.evaluate(({BrowserWindow},id)=>{const win=BrowserWindow.getAllWindows().find(value=>value.webContents.id===id);if(!win)throw Error('Fixture window missing');win.showInactive();},id);
    await page.waitForFunction(()=>!!window.fixture);await until(async()=>(await events(id,'ready')).length);await configure(id,locale);
    await until(async()=>(await events(id,'context')).at(-1)?.conversationKey);
    const label=key=>locale==='zh-CN'?key:dictionary[key][locale];
    await page.locator('#message').fill('智能回复');
    for(const [state,key] of [['manual','手动翻译'],['same','点击翻译'],['failed','翻译失败，点击重试']]){
      const bubble=await stage(id,page,state),button=bubble.getByRole('button',{name:label(key),exact:true});assert.equal(await button.count(),1);
      const before=(await translations(id)).length;await button.click();await until(async()=>(await translations(id)).length===before+1);await until(async()=>await bubble.locator('.hg-translate-res').count()>0);
      assert.equal((await translations(id)).at(-1).retry,true);assert.equal(await page.locator('#message').inputValue(),'智能回复');
    }
    let bubble=await stage(id,page,'done');assert.equal(await bubble.locator('.hg-translate-res').innerText(),'刷新');
    assert.equal((await bubble.locator('.lw-translate-refresh-more').textContent()).replace('⏷',''),label('刷新'));assert.equal(await bubble.locator('.lw-auto-reply-btn').innerText(),label('智能回复'));
    await bubble.locator('.lw-more-type').click();assert.deepEqual(await page.locator('.custom-menu-item').allTextContents(),[locale==='en-US'?'Retranslate using AI':'使用 AI 重新翻译','使用谷歌重新翻译']);await page.locator('header').click();
    const beforeReply=(await events(id,'smart-reply-request')).length;await bubble.getByRole('button',{name:label('智能回复'),exact:true}).click();await until(async()=>(await events(id,'smart-reply-request')).length===beforeReply+1);
    await app.evaluate((_electron,id)=>global.chatFixture.finishSmartReply(id,{filled:false,reason:'Fixture leaves the draft intact'}),id);
    await until(async()=>await bubble.locator('.lw-auto-reply-btn').isEnabled());
    assert.equal(await page.locator('#message').inputValue(),'智能回复');assert.equal(await page.locator('[data-fixture-locale-case]').innerText(),'手动翻译');assert.equal(await bubble.locator('.hg-translate-res').innerText(),'刷新');
    const beforeRefresh=(await translations(id)).length;await bubble.locator('.lw-translate-refresh-more').click({position:{x:8,y:8}});await until(async()=>(await translations(id)).length===beforeRefresh+1);
    await configure(id,locale==='en-US'?'zh-CN':'en-US');bubble=await stage(id,page,'manual');assert.equal(await bubble.getByRole('button',{name:label('手动翻译'),exact:true}).count(),1);
    await page.screenshot({path:path.join(output,locale+'-manual.png')});assert.deepEqual(await page.evaluate(()=>fixture.sent),[]);
    pass(locale+'-five-labels-exact-clicks-once-unknown-menu-fallback-user-text-intact-and-later-config-cannot-change-locale');
  }
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{if(app)await app.close().catch(()=>{});fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,blocked,profile,originalExecuted:false,realDataTouched:false,externalApiCalled:false,productionMainLocaleRestartCovered:false,coverage:'Real sandboxed product preload and trusted clicks; presentation states supplied by a test-only fixture listener.'},null,2));console.log(JSON.stringify({passed,checks,output}));});
