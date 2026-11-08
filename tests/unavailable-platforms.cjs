'use strict';

// Isolated production Electron/IPC regression for old Signal/LINE JSON. This
// script never installs/runs the original or opens the real data directory.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const {Store,PLATFORMS}=require('../src/core.cjs');
const {prepare}=require('../scripts/prepare-runtime.cjs');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/unavailable-platforms');fs.mkdirSync(base,{recursive:true});
const demoURL=pathToFileURL(path.join(root,'src/demo.html')).href;
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),file=path.join(profile,'state.json');
const startedAt=new Date().toISOString(),started=performance.now(),protectedPid=8624,checks=[],snapshots=[],errors=[],blockedRequests=[],accounts={},markers=[],watchedPages=new WeakSet();
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const sourceHashes=()=>Object.fromEntries([...fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(name=>fs.statSync(path.join(root,'src',name)).isFile()).map(name=>'src/'+name.replaceAll('\\','/')),'package.json','package-lock.json'].sort().map(name=>[name,digest(fs.readFileSync(path.join(root,name)))]));
const sourceBefore=sourceHashes(),testHash=digest(fs.readFileSync(__filename)),delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let app,page,guestB,viewB,warmedB,ownPid=null,mainIdentity=null,runtimeEntry=null,error='',passed=false,protectedBefore=null,protectedAfter=null,normalExitCode=null,initialConfigHash='',initialAccounts=null;

function protectedProcess(){
  const script='[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); $taskProcess=Get-Process -Id '+protectedPid+' -ErrorAction SilentlyContinue; if($taskProcess){[pscustomobject]@{pid=$taskProcess.Id;path=$taskProcess.Path;startedAt=$taskProcess.StartTime.ToUniversalTime().ToString("o")}|ConvertTo-Json -Compress}else{"null"}';
  return JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true}).trim());
}
async function until(fn,timeout=15000,label='unavailable platform condition'){
  let last;const deadline=Date.now()+timeout;
  while(Date.now()<deadline){try{const value=await fn();if(value)return value;}catch(value){last=value;}await delay(50);}
  throw last||Error('Timed out: '+label);
}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const invoke=(action,input={})=>page.evaluate(({action,input})=>free.invoke(action,input),{action,input});
const native=()=>app.evaluate(({BrowserWindow,webContents})=>{
  const host=BrowserWindow.getAllWindows().find(window=>window.webContents.getURL().endsWith('/renderer/index.html'));
  if(!host)throw new Error('The isolated desktop window is missing');
  const describe=contents=>({id:contents.id,url:contents.getURL(),storagePath:contents.session.storagePath,loading:contents.isLoading()});
  return{hostId:host.webContents.id,mounted:host.contentView.children.filter(view=>view.webContents).map(view=>describe(view.webContents)),guests:webContents.getAllWebContents().filter(contents=>contents.id!==host.webContents.id).map(describe)};
});
const renderer=()=>page.evaluate(()=>({selectedId:state.selectedId,currentPage,currentView:{accountId:currentView.accountId||'',viewId:currentView.viewId??null,error:currentView.error||''},error:{hidden:document.querySelector('#view-error').hidden,text:document.querySelector('#view-error').textContent},events:window.__unavailablePlatformEvents||[]}));
function watchPage(value){if(watchedPages.has(value))return;watchedPages.add(value);value.on('pageerror',failure=>errors.push({url:value.url(),message:failure.message}));}
function pass(name,details){checks.push({name,at:new Date().toISOString(),...(details?{details}:{})});console.log('PASS '+name);}
function addMarker(id){
  const marker=path.join(profile,'browser','Partitions','free-rebuild-'+id,'public-isolated-session','keep.txt');
  fs.mkdirSync(path.dirname(marker),{recursive:true});fs.writeFileSync(marker,'Public isolated login marker '+id+'\n');markers.push({accountId:id,path:marker,sha256:digest(fs.readFileSync(marker))});
}
function assertMarkers(){for(const marker of markers){assert.ok(fs.existsSync(marker.path),'Login marker missing: '+marker.accountId);assert.equal(digest(fs.readFileSync(marker.path)),marker.sha256,'Login marker changed: '+marker.accountId);}}
function assertUnavailable(snapshot){
  for(const entry of Object.values(accounts).filter(value=>typeof value==='object')){
    const account=snapshot.accounts.find(value=>value.id===entry.id),status=snapshot.runtime.accountStates[entry.id],platform=PLATFORMS.find(value=>value.id===entry.platform);
    assert.ok(account,'Legacy account was removed');assert.equal(account.platform,entry.platform);assert.equal(account.isOff,entry.isOff);
    assert.equal(snapshot.runtime.openAccountIds.includes(entry.id),false,'Unavailable account leaked into openAccountIds');
    if(entry.isOff){assert.equal(status.state,'closed');assert.equal(status.reasonCode,'session-closed');}
    else{assert.equal(status.state,'error');assert.equal(status.reasonCode,'platform-unavailable');assert.ok(status.label.includes(platform.name));assert.ok(status.label.includes(platform.reason));}
  }
  assert.deepEqual(snapshot.accounts,initialAccounts,'An availability failure changed account configuration');assertMarkers();
}
function assertNoUnavailableGuests(snapshot,{allowBStarting=false}={}){
  const forbidden=new Set(Object.values(accounts).filter(value=>typeof value==='object').map(value=>'free-rebuild-'+value.id));
  assert.equal(snapshot.guests.some(contents=>forbidden.has(path.basename(contents.storagePath||''))),false,'Unavailable platform created a native guest');
  assert.ok(snapshot.guests.length<=1,'Only one known B guest may exist');
  for(const contents of snapshot.guests){
    assert.equal(path.resolve(contents.storagePath||''),path.join(profile,'browser','Partitions','free-rebuild-'+accounts.B),'A guest outside the exact known B partition was created');
    if(allowBStarting&&contents.url==='')assert.equal(contents.loading,true,'An empty B URL is allowed only while the known cold guest is loading');
    else assert.equal(contents.url,demoURL,'Only the exact known public demo URL may load');
  }
}
async function capture(label,options){const result={label,at:new Date().toISOString(),state:await state(),native:await native(),renderer:await renderer()};snapshots.push(result);assertUnavailable(result.state);assertNoUnavailableGuests(result.native,options);return result;}
async function waitForKnownDemoReady(){
  const deadline=Date.now()+15000;
  while(Date.now()<deadline){
    const snapshot=await native();assertNoUnavailableGuests(snapshot,{allowBStarting:true});
    const value=snapshot.guests[0];if(value&&value.url===demoURL&&!value.loading)return value;
    await delay(50);
  }
  throw new Error('The known cold B guest did not finish the exact public demo document');
}
async function assertB(label){
  await delay(100);const result=await capture(label);assert.equal(result.state.selectedId,accounts.B);assert.equal(result.state.currentPlatform,'demo');assert.equal(result.state.runtime.accountStates[accounts.B].state,'running');
  assert.deepEqual(result.native.mounted.map(contents=>({id:contents.id,url:contents.url})),[{id:viewB.id,url:viewB.url}]);assert.equal(result.native.guests.length,1);assert.equal(result.state.runtime.openAccountIds.includes(accounts.B),true);
  assert.equal(guestB.isClosed(),false);assert.equal(await guestB.locator('#message').inputValue(),'Public B draft must survive unavailable A');
  assert.equal(result.renderer.currentView.accountId,accounts.B);assert.equal(result.renderer.currentView.viewId,viewB.id);assert.equal(result.renderer.currentView.error,'');assert.equal(result.renderer.error.hidden,true);
  assert.ok(result.renderer.events.filter(event=>event.accountId===accounts.B).every(event=>!event.error),'Unavailable A produced a B error');return result;
}
async function selectB(){
  await invoke('selectAccount',{id:accounts.B});await invoke('showView',{visible:true,bounds:{x:56,y:200,width:1100,height:600}});
  await until(async()=>{const snapshot=await native();return snapshot.mounted.length===1&&snapshot.mounted[0].id===viewB.id;},10000,'same B guest remounts');
  return assertB('returned-to-healthy-B');
}

(async()=>{
  protectedBefore=protectedProcess();
  if(protectedBefore)assert.equal(path.resolve(protectedBefore.path),path.join(root,'runtime/electron.exe'),'Protected process executable identity mismatch');
  const store=new Store(file);
  const create=(name,isOff=false)=>{store.saveAccount({platform:'demo',name,isOff,translation:{incoming:false,outgoing:false}});return store.state.selectedId;};
  for(const platform of ['signal','line'])for(const isOff of [false,true]){const key=platform+'-'+(isOff?'closed':'open');accounts[key]={id:create('Public legacy '+key,isOff),platform,isOff};}
  accounts.B=create('Public healthy demo B');
  store.saveSettings({layout:'horizontal',messageSound:false,messageNotice:'off',translation:{provider:'none'},clientCloseType:2});
  // Save legal accounts using the production Store, then change only this
  // isolated on-disk JSON to represent old, formerly accepted platform rows.
  const legacy=JSON.parse(fs.readFileSync(file,'utf8'));
  for(const entry of Object.values(accounts).filter(value=>typeof value==='object')){const account=legacy.accounts.find(value=>value.id===entry.id);account.platform=entry.platform;account.url='';}
  legacy.platformOrder=['signal','line','demo'];legacy.horizontalOrder={signal:[accounts['signal-open'].id,accounts['signal-closed'].id],line:[accounts['line-open'].id,accounts['line-closed'].id],demo:[accounts.B]};legacy.verticalOrder=structuredClone(legacy.horizontalOrder);
  legacy.currentByPlatform={signal:accounts['signal-open'].id,line:accounts['line-open'].id,demo:accounts.B};legacy.currentPlatform='signal';legacy.selectedId=accounts['signal-open'].id;
  fs.writeFileSync(file,JSON.stringify(legacy,null,2));initialConfigHash=digest(fs.readFileSync(file));initialAccounts=new Store(file).public().accounts;
  for(const account of legacy.accounts)addMarker(account.id);
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION','FREE_REBUILD_TEST_STATUS','ELECTRON_EXTRA_LAUNCH_ARGS'])delete env[key];
  // A prepared runtime/resources/app takes precedence over a directory launch
  // argument. Refresh its generated version/entry instead of pretending that
  // app.getAppPath() must be the repository root.
  const executablePath=prepare(),entry=path.join(root,'runtime/resources/app'),entryPackage=JSON.parse(fs.readFileSync(path.join(entry,'package.json'),'utf8')),entryCode=fs.readFileSync(path.join(entry,'index.cjs'),'utf8');
  assert.equal(path.resolve(executablePath),path.join(root,'runtime/electron.exe'));assert.equal(entryPackage.version,JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version);assert.equal(entryPackage.main,'index.cjs');assert.equal(entryCode,"require('../../../src/main.cjs');\n");assert.equal(path.resolve(entry,'../../../src/main.cjs'),path.join(root,'src/main.cjs'));
  runtimeEntry={path:entry,version:entryPackage.version,packageSha256:digest(fs.readFileSync(path.join(entry,'package.json'))),entrySha256:digest(entryCode),source:path.resolve(entry,'../../../src/main.cjs')};
  app=await pw._electron.launch({executablePath,cwd:root,env,timeout:30000,args:[root,'--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND']});
  ownPid=app.process().pid;assert.notEqual(ownPid,protectedPid);
  mainIdentity=await app.evaluate(({app})=>({pid:process.pid,parentPid:process.ppid,execPath:process.execPath,profile:process.env.FREE_REBUILD_DATA_DIR,appPath:app.getAppPath(),version:app.getVersion(),metric:app.getAppMetrics().find(metric=>metric.pid===process.pid)}));
  const context=app.context();context.on('page',watchPage);context.pages().forEach(watchPage);
  await context.route(/^https?:\/\//,route=>{blockedRequests.push({url:route.request().url(),at:new Date().toISOString()});return route.abort('blockedbyclient');});
  page=await app.firstWindow();watchPage(page);page.setDefaultTimeout(12000);await page.getByTestId('nav-workspace').waitFor();await page.waitForLoadState('load');
  // Perform preflight assertions only after the desktop's initial load settled,
  // so a failed assertion cannot interrupt BrowserWindow.loadFile mid-startup.
  assert.notEqual(mainIdentity.pid,protectedPid);assert.ok(mainIdentity.pid===ownPid||mainIdentity.parentPid===ownPid,'Electron main must be the launcher or its child');assert.equal(path.resolve(mainIdentity.profile),profile);assert.equal(path.resolve(mainIdentity.appPath),entry);assert.equal(path.resolve(mainIdentity.execPath),path.join(root,'runtime/electron.exe'));assert.equal(mainIdentity.version,runtimeEntry.version);assert.equal(mainIdentity.metric?.pid,mainIdentity.pid);
  assert.equal(path.resolve((await state()).runtime.dataDir),profile);assert.equal((await state()).runtime.version,'0.1.6');
  await page.evaluate(()=>{window.__unavailablePlatformEvents=[];free.onView(view=>window.__unavailablePlatformEvents.push({at:new Date().toISOString(),accountId:view.accountId||'',viewId:view.viewId??null,error:view.error||''}));});
  const startup=await capture('legacy-startup-before-workspace',{allowBStarting:true});assert.equal(startup.state.selectedId,accounts['signal-open'].id);assert.equal(digest(fs.readFileSync(file)),initialConfigHash,'Startup availability check rewrote old configuration');
  warmedB=await waitForKnownDemoReady();const warmed=await capture('known-B-warmup-finished-before-workspace');assert.equal(warmed.native.guests.length,1);assert.equal(warmed.native.guests[0].id,warmedB.id);assert.equal(warmed.native.guests[0].url,demoURL);assert.equal(warmed.native.guests[0].loading,false);assert.equal(digest(fs.readFileSync(file)),initialConfigHash,'Background warmup rewrote old configuration');
  pass('legacy-four-row-startup-rejects-unsupported-views-without-config-or-login-change');

  await page.getByTestId('nav-workspace').click();
  await until(()=>page.locator('#view-error').isVisible(),10000,'selected unavailable Signal explains the error');
  const initialError=await page.locator('#view-error').textContent();assert.ok(initialError.includes(PLATFORMS.find(value=>value.id==='signal').reason));
  await capture('selected-unavailable-signal-visible-error');await page.screenshot({path:path.join(output,'unavailable-signal.png')});
  pass('selected-unavailable-startup-has-a-visible-explanation-and-no-guest');

  await page.locator(`[data-select-account="${accounts.B}"] .account-tab-name`).click();
  viewB=await until(async()=>{const snapshot=await native(),value=snapshot.guests.find(contents=>path.basename(contents.storagePath||'')==='free-rebuild-'+accounts.B);return value&&value.url===demoURL&&!value.loading&&snapshot.mounted.some(contents=>contents.id===value.id)?value:null;},15000,'healthy B actual native document mounts');assert.equal(viewB.id,warmedB.id,'Selecting B must reuse its actual cold-start guest');
  guestB=await until(()=>context.pages().find(value=>value!==page&&value.url()===viewB.url));await guestB.locator('#message').fill('Public B draft must survive unavailable A');await assertB('healthy-B-before-rejections');
  pass('healthy-B-native-view-and-public-draft-established');

  for(const entry of Object.values(accounts).filter(value=>typeof value==='object'))for(const action of ['openAccount','resumeAccount']){
    const beforeHash=digest(fs.readFileSync(file)),platform=PLATFORMS.find(value=>value.id===entry.platform);
    await assert.rejects(invoke(action,{id:entry.id}),failure=>failure.message.includes(platform.name)&&failure.message.includes(platform.reason));
    assert.equal(digest(fs.readFileSync(file)),beforeHash,'Rejected '+action+' committed state');await assertB(action+'-'+entry.platform+'-'+(entry.isOff?'closed':'open'));
  }
  pass('all-eight-open-resume-IPC-rejections-preserve-mounted-B-draft-and-config');

  for(const entry of Object.values(accounts).filter(value=>typeof value==='object')){
    await invoke('selectAccount',{id:entry.id});const shown=await invoke('showView',{visible:true,bounds:{x:56,y:200,width:1100,height:600}});await delay(100);
    const result=await capture('selected-'+entry.platform+'-'+(entry.isOff?'closed':'open'));assert.equal(result.state.selectedId,entry.id);assert.equal(result.native.mounted.length,0,'Selecting unavailable A attached a guest');
    if(entry.isOff){assert.equal(shown.ok,true);assert.equal(await page.locator('#workspace-empty').isVisible(),true);assert.equal(await page.locator('#workspace-empty h2').textContent(),'该账号会话已关闭');}
    else{assert.equal(shown.ok,false);assert.equal(shown.reason,'view-creation-failed');await until(()=>page.locator('#view-error').isVisible(),5000,'unavailable platform explanation');assert.ok((await page.locator('#view-error').textContent()).includes(PLATFORMS.find(value=>value.id===entry.platform).reason));}
    await selectB();
  }
  pass('select-showView-cannot-create-unavailable-open-or-closed-guests-and-B-returns-intact');

  for(const platform of ['signal','line']){
    await invoke('selectPlatform',{platform});await invoke('showView',{visible:true,bounds:{x:56,y:200,width:1100,height:600}});await delay(100);
    const result=await capture('selected-platform-'+platform);assert.equal(result.state.currentPlatform,platform);assert.equal(result.native.mounted.length,0);await selectB();
  }
  pass('selectPlatform-activation-cannot-bypass-availability-guard');

  assert.deepEqual(blockedRequests,[]);assert.deepEqual(errors,[]);assertMarkers();assert.deepEqual(sourceHashes(),sourceBefore);await page.screenshot({path:path.join(output,'healthy-B-preserved.png')});passed=true;
})().catch(failure=>{error=failure.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app){try{
    if(ownPid===protectedPid||mainIdentity?.pid===protectedPid)throw Error('Refusing to close protected PID');
    const child=app.process();
    if(child.exitCode===null){await app.evaluate(({app})=>app.quit()).catch(()=>{});if(child.exitCode===null)await Promise.race([new Promise(resolve=>child.once('exit',resolve)),delay(5000)]);if(child.exitCode===null)await app.close();}
    normalExitCode=child.exitCode;assert.equal(normalExitCode,0,'Isolated Electron did not exit normally');
  }catch(failure){passed=false;process.exitCode=1;error+='\nIsolated close: '+failure.message;}}
  try{protectedAfter=protectedProcess();assert.deepEqual(protectedAfter,protectedBefore,'Protected real PID identity changed');assertMarkers();}catch(failure){passed=false;process.exitCode=1;error+='\nPreservation: '+failure.message;}
  const sourceAfter=sourceHashes(),sourceChanged=[...new Set([...Object.keys(sourceBefore),...Object.keys(sourceAfter)])].filter(name=>sourceBefore[name]!==sourceAfter[name]);if(sourceChanged.length){passed=false;process.exitCode=1;error+='\nSource changed during test: '+sourceChanged.join(',');}
  if(errors.length){passed=false;process.exitCode=1;error+='\nUnexpected page errors were recorded';}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,blockedRequests,accounts,profile,ownPid,mainIdentity,runtimeEntry,normalExitCode,startedAt,elapsedMs:performance.now()-started,snapshots,sourceFileCount:Object.keys(sourceBefore).length,sourceBefore,sourceAfter,sourceChanged,testHash,initialConfigHash,finalConfigHash:fs.existsSync(file)?digest(fs.readFileSync(file)):null,loginDirectoryMarkers:markers,protectedProcess:{pid:protectedPid,before:protectedBefore,after:protectedAfter},realDataTouched:false,originalExecuted:false,originalInstalled:false,realMessageSent:false,externalApiCalled:false,packaged:false,fixtureBoundary:'Only isolated old JSON records and public demo inputs are prepared. The existing prepare-runtime script refreshes its generated package/version wrapper, which directly requires the repository src/main.cjs. Production main/getView/createView/activate/showError/IPC and renderer handlers are unchanged. No helper bypasses platform availability.',closedStatusBoundary:'Closed legacy accounts stay closed with session-closed. Every attempt to reopen fails with the full platform unavailable reason. Explicit selection may detach B but must never destroy its guest or public draft.',networkPolicy:'No HTTP(S) allowed; all non-loopback DNS fails and any HTTP(S) route is aborted.',notCovered:['Signal-native-component-or-LINE-extension-runtime','real-platform-login-or-message-delivery','real-login-directory-content-validation']},null,2));
  console.log(JSON.stringify({passed,checks:checks.map(value=>value.name),output}));
});
