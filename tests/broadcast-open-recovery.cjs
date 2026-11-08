'use strict';
// Diagnostic only: production Electron/main/renderer/preloads; authored public
// WA documents, empty isolated data and one controlled view-creation delay.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/broadcast-fixes-20261105/windows');fs.mkdirSync(base,{recursive:true});const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile');
const files=['package.json',...fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(file=>fs.statSync(path.join(root,'src',file)).isFile()).map(file=>'src/'+file.replaceAll('\\','/'))];
const hashes=()=>Object.fromEntries(files.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const report={passed:false,output,profile,sourceBefore:hashes(),checks:[],observations:[],errors:[],realAccountsUsed:false,realDataTouched:false,externalNetworkUsed:false,realMessagesSent:false,originalExecuted:false};
const fixture=fs.readFileSync(path.join(root,'tests/fixtures/wa-current.html'),'utf8').replace("fixture.append('Current structure history',{timestamp:midnight-1});fixture.append('Own history',{own:true,timestamp:midnight-1});",'').replace('</script>',`
localStorage.setItem('last-wid-md',JSON.stringify(new URL(location.href).searchParams.get('owner')));
fixture.nativeAttempts=0;
const jobTarget=Object.assign(headerChat,{canSend:true,formattedTitle:'Public fixture person',isSuspendedOrTerminated:()=>false,isGroup:false});
const jobResults={OK:'OK'},jobCollection={_models:[jobTarget]},jobListeners=new Map();
const jobSocket={state:'CONNECTED',hasSynced:true,on(name,fn){const list=jobListeners.get(name)||[];list.push(fn);jobListeners.set(name,list);},off(name,fn){jobListeners.set(name,(jobListeners.get(name)||[]).filter(value=>value!==fn));}};
window.require=name=>{if(name==='WAWebChatCollection')return{ChatCollection:jobCollection};if(name==='WAWebSocketModel')return{Socket:jobSocket};if(name==='WAWebSendMsgResultAction')return{SendMsgResult:jobResults};if(name==='WAWebSendTextMsgChatAction')return{sendTextMsgToChat:async()=>{fixture.nativeAttempts++;throw Error('Diagnostic must not send');}};throw Error('Unsupported public fixture module '+name);};
</script>`);
let app,page,b,a,bGuest;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label,timeout=12000){let last;const end=Date.now()+timeout;while(Date.now()<end){try{const result=await fn();if(result)return result;}catch(error){last=error;}await delay(30);}throw last||Error(label+' timed out');}
const invoke=(action,input)=>page.evaluate(({action,input})=>free.invoke(action,input),{action,input});
const state=()=>invoke('getState');
const tab=id=>page.locator('[data-select-account="'+id+'"] .account-tab-name');
const hostState=()=>page.evaluate(()=>({selectedId:state.selectedId,currentPage,modalActive,modalSerial,dialogOpen:document.querySelector('#modal').open,dialogTitle:document.querySelector('#modal-title').textContent,formPresent:!!document.querySelector('#message-job-form'),formVisible:!!document.querySelector('#message-job-form')?.getClientRects().length,quickbarHidden:document.querySelector('#translation-quickbar')?.hidden,view:currentView.accountId,toast:document.querySelector('#toast').hidden?'':document.querySelector('#toast').textContent}));
const native=()=>app.evaluate(({BrowserWindow})=>{const win=BrowserWindow.getAllWindows().find(win=>win.webContents.getURL().endsWith('/renderer/index.html'));return{hostId:win.webContents.id,children:win.contentView.children.filter(view=>view.webContents).map(view=>({id:view.webContents.id,url:view.webContents.getURL(),bounds:view.getBounds()}))};});
async function capture(label){const value={label,at:new Date().toISOString(),host:await hostState(),native:await native(),gate:await app.evaluate(()=>({entered:global.__broadcastReview.entered,released:global.__broadcastReview.released,events:global.__broadcastReview.events}))};report.observations.push(value);await page.screenshot({path:path.join(output,label+'.png')});return value;}
function pass(name,details){report.checks.push({name,...(details?{details}:{})});console.log('PASS '+name);}
async function menuItem(){const button=bGuest.getByRole('button',{name:'聊天工具',exact:true});await button.click();const item=bGuest.getByRole('menuitem',{name:'群发工具',exact:true});await item.waitFor({state:'visible'});return item;}
async function zeroSubmissions(){assert.deepEqual((await invoke('getMessageJobs')).jobs,[]);assert.equal(await bGuest.evaluate(()=>fixture.nativeAttempts),0);assert.deepEqual(await bGuest.evaluate(()=>fixture.sent),[]);}
async function closeAndRestore(id){await page.locator('#modal-close').click();await until(async()=>!(await hostState()).dialogOpen&&(await native()).children.length===1,'dialog closed and view mounted');assert.equal((await state()).selectedId,id);}
(async()=>{
  const {Store}=require(path.join(root,'src/core.cjs'));fs.mkdirSync(profile,{recursive:true});const seed=new Store(path.join(profile,'state.json'));seed.saveSettings({messageSound:false,messageNotice:'off',clientCloseType:2});await seed.closeNavigation();
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION','FREE_REBUILD_TEST_STATUS','ELECTRON_EXTRA_LAUNCH_ARGS'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,args:['--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND'],timeout:30000});
  await app.evaluate(({app,session},input)=>{
    const require=process.getBuiltinModule('module').createRequire(input.root+'/package.json'),{SessionProxyRouter}=require(input.root+'/src/session-proxy.cjs');
    const original=SessionProxyRouter.prototype.configure;
    const f=global.__broadcastReview={entered:false,released:false,release:null,events:[],blocked:[],translations:[]};globalThis.fetch=async input=>{const url=new URL(String(input)),text=url.searchParams.get('q');if(url.origin!=='https://translate.googleapis.com'||!text?.startsWith('Public switch incoming '))throw Error('Only public fixture translations are permitted');f.translations.push(text);return new Response(JSON.stringify([[['公开译文：'+text,text,null,null]],null,'en']),{headers:{'content-type':'application/json'}});};
    SessionProxyRouter.prototype.configure=async function(ses,account){if(account.name==='Public pending A'&&!f.entered){f.entered=true;f.events.push({type:'configure-held',id:account.id,at:Date.now(),proxyEnabled:account.proxy.enabled});await new Promise(resolve=>{f.release=()=>{f.released=true;f.events.push({type:'configure-released',at:Date.now()});resolve();};});}return original.call(this,ses,account);};
    f.restore=()=>{SessionProxyRouter.prototype.configure=original;};
    const install=ses=>{ses.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(details,done)=>{const url=new URL(details.url),allowed=url.origin==='https://web.whatsapp.com'&&['/broadcast-review','/favicon.ico'].includes(url.pathname);if(!allowed)f.blocked.push({origin:url.origin,path:url.pathname});done({cancel:!allowed});});ses.protocol.handle('https',request=>new Response(new URL(request.url).pathname==='/broadcast-review'?input.fixture:'',{headers:{'content-type':'text/html;charset=utf-8'}}));};
    install(session.defaultSession);app.on('session-created',install);
  },{root,fixture});
  page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',error=>report.errors.push(error.message));await page.getByTestId('platform-demo').waitFor();assert.equal(path.resolve((await state()).runtime.dataDir),profile);assert.deepEqual((await state()).accounts,[]);
  await invoke('saveAccount',{platform:'whatsapp',name:'Public ready B',url:'https://web.whatsapp.com/broadcast-review?owner=70000002@c.us',translation:{incoming:false,outgoing:false}});b=(await state()).selectedId;await page.getByTestId('nav-workspace').click();
  bGuest=await until(()=>app.context().pages().find(candidate=>candidate!==page&&candidate.url().includes('owner=70000002')),'B guest created');bGuest.on('pageerror',error=>report.errors.push(error.message));await bGuest.waitForFunction(()=>!!window.fixture);await bGuest.getByRole('button',{name:'聊天工具',exact:true}).waitFor();await until(async()=>(await native()).children.some(value=>value.url.includes('owner=70000002')),'B mounted');
  await page.locator('#toggle-translation-quickbar').click();
  for(let index=0;index<8;index++){
    await(await menuItem()).click();await page.locator('#message-job-form').waitFor();assert.equal((await native()).children.length,0);await zeroSubmissions();await closeAndRestore(b);
  }
  pass('Eight normal trusted toolbar open/close cycles show the production form and restore the same isolated account without tasks or sends');
  report.taskList=await page.evaluate(async accountId=>{
    const account=state.accounts.find(value=>value.id===accountId),members=Array.from({length:10000},(_,index)=>({uid:String(80000000+index)+'@c.us',status:'fail',submitted:false,reasonCode:'native-preparation-failed'}));
    const job={id:'public-large-failed',accountId,platform:'whatsapp',ownerId:'70000002@c.us',kind:'broadcast',dailySend:'once',status:'complete',running:false,title:'Public 10000 failed members',execTime:Date.now(),members,mediaList:[],messageList:['Public text'],membersRecord:[]};
    window.__publicLargeSnapshot={jobs:[job],runtime:{halted:false,activeAccountIds:[]}};window.__publicLargeEvents=[];
    document.addEventListener('toggle',event=>{if(event.target.matches?.('[data-job-record="public-large-failed"] details'))window.__publicLargeEvents.push({open:event.target.open,connected:event.target.isConnected,at:performance.now()});},true);
    const publicInvoke=async action=>{if(action==='messageTargets')return{ready:true,ownerId:job.ownerId,targets:[]};if(action==='getMessageJobs')return window.__publicLargeSnapshot;throw Error('Large-list check cannot execute '+action);};
    const start=performance.now();await FreeMessageJobs.open({account,accounts:state.accounts,invoke:publicInvoke,showModal,escapeHTML,toast:()=>{}});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    window.__publicLargeRow=document.querySelector('[data-job-record="public-large-failed"]');
    return{members:members.length,openMs:performance.now()-start,initialMemberControls:document.querySelectorAll('[data-job-retry-failed]').length,initialDomNodes:document.querySelector('#message-jobs-list').querySelectorAll('*').length};
  },b);
  assert.equal(report.taskList.initialMemberControls,0);assert.ok(report.taskList.initialDomNodes<100);assert.equal((await native()).children.length,0);
  await page.locator('#message-job-form [name=title]').fill('Public unsaved draft');
  const largeSnapshot=await page.evaluate(()=>{const value=window.__publicLargeSnapshot;value.jobs[0].members[9999]={...value.jobs[0].members[9999],status:'uncertain',submitted:null,reasonCode:'native-submit-result-uncertain'};return value;});
  await app.evaluate(({BrowserWindow},snapshot)=>BrowserWindow.getAllWindows().find(win=>win.webContents.getURL().endsWith('/renderer/index.html')).webContents.send('free:message-jobs',snapshot),largeSnapshot);
  await until(()=>page.locator('[data-job-record="public-large-failed"]').innerText().then(text=>text.includes('结果未明 1')),'large-list summary refreshed');
  assert.equal(await page.evaluate(()=>document.querySelector('[data-job-record="public-large-failed"]')===window.__publicLargeRow),true);assert.equal(await page.locator('#message-job-form [name=title]').inputValue(),'Public unsaved draft');
  const expandedAt=performance.now();await page.locator('[data-job-record="public-large-failed"] summary').click({noWaitAfter:true});await until(()=>page.locator('[data-job-retry-failed]').count().then(count=>count===9999),'large-list member rows materialized');report.taskList.expandMs=performance.now()-expandedAt;
  assert.equal(await page.locator('[data-resolve-job="public-large-failed"]').count(),1);
  // This action replaces its own summary node. Assert the resulting DOM rather
  // than waiting for Playwright's unrelated scheduled-navigation barrier.
  await page.locator('[data-job-record="public-large-failed"] summary').click({noWaitAfter:true});await until(()=>page.locator('[data-job-retry-failed]').count().then(count=>count===0),'large-list member rows released');assert.equal(await page.locator('[data-job-record="public-large-failed"] details').evaluate(details=>details.open),false);
  assert.equal(await page.locator('#message-job-form [name=title]').inputValue(),'Public unsaved draft');await closeAndRestore(b);await zeroSubmissions();
  pass('A public 10000-member task renders only its summary until expanded, reuses the task node on updates and retains the unsaved form');
  await invoke('saveAccount',{platform:'whatsapp',name:'Public pending A',url:'https://web.whatsapp.com/broadcast-review?owner=70000001@c.us',translation:{incoming:false,outgoing:false}});a=(await state()).selectedId;
  await until(()=>app.evaluate(()=>global.__broadcastReview.entered),'A configure gate entered');
  // Let the production ResizeObserver/onState enqueue showView while A is cold.
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await delay(100);
  await tab(b).click();await until(async()=>(await state()).selectedId===b&&(await native()).children.some(value=>value.url.includes('owner=70000002')),'B selected and warm native view restored while A is still held');
  const openStarted=performance.now();await(await menuItem()).click();await page.locator('#message-job-form').waitFor({timeout:2500});
  const opened=await capture('01-tool-opens-while-old-A-preparation-is-held');assert.equal(opened.gate.released,false);assert.equal(opened.host.dialogOpen,true);assert.equal(opened.host.formVisible,true);assert.equal(opened.native.children.length,0);report.openWhileHeldMs=performance.now()-openStarted;await zeroSubmissions();
  await closeAndRestore(b);const restored=await capture('02-close-restores-ready-B-while-A-is-held');assert.equal(restored.gate.released,false);assert.equal(restored.host.modalActive,false);assert.equal(restored.native.children.length,1);
  pass('Group tool opens and closes immediately while an old A preparation is still held; close restores the ready B native view');
  await(await menuItem()).click();await page.locator('#message-job-form').waitFor({timeout:2500});await app.evaluate(()=>global.__broadcastReview.release());
  await until(()=>app.evaluate(()=>global.__broadcastReview.released),'A preparation released');await delay(150);
  const noLateView=await capture('03-old-A-cannot-cover-the-open-modal');assert.equal(noLateView.host.dialogOpen,true);assert.equal(noLateView.native.children.length,0);
  await closeAndRestore(b);await tab(a).click();await until(async()=>(await state()).selectedId===a&&(await native()).children.some(value=>value.url.includes('owner=70000001')),'A warmed then selected');await tab(b).click();await until(async()=>(await state()).selectedId===b&&(await native()).children.some(value=>value.url.includes('owner=70000002')),'B restored');
  pass('The late A view never covers the B dialog; after close both accounts can be selected with the correct native view');
  await invoke('saveAccount',{id:b,platform:'whatsapp',translation:{incoming:true,outgoing:true,provider:'google',group:false}});await until(()=>bGuest.evaluate(()=>!!document.querySelector('#main')),'public B ready');
  const switches=[],translations=[],expected=[];
  for(let index=0;index<20;index++){const target=index%2===0?a:b,start=performance.now();await tab(target).click();await until(async()=>(await state()).selectedId===target&&(await native()).children.some(value=>value.url.includes(target===a?'owner=70000001':'owner=70000002')),'smoke switch');switches.push(performance.now()-start);}
  for(let index=0;index<20;index++){const text='Public switch incoming '+index,start=performance.now(),id=await bGuest.evaluate(text=>fixture.append(text,{timestamp:Math.floor(Date.now()/1000)+1}),text);expected.push(text);await until(async()=>await bGuest.locator('[data-id="'+id+'"] .hg-translate-res').textContent()==='公开译文：'+text,'public incoming translation');translations.push(performance.now()-start);}
  const fetches=await app.evaluate(()=>global.__broadcastReview.translations);assert.equal(fetches.length,expected.length);for(const text of expected)assert.equal(fetches.filter(value=>value===text).length,1);await zeroSubmissions();
  const distribution=values=>{const sorted=values.slice().sort((a,b)=>a-b);return{samples:values.map(value=>Math.round(value*100)/100),medianMs:Math.round((sorted[sorted.length/2-1]+sorted[sorted.length/2])/2*100)/100,p95Ms:Math.round(sorted[Math.ceil(sorted.length*.95)-1]*100)/100,maxMs:Math.round(sorted.at(-1)*100)/100};};report.smoke={activeSessions:2,accountSwitches:distribution(switches),incomingTranslation:distribution(translations),messages:20,translationRequests:fetches.length,network:'Immediate local mock only; includes driver polling, not a Free comparison or external latency measurement'};
  pass('Two live public sessions complete 20 switches and 20 new-message translations without missing, duplicate, wrong-account or native-send events');
  assert.deepEqual(report.errors,[]);report.passed=true;
})().catch(async error=>{report.error=error.stack;if(page)try{report.failureUI=await page.evaluate(()=>({readyState:document.readyState,dialogOpen:document.querySelector('#modal')?.open,detailsOpen:document.querySelector('[data-job-record="public-large-failed"] details')?.open,memberControls:document.querySelectorAll('[data-job-retry-failed]').length,events:window.__publicLargeEvents}));}catch(value){report.failureInspectionError=value.message;}console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app){try{await app.evaluate(()=>{global.__broadcastReview?.release?.();global.__broadcastReview?.restore?.();});report.blockedNetwork=await app.evaluate(()=>global.__broadcastReview.blocked);}catch(error){report.cleanupObservationError=error.message;}try{await app.close();report.closedNormally=true;}catch(error){report.cleanupError=error.stack;report.passed=false;process.exitCode=1;}}
  report.sourceAfter=hashes();report.sourceUnchanged=JSON.stringify(report.sourceBefore)===JSON.stringify(report.sourceAfter);if(!report.sourceUnchanged){report.passed=false;process.exitCode=1;}
  report.limitations=['Only two live isolated public fixture sessions, not the user\'s 11 active/50 configured accounts.','One view-creation proxy-configuration dependency was deliberately held; no OS proxy failure, actual network latency or real WhatsApp login was reproduced.','The test verifies the previously controlled delay scenario; it does not prove the remote screenshot had the same trigger.','Desktop screenshots exclude mounted native child views; white screenshots are meaningful only together with zero mounted child views and dialogOpen=false.','No real account, task history, original Free runtime, external service or message sending was used.'];
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,output,error:report.error}));
});
