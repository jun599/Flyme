'use strict';
// Self-authored contract fixture only. No Telegram/Free scripts, live account,
// real message, paid API, altered production timer, or production data directory.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
function playwright(){try{return require('playwright');}catch{return require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}}
const pw=playwright(),root=path.resolve(__dirname,'..'),base=path.join(root,'output');
fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'message-jobs-tgk-')),profile=path.join(output,'profile');
fs.mkdirSync(profile);
const fixtureURL='https://web.telegram.org/k',fixtureURLs=new Set([fixtureURL,fixtureURL+'/']),fixture=fs.readFileSync(path.join(__dirname,'fixtures','telegram-message-native.html'),'utf8');
// A queued job may create its guest before Playwright's launch promise resolves.
// Route the authored document before production main starts, including cold boots;
// a post-launch context.route is too late and would hit the DNS blackhole instead.
const fixtureRuntime=path.join(output,'runtime'),bootstrap=path.join(fixtureRuntime,'resources','app');
function linkRuntime(from,to){
  fs.mkdirSync(to,{recursive:true});
  for(const entry of fs.readdirSync(from,{withFileTypes:true})){
    if(from===path.join(root,'runtime','resources')&&entry.name==='app')continue;
    const source=path.join(from,entry.name),target=path.join(to,entry.name);
    if(entry.isDirectory())linkRuntime(source,target);else fs.linkSync(source,target);
  }
}
linkRuntime(path.join(root,'runtime'),fixtureRuntime);fs.mkdirSync(bootstrap,{recursive:true});
const currentPackage=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
fs.writeFileSync(path.join(bootstrap,'package.json'),JSON.stringify({name:currentPackage.name,version:currentPackage.version,main:'index.cjs'}));
fs.writeFileSync(path.join(bootstrap,'index.cjs'),`'use strict';
const {app,session}=require('electron');
const expectedProfile=${JSON.stringify(profile)},productionMain=${JSON.stringify(path.join(root,'src','main.cjs'))};
if(process.env.FREE_REBUILD_DATA_DIR!==expectedProfile)throw Error('TGK fixture requires its isolated profile');
const allowed=new Set(${JSON.stringify([...fixtureURLs])}),installed=new WeakSet();
const html=${JSON.stringify(fixture)}+(process.env.FREE_TGK_CONTRACT_HOLD_RESTORED_SEND==='1'?'<script>window.fixtureRestoredSendGate=fixture.hold("sendText");</script>':'');
const routing=globalThis.__tgkFixtureRouting={requests:[],productionMain};
function install(ses){
  if(installed.has(ses))return;
  installed.add(ses);
  for(const scheme of ['http','https'])ses.protocol.handle(scheme,request=>{
    const accepted=request.method==='GET'&&allowed.has(request.url);
    routing.requests.push({url:request.url,method:request.method,accepted});
    return new Response(accepted?html:'Blocked by authored TGK fixture',{status:accepted?200:403,headers:{'content-type':'text/html;charset=utf-8'}});
  });
}
app.on('session-created',install);
app.whenReady().then(()=>install(session.defaultSession));
require(productionMain);
routing.mainLoaded=!!require.cache[productionMain];
`);
const sourceFiles=['src/main.cjs','src/core.cjs','src/preload.cjs','src/message-jobs.cjs','src/message-job-progress.cjs','src/message-platform.cjs','src/native-submit-guard.cjs','src/renderer/message-jobs.js','tests/fixtures/message-jobs-completion.cjs'];
const sourceHashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const beforeHashes=sourceHashes(),checks=[],snapshots=[],completedJobs=[],errors=[],blockedNetwork=[],fixtureRequests=[],launchedPids=[],actionBoundaries=[];
let app,page,guest,accountId,passed=false,error='',bootNumber=0,failureMetadata=[];
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label='condition',timeout=25000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(value){last=value;}await sleep(75);}throw new Error('TGK contract timeout: '+label,{cause:last});}
const invoke=(action,payload)=>page.evaluate(({action,payload})=>free.invoke(action,payload),{action,payload});
const state=()=>invoke('getState'),jobs=()=>invoke('getMessageJobs');
const snapshot=()=>guest.evaluate(()=>fixture.snapshot());
const job=id=>jobs().then(value=>value.jobs.find(item=>item.id===id));
async function record(label){snapshots.push({label,boot:bootNumber,fixture:await snapshot(),jobs:await jobs()});}
async function boot({holdRestoredSend=false}={}){
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile,FREE_TGK_CONTRACT_HOLD_RESTORED_SEND:holdRestoredSend?'1':'0'};
  for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(fixtureRuntime,'electron.exe'),cwd:root,env,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  const bootIdentity=await app.evaluate(({app})=>({main:globalThis.__tgkFixtureRouting?.productionMain,mainLoaded:globalThis.__tgkFixtureRouting?.mainLoaded,appPath:app.getAppPath(),version:app.getVersion(),executable:process.execPath}));
  assert.equal(bootIdentity.main,path.join(root,'src','main.cjs'));assert.equal(bootIdentity.mainLoaded,true);
  assert.equal(path.resolve(bootIdentity.appPath),bootstrap);assert.equal(bootIdentity.version,currentPackage.version);
  assert.equal(path.resolve(bootIdentity.executable),path.join(fixtureRuntime,'electron.exe'));
  const pid=app.process().pid;
  assert.ok(Number.isSafeInteger(pid)&&pid>0);
  assert.notEqual(pid,8624,'The protected existing application must never be this test process');
  launchedPids.push(pid);bootNumber++;
  page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',value=>errors.push({boot:bootNumber,surface:'desktop',message:value.message}));
  await page.getByTestId('platform-demo').waitFor();
  assert.equal(path.resolve((await state()).runtime.dataDir),profile,'Production Store must use only the fresh test profile');
  await app.evaluate((_electron,{root,profile})=>{const require=process.getBuiltinModule('module').createRequire(root+'/package.json');globalThis.__messageJobCompletion=require(root+'/tests/fixtures/message-jobs-completion.cjs').observeCompletedJobs(profile);},{root,profile});
  await app.evaluate(({ipcMain},profile)=>{
    const trace=globalThis.__tgkCommandBoundary={sequence:0,events:[]},original=ipcMain._invokeHandlers.get('free:invoke'),file=process.getBuiltinModule('path').join(profile,'message-jobs.json');
    if(typeof original!=='function')throw Error('Production desktop invoke handler missing');
    ipcMain._invokeHandlers.set('free:invoke',async function(event,action,input){
      if(action!=='messageJobAction')return Reflect.apply(original,this,[event,action,input]);
      const fields={id:input?.id,command:input?.command};trace.events.push({sequence:++trace.sequence,type:'command-start',...fields});
      try{
        const result=await Reflect.apply(original,this,[event,action,input]),durable=JSON.parse(process.getBuiltinModule('fs').readFileSync(file,'utf8')).jobs.find(job=>job.id===input.id);
        trace.events.push({sequence:++trace.sequence,type:'command-complete',...fields,ok:true,resultStatus:result.status,durableStatus:durable?.status,durableMemberStatuses:durable?.members.map(member=>member.status)});return result;
      }catch(error){trace.events.push({sequence:++trace.sequence,type:'command-complete',...fields,ok:false,error:String(error.message||error)});throw error;}
    });
  },profile);
  await page.evaluate(()=>{window.fixtureJobUpdates=[];free.onMessageJobs(snapshot=>window.fixtureJobUpdates.push(snapshot));});
}
async function attachGuest({showWorkspace=true}={}){
  if(showWorkspace)await page.getByTestId('nav-workspace').click();
  guest=await until(()=>app.context().pages().find(candidate=>candidate!==page&&candidate.url()===fixtureURL),'exact authored TGK origin');
  guest.on('pageerror',value=>errors.push({boot:bootNumber,surface:'guest',message:value.message}));
  await guest.locator('#fixture-ready').waitFor({state:showWorkspace?'visible':'attached'});
  if(!showWorkspace)assert.equal(await guest.locator('#fixture-ready').isVisible(),false,'Restored task stays in a hidden guest and does not steal the foreground');
  assert.equal(guest.url(),fixtureURL);
}
async function close(){
  if(!app)return;
  const own=app;app=null;assert.notEqual(own.process().pid,8624);
  try{
    const requests=await own.evaluate(()=>structuredClone(globalThis.__tgkFixtureRouting.requests));
    for(const request of requests){fixtureRequests.push({boot:bootNumber,...request});if(!request.accepted)blockedNetwork.push({boot:bootNumber,...request});}
  }finally{await own.close();}
}
async function ownPageMetadata(){
  if(!app)return [];
  const result=[];
  for(const candidate of app.context().pages()){
    const value={url:candidate.url(),closed:candidate.isClosed()};
    if(!value.closed&&fixtureURLs.has(value.url))try{
      value.fixture=await candidate.evaluate(()=>({ready:document.getElementById('fixture-ready')?.textContent==='本机 TGK 原生文字合同 fixture',present:typeof window.fixture?.snapshot==='function',state:document.getElementById('fixture-ready')?.textContent==='本机 TGK 原生文字合同 fixture'&&typeof window.fixture?.snapshot==='function'?window.fixture.snapshot():null}));
    }catch(error){value.fixtureError=error.message;}
    result.push(value);
  }
  return result;
}
async function openManager(){
  await page.locator('[data-select-account="'+accountId+'"] .account-tab-name').click({button:'right'});
  await page.locator('#menu-local-more').click();await page.locator('#menu-broadcast').click();
  await page.locator('#message-job-form').waitFor();
  const binding=await invoke('messageTargets',{accountId});
  assert.equal(binding.ready,true);assert.equal(binding.ownerId,'123');assert.match(binding.sessionId,/:\d+:3$/);
}
async function save(title,text,{selected=['menu_456'],manual=''}={}){
  const form=page.locator('#message-job-form');
  await form.locator('[name=title]').fill(title);
  for(const input of await form.locator('[data-job-target]').all())await input.uncheck();
  for(const uid of selected)await form.locator('[data-job-target][value="'+uid+'"]').check();
  await form.locator('[name=manualInput]').fill(manual);
  await form.locator('[data-job-text]').first().fill(text);
  await form.locator('[name=stepMin]').fill('0');await form.locator('[name=stepMax]').fill('0');
  await page.locator('#job-save').click();
  const saved=await until(async()=>(await jobs()).jobs.find(value=>value.title===title),'save '+title);
  assert.equal(saved.status,'paused');assert.equal(saved.platform,'telegram-k');assert.equal(saved.ownerId,'123');
  return saved;
}
async function action(id,command){
  const began=await app.evaluate(()=>globalThis.__tgkCommandBoundary.sequence);
  await page.locator('[data-job-id="'+id+'"][data-job-command="'+command+'"]').click();
  const atClick=await app.evaluate(()=>structuredClone(globalThis.__tgkCommandBoundary));
  // A Playwright click does not await the renderer's async event handler or the
  // production worker's durable write. Observe that exact command's real ACK.
  const completed=await until(()=>app.evaluate((_electron,{began,id,command})=>globalThis.__tgkCommandBoundary.events.find(event=>event.sequence>began&&event.type==='command-complete'&&event.id===id&&event.command===command),{began,id,command}),command+' production command ACK');
  actionBoundaries.push({boot:bootNumber,id,command,began,sequenceAtClick:atClick.sequence,completedAtClick:atClick.events.some(event=>event.sequence>began&&event.type==='command-complete'&&event.id===id&&event.command===command),completed});
  assert.equal(completed.ok,true,completed.error||command+' must succeed');
  if(command==='pause'){assert.equal(completed.resultStatus,'paused');assert.equal(completed.durableStatus,'paused','pause ACK must already have reached the production durable file');}
  return completed;
}
async function inactive(id,predicate,label){
  return until(async()=>{const value=await jobs(),item=value.jobs.find(entry=>entry.id===id);return !value.runtime.activeAccountIds.includes(accountId)&&predicate(item)?item:null;},label);
}
async function completedAndCleaned(id,label){
  const observed=await until(()=>app.evaluate((_electron,id)=>{const value=globalThis.__messageJobCompletion;if(value.errors.length)throw Error(value.errors.join('\n'));return value.completed.get(id);},id),label+' durable terminal state'),terminal=observed.job;
  assert.equal(observed.pendingCommit,false);assert.deepEqual(observed.durable,terminal,'completion must already have been acknowledged by the production durable writer');
  assert.equal(terminal.accountId,accountId);assert.equal(terminal.platform,'telegram-k');assert.equal(terminal.ownerId,'123');
  await until(async()=>{const value=await jobs();return !value.runtime.activeAccountIds.includes(accountId)&&!value.jobs.some(job=>job.id===id);},label+' successful history removed after native scope release');
  completedJobs.push({boot:bootNumber,job:terminal});return terminal;
}
async function hold(method){return guest.evaluate(method=>fixture.hold(method),method);}
async function entered(gate){return until(async()=>(await snapshot()).gates.find(value=>value.id===gate&&value.entered),'native hold '+gate);}
async function release(gate){await guest.evaluate(gate=>fixture.release(gate),gate);}
async function assertNoNewSend(count){await sleep(250);assert.equal((await snapshot()).sent.length,count);}
async function rejectAction(payload,pattern){await assert.rejects(()=>invoke('messageJobAction',payload),pattern);}
(async()=>{
  await boot();
  await invoke('saveAccount',{platform:'telegram-k',name:'Public TGK jobs',translation:{from:'auto',to:'zh',incoming:false,outgoing:false}});
  accountId=(await state()).selectedId;await attachGuest();await openManager();
  const paused=await save('TGK deduplicated paused task','Public TGK accepted text',{manual:'+1 (555) 000-456\n1555000456'});
  assert.deepEqual(paused.members.map(value=>value.uid),['menu_456']);
  assert.equal((await snapshot()).sent.length,0);
  assert.equal((await snapshot()).calls.filter(value=>value.method==='resolvePhone').length>0,true);
  checks.push('production-menu-ui-saves-paused-and-deduplicates-menu-plus-formatted-phone-by-confirmed-native-uid');

  const unknown=await save('TGK new native User reference','Public TGK recovered User text',{selected:[],manual:'+1 (800) 555-0199'});
  assert.deepEqual(unknown.members.map(value=>value.uid),['menu_999']);
  assert.equal(unknown.targetReferences?.menu_999,'18005550199');
  assert.ok((await snapshot()).peerIds.includes('999'));assert.ok(!(await snapshot()).historyKeys.includes('999_history'));
  const reassigned=await save('TGK reassigned phone must block','Public TGK never reassigned',{selected:[],manual:'+1 (800) 555-0222'});
  assert.equal(reassigned.targetReferences?.menu_888,'18005550222');
  await assertNoNewSend(0);await page.screenshot({path:path.join(output,'saved-paused.png')});
  checks.push('unknown-phone-is-saved-only-after-native-User-and-inputPeer-confirmation-with-trusted-recovery-reference');
  await record('saved-paused-before-first-restart');
  await close();

  await boot();await attachGuest();await guest.evaluate(()=>fixture.clearPeers());await openManager();
  assert.equal((await job(paused.id)).status,'paused');assert.equal((await job(unknown.id)).status,'paused');
  assert.equal((await snapshot()).sent.length,0);assert.deepEqual((await snapshot()).peerIds,['123']);
  await action(paused.id,'start');
  const completed=await completedAndCleaned(paused.id,'explicit original start');
  assert.equal(completed.members[0].status,'complete');assert.equal(completed.members[0].submitted,true);
  assert.equal((await snapshot()).sent.length,1);
  assert.deepEqual((await snapshot()).accepted.map(({uid,text,accountNumber})=>({uid,text,accountNumber})),[{uid:'456',text:'Public TGK accepted text',accountNumber:3}]);
  checks.push('persisted-paused-intent-does-not-run-until-explicit-start-and-fixed-slot3-native-Promise-void-is-accepted-once');

  await action(unknown.id,'start');
  await completedAndCleaned(unknown.id,'restore new User by trusted phone');
  assert.equal((await snapshot()).accepted.filter(value=>value.text==='Public TGK recovered User text').length,1);
  assert.equal((await snapshot()).accepted.find(value=>value.text==='Public TGK recovered User text').uid,'999');
  assert.equal((await snapshot()).sent.length,2);
  assert.ok(!(await snapshot()).historyKeys.includes('999_history'));
  const beforeReassigned=(await snapshot()).sent.length;
  await guest.evaluate(()=>fixture.phone('18005550222',889));
  await action(reassigned.id,'start');
  const rejectedReference=await inactive(reassigned.id,value=>value.members[0].status==='fail','reassigned native User blocked');
  assert.equal(rejectedReference.members[0].submitted,false);
  await assertNoNewSend(beforeReassigned);
  checks.push('restart-clears-fixture-mirror-trusted-phone-recovers-same-User-and-reassigned-phone-cannot-rebind-saved-canonical-uid');
  await page.locator('#modal-close').click();await openManager();

  for(const change of ['slot','owner','aba']){
    const task=await save('TGK preflight '+change,'Public TGK must not send '+change);
    const count=(await snapshot()).sent.length,gate=await hold('getAppConfig');
    await action(task.id,'start');await entered(gate);
    if(change==='slot')await guest.evaluate(()=>fixture.slot(2));
    else if(change==='owner')await guest.evaluate(()=>fixture.identity(777,3));
    else await guest.evaluate(()=>fixture.aba());
    await release(gate);
    const result=await inactive(task.id,value=>value.members[0].status==='fail','identity '+change+' rejects late preparation');
    assert.equal(result.members[0].submitted,false);assert.notEqual(result.members[0].status,'uncertain');
    await assertNoNewSend(count);
    await guest.evaluate(()=>fixture.identity(123,3));
    checks.push('held-production-preflight-'+change+'-change-is-definitely-not-submitted');
  }

  const preparation=await save('TGK pause while preparing','Public TGK resumed fresh attempt');
  const prepareCount=(await snapshot()).sent.length,prepareGate=await hold('getAppConfig');
  await action(preparation.id,'start');await entered(prepareGate);
  const oldAttempt=(await job(preparation.id)).members[0].attemptId;assert.ok(oldAttempt);
  const preparationPause=await action(preparation.id,'pause'),pausedDuringPreparation=await job(preparation.id),heldPreparation=await snapshot(),durablePreparation=JSON.parse(fs.readFileSync(path.join(profile,'message-jobs.json'),'utf8')).jobs.find(value=>value.id===preparation.id);
  assert.equal(pausedDuringPreparation.status,'paused');assert.equal(durablePreparation.status,'paused');assert.equal(heldPreparation.gates.find(value=>value.id===prepareGate).entered,true);assert.equal(heldPreparation.gates.find(value=>value.id===prepareGate).released,false,'getAppConfig remains held until the real pause ACK and durable state are checked');assert.equal(heldPreparation.sent.length,prepareCount,'no native send may precede the confirmed pause during preparation');
  snapshots.push({label:'pause-command-ACK-durable-before-preparation-gate-release',boot:bootNumber,command:preparationPause,job:pausedDuringPreparation,durable:durablePreparation,fixture:heldPreparation});
  const preparationPending=await until(async()=>{const value=await jobs(),item=value.jobs.find(entry=>entry.id===preparation.id);return item?.status==='paused'&&item.members[0].status==='waiting'&&value.runtime.activeAccountIds.includes(accountId)&&value.runtime.pendingJobIds.includes(preparation.id)?value:null;},'cancelled preparation keeps its original unfinished execution lock');
  assert.equal(preparationPending.jobs.find(value=>value.id===preparation.id).members[0].submitted,false);assert.equal((await snapshot()).gates.find(value=>value.id===prepareGate).released,false);assert.equal((await snapshot()).sent.length,prepareCount);
  await rejectAction({command:'remove',id:preparation.id},/当前提交尚未结束|原网页提交仍未结束/);
  await until(()=>page.locator('[data-job-id="'+preparation.id+'"][data-job-command="start"]').isEnabled(),'pending preparation permits explicit reauthorization without a duplicate handoff');
  await action(preparation.id,'start');await sleep(120);assert.equal((await snapshot()).sent.length,prepareCount);assert.equal((await job(preparation.id)).members[0].attemptId,oldAttempt,'the old pending scope still owns this peer');await action(preparation.id,'pause');
  await release(prepareGate);
  const cancelled=await inactive(preparation.id,value=>value.status==='paused'&&value.members[0].status==='waiting','pause cancels preparation');
  assert.equal(cancelled.members[0].submitted,false);assert.equal(cancelled.members[0].reasonCode,'cancelled-before-submit');
  await assertNoNewSend(prepareCount);
  await action(preparation.id,'start');
  const resumed=await completedAndCleaned(preparation.id,'explicit continue creates fresh attempt');
  assert.notEqual(resumed.members[0].attemptId,oldAttempt);
  assert.equal((await snapshot()).accepted.filter(value=>value.text==='Public TGK resumed fresh attempt').length,1);
  assert.equal((await snapshot()).sent.length,prepareCount+1);
  checks.push('pause-during-held-native-preparation-keeps-pending-resource-lock-sends-zero-and-only-after-settlement-explicit-continue-uses-a-new-durable-attempt');

  const nativePause=await save('TGK pause after native entry','Public TGK paused native can finish');
  const nativePauseGate=await hold('sendText'),beforeNativePause=(await snapshot()).sent.length;
  await action(nativePause.id,'start');await entered(nativePauseGate);
  await action(nativePause.id,'pause');
  assert.equal((await job(nativePause.id)).status,'paused');
  assert.equal((await job(nativePause.id)).members[0].status,'sending');
  await rejectAction({command:'remove',id:nativePause.id},/原网页提交仍未结束/);
  await release(nativePauseGate);
  const pausedAfterNative=await inactive(nativePause.id,value=>value.status==='paused'&&value.members[0].status==='complete','native pause preserves actual successful result');
  assert.equal(pausedAfterNative.members[0].submitted,true);
  assert.equal((await snapshot()).sent.length,beforeNativePause+1);
  checks.push('pause-after-native-entry-keeps-guard-and-one-actual-fulfilled-result-without-pretending-cancellation');

  const timeoutTask=await save('TGK native timeout remains uncertain','Public TGK unresolved native');
  const pendingGate=await hold('sendText'),beforeTimeout=(await snapshot()).sent.length;
  await action(timeoutTask.id,'start');await entered(pendingGate);
  await action(timeoutTask.id,'pause');
  await rejectAction({command:'remove',id:timeoutTask.id},/原网页提交仍未结束/);
  console.log('TGK fixture native call is held; waiting for the unmodified production 60-second timeout.');
  const uncertain=await until(async()=>{const value=await job(timeoutTask.id);return value?.members[0].status==='uncertain'?value:null;},'real production native timeout',70000);
  assert.equal(uncertain.status,'paused','timeout must not cancel the user\'s durable pause');assert.equal(uncertain.members[0].submitted,null);assert.equal(uncertain.members[0].reasonCode,'execution-timeout');
  const pendingRuntime=(await jobs()).runtime;assert.ok(pendingRuntime.activeAccountIds.includes(accountId));assert.ok(pendingRuntime.pendingJobIds.includes(timeoutTask.id));assert.equal((await snapshot()).gates.find(value=>value.id===pendingGate).released,false);
  await rejectAction({command:'resolveUncertain',id:timeoutTask.id,uid:uncertain.members[0].uid,submitted:true},/原网页提交仍未结束/);
  await rejectAction({command:'remove',id:timeoutTask.id},/原网页提交仍未结束/);
  await rejectAction({command:'start',id:timeoutTask.id},/未明|尚未结束/);
  const later=await save('TGK later intent waits only for active native call','Public TGK later must wait');
  await action(later.id,'start');await sleep(550);
  assert.equal((await job(later.id)).status,'waiting');await assertNoNewSend(beforeTimeout+1);
  assert.equal((await snapshot()).accepted.filter(value=>value.text==='Public TGK unresolved native').length,0);
  checks.push('native-pause-survives-real-timeout-and-unfinished-native-call-retains-guard-blocking-reconcile-remove-repeat-and-later-dispatch');
  await record('native-still-pending-after-production-timeout');
  await page.screenshot({path:path.join(output,'uncertain-native.png')});
  await close();

  const persisted=JSON.parse(fs.readFileSync(path.join(profile,'message-jobs.json'),'utf8'));
  for(const id of [paused.id,unknown.id,preparation.id])assert.equal(persisted.jobs.some(value=>value.id===id),false,'Confirmed successful one-off tasks must stay cleared on disk');
  assert.equal(completedJobs.length,3);
  assert.equal(persisted.jobs.find(value=>value.id===timeoutTask.id).members[0].status,'uncertain');
  assert.equal(persisted.jobs.find(value=>value.id===timeoutTask.id).status,'paused');
  // Hold only this authored fixture's restored send so the durable completion
  // observer is installed before it finishes. Production scheduling is unchanged.
  await boot({holdRestoredSend:true});await attachGuest({showWorkspace:false});
  // The restored worker must enter the native fixture without UI activation,
  // reload, reopening the tool, or an explicit resume command.
  const restoredGate=await guest.evaluate(()=>window.fixtureRestoredSendGate);await entered(restoredGate);
  assert.equal((await snapshot()).sent.length,1);assert.equal((await snapshot()).sent[0].text,'Public TGK later must wait');assert.equal((await snapshot()).accepted.length,0);assert.equal((await job(later.id)).status,'waitSending');
  for(const id of [paused.id,unknown.id,preparation.id])assert.equal(await job(id),undefined,'Cleared successful history must not return after restart');
  assert.equal((await job(nativePause.id)).status,'paused');
  assert.equal((await job(nativePause.id)).members[0].status,'complete');
  assert.equal((await job(timeoutTask.id)).status,'paused');
  assert.equal((await job(timeoutTask.id)).members[0].status,'uncertain');
  await rejectAction({command:'start',id:timeoutTask.id},/提交结果未明/);
  await release(restoredGate);const restoredLater=await completedAndCleaned(later.id,'previously queued task resumes after old process ends');assert.equal(restoredLater.members[0].submitted,true);assert.equal(completedJobs.length,4);
  await assertNoNewSend(1);assert.deepEqual((await snapshot()).accepted.map(({uid,text,accountNumber})=>({uid,text,accountNumber})),[{uid:'456',text:'Public TGK later must wait',accountNumber:3}]);assert.equal((await snapshot()).sent.filter(value=>value.text==='Public TGK unresolved native').length,0);assert.equal((await job(timeoutTask.id)).status,'paused');assert.equal((await job(timeoutTask.id)).members[0].status,'uncertain');
  checks.push('production-Store-restart-preserves-paused-unknown-without-replay-and-resumes-independent-queued-task-after-old-native-resource-is-gone');
  await record('final-restart-independent-queued-task-completed');
  // The invalidation scenarios deliberately switch the live slot to 2. Native
  // read-only arrival checks may then use 2; every call must match its actual
  // slot at entry, while all task sends must remain on the authorized slot 3.
  for(const entry of snapshots){
    for(const call of entry.fixture.calls){assert.equal(call.channel,'manager');assert.equal(call.ack,false);assert.equal(call.accountNumber,call.actualAccountNumber);}
    for(const sent of entry.fixture.sent)assert.equal(sent.accountNumber,3);
  }
  assert.deepEqual(sourceHashes(),beforeHashes,'The production source must stay frozen throughout this run');
  assert.deepEqual(errors,[]);
  passed=true;
})().catch(async value=>{error=value.stack||String(value);console.error(error);process.exitCode=1;try{failureMetadata=await ownPageMetadata();}catch(metadataError){failureMetadata=[{error:metadataError.message}];}}).finally(async()=>{
  try{if(guest&&!guest.isClosed())await record('finally');}catch{}
  try{await close();}catch(value){error+=(error?'\n':'')+'Close: '+(value.stack||value);passed=false;process.exitCode=1;}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,blockedNetwork,fixtureRequests,launchedPids,protectedPid:8624,profile,sourceHashes:beforeHashes,snapshots,completedJobs,actionBoundaries,failureMetadata,fixtureOnly:true,realDataTouched:false,originalExecuted:false,thirdPartyScriptExecuted:false,realMessageSent:false,externalApiCalled:false,realTelegramAccepted:false},null,2));
  console.log(JSON.stringify({passed,checks,output}));
});

