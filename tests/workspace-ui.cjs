'use strict';
// Real Electron geometry, input and native view layout; isolated local pages only.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {Store}=require('../src/core.cjs');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/workspace-ui');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),checks=[],errors=[],screenshots=[],geometry=[];
const sources=fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(file=>/\.(?:cjs|js|html|css)$/i.test(file)).map(file=>'src/'+file.replace(/\\/g,'/')).sort();
const hashes=()=>Object.fromEntries(sources.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')])),startingSourceHashes=hashes();
let app,page,server,error='',phase='setup',passed=false;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn){let last;for(let i=0;i<240;i++){try{const value=await fn();if(value)return value;}catch(e){last=e;}await delay(50);}throw last||Error('等待超时 '+phase);}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const tab=id=>page.locator(`[data-select-account="${id}"]`);
function pass(name){checks.push(name);console.log('PASS '+name);}
async function shot(name,clip){await page.mouse.move(600,25);await page.screenshot({path:path.join(output,name),...(clip?{clip}:{})});screenshots.push(name);}
async function stableView(){
  return until(async()=>{
    const dom=await page.locator('#guest-area').boundingBox();
    const native=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].contentView.children.filter(child=>child.webContents).map(child=>child.getBounds()));
    if(native.length!==1)return false;
    const b=native[0];return ['x','y','width','height'].every(key=>Math.abs(dom[key]-b[key])<=1)?{dom,native:b}:false;
  });
}
async function resize(width,height=920){await app.evaluate(({BrowserWindow},{width,height})=>BrowserWindow.getAllWindows()[0].setContentSize(width,height),{width,height});await until(()=>page.evaluate(width=>innerWidth===width,width));await stableView();}
async function layout(value){await page.getByTestId('nav-settings').click();await page.locator('#setting-layout').selectOption(value);await page.getByTestId('save-settings').click();await until(async()=>(await state()).settings.layout===value);await page.getByTestId('nav-workspace').click();await stableView();}
async function boot(scale,endpoint){
  const profile=path.join(output,'profile-'+scale),store=new Store(path.join(profile,'state.json'));
  for(const name of ['WhatsApp','WhatsApp 2'])store.saveAccount({platform:'whatsapp',name,url:endpoint});
  store.saveSettings({translation:{provider:'none'},historyTranslation:false,messageSound:false,messageNotice:'off'});
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,args:['--force-device-scale-factor='+scale],env,timeout:25000});
  page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));await page.getByTestId('platform-demo').waitFor();
  assert.equal(path.resolve((await state()).runtime.dataDir),profile);await page.getByTestId('nav-workspace').click();await until(async()=>{const s=await state();return s.runtime.openAccountIds.length===s.accounts.length&&Object.values(s.runtime.accountStates).every(value=>value.state==='unknown');});await resize(1420);return profile;
}
async function stop(){await app.close();app=null;}
(async()=>{
  server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html;charset=utf-8');res.end('<!doctype html><meta charset="utf-8"><body style="margin:0;background:#f7f8fa;color:#667782;font:16px Segoe UI,Microsoft YaHei,sans-serif"><p style="padding:32px">界面验收 · 本机示例页面，未连接 WhatsApp</p></body>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const endpoint='http://127.0.0.1:'+server.address().port;
  for(const scale of [1,1.25,1.5]){
    phase='scale-'+scale;await boot(scale,endpoint);assert.ok(Math.abs(await page.evaluate(()=>devicePixelRatio)-scale)<.02);
    const ids=(await state()).accounts.map(a=>a.id),initial=await state();
    const metrics=await page.locator('#account-list').evaluate(el=>({height:el.getBoundingClientRect().height,names:[...el.querySelectorAll('.account-tab-name')].map(name=>({text:name.textContent,client:name.clientWidth,scroll:name.scrollWidth,font:getComputedStyle(name).fontSize})),icons:[...el.querySelectorAll('.platform-icon')].map(icon=>icon.getBoundingClientRect().width),dots:[...el.querySelectorAll('[data-account-menu]')].map(button=>({text:button.textContent,opacity:getComputedStyle(button).opacity,vector:!!button.querySelector('svg')}))}));
    assert.equal(metrics.height,48);assert.ok(metrics.names.every(n=>n.client>=n.scroll&&n.font==='14px'));assert.equal(metrics.icons.length,0);assert.equal(metrics.dots.length,0);const tabGaps=await page.locator('.account-item').evaluateAll(items=>items.map(item=>{const name=item.querySelector('.account-tab-name').getBoundingClientRect(),close=item.querySelector('[data-close-account]').getBoundingClientRect();return close.left-name.right;}));geometry.push({scale,tabGaps});assert.equal(await page.locator('.account-item').first().evaluate(el=>getComputedStyle(el).columnGap),'5px');assert.ok(tabGaps.every(gap=>gap>=0&&gap<=5+1/scale),JSON.stringify({scale,tabGaps}));
    assert.equal(await page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().width),56);assert.equal(await page.locator('.nav-icon svg').count(),6);
    await shot('tabs-'+scale+'.png',{x:0,y:0,width:1420,height:235});
    const before=await state();await page.getByTestId('sidebar-toggle').click();await until(()=>page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().width===220));
    assert.equal(await page.getByTestId('sidebar-toggle').getAttribute('aria-expanded'),'true');assert.equal(await page.locator('.sidebar-app-label').innerText(),'WhatsApp');
    assert.equal(await page.locator('.sidebar-app-label').isVisible(),true);geometry.push({scale,expanded:await stableView()});assert.deepEqual(await state(),before);
    await page.getByTestId('sidebar-toggle').focus();await page.keyboard.press('Enter');await until(()=>page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().width===56));await stableView();
    await page.keyboard.press('Space');await until(()=>page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().width===220));await stableView();
    await shot('sidebar-expanded-'+scale+'.png');await page.getByTestId('sidebar-toggle').click();await until(()=>page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().width===56));await stableView();assert.deepEqual(await state(),before);
    pass('scale-'+scale+'-vector-text-fold-keyboard-and-native-bounds');
    if(scale!==1){await stop();continue;}
    await tab(ids[0]).locator('.account-tab-name').click({button:'right'});await page.locator('#menu-suspend').waitFor();
    assert.equal(await page.locator('#context-view-frame').isVisible(),true);assert.equal(await page.locator('#context-view-frame').evaluate(el=>el.complete&&el.naturalWidth>0),true);
    const selectedId=(await state()).selectedId;assert.equal(await page.evaluate(()=>contextMenu.backgroundId),selectedId);await shot('context-menu-background.png');
    await page.keyboard.press('Escape');await stableView();await until(()=>page.locator('#context-view-frame').evaluate(el=>el.hidden&&!el.hasAttribute('src')));
    await tab(ids[0]).focus();await page.keyboard.press('Shift+F10');await page.locator('#menu-suspend').waitFor();assert.equal(await page.locator('#context-view-frame').isVisible(),true);await page.keyboard.press('Escape');await stableView();
    await tab(ids[0]).locator('[data-close-account]').click();await page.locator('#confirm-cancel').click();assert.deepEqual(await state(),initial);pass('text-and-close-only-tabs-right-click-keyboard-retained-background-and-close-cancel');
    await resize(1080,720);await shot('tabs-1080.png',{x:0,y:0,width:1080,height:230});
    await page.evaluate(async endpoint=>{for(let i=3;i<=20;i++)await free.invoke('saveAccount',{platform:'whatsapp',name:'WhatsApp '+i,url:endpoint});},endpoint);
    await until(()=>page.locator('#account-list [data-select-account]').count().then(count=>count===20));await stableView();
    const single=await page.locator('#account-list').evaluate(el=>({height:el.clientHeight,overflow:el.scrollWidth>el.clientWidth,rows:new Set([...el.querySelectorAll('.account-item')].map(item=>item.offsetTop)).size}));
    assert.equal(single.rows,1);assert.equal(single.overflow,true);await page.locator('[data-add-tab]').click();await page.getByTestId('account-form').waitFor();await page.locator('#modal-close').click();
    await page.getByTestId('account-fold').click();assert.match(await page.getByTestId('account-fold').innerText(),/收起.*20/);assert.ok(await page.locator('#account-list').evaluate(el=>new Set([...el.querySelectorAll('.account-item')].map(item=>item.offsetTop)).size)>1);await stableView();
    const toolbarClear=await page.locator('.account-panel-heading').evaluate(heading=>{const r=heading.getBoundingClientRect();return [...document.querySelectorAll('.account-item,[data-add-tab]')].every(el=>{const b=el.getBoundingClientRect();return b.right<=r.left||b.left>=r.right||b.bottom<=r.top||b.top>=r.bottom;});});assert.equal(toolbarClear,true);
    await shot('tabs-many-1080.png',{x:0,y:0,width:1080,height:420});pass('twenty-tabs-scroll-expand-add-and-toolbar-hit-areas');
    const order=(await state()).horizontalOrder;await layout('vertical');await page.getByTestId('sidebar-toggle').click();await until(()=>page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().width===220));await stableView();
    await page.getByTestId('account-fold').click();await stableView();assert.equal(await page.locator('.account-panel').evaluate(el=>el.getBoundingClientRect().width),105);assert.deepEqual((await state()).horizontalOrder,order);
    await shot('vertical-compressed.png');await page.getByTestId('account-fold').click();await stableView();assert.equal(await page.locator('.account-panel').evaluate(el=>el.getBoundingClientRect().width),210);assert.equal(await page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().width),220);pass('platform-fold-independent-of-vertical-account-compression-and-order');
    await stop();
  }
  assert.deepEqual(errors,[]);assert.deepEqual(hashes(),startingSourceHashes);passed=true;
})().catch(async e=>{error=e.stack;console.error(error);process.exitCode=1;if(page&&!page.isClosed())await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}).finally(async()=>{
  if(app)await app.close().catch(()=>{});if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,phase,checks,error,errors,screenshots,geometry,startingSourceHashes,sourceHashes:hashes(),realDataTouched:false,originalExecuted:false,packaged:false},null,2));console.log(JSON.stringify({passed,checks,output}));
});
