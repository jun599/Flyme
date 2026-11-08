'use strict';
// All supported platform families share this tab. No original or real account.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {Store,PLATFORMS}=require('../src/core.cjs');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/account-tabs');fs.mkdirSync(base,{recursive:true});const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),checks=[],errors=[],geometry=[];
let app,page,server,error='',passed=false;const wait=ms=>new Promise(r=>setTimeout(r,ms));async function until(fn){let last;for(let i=0;i<240;i++){try{const v=await fn();if(v)return v;}catch(e){last=e;}await wait(50);}throw last||Error('account tabs wait timeout');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const tab=id=>page.locator(`[data-select-account="${id}"]`);
function pass(s){checks.push(s);console.log('PASS '+s);}
async function layout(mode){await page.getByTestId('nav-settings').click();await page.locator('#setting-layout').selectOption(mode==='horizontal'?'horizontal':'vertical');await page.getByTestId('save-settings').click();await until(async()=>(await state()).settings.layout===(mode==='horizontal'?'horizontal':'vertical'));await page.getByTestId('nav-workspace').click();await page.evaluate(()=>{activePlatformFamily='all';renderAccounts();scheduleView();});const compressed=await page.locator('#page-workspace').evaluate(el=>el.classList.contains('accounts-compressed'));if(compressed!==(mode==='compressed'))await page.getByTestId('account-fold').click();}
(async()=>{
  server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Public local tab fixture</title><h1>Public local fixture</h1>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const store=new Store(path.join(profile,'state.json')),platforms=PLATFORMS.filter(p=>p.available!==false);
  for(const platform of platforms)store.saveAccount({platform:platform.id,name:platform.name+' 1',url:'http://127.0.0.1:'+server.address().port});
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env});page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));await page.getByTestId('platform-demo').waitFor();await page.getByTestId('nav-workspace').click();await page.evaluate(()=>{activePlatformFamily='all';renderAccounts();scheduleView();});
  const accounts=(await state()).accounts;assert.equal(await page.locator('.account-item').count(),platforms.length);assert.equal(await page.locator('.account-item .platform-icon,[data-account-menu]').count(),0);assert.equal(await page.locator('.sidebar-app .platform-icon').count(),platforms.length);pass('all-supported-platforms-use-text-close-only-tab-and-keep-sidebar-platform-icons');
  for(const mode of ['horizontal','vertical','compressed']){
    await layout(mode);
    for(const account of accounts){await tab(account.id).hover();const controls=await tab(account.id).evaluate(el=>{const hit=selector=>{const e=el.querySelector(selector),r=e.getBoundingClientRect(),top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{visible:r.width>0&&r.height>0,reachable:!!top&&(e===top||e.contains(top)),rect:{x:r.x,y:r.y,width:r.width,height:r.height},top:top?.id||top?.className};};return{name:hit('.account-tab-name'),close:hit('[data-close-account]')};});for(const value of Object.values(controls)){assert.equal(value.visible,true,mode+' '+account.platform);assert.equal(value.reachable,true,mode+' '+account.platform+' '+JSON.stringify(value));}}
    const first=accounts.find(a=>a.platform==='whatsapp'),second=accounts.find(a=>a.platform==='whatsapp-pure');assert.ok(first&&second);
    // Put two real tabs adjacent without changing their persisted names/orders.
    await page.evaluate(({first,second})=>{window.__tabFixtureOriginalVisible=visibleAccounts;visibleAccounts=()=>[state.accounts.find(a=>a.id===first),state.accounts.find(a=>a.id===second)];renderAccounts();}, {first:first.id,second:second.id});
    await tab(first.id).hover();
    const measure=()=>page.evaluate(({first,second})=>{const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};};return{tab:rect('[data-select-account="'+first+'"]'),name:rect('[data-select-account="'+first+'"] .account-tab-name'),close:rect('[data-select-account="'+first+'"] [data-close-account]'),next:rect('[data-select-account="'+second+'"]')};},{first:first.id,second:second.id});
    const baseline=await measure();
    for(const count of [0,1,12,99,100,10000]){
      await page.evaluate(({id,count})=>{updateNewMessageCount(id,count);renderAccounts();},{id:first.id,count});const measured=await measure();assert.deepEqual(measured,baseline,mode+' count '+count+' must not move any tab geometry');
      const badge=tab(first.id).locator('.unread-badge');if(count){assert.equal(await badge.innerText(),count>99?'99+':String(count));assert.equal(await badge.evaluate(el=>getComputedStyle(el).position),'absolute');const r=await badge.boundingBox();assert.ok(r.y>=0,'badge not clipped above viewport');}else assert.equal(await badge.count(),0);
    }
    geometry.push({mode,baseline,counts:[0,1,12,99,100,10000]});await page.screenshot({path:path.join(output,mode+'-stable-unread.png')});
    await tab(first.id).locator('[data-close-account]').click();await page.locator('#confirm-cancel').click();assert.equal((await state()).accounts.length,accounts.length);
    await page.evaluate(()=>{visibleAccounts=window.__tabFixtureOriginalVisible;delete window.__tabFixtureOriginalVisible;accountUnread.clear();renderAccounts();});pass(mode+'-all-platform-name-close-hit-tests-and-unread-does-not-change-geometry');
  }
  // Closed tabs retain both reopen and confirmed-close in every layout.
  const closed=accounts.find(a=>a.platform==='whatsapp-pure');await page.evaluate(id=>free.invoke('suspendAccount',{id}),closed.id);
  for(const mode of ['horizontal','vertical','compressed']){await layout(mode);await tab(closed.id).hover();assert.equal(await tab(closed.id).locator('[data-resume-account]').isVisible(),true);await tab(closed.id).locator('[data-close-account]').click();await page.locator('#confirm-cancel').click();assert.equal((await state()).accounts.find(a=>a.id===closed.id).isOff,true);}
  pass('closed-tabs-preserve-reopen-and-confirmed-close-in-all-layouts');assert.deepEqual(errors,[]);passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{if(app)await app.close().catch(()=>{});if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,geometry,platforms:PLATFORMS.filter(p=>p.available!==false).map(p=>p.id),realDataTouched:false,originalExecuted:false},null,2));console.log(JSON.stringify({passed,checks,output}));});
