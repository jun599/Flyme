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
  // Real Chromium DOM focus, independent of OS foreground ownership. Incoming
  // counters must never replace the keyboard-focused platform entry.
  const focusAccount=accounts.find(a=>a.platform==='whatsapp');
  await page.evaluate(id=>{accountUnread.delete(id);renderSidebarApps();window.__heldPlatform=document.querySelector('[data-platform-family="whatsapp"]');window.__heldPlatform.focus();},focusAccount.id);
  for(const count of [1,12,100,0]){
    const observed=await page.evaluate(({id,count})=>{updateNewMessageCount(id,count);renderSidebarApps();const entry=document.querySelector('[data-platform-family="whatsapp"]');return{same:entry===window.__heldPlatform,connected:window.__heldPlatform.isConnected,focused:document.activeElement===window.__heldPlatform,badge:entry.querySelector('.unread-badge')?.textContent??null};},{id:focusAccount.id,count});
    assert.equal(observed.same,true,'Unread updates must retain the platform button');assert.equal(observed.connected,true);assert.equal(observed.focused,true,'Unread updates must retain the focused DOM node');assert.equal(observed.badge,count?String(Math.min(99,count)):null);
  }
  await page.keyboard.press('Enter');await until(async()=>await page.evaluate(()=>activePlatformFamily==='whatsapp'));
  await until(async()=>await page.locator('[data-platform-family="whatsapp"]').evaluate(el=>el.classList.contains('active')));
  assert.deepEqual(await page.evaluate(()=>({same:document.querySelector('[data-platform-family="whatsapp"]')===window.__heldPlatform,focused:document.activeElement===window.__heldPlatform})),{same:true,focused:true},'First platform activation must retain the keyboard-focused button');
  await page.evaluate(()=>{window.__heldPurePlatform=document.querySelector('[data-platform-family="whatsapp-pure"]');});
  await page.locator('[data-platform-family="whatsapp-pure"]').click();
  await until(async()=>await page.locator('[data-platform-family="whatsapp-pure"]').evaluate(el=>el.classList.contains('active')));
  assert.deepEqual(await page.evaluate(()=>({same:document.querySelector('[data-platform-family="whatsapp-pure"]')===window.__heldPurePlatform,focused:document.activeElement===window.__heldPurePlatform,previousInactive:!window.__heldPlatform.classList.contains('active')})),{same:true,focused:true,previousInactive:true},'Changing platform must retain the clicked button and update selection');
  await page.evaluate(()=>{delete window.__heldPlatform;delete window.__heldPurePlatform;activePlatformFamily='all';renderAccounts();scheduleView();});pass('platform-unread-and-selection-retain-real-DOM-focus-and-Enter-activation');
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
  pass('closed-tabs-preserve-reopen-and-confirmed-close-in-all-layouts');
  // Full names may exceed the viewport: scroll the rail, never truncate the
  // label or shrink its controls. Use the same saved 80-character name limit.
  await layout('horizontal');
  const longOpen=accounts.find(a=>a.platform==='whatsapp');
  const longNames={[longOpen.id]:'长名称'.repeat(26)+'结束',[closed.id]:'Public closed account '+ 'W'.repeat(50)};
  await page.evaluate(async names=>{for(const [id,name] of Object.entries(names))await free.invoke('saveAccount',{...state.accounts.find(a=>a.id===id),name});},longNames);
  await until(async()=>await tab(longOpen.id).locator('.account-tab-name').innerText()===longNames[longOpen.id]);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1080,720));
  await until(()=>page.evaluate(()=>innerWidth===1080));
  for(const expanded of [false,true]){
    if(await page.locator('#page-workspace').evaluate(el=>el.classList.contains('tabs-expanded'))!==expanded)await page.getByTestId('account-fold').click();
    for(const id of [longOpen.id,closed.id]){
      const metrics=await tab(id).evaluate(el=>{
        const name=el.querySelector('.account-tab-name'),close=el.querySelector('[data-close-account]'),n=name.getBoundingClientRect(),c=close.getBoundingClientRect();
        return{text:name.textContent,nameWidth:n.width,clientWidth:name.clientWidth,scrollWidth:name.scrollWidth,tabWidth:el.getBoundingClientRect().width,closeWidth:c.width,gap:c.left-n.right};
      });
      assert.equal(metrics.text,longNames[id]);assert.ok(metrics.nameWidth>160&&metrics.tabWidth>230,'Long labels must expand their tabs');
      assert.ok(metrics.scrollWidth<=metrics.clientWidth+1,'Entire label must fit its own box');assert.ok(metrics.closeWidth>=(id===closed.id?16:18)&&metrics.gap>=0,'Close control must retain its open/closed-tab size and not overlap the name');
      await tab(id).locator('[data-close-account]').scrollIntoViewIfNeeded();
      assert.equal(await tab(id).locator('[data-close-account]').evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return el===hit||el.contains(hit);}),true,'Close control must be reachable after scrolling');
      await tab(id).locator('[data-close-account]').click();await page.locator('#confirm-cancel').click();assert.ok((await state()).accounts.some(a=>a.id===id));
      geometry.push({mode:expanded?'long-expanded':'long-horizontal',id,...metrics});
    }
    const measureLong=()=>tab(longOpen.id).evaluate(el=>{const n=el.querySelector('.account-tab-name').getBoundingClientRect(),c=el.querySelector('[data-close-account]').getBoundingClientRect();return{width:el.getBoundingClientRect().width,nameWidth:n.width,closeWidth:c.width,gap:c.left-n.right};});
    const beforeUnread=await measureLong();
    for(const count of [1,99,100,0]){
      await page.evaluate(({id,count})=>{updateNewMessageCount(id,count);renderAccounts();},{id:longOpen.id,count});
      assert.deepEqual(await measureLong(),beforeUnread,'Unread updates must not move or shrink long-name controls');
      const badge=tab(longOpen.id).locator('.unread-badge');
      if(count){await tab(longOpen.id).locator('[data-close-account]').scrollIntoViewIfNeeded();assert.equal(await badge.innerText(),count>99?'99+':String(count));assert.equal(await badge.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.width>0&&r.height>0&&!!hit&&el.parentElement.contains(hit);}),true,'Unread badge must remain in the visible tab area');}else assert.equal(await badge.count(),0);
    }
    await page.evaluate(id=>{updateNewMessageCount(id,100);renderAccounts();},longOpen.id);
    await tab(longOpen.id).locator('[data-close-account]').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,expanded?'long-expanded.png':'long-horizontal.png')});
  }
  await tab(closed.id).locator('[data-resume-account]').click();await until(async()=>(await state()).accounts.find(a=>a.id===closed.id).isOff===false);
  await tab(longOpen.id).locator('[data-close-account]').click();await page.locator('#confirm-accept').click();await until(async()=>!(await state()).accounts.some(a=>a.id===longOpen.id));assert.ok((await state()).accounts.some(a=>a.id===closed.id));
  pass('full-length-horizontal-open-and-closed-tabs-scroll-with-working-close-and-unread');assert.deepEqual(errors,[]);passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{if(app)await app.close().catch(()=>{});if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,geometry,platforms:PLATFORMS.filter(p=>p.available!==false).map(p=>p.id),realDataTouched:false,originalExecuted:false},null,2));console.log(JSON.stringify({passed,checks,output}));});
