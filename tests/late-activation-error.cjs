'use strict';
// Real Electron, native views, production IPC and renderer handlers. Only the
// first proxy configure for each public A fixture is held/rejected; this proves
// late error ownership, not an OS proxy failure or real-platform login.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/late-activation-error');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),checks=[],errors=[],requests=[],blockedRequests=[],snapshots=[],markers=[],accounts={};
const protectedPid=8624,startedAt=new Date().toISOString(),started=performance.now(),watchedPages=new WeakSet();
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const sourceHashes=()=>Object.fromEntries(fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(file=>fs.statSync(path.join(root,'src',file)).isFile()).map(file=>'src/'+file.replaceAll('\\','/')).sort().map(file=>[file,hash(fs.readFileSync(path.join(root,file)))]));
const sourceBefore=sourceHashes(),delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let app,page,server,endpoint,bGuest,bView,error='',passed=false,ownPid=null,protectedBefore,protectedAfter,fixtureEvents=[],rendererEvidence,finalLogs=[];
function protectedProcess(){
  const script='$p=Get-Process -Id '+protectedPid+' -ErrorAction SilentlyContinue; if($p){[pscustomobject]@{pid=$p.Id;startedAt=$p.StartTime.ToUniversalTime().ToString("o")}|ConvertTo-Json -Compress}else{"null"}';
  return JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true}).trim());
}
async function until(fn,timeout=12000,label='late activation fixture condition'){
  let last;const deadline=Date.now()+timeout;
  while(Date.now()<deadline){try{const result=await fn();if(result)return result;}catch(value){last=value;}await delay(40);}
  throw last||Error('Timed out: '+label);
}
function pass(name,details){checks.push({name,at:new Date().toISOString(),...(details?{details}:{})});console.log('PASS '+name);}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const invoke=(action,input)=>page.evaluate(({action,input})=>free.invoke(action,input),{action,input});
const tab=id=>page.locator('[data-select-account="'+id+'"] .account-tab-name');
const native=()=>app.evaluate(({BrowserWindow,webContents})=>{
  const host=BrowserWindow.getAllWindows().find(value=>value.webContents.getURL().endsWith('/renderer/index.html'));
  const describe=contents=>({id:contents.id,url:contents.getURL(),loading:contents.isLoading(),storagePath:contents.session.storagePath});
  return {hostId:host?.webContents.id,mounted:host?.contentView.children.filter(view=>view.webContents).map(view=>describe(view.webContents))||[],guests:webContents.getAllWebContents().filter(contents=>contents.id!==host?.webContents.id).map(describe)};
});
const accountNative=(snapshot,id)=>snapshot.guests.find(contents=>path.basename(contents.storagePath||'')==='free-rebuild-'+id);
const renderer=()=>page.evaluate(()=>({selectedId:state.selectedId,currentPlatform:state.currentPlatform,currentPage,currentView:{accountId:currentView.accountId,viewId:currentView.viewId,url:currentView.url,error:currentView.error||''},error:{hidden:document.querySelector('#view-error').hidden,text:document.querySelector('#view-error').textContent},evidence:window.__lateActivationEvidence}));
function logs(){const file=path.join(profile,'logs/main.log');return fs.existsSync(file)?fs.readFileSync(file,'utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)):[];}
function watchPage(value){if(watchedPages.has(value))return;watchedPages.add(value);value.on('pageerror',failure=>errors.push({url:value.url(),message:failure.message}));}
// A pending A preparation intentionally leaves an old showView request pending.
// Waiting for that entire queue before releasing A would deadlock the fixture.
async function settle(){await page.evaluate(async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});await delay(100);}
function addMarker(id){
  const file=path.join(profile,'browser/Partitions','free-rebuild-'+id,'public-login-directory-marker.txt');
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'Public isolated login-directory marker for '+id+'\n');markers.push({accountId:id,path:file,hash:hash(fs.readFileSync(file))});
}
function assertMarkers(){for(const marker of markers){assert.ok(fs.existsSync(marker.path),'Account session directory marker was removed');assert.equal(hash(fs.readFileSync(marker.path)),marker.hash);}}
async function capture(label){const value={label,at:new Date().toISOString(),state:await state(),native:await native(),renderer:await renderer(),logs:logs()};snapshots.push(value);return value;}
async function mounted(id,url){
  return until(async()=>{const value=await native(),guest=accountNative(value,id);return guest&&guest.url===url&&!guest.loading&&value.mounted.length===1&&value.mounted[0].id===guest.id?guest:null;},12000,'native account '+id+' is actually mounted');
}
async function assertB(label){
  await settle();const value=await capture(label);
  assert.equal(value.state.selectedId,accounts.B);assert.equal(value.state.currentPlatform,'custom');
  assert.equal(value.state.runtime.accountStates[accounts.B].state,'running');
  assert.deepEqual(value.native.mounted.map(contents=>({id:contents.id,url:contents.url})),[{id:bView.id,url:endpoint+'/healthy-b'}]);
  assert.deepEqual(value.renderer.currentView,{accountId:accounts.B,viewId:bView.id,url:endpoint+'/healthy-b',error:''});
  assert.equal(value.renderer.error.hidden,true);assert.equal(await bGuest.locator('#draft').inputValue(),'Public healthy B preserved draft');
  assert.equal(await bGuest.evaluate(()=>localStorage.getItem('public-login-marker')),'healthy-b');assertMarkers();return value;
}
async function setupA(label){
  const result=await app.evaluate((_electron,{endpoint,b,label})=>{
    const fixture=global.__lateActivationFixture,store=fixture.store;
    store.saveAccount({platform:'custom',name:'Public pending A '+label,url:endpoint+'/pending-'+label,chatSelectors:{incoming:'#messages .message',composer:'#draft',send:'#send'},translation:{incoming:false,outgoing:false}});
    const id=store.state.selectedId;
    fixture.gates.set(id,{label,used:false,reject:null,released:false});store.mutate('selectAccount',{id:b});
    fixture.scheduler.visit('custom');return {id,label};
  },{endpoint,b:accounts.B,label});
  accounts[label]=result.id;addMarker(result.id);
  // Same-account select intentionally may not broadcast unchanged selection.
  // Use the real settings action to publish the setup snapshot; takeover below
  // remains a physical tab click through the untouched renderer handler.
  await invoke('saveSettings',{layout:'horizontal'});
  await until(()=>app.evaluate((_electron,id)=>!!global.__lateActivationFixture.gates.get(id)?.reject,result.id),12000,'background A reached the configure gate');
  const before=await capture(label+'-background-pending'),view=accountNative(before.native,result.id);
  assert.ok(view,'Pending A already has a native WebContentsView/session');assert.equal(view.url,'');
  assert.equal(before.state.selectedId,accounts.B);assert.ok(!before.native.mounted.some(contents=>contents.id===view.id));
  assert.equal(requests.some(request=>request.path==='/pending-'+label),false,'The proxy gate precedes A URL submission');
  const event=await app.evaluate((_electron,id)=>global.__lateActivationFixture.events.find(event=>event.kind==='configure-held'&&event.accountId===id),result.id);
  assert.equal(event.selectedId,accounts.B,'The first pending creation originated while B was selected');
  await tab(result.id).click();
  await until(async()=>(await state()).selectedId===result.id,12000,'real click selects pending A');
  const claimed=await capture(label+'-foreground-takeover');
  assert.equal(accountNative(claimed.native,result.id).id,view.id,'Foreground takeover reuses the pending native view');
  return {id:result.id,label,oldViewId:view.id};
}
async function clickB(){await tab(accounts.B).click();await mounted(accounts.B,endpoint+'/healthy-b');await assertB('healthy-b-before-release');}
async function release(a){
  const eventStart=(await renderer()).evidence.events.length,toastStart=(await renderer()).evidence.toasts.length,logStart=logs().length;
  await app.evaluate((_electron,id)=>{
    const fixture=global.__lateActivationFixture,gate=fixture.gates.get(id);if(!gate?.reject||gate.released)throw Error('Public configure gate not pending');
    gate.released=true;fixture.events.push({kind:'failure-released',accountId:id,label:gate.label,at:new Date().toISOString(),selectedId:fixture.store.state.selectedId});
    const error=Error('Public late proxy failure '+gate.label);error.code='FIXTURE_PROXY_FAILURE';gate.reject(error);
  },a.id);
  await until(()=>logs().slice(logStart).some(entry=>entry.code==='FIXTURE_PROXY_FAILURE'),12000,'released A rejection reaches the production diagnostic');
  await settle();return {eventStart,toastStart,logStart};
}
async function assertOwned(a,since,{requiredLog=false,current=false,retired=false}={}){
  const evidence=(await renderer()).evidence,newEvents=evidence.events.slice(since.eventStart),newToasts=evidence.toasts.slice(since.toastStart),failureLogs=logs().slice(since.logStart).filter(entry=>entry.code==='FIXTURE_PROXY_FAILURE');
  assert.ok(failureLogs.every(entry=>entry.accountId===a.id),'A late failure must never be logged as B or another account');
  if(requiredLog)assert.ok(failureLogs.length>0,'A valid failed creation must produce its diagnostic');
  const errorsForFailure=newEvents.filter(event=>event.error.includes('Public late proxy failure '+a.label));
  assert.ok(errorsForFailure.every(event=>event.accountId===a.id),'Late error view events must carry their originating A');
  if(current)assert.ok(errorsForFailure.some(event=>event.selectedId===a.id&&event.currentViewAccountId===a.id&&event.currentViewError===event.error&&event.visibleError===event.error),'A still-current failure must be visible through the real renderer handler');
  if(retired)assert.equal(errorsForFailure.length,0,'Retired creation errors must not target an account that is closed/deleted/rebuilt');
  assert.ok(newToasts.every(event=>!event.text.includes('Public late proxy failure '+a.label)||event.selectedId===a.id&&!retired),'Stale IPC rejection must not become a toast on B or rebuilt A');
  return {failureLogs,errorEvents:errorsForFailure,toasts:newToasts};
}
function fixtureHTML(label){return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';script-src \'unsafe-inline\';style-src \'unsafe-inline\';connect-src \'none\'"><title>Public '+label+'</title></head><body data-free-conversation="public-late-error" data-free-conversation-type="private"><div id="messages"><div class="message" data-message-id="public-1">Public fixture text</div></div><input id="draft" aria-label="Public draft"><button type="button" id="send">No send handler</button><script>localStorage.setItem("public-login-marker",'+JSON.stringify(label)+');</script></body></html>';}

(async()=>{
  protectedBefore=protectedProcess();
  server=http.createServer((req,res)=>{requests.push({path:req.url,method:req.method,at:new Date().toISOString()});if(req.method!=='GET'){res.writeHead(405);res.end();return;}res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'});res.end(fixtureHTML(req.url==='/healthy-b'?'healthy-b':req.url.slice(1)));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));endpoint='http://127.0.0.1:'+server.address().port;
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION','FREE_REBUILD_TEST_STATUS','ELECTRON_EXTRA_LAUNCH_ARGS'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,timeout:30000,args:['--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
  ownPid=app.process().pid;assert.notEqual(ownPid,protectedPid);
  const context=app.context();context.on('page',watchPage);context.pages().forEach(watchPage);
  await context.route(/^https?:\/\//,route=>{const url=route.request().url();if(new URL(url).origin===endpoint)return route.continue();blockedRequests.push({url,at:new Date().toISOString()});return route.abort('blockedbyclient');});
  page=await app.firstWindow();watchPage(page);page.setDefaultTimeout(12000);await page.getByTestId('platform-demo').waitFor();
  assert.equal(path.resolve((await state()).runtime.dataDir),profile);assert.deepEqual((await state()).accounts,[]);
  await app.evaluate((_electron,root)=>{
    const requireModule=process.mainModule.require.bind(process.mainModule),{Store}=requireModule(root+'/src/core.cjs'),{BackgroundViews}=requireModule(root+'/src/background-views.cjs'),{SessionProxyRouter}=requireModule(root+'/src/session-proxy.cjs');
    const originalPublic=Store.prototype.public,originalVisit=BackgroundViews.prototype.visit,originalConfigure=SessionProxyRouter.prototype.configure;
    const fixture=global.__lateActivationFixture={store:null,scheduler:null,gates:new Map(),events:[]};
    Store.prototype.public=function(...args){fixture.store=this;Store.prototype.public=originalPublic;return originalPublic.apply(this,args);};
    BackgroundViews.prototype.visit=function(...args){fixture.scheduler=this;BackgroundViews.prototype.visit=originalVisit;return originalVisit.apply(this,args);};
    SessionProxyRouter.prototype.configure=function(ses,account){
      const gate=fixture.gates.get(account.id);
      if(gate&&!gate.used){gate.used=true;fixture.events.push({kind:'configure-held',accountId:account.id,label:gate.label,at:new Date().toISOString(),selectedId:fixture.store.state.selectedId,storagePath:ses.storagePath});return new Promise((_resolve,reject)=>{gate.reject=reject;});}
      return originalConfigure.call(this,ses,account);
    };
    fixture.restored=()=>Store.prototype.public===originalPublic&&BackgroundViews.prototype.visit===originalVisit;
    fixture.restore=()=>{Store.prototype.public=originalPublic;BackgroundViews.prototype.visit=originalVisit;SessionProxyRouter.prototype.configure=originalConfigure;};
  },root);
  await state();
  await page.evaluate(()=>{
    const evidence=window.__lateActivationEvidence={events:[],toasts:[],clicks:[]};
    free.onView(view=>evidence.events.push({at:new Date().toISOString(),accountId:view.accountId||'',viewId:view.viewId??null,error:view.error||'',selectedId:state.selectedId,currentViewAccountId:currentView.accountId||'',currentViewId:currentView.viewId??null,currentViewError:currentView.error||'',visibleError:document.querySelector('#view-error').hidden?'':document.querySelector('#view-error').textContent}));
    document.addEventListener('click',event=>{const account=event.target.closest('[data-select-account]');if(account)evidence.clicks.push({at:new Date().toISOString(),accountId:account.dataset.selectAccount,trusted:event.isTrusted});},true);
    new MutationObserver(()=>{const text=document.querySelector('#toast').textContent||'';if(text.includes('Public late proxy failure'))evidence.toasts.push({at:new Date().toISOString(),text,selectedId:state.selectedId,currentViewId:currentView.viewId??null});}).observe(document.querySelector('#toast'),{childList:true,subtree:true,characterData:true,attributes:true});
  });
  const b=await invoke('saveAccount',{platform:'custom',name:'Public healthy B',url:endpoint+'/healthy-b',chatSelectors:{incoming:'#messages .message',composer:'#draft',send:'#send'},translation:{incoming:false,outgoing:false}});accounts.B=b.selectedId;
  await invoke('saveSettings',{layout:'horizontal',messageSound:false,messageNotice:'off',translation:{provider:'none'},clientCloseType:2});
  await page.getByTestId('nav-workspace').click();bView=await mounted(accounts.B,endpoint+'/healthy-b');
  bGuest=await until(()=>context.pages().find(value=>value!==page&&value.url()===endpoint+'/healthy-b'));await bGuest.locator('#draft').fill('Public healthy B preserved draft');addMarker(accounts.B);
  assert.equal(await app.evaluate(()=>global.__lateActivationFixture.restored()),true,'Setup-only Store/public and scheduler/visit wrappers must already be restored');
  pass('empty-isolated-profile-and-healthy-native-B-with-setup-hooks-restored',{ownPid,protectedPid,bViewId:bView.id});

  const switched=await setupA('switch-to-b');await clickB();const switchedSince=await release(switched);
  const switchedOwnership=await assertOwned(switched,switchedSince,{requiredLog:true});await assertB('B-after-late-A-failure');
  assert.equal((await state()).runtime.accountStates[switched.id].state,'error');
  pass('background-A-foreground-takeover-then-mounted-B-keeps-view-draft-and-error',{...switched,...switchedOwnership});await page.screenshot({path:path.join(output,'B-after-late-A-failure.png')});await invoke('deleteAccount',{id:switched.id});

  const current=await setupA('still-current');const currentSince=await release(current);
  const currentOwnership=await assertOwned(current,currentSince,{requiredLog:true,current:true});
  pass('still-valid-current-A-reports-a-visible-error-with-A-diagnostic',{...current,...currentOwnership});await clickB();await invoke('deleteAccount',{id:current.id});

  for(const operation of ['deleteAccount','suspendAccount']){
    const retired=await setupA(operation);await clickB();await invoke(operation,{id:retired.id});const since=await release(retired);
    const ownership=await assertOwned(retired,since,{retired:true});await assertB('B-after-'+operation+'-old-failure');
    const result=await state();if(operation==='deleteAccount')assert.equal(result.accounts.some(account=>account.id===retired.id),false);else{assert.equal(result.accounts.find(account=>account.id===retired.id).isOff,true);assert.notEqual(result.runtime.accountStates[retired.id].state,'error');}
    pass(operation+'-invalidates-old-creation-without-touching-B-or-login-directory',{...retired,...ownership});
    if(operation==='suspendAccount')await invoke('deleteAccount',{id:retired.id});
  }

  const rebuilt=await setupA('same-id-rebuilt');await clickB();
  await invoke('saveAccount',{id:rebuilt.id,url:endpoint+'/rebuilt-a'});const newA=await mounted(rebuilt.id,endpoint+'/rebuilt-a');assert.notEqual(newA.id,rebuilt.oldViewId);
  const newAGuest=await until(()=>context.pages().find(value=>value!==page&&value.url()===endpoint+'/rebuilt-a'));await newAGuest.locator('#draft').fill('Public replacement A preserved draft');
  const rebuiltSince=await release(rebuilt);const rebuiltOwnership=await assertOwned(rebuilt,rebuiltSince,{retired:true});
  const rebuiltSnapshot=await capture('same-id-new-A-after-old-failure');
  assert.equal(rebuiltSnapshot.state.selectedId,rebuilt.id);assert.equal(rebuiltSnapshot.state.runtime.accountStates[rebuilt.id].state,'running');
  assert.equal(rebuiltSnapshot.renderer.currentView.accountId,rebuilt.id);assert.equal(rebuiltSnapshot.renderer.currentView.viewId,newA.id);assert.equal(rebuiltSnapshot.renderer.currentView.error,'');assert.equal(rebuiltSnapshot.renderer.error.hidden,true);
  assert.deepEqual(rebuiltSnapshot.native.mounted.map(contents=>contents.id),[newA.id]);assert.equal(await newAGuest.locator('#draft').inputValue(),'Public replacement A preserved draft');assertMarkers();
  await page.screenshot({path:path.join(output,'same-id-new-A-after-old-failure.png')});await clickB();
  pass('same-id-config-change-rebuild-ignores-old-native-creation-failure',{...rebuilt,newViewId:newA.id,...rebuiltOwnership});
  rendererEvidence=(await renderer()).evidence;
  for(const label of ['switch-to-b','still-current','deleteAccount','suspendAccount','same-id-rebuilt'])assert.ok(rendererEvidence.clicks.some(event=>event.accountId===accounts[label]&&event.trusted),'Each pending A takeover must use a trusted UI click');
  assert.deepEqual(errors,[]);assert.deepEqual(blockedRequests,[]);assert.ok(requests.every(request=>request.method==='GET'));assert.deepEqual(sourceHashes(),sourceBefore);assertMarkers();passed=true;
})().catch(value=>{error=value.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app){
    try{fixtureEvents=await app.evaluate(()=>{const fixture=global.__lateActivationFixture;if(!fixture)return [];for(const gate of fixture.gates.values())if(gate.reject&&!gate.released){gate.released=true;const error=Error('Public fixture cleanup');error.code='FIXTURE_CLEANUP';gate.reject(error);}fixture.restore();return fixture.events;});}catch(value){error+='\nFixture cleanup: '+value.message;passed=false;process.exitCode=1;}
    try{if(ownPid===protectedPid)throw Error('Refusing to close protected PID');await app.close();}catch(value){error+='\nIsolated Electron close: '+value.message;passed=false;process.exitCode=1;}
  }
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  finalLogs=logs();
  try{protectedAfter=protectedProcess();assert.deepEqual(protectedAfter,protectedBefore,'Protected real PID identity changed');assertMarkers();}catch(value){error+='\nPreservation check: '+value.message;passed=false;process.exitCode=1;}
  const sourceAfter=sourceHashes(),sourceChanged=[...new Set([...Object.keys(sourceBefore),...Object.keys(sourceAfter)])].filter(file=>sourceBefore[file]!==sourceAfter[file]);
  if(sourceChanged.length){error+='\nProduction source changed during test: '+sourceChanged.join(',');passed=false;process.exitCode=1;}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,accounts,profile,endpoint,ownPid,protectedProcess:{pid:protectedPid,before:protectedBefore,after:protectedAfter},startedAt,elapsedMs:performance.now()-started,requests,blockedRequests,snapshots,fixtureEvents,rendererEvidence,logs:finalLogs,loginDirectoryMarkers:markers,sourceBefore,sourceAfter,sourceChanged,realDataTouched:false,originalExecuted:false,originalInstalled:false,packaged:false,realMessageSent:false,externalApiCalled:false,fixtureBoundary:'SessionProxyRouter.prototype.configure holds and rejects only the first public A configure call; all later calls use the real implementation. Store.public and BackgroundViews.visit are briefly wrapped only to capture real setup objects, then restored. createView/getView/activate/showError/IPC/renderer are unchanged.',sameIdBoundary:'The real saveAccount URL-change path destroys the pending native A and recreates a new native view with the same account ID; this is not delete/reimport.',networkPolicy:'Only the fixture loopback origin is allowed by Playwright; non-loopback DNS is denied.',notCovered:['actual-OS-proxy-configuration-failure','real-platform-login-network-or-message-delivery','real-login-directory-content-validation']},null,2));
  console.log(JSON.stringify({passed,checks:checks.map(check=>check.name),output}));
});
