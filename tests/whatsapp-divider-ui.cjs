'use strict';
// Actual Electron DOM / trusted pointer acceptance for the production divider
// preload. All native models and pages are authored; there is no platform login.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
let playwright;
try{playwright=require('playwright');}
catch{playwright=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),output=path.join(root,'output','whatsapp-divider-ui');fs.mkdirSync(output,{recursive:true});
const directory=fs.mkdtempSync(path.join(output,'run-')),profile=path.join(directory,'profile'),runtime=path.join(directory,'runtime'),appDirectory=path.join(runtime,'resources','app');
function linkRuntime(from,to){
  fs.mkdirSync(to,{recursive:true});
  for(const entry of fs.readdirSync(from,{withFileTypes:true})){
    if(from===path.join(root,'runtime','resources')&&entry.name==='app')continue;
    const source=path.join(from,entry.name),target=path.join(to,entry.name);
    if(entry.isDirectory())linkRuntime(source,target);else fs.linkSync(source,target);
  }
}
fs.mkdirSync(profile);linkRuntime(path.join(root,'runtime'),runtime);fs.mkdirSync(appDirectory);
const preload=path.join(root,'src','whatsapp-enhancements-preload.cjs'),digest=()=>createHash('sha256').update(fs.readFileSync(preload)).digest('hex');
// Count in the same isolated world as the production preload. A main-world DOM
// override cannot observe isolated-world layout queries with contextIsolation.
const measuredPreload=path.join(appDirectory,'divider-preload.cjs');
fs.writeFileSync(measuredPreload,`'use strict';
const fixtureLayoutIpc=require('electron').ipcRenderer;
const fixtureQuerySelector=document.querySelector;
document.querySelector=function(selector){if(selector==='#side')fixtureLayoutIpc.send('fixture:divider-query');return Reflect.apply(fixtureQuerySelector,this,[selector]);};\n`+fs.readFileSync(preload,'utf8'));
const report={passed:false,directory,profile,sourceSha256:digest(),checks:[],errors:[],realDataTouched:false,externalMessagesSent:false,originalExecuted:false,limitations:['Public authored WA models and exact-origin page; no real account or native platform delivery.','Pointer input is Chromium trusted Playwright input, not physical OS-focus routing acceptance.']};
const pageHTML=`<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;font:16px Arial}#layout{display:flex;height:100%;width:100%}#drawer-wrapper{display:none}#side-parent{position:relative;height:100%;box-sizing:border-box;background:#e6f5ef}#side{padding:20px;box-sizing:border-box;width:100%;height:100%}main{padding:24px;flex:1;background:#fbfcfd}.hg-drag-cloumn{border-left:1px solid #169c72;box-sizing:border-box}
</style></head><body><div id="layout"><div id="drawer-wrapper"><div id="drawer" style="flex:0 0 300px"></div></div><div id="side-parent" style="flex:0 0 300px"><aside id="side">Public sidebar</aside></div><main>Public divider fixture — no account or external messages</main></div><script>
window.__dividerFixture={trustedPointers:0,nativeCalls:0};
const nativeQuery=document.querySelector;
for(const event of ['mousedown','mousemove','mouseup'])document.addEventListener(event,value=>{if(value.isTrusted)window.__dividerFixture.trustedPointers++;});
const models=new Map(['101','102','103'].map(user=>[user,{id:{user,isLid:()=>false},pin:0}]));
const bridge={getPinLimit:()=>3,setPin:async()=>{window.__dividerFixture.nativeCalls++;return 'native-result';}};
function nativeFlatList(props){var ref=props.ref;void ref;return props;}
const flatList={default:nativeFlatList},originalPin=bridge.setPin,originalLimit=bridge.getPinLimit;
window.require=name=>({WAWebChatPinBridge:bridge,WAWebChatCollection:{ChatCollection:{get:user=>models.get(user)}},'WAWebFlatList.react':flatList})[name];
Object.assign(window.__dividerFixture,{
  state(){return{sideQueries:this.sideQueries,trustedPointers:this.trustedPointers,nativeCalls:this.nativeCalls,pinLimit:bridge.getPinLimit(),pins:localStorage.getItem('hg-pin-chat'),width:localStorage.getItem('hg-drag-position'),parentStyle:nativeQuery.call(document,'#side-parent').getAttribute('style'),drawerStyle:nativeQuery.call(document,'#drawer').getAttribute('style'),handles:document.querySelectorAll('.hg-drag-cloumn').length,originalHooks:bridge.setPin===originalPin&&bridge.getPinLimit===originalLimit&&flatList.default===nativeFlatList};},
  async pin(user){await bridge.setPin({chatId:{user},newPinTime:123});const props={'aria-rowcount':3,data:[{data:models.get('103')},{data:models.get('102')},{data:models.get('101')}],ref:null};flatList.default(props);return props.data.map(item=>item.data.id.user);},
  hold(){window.__heldDivider=nativeQuery.call(document,'.hg-drag-cloumn');window.__heldDividerParent=nativeQuery.call(document,'#side-parent');},
  same(){return window.__heldDivider===nativeQuery.call(document,'.hg-drag-cloumn')&&window.__heldDividerParent===nativeQuery.call(document,'#side-parent');},
  replaceLayout(){const old=nativeQuery.call(document,'#side-parent'),next=document.createElement('div');next.id='side-parent';next.setAttribute('style','flex:0 0 200px');next.innerHTML='<aside id="side">Public replacement sidebar</aside>';old.replaceWith(next);}
});
</script></body></html>`;
fs.writeFileSync(path.join(appDirectory,'package.json'),JSON.stringify({name:'public-divider-ui-fixture',version:'1.0.0',main:'main.cjs'}));
fs.writeFileSync(path.join(appDirectory,'page.html'),pageHTML);
fs.writeFileSync(path.join(appDirectory,'main.cjs'),`
'use strict';
const fs=require('node:fs'),path=require('node:path'),{app,BrowserWindow,WebContentsView,session,ipcMain}=require('electron');
const profile=${JSON.stringify(profile)},preload=${JSON.stringify(measuredPreload)},url='https://web.whatsapp.com/?public-divider-fixture';
app.setPath('userData',path.join(profile,'browser'));app.setPath('sessionData',path.join(profile,'browser'));
const state=global.dividerTest={events:[],blocked:[],window:null,view:null,sideQueries:0};
ipcMain.on('fixture:divider-query',event=>{if(event.sender===state.view?.webContents)state.sideQueries++;});
ipcMain.on('free:wa:enhancements-ready',(event,payload)=>{if(event.sender!==state.view?.webContents)return;state.events.push({channel:'ready',payload});event.sender.send('free:chat:presentation',{active:true});event.sender.send('free:chat:config',{platform:'whatsapp',settings:{readOnlyInspection:false}});});
ipcMain.on('free:wa:enhancements-status',(event,payload)=>{if(event.sender===state.view?.webContents)state.events.push({channel:'status',payload});});
app.whenReady().then(async()=>{
  const ses=session.fromPartition('persist:public-divider-fixture');
  ses.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(details,done)=>{const allow=details.url===url;if(!allow)state.blocked.push(details.url);done({cancel:!allow});});
  ses.protocol.handle('https',request=>new Response(request.url===url?fs.readFileSync(path.join(__dirname,'page.html')):'Blocked',{status:request.url===url?200:403,headers:{'Content-Type':'text/html;charset=utf-8'}}));
  const win=state.window=new BrowserWindow({width:1000,height:730,show:true,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
  await win.loadURL('data:text/html,<title>Flyme Public Divider Test</title><body style="font:16px Arial;padding:10px">Isolated public divider UI test</body>');
  const view=state.view=new WebContentsView({webPreferences:{session:ses,preload,nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false}});
  const fit=()=>{const [width,height]=win.getContentSize();view.setBounds({x:0,y:50,width,height:height-50});};
  win.contentView.addChildView(view);fit();win.on('resize',fit);
  state.presentation=active=>{if(active){if(!win.contentView.children.includes(view))win.contentView.addChildView(view);fit();}else if(win.contentView.children.includes(view))win.contentView.removeChildView(view);view.webContents.send('free:chat:presentation',{active});};
  state.config=readOnlyInspection=>view.webContents.send('free:chat:config',{platform:'whatsapp',settings:{readOnlyInspection}});
  await view.webContents.loadURL(url);
});
`);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label,timeout=10000){const deadline=Date.now()+timeout;let last;while(Date.now()<deadline){try{const value=await fn();if(value)return value;}catch(error){last=error;}await wait(30);}throw last||Error(label+' timed out');}
let app,page;
const pass=label=>{report.checks.push(label);console.log('PASS '+label);};
const state=async()=>({...await page.evaluate(()=>window.__dividerFixture.state()),sideQueries:await app.evaluate(()=>global.dividerTest.sideQueries)});
(async()=>{
  try{
    const env={...process.env,FREE_REBUILD_DATA_DIR:profile};delete env.ELECTRON_RUN_AS_NODE;
    app=await playwright._electron.launch({executablePath:path.join(runtime,'electron.exe'),cwd:root,env,timeout:30000});
    await app.firstWindow();page=await until(()=>app.context().pages().find(candidate=>candidate.url().startsWith('https://web.whatsapp.com/')),'public guest');
    page.on('pageerror',error=>report.errors.push(error.message));
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),path.join(profile,'browser'));
    assert.equal(await page.evaluate(()=>typeof process),'undefined');
    await until(async()=>await page.locator('.hg-drag-cloumn').count()===1&&(await app.evaluate(()=>global.dividerTest.events.filter(event=>event.channel==='status').at(-1)?.payload.pinHook))==='ready','divider and native hooks');
    const preferences=await app.evaluate(()=>global.dividerTest.view.webContents.getLastWebPreferences());assert.equal(preferences.sandbox,true);assert.equal(preferences.contextIsolation,true);assert.equal(preferences.nodeIntegration,false);
    pass('actual-isolated-WebContentsView-runs-production-preload-with-pass-through-layout-counter');

    const grip=page.locator('.hg-drag-cloumn'),box=await grip.boundingBox(),left=await page.locator('#side-parent').evaluate(node=>node.getBoundingClientRect().left),targetX=420;
    await page.mouse.move(box.x+box.width/2,box.y+80);await page.mouse.down();await page.mouse.move(targetX,box.y+80,{steps:4});await page.mouse.up();
    const expected='flex:0 0 '+(targetX-left+6)+'px';await until(async()=>(await state()).width===expected,'persisted dragged width');
    const dragged=await state();assert.equal(dragged.parentStyle,expected);assert.equal(dragged.drawerStyle,expected);assert.ok(dragged.trustedPointers>=3);report.dragged=dragged;
    pass('trusted-drag-persists-exact-width-and-updates-sidebar-and-drawer');

    await page.evaluate(()=>window.__dividerFixture.hold());const moved=await grip.boundingBox();
    await page.mouse.move(moved.x+moved.width/2,moved.y+100);await page.mouse.down();
    await app.evaluate(()=>global.dividerTest.presentation(false));await wait(250);const hidden=await state();
    const backgroundOrder=await page.evaluate(()=>window.__dividerFixture.pin('102'));assert.deepEqual(backgroundOrder,['102','103','101']);assert.equal((await state()).pinLimit,Infinity);assert.equal((await state()).nativeCalls,0);
    await wait(700);assert.equal((await state()).sideQueries,hidden.sideQueries);assert.equal((await state()).width,expected);assert.equal(await page.evaluate(()=>window.__dividerFixture.same()),true);
    pass('detached-background-view-stops-divider-queries-but-native-pin-and-list-hooks-remain-active');

    await app.evaluate(()=>global.dividerTest.presentation(true));await until(async()=>(await state()).sideQueries>hidden.sideQueries,'foreground divider reconciliation');
    assert.equal(await page.evaluate(()=>window.__dividerFixture.same()),true);await page.mouse.move(550,moved.y+100,{steps:3});await page.mouse.up();assert.equal((await state()).width,expected,'background transition must end the old drag');
    const restored=await state();assert.equal(restored.handles,1);assert.equal(restored.parentStyle,expected);assert.equal(restored.drawerStyle,expected);
    pass('return-reuses-same-divider-and-container-without-resuming-the-old-drag');

    await app.evaluate(()=>global.dividerTest.presentation(false));await wait(250);await page.evaluate(()=>window.__dividerFixture.replaceLayout());const beforeReplacement=(await state()).sideQueries;await wait(450);assert.equal((await state()).sideQueries,beforeReplacement);assert.equal((await state()).handles,0);
    await app.evaluate(()=>global.dividerTest.presentation(true));await until(async()=>(await state()).handles===1,'replacement divider');const replacement=await state();assert.equal(replacement.parentStyle,expected);assert.equal(replacement.drawerStyle,expected);assert.equal(replacement.width,expected);assert.equal(await page.evaluate(()=>window.__dividerFixture.same()),false);assert.deepEqual(await page.evaluate(()=>window.__dividerFixture.pin('101')),['102','101','103']);
    pass('background-container-replacement-restores-saved-width-on-return-with-live-native-hooks');

    await page.screenshot({path:path.join(directory,'divider-after-return.png')});
    await app.evaluate(()=>global.dividerTest.config(true));await until(async()=>(await state()).handles===0&&(await state()).originalHooks,'read-only cleanup');
    assert.equal((await state()).width,expected);const stoppedQueries=(await state()).sideQueries;await wait(450);assert.equal((await state()).sideQueries,stoppedQueries);
    assert.deepEqual(await app.evaluate(()=>global.dividerTest.blocked),[]);assert.deepEqual(report.errors,[]);assert.equal(digest(),report.sourceSha256);report.passed=true;
    pass('disable-removes-divider-and-restores-native-hooks-without-deleting-saved-width');
  }catch(error){report.error=error.stack;process.exitCode=1;}
  finally{if(app){await app.evaluate(({app})=>app.quit()).catch(()=>{});await app.close().catch(()=>{});}fs.writeFileSync(path.join(directory,'results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));}
})();
