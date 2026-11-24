'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),http=require('node:http');
const {Store}=require('../src/core.cjs');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/context-view');fs.mkdirSync(base,{recursive:true});const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),checks=[],errors=[];
let app,page,server,error='',passed=false;
const wait=ms=>new Promise(r=>setTimeout(r,ms));async function until(fn){let last;for(let i=0;i<240;i++){try{const v=await fn();if(v)return v;}catch(e){last=e;}await wait(50);}throw last||Error('context view wait timeout');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const native=()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].contentView.children.filter(v=>v.webContents).map(v=>({id:v.webContents.id,url:v.webContents.getURL()})));
const tab=id=>page.locator(`[data-select-account="${id}"] .account-tab-name`);
async function menu(id){await tab(id).click({button:'right'});await page.locator('#menu-suspend').waitFor();assert.equal(await page.locator('#context-view-frame').isVisible(),true);}
async function restored(id){await until(async()=>{const n=await native();return n.length===1&&n[0].id===id;});await until(()=>page.locator('#context-view-frame').evaluate(el=>el.hidden&&!el.hasAttribute('src')));}
function pass(value){checks.push(value);console.log('PASS '+value);}
(async()=>{
  server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html;charset=utf-8');const b=req.url.includes('b')?'#f6ded8':'#d9ecf8';res.end('<!doctype html><meta charset="utf-8"><body style="margin:0;background:'+b+';height:100vh;font:18px sans-serif"><p style="padding:36px">公开本机页面 · 右键菜单背景验收</p><input id="draft" value="public preserved draft"></body>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const store=new Store(path.join(profile,'state.json')),endpoint='http://127.0.0.1:'+server.address().port;store.saveAccount({platform:'whatsapp',name:'WhatsApp',url:endpoint+'/a'});store.saveAccount({platform:'whatsapp',name:'WhatsApp 2',url:endpoint+'/b'});const [a,b]=store.state.accounts;
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const k of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[k];app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env});page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));await page.getByTestId('nav-workspace').click();await until(async()=>(await native()).length===1);const initial=(await native())[0];
  const guest=await until(()=>app.context().pages().find(p=>p!==page&&p.url().endsWith('/b')));await guest.locator('#draft').waitFor();
  await menu(a.id);assert.equal((await state()).selectedId,b.id);assert.equal(await page.evaluate(()=>contextMenu.backgroundId),b.id);assert.equal((await native()).length,0);
  const pixel=await page.evaluate(()=>{const img=document.querySelector('#context-view-frame'),canvas=document.createElement('canvas');canvas.width=canvas.height=1;canvas.getContext('2d').drawImage(img,100,300,1,1,0,0,1,1);return [...canvas.getContext('2d').getImageData(0,0,1,1).data];});assert.deepEqual(pixel,[246,222,216,255]);await page.screenshot({path:path.join(output,'menu-with-real-native-frame.png')});
  await page.keyboard.press('Escape');await restored(initial.id);assert.equal(await guest.locator('#draft').inputValue(),'public preserved draft');pass('non-current-menu-preserves-visible-account-native-pixels-and-draft');
  await menu(b.id);await page.locator('#menu-local-more').click();assert.equal(await page.locator('#account-context-submenu').isVisible(),true);assert.equal(await page.locator('#context-view-frame').isVisible(),true);await page.keyboard.press('Escape');await restored(initial.id);pass('main-and-submenu-preserve-background-and-escape-restores-same-view');
  await app.evaluate(({webContents},id)=>{const wc=webContents.fromId(id);global.__contextSaved={wc,capture:wc.capturePage};wc.capturePage=async()=>{throw Error('public capture failure');};},initial.id);
  await tab(b.id).click({button:'right'});await page.locator('#menu-refresh').waitFor();assert.equal(await page.locator('#context-view-frame').isVisible(),false);assert.equal(await page.locator('#menu-refresh').isEnabled(),true);assert.match(await page.locator('#account-context-menu').innerText(),/预览暂不可用/);await page.screenshot({path:path.join(output,'capture-failed-recovery-menu.png')});
  await page.evaluate(()=>document.documentElement.dataset.theme='dark');await page.screenshot({path:path.join(output,'capture-failed-recovery-menu-dark.png')});assert.equal(await page.locator('#menu-refresh').isEnabled(),true);await page.evaluate(()=>document.documentElement.dataset.theme='light');
  await page.keyboard.press('Escape');await restored(initial.id);assert.equal(await guest.locator('#draft').inputValue(),'public preserved draft');await app.evaluate(()=>{global.__contextSaved.wc.capturePage=global.__contextSaved.capture;delete global.__contextSaved;});pass('capture-failure-opens-keyboard-accessible-recovery-menu-and-preserves-draft');
  await app.evaluate(async({webContents},id)=>{const wc=webContents.fromId(id),image=await wc.capturePage();global.__contextSaved={wc,capture:wc.capturePage};wc.capturePage=()=>new Promise(resolve=>global.__contextRelease=()=>resolve(image));},initial.id);
  await tab(b.id).click({button:'right'});await until(()=>app.evaluate(()=>typeof global.__contextRelease==='function'));await page.keyboard.press('Escape');await app.evaluate(()=>{global.__contextSaved.wc.capturePage=global.__contextSaved.capture;global.__contextRelease();delete global.__contextRelease;delete global.__contextSaved;});await restored(initial.id);assert.equal(await page.locator('#account-context-menu').isVisible(),false);pass('cancel-during-capture-discards-late-picture-and-menu');
  await app.evaluate(async({webContents},id)=>{const wc=webContents.fromId(id),image=await wc.capturePage();global.__contextSaved={wc,capture:wc.capturePage};wc.capturePage=()=>new Promise(resolve=>global.__contextRelease=()=>resolve(image));},initial.id);
  const menuStarted=performance.now();await tab(b.id).click({button:'right'});await page.locator('#menu-refresh').waitFor();assert.ok(performance.now()-menuStarted<2000,'stalled capture must not block recovery');assert.equal(await page.locator('#context-view-frame').isVisible(),false);await app.evaluate(()=>{global.__contextSaved.wc.capturePage=global.__contextSaved.capture;global.__contextRelease();delete global.__contextRelease;delete global.__contextSaved;});await wait(100);assert.equal(await page.locator('#context-view-frame').isVisible(),false);await page.keyboard.press('Escape');await restored(initial.id);pass('stalled-capture-opens-menu-without-late-picture-replacement');
  await menu(b.id);await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1100,760));await until(()=>page.locator('#account-context-menu').isVisible().then(v=>!v));await restored(initial.id);pass('window-resize-clears-picture-and-restores-native-layout');
  // The preceding case exercises the 350 ms preview timeout. Hold that single
  // timer here so a late decode reaches the stale-document check after recovery.
  await page.evaluate(()=>{
    const schedule=window.setTimeout;
    window.setTimeout=function(fn,ms,...args){
      if(ms!==350)return schedule.call(window,fn,ms,...args);
      window.setTimeout=schedule;
      return schedule.call(window,fn,30000,...args);
    };
    window.__contextOriginalDecode=HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode=function(){
      if(!this.src.startsWith('data:image/png'))return window.__contextOriginalDecode.call(this);
      return new Promise((resolve,reject)=>{window.__contextDecodeRelease=()=>window.__contextOriginalDecode.call(this).then(resolve,reject);});
    };
  });
  await tab(b.id).click({button:'right'});await until(()=>page.evaluate(()=>typeof window.__contextDecodeRelease==='function'));
  // Exercise an actual replacement while a decoded screenshot is pending:
  // a responsive account now reloads its existing WebContents.
  await guest.evaluate(()=>{setTimeout(()=>{const end=performance.now()+9000;while(performance.now()<end){};},0);});
  await wait(150);
  const refresh=await page.evaluate(id=>free.invoke('navigate',{accountId:id,command:'reload'}),b.id);
  assert.equal(refresh.refreshMode,'recreated');await until(async()=>(await native()).some(n=>n.id!==initial.id&&n.url.endsWith('/b')));
  await page.evaluate(()=>{HTMLImageElement.prototype.decode=window.__contextOriginalDecode;window.__contextDecodeRelease();delete window.__contextDecodeRelease;delete window.__contextOriginalDecode;});await until(()=>page.locator('#context-view-frame').evaluate(el=>el.hidden&&!el.hasAttribute('src')));assert.equal(await page.locator('#account-context-menu').isVisible(),false);assert.equal((await native()).length,1);pass('same-account-view-rebuild-rejects-old-decoded-picture');
  await menu(b.id);await page.evaluate(id=>free.invoke('selectAccount',{id}),a.id);await until(async()=>(await state()).selectedId===a.id&&(await native()).some(n=>n.url.endsWith('/a')));assert.equal(await page.locator('#account-context-menu').isVisible(),false);await until(()=>page.locator('#context-view-frame').evaluate(el=>el.hidden&&!el.hasAttribute('src')));pass('account-change-clears-old-picture-and-menu');
  let failReload=true;await app.context().route(endpoint+'/a',route=>failReload?route.abort('failed'):route.continue());
  await page.evaluate(id=>free.invoke('suspendAccount',{id}),a.id);await page.evaluate(id=>free.invoke('resumeAccount',{id}),a.id);await until(async()=>(await state()).runtime.accountStates[a.id]?.state==='error');
  const failedView=(await native())[0];assert.ok(failedView);await app.evaluate(({webContents},id)=>{webContents.fromId(id).capturePage=async()=>{throw Error('public failed-page capture');};},failedView.id);
  await page.locator('#toast').waitFor({state:'hidden'});await tab(a.id).click({button:'right'});await page.locator('#menu-refresh').waitFor();await page.screenshot({path:path.join(output,'failed-page-recovery-menu.png')});failReload=false;await page.locator('#menu-refresh').click();
  const recovered=await until(async()=>{const n=(await native())[0];return n?.id!==failedView.id&&n?.url===endpoint+'/a'?n:null;});
  const recoveredPage=await until(()=>app.context().pages().find(p=>p!==page&&!p.isClosed()&&p.url()===endpoint+'/a'));await recoveredPage.locator('#draft').waitFor();assert.equal(await recoveredPage.locator('#draft').inputValue(),'public preserved draft');assert.equal(await page.evaluate(()=>currentView.error),'');assert.equal((await state()).selectedId,a.id);assert.notEqual((await state()).runtime.accountStates[a.id]?.state,'error');pass('ERR_FAILED-reopen-recovery-via-account-menu-refresh-keeps-account');
  assert.deepEqual(errors,[]);passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{if(app)await app.close().catch(()=>{});if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,profile,originalExecuted:false,realDataTouched:false,snapshotKeptOnDisk:false,onlyPublicFixtureScreenshotSaved:true},null,2));console.log(JSON.stringify({passed,checks,output}));});
