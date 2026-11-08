'use strict';
// Production Electron, real loopback HTTP and the unchanged 30-second timeout.
// Every account/profile is a fixed public fixture; no original or real account runs.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {Store}=require('../src/core.cjs');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/background-platforms');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),checks=[],errors=[],requests=[],blockedRequests=[],measurements={},snapshots={};
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const sourceHashes=()=>Object.fromEntries(fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(file=>fs.statSync(path.join(root,'src',file)).isFile()).map(file=>'src/'+file.replaceAll('\\','/')).sort().map(file=>[file,hash(fs.readFileSync(path.join(root,file)))]));
const sourceBefore=sourceHashes(),started=performance.now(),startedAt=new Date().toISOString(),watchedPages=new WeakSet();
let app,page,server,held,endpoint,error='',passed=false,markerPath,markerHash,initialAccounts,initialOrders,accounts;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,timeout=15000,label='background platform condition'){
  let last;const deadline=Date.now()+timeout;
  while(Date.now()<deadline){try{const value=await fn();if(value)return value;}catch(value){last=value;}await delay(40);}
  throw last||Error('Timed out: '+label);
}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const tab=id=>page.locator(`[data-select-account="${id}"] .account-tab-name`);
const native=()=>app.evaluate(({BrowserWindow,webContents})=>({
  mounted:BrowserWindow.getAllWindows()[0].contentView.children.filter(view=>view.webContents).map(view=>({id:view.webContents.id,url:view.webContents.getURL()})),
  guests:webContents.getAllWebContents().filter(contents=>contents.id!==BrowserWindow.getAllWindows()[0].webContents.id).map(contents=>({id:contents.id,url:contents.getURL(),loading:contents.isLoading(),storagePath:contents.session.storagePath}))
}));
function watchPage(value){if(watchedPages.has(value))return;watchedPages.add(value);value.on('pageerror',failure=>errors.push({url:value.url(),message:failure.message}));}
function pass(name,details){checks.push({name,...(details?{details}:{})});console.log('PASS '+name);}
function logEntries(){const file=path.join(profile,'logs','main.log');return fs.existsSync(file)?fs.readFileSync(file,'utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)):[];}
function orders(snapshot){return {platformOrder:snapshot.platformOrder,horizontalOrder:snapshot.horizontalOrder,verticalOrder:snapshot.verticalOrder};}
function assertClosedPreserved(snapshot){
  assert.equal(snapshot.accounts.find(account=>account.id===accounts.C).isOff,true);
  assert.equal(snapshot.runtime.openAccountIds.includes(accounts.C),false);
  assert.equal(requests.some(request=>request.path==='/closed'),false);
  assert.equal(hash(fs.readFileSync(markerPath)),markerHash);
  assert.deepEqual(snapshot.accounts,initialAccounts);assert.deepEqual(orders(snapshot),initialOrders);
}
function fixture(label){
  return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\';script-src \'unsafe-inline\';connect-src \'none\'"><title>Public '+label+'</title></head><body data-free-conversation="public-local" data-free-conversation-type="private"><div class="chatlist-chat active" data-peer-id="public-peer"></div><header class="chat-info"><span class="peer-title">Public fixture</span></header><div id="messages" class="bubbles"><div class="bubble" data-message-id="public-1"><div class="message">Public local message</div></div></div><form class="chat-input"><input id="draft"><button id="send" type="button">Local fixture only</button></form><script>localStorage.setItem("public-background-marker",'+JSON.stringify(label)+');</script>';
}

(async()=>{
  assert.match(fs.readFileSync(path.join(root,'src/background-views.cjs'),'utf8'),/timeoutMs\s*=\s*30000/,'This regression must exercise the production 30-second default');
  server=http.createServer((req,res)=>{
    const entry={path:req.url,method:req.method,at:new Date().toISOString(),elapsedMs:performance.now()-started};requests.push(entry);
    if(req.url==='/fail'){entry.failure='socket-destroyed-by-local-fixture';res.destroy();return;}
    if(!['/fast-a','/hang','/closed','/unvisited-fast'].includes(req.url)){res.writeHead(404);res.end('Public fixture path not found');return;}
    res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'});res.write(fixture(req.url));
    if(req.url==='/hang'){
      if(held){errors.push({url:req.url,message:'The hanging account was requested more than once'});res.end('</body></html>');return;}
      held=res;return;
    }
    res.end('</body></html>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));endpoint='http://127.0.0.1:'+server.address().port;
  const store=new Store(path.join(profile,'state.json')),selectors={incoming:'#messages .message',composer:'#draft',send:'#send'};
  const add=(label,platform,pathname,isOff=false)=>{store.saveAccount({platform,name:'Public background '+label,...(pathname?{url:endpoint+pathname,chatSelectors:selectors}:{}),isOff,translation:{incoming:false,outgoing:false}});return store.state.selectedId;};
  accounts={A:add('A','custom','/fast-a'),B:add('B','custom','/hang'),C:add('C closed','custom','/closed',true),D:add('D unvisited','telegram-k','/unvisited-fast'),E:add('E foreground','demo'),F:add('F failure','facebook-business','/fail')};
  store.saveSettings({layout:'horizontal',messageSound:false,messageNotice:'off',translation:{provider:'none'},clientCloseType:2});
  store.mutate('reorderPlatforms',{ids:['custom','facebook-business','telegram-k','demo']});store.mutate('selectAccount',{id:accounts.A});
  initialAccounts=store.public().accounts;initialOrders=orders(store.public());
  markerPath=path.join(profile,'browser','Partitions','free-rebuild-'+accounts.C,'public-closed-session-marker.txt');
  fs.mkdirSync(path.dirname(markerPath),{recursive:true});fs.writeFileSync(markerPath,'Public closed-account session marker\n');markerHash=hash(fs.readFileSync(markerPath));
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION','FREE_REBUILD_TEST_STATUS','ELECTRON_EXTRA_LAUNCH_ARGS'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,timeout:30000,args:['--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
  const context=app.context();context.on('page',watchPage);context.pages().forEach(watchPage);
  await context.route(/^https?:\/\//,route=>{
    const url=route.request().url();if(new URL(url).origin===endpoint)return route.continue();
    blockedRequests.push({url,resourceType:route.request().resourceType(),at:new Date().toISOString()});return route.abort('blockedbyclient');
  });
  page=await app.firstWindow();watchPage(page);page.setDefaultTimeout(12000);
  await page.evaluate(()=>{window.backgroundPlatformViews={};free.onView(value=>{if(value.accountId)window.backgroundPlatformViews[value.accountId]={viewId:value.viewId,error:value.error,loading:value.loading,accountState:value.accountState};});});
  await page.getByTestId('nav-workspace').click();
  await until(()=>held,10000,'current platform B initial response starts');
  await until(async()=>(await state()).runtime.accountStates[accounts.A]?.state==='running',10000,'current A is ready');
  await until(async()=>(await native()).mounted.some(contents=>contents.url===endpoint+'/fast-a'),10000,'current A has actually attached');
  snapshots.beforeForeground={state:await state(),native:await native()};assertClosedPreserved(snapshots.beforeForeground.state);
  assert.equal(requests.some(request=>request.path==='/unvisited-fast'||request.path==='/fail'),false,'The held current platform keeps the next background slot until timeout');
  assert.equal(snapshots.beforeForeground.native.guests.some(contents=>contents.url.endsWith('/demo.html')),false,'The explicit foreground fixture must not already be warm');
  assert.equal(logEntries().some(entry=>entry.accountId===accounts.B&&entry.code==='BACKGROUND_VIEW_TIMEOUT'),false);
  const bNative=snapshots.beforeForeground.native.guests.find(contents=>path.basename(contents.storagePath)==='free-rebuild-'+accounts.B);assert.ok(bNative);assert.equal(bNative.loading,true);
  pass('startup-prepares-current-platform-first-and-retains-closed-session');

  const foregroundStarted=performance.now();await page.locator('#sidebar-apps [data-platform-family="demo"]').click();
  const demoMounted=await until(async()=>{const value=await native();return value.mounted.find(contents=>contents.url.endsWith('/demo.html'));},5000,'explicit foreground demo attaches before the background timeout');
  measurements.foregroundDemoMs=performance.now()-foregroundStarted;
  assert.ok(measurements.foregroundDemoMs<2500,'A foreground account must attach without waiting for the background queue');
  assert.equal((await state()).selectedId,accounts.E);assert.equal(held.writableEnded,false);assert.equal(requests.some(request=>request.path==='/unvisited-fast'),false);
  const demoPage=await until(()=>context.pages().find(value=>value!==page&&value.url().endsWith('/demo.html')));await demoPage.locator('#message').fill('Public preserved foreground draft');
  const configAfterForeground=fs.readFileSync(path.join(profile,'state.json'),'utf8');
  for(let i=0;i<5;i++)await tab(accounts.E).click();
  assert.equal(fs.readFileSync(path.join(profile,'state.json'),'utf8'),configAfterForeground);
  assert.deepEqual((await native()).mounted,[demoMounted]);assert.equal(await demoPage.locator('#message').inputValue(),'Public preserved foreground draft');
  pass('explicit-foreground-and-repeated-selection-preserve-native-view-and-draft',{foregroundDemoMs:measurements.foregroundDemoMs});

  // Do not select D or its platform: its actual HTTP request must come from the
  // production background scheduler after B exhausts the real timeout.
  await until(()=>requests.find(request=>request.path==='/unvisited-fast'),45000,'unvisited Telegram platform loads after production B timeout');
  const timeout=await until(()=>logEntries().find(entry=>entry.event==='background-view-failed'&&entry.accountId===accounts.B&&entry.code==='BACKGROUND_VIEW_TIMEOUT'),5000,'production timeout diagnostic is written');
  const bRequest=requests.find(request=>request.path==='/hang'),dRequest=requests.find(request=>request.path==='/unvisited-fast'),fRequest=requests.find(request=>request.path==='/fail');
  measurements.hangToUnvisitedRequestMs=dRequest.elapsedMs-bRequest.elapsedMs;measurements.hangToTimeoutLogMs=Date.parse(timeout.at)-Date.parse(bRequest.at);
  assert.ok(measurements.hangToTimeoutLogMs>=29000,'The production 30-second wait must actually elapse');
  assert.ok(fRequest&&fRequest.elapsedMs>bRequest.elapsedMs&&fRequest.elapsedMs<dRequest.elapsedMs,'A failed intervening platform must not prevent the next platform');
  assert.ok(Date.parse(dRequest.at)>=Date.parse(timeout.at),'The unvisited platform must start after the timeout diagnostic');
  await until(async()=>(await native()).guests.some(contents=>path.basename(contents.storagePath)==='free-rebuild-'+accounts.D&&contents.url===endpoint+'/unvisited-fast'&&!contents.loading),10000,'unvisited D native document has committed and finished loading');
  snapshots.afterTimeout={state:await state(),native:await native(),logs:logEntries()};
  assert.equal(snapshots.afterTimeout.state.currentPlatform,'demo');assert.equal(snapshots.afterTimeout.state.selectedId,accounts.E);
  assert.equal(snapshots.afterTimeout.state.runtime.accountStates[accounts.B].state,'error');
  assert.equal(snapshots.afterTimeout.state.runtime.accountStates[accounts.F].state,'error');
  assert.equal(snapshots.afterTimeout.state.runtime.diagnosticLogHealthy,true);
  assert.ok(snapshots.afterTimeout.state.runtime.openAccountIds.includes(accounts.D));
  assert.ok(snapshots.afterTimeout.native.guests.some(contents=>contents.url===endpoint+'/unvisited-fast'));
  assert.ok(snapshots.afterTimeout.logs.some(entry=>entry.event==='background-view-failed'&&entry.accountId===accounts.F));
  assert.equal(snapshots.afterTimeout.logs.filter(entry=>entry.event==='background-view-failed'&&entry.accountId===accounts.B&&entry.code==='BACKGROUND_VIEW_TIMEOUT').length,1);
  assert.deepEqual(snapshots.afterTimeout.native.mounted,[demoMounted]);assertClosedPreserved(snapshots.afterTimeout.state);
  pass('real-production-timeout-and-failed-platform-continue-to-unvisited-platform',measurements);
  await page.screenshot({path:path.join(output,'timeout-and-foreground.png')});

  held.end('</body></html>');
  await until(async()=>(await state()).runtime.accountStates[accounts.B]?.state==='running',15000,'late successful B load clears its recoverable background error');
  await until(()=>page.evaluate(id=>window.backgroundPlatformViews[id]?.error==='',accounts.B),5000,'B error-clearing view event');
  snapshots.afterRecovery={state:await state(),native:await native()};
  assert.equal(snapshots.afterRecovery.native.guests.find(contents=>contents.url===endpoint+'/hang').id,bNative.id);
  assert.deepEqual(snapshots.afterRecovery.native.mounted,[demoMounted]);assert.equal(snapshots.afterRecovery.state.selectedId,accounts.E);assert.equal(demoPage.isClosed(),false);
  assert.equal(await demoPage.locator('#message').inputValue(),'Public preserved foreground draft');
  assert.equal(requests.filter(request=>request.path==='/hang').length,1);assert.equal(requests.filter(request=>request.path==='/unvisited-fast').length,1);
  assertClosedPreserved(snapshots.afterRecovery.state);assert.deepEqual(errors,[]);assert.deepEqual(blockedRequests,[]);assert.deepEqual(sourceHashes(),sourceBefore);
  pass('late-background-load-recovers-without-destroying-the-foreground-or-clearing-sessions');
  await page.screenshot({path:path.join(output,'background-recovered.png')});passed=true;
})().catch(value=>{error=value.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(held&&!held.writableEnded)held.end('</body></html>');
  if(app)try{await app.close();}catch(value){passed=false;process.exitCode=1;error+='\nIsolated Electron close failed: '+value.message;}
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  const sourceAfter=sourceHashes(),sourceChanged=[...new Set([...Object.keys(sourceBefore),...Object.keys(sourceAfter)])].filter(file=>sourceBefore[file]!==sourceAfter[file]);
  if(sourceChanged.length){passed=false;process.exitCode=1;error+='\nProduction source changed during test: '+sourceChanged.join(',');}
  if(errors.length){passed=false;process.exitCode=1;error+='\nJavaScript fixture errors were recorded';}
  if(markerPath&&(!fs.existsSync(markerPath)||hash(fs.readFileSync(markerPath))!==markerHash)){passed=false;process.exitCode=1;error+='\nClosed session marker changed after shutdown';}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,requests,blockedRequests,measurements,snapshots,accounts,profile,startedAt,elapsedMs:performance.now()-started,productionTimeoutMs:30000,sourceFileCount:Object.keys(sourceBefore).length,sourceBefore,sourceAfter,sourceChanged,closedSessionMarker:{path:markerPath,hash:markerHash},realDataTouched:false,originalExecuted:false,realMessageSent:false,externalApiCalled:false,externalHttpPolicy:'Only the fixture loopback origin is allowed; all other HTTP requests are aborted and non-loopback DNS is denied',notCovered:['real-platform-login-and-network-DOM','real-account-messages-and-attachments','proxy-configuration-cancellation']},null,2));
  console.log(JSON.stringify({passed,checks,measurements,output}));
});
