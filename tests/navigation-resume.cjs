'use strict';
// Current production Electron main/preloads. Public local route fulfillment only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),outputRoot=path.join(root,'output/audit-fixes-20261116');fs.mkdirSync(outputRoot,{recursive:true});
const output=fs.mkdtempSync(path.join(outputRoot,'navigation-resume-')),profile=path.join(output,'profile');fs.mkdirSync(profile);
const fixture=fs.readFileSync(path.join(root,'tests/fixtures/s01-whatsapp.html'),'utf8'),blocked=[],requests=[];
const result={output,profile,productionMain:true,productionPreloads:true,realDataRead:false,externalRequestsAllowed:false};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label,timeout=12000){let last;for(const deadline=Date.now()+timeout;Date.now()<deadline;){try{const value=await fn();if(value)return value;}catch(error){last=error;}await delay(40);}throw last||Error('Timed out: '+label);}
let app,desktop,guest,heldRoute,accountId;
async function invoke(action,input={}){return desktop.evaluate(({action,input})=>free.invoke(action,input),{action,input});}
async function evidence(){return app.evaluate(()=>{
  const a=global.__navigationAudit,r=a.record,contact=a.contact;
  return {events:a.events,chat:r?{pageToken:r.pageToken,chatRevision:r.chatRevision,contextRevision:r.contextRevision,context:r.context,chatStatus:r.chatStatus,url:r.view.webContents.getURL(),viewId:r.view.webContents.id}:null,contacts:contact?.registrations.get(r)||null,activity:a.activity?.registrations.get(r)||null,voice:a.voice?.registrations.get(r)||null};
});}
async function diagnostics(){return app.evaluate(async()=>{const a=global.__navigationAudit;try{return {ok:true,value:await a.bridge.contextCommand(a.record.id,'get-diagnostics')};}catch(error){return {ok:false,error:error.message};}});}
async function ready(previous){return until(async()=>{const value=await evidence();return value.chat?.pageToken&&value.contacts?.pageToken&&value.contacts.context&&value.activity?.pageToken&&(!previous||value.chat.pageToken!==previous.chat.pageToken&&value.contacts.pageToken!==previous.contacts.pageToken)&&value;},'new chat/contact/activity handshake');}
(async()=>{try{
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,timeout:25000,args:['--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
  result.pid=app.process().pid;
  await app.context().route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(['file:','data:','about:'].includes(url.protocol))return route.continue();
    requests.push({url:url.href,type:request.resourceType(),method:request.method()});
    if(url.origin==='https://web.whatsapp.com'&&url.pathname==='/public-slow-navigation'){heldRoute=route;return;}
    if(url.origin==='https://web.whatsapp.com')return route.fulfill({status:request.resourceType()==='document'?200:204,contentType:'text/html;charset=utf-8',body:request.resourceType()==='document'?fixture:''});
    blocked.push(url.origin);return route.abort('blockedbyclient');
  });
  desktop=await app.firstWindow();desktop.setDefaultTimeout(12000);await desktop.getByTestId('platform-demo').waitFor();
  assert.equal(path.resolve((await invoke('getState')).runtime.dataDir),profile);
  await app.evaluate((_electron,root)=>{
    const requireModule=process.mainModule.require.bind(process.mainModule),path=requireModule('node:path'),{ChatBridge}=requireModule(path.join(root,'src/chat-bridge.cjs')),{ContactBridge}=requireModule(path.join(root,'src/contact-bridge.cjs'));
    const a=global.__navigationAudit={events:[],record:null,bridge:null,contact:null};
    const configure=ChatBridge.prototype.configure;
    ChatBridge.prototype.configure=function(record,...rest){a.record=record;a.bridge=this;return configure.call(this,record,...rest);};
    const register=ContactBridge.prototype.register;
    ContactBridge.prototype.register=function(record,...rest){a.contact=this;return register.call(this,record,...rest);};
    for(const [name,file,key]of [['ActivityBridge','activity-bridge.cjs','activity'],['VoiceBridge','voice-bridge.cjs','voice']]){
      const Bridge=requireModule(path.join(root,'src',file))[name],register=Bridge.prototype.register;
      Bridge.prototype.register=function(record,...rest){a[key]=this;return register.call(this,record,...rest);};
    }
    const begin=ChatBridge.prototype.beginNavigation;
    ChatBridge.prototype.beginNavigation=function(record,...rest){a.events.push({kind:'bridge-begin-before',pageToken:record.pageToken||''});const value=begin.call(this,record,...rest);a.events.push({kind:'bridge-begin-after',pageToken:record.pageToken||''});return value;};
    global.fetch=()=>Promise.reject(Error('Audit blocks external API fetch'));
  },root);
  const state=await invoke('saveAccount',{platform:'whatsapp',name:'Public navigation audit',translation:{incoming:false,outgoing:false}});accountId=state.selectedId;
  await desktop.getByTestId('nav-workspace').click();
  guest=await until(()=>app.context().pages().find(page=>page!==desktop&&!page.isClosed()&&page.url().startsWith('https://web.whatsapp.com')),'WA fixture page');guest.setDefaultTimeout(12000);
  await guest.locator('.lw-contact-info-open-btn').waitFor();await until(async()=>!!(await evidence()).contacts?.context,'contact scope');
  await guest.evaluate(()=>{window.__sameAuditDocument='public-original-document';});
  const note=guest.locator('#main>header .lw-mark-ipt');await note.fill('before-navigation');await guest.locator('#messages').click();
  const noteFile=path.join(profile,'contact-notes.json');
  await until(()=>fs.existsSync(noteFile)&&fs.readFileSync(noteFile,'utf8').includes('before-navigation'),'baseline note saved');
  const draft=guest.locator('footer [contenteditable="true"]');await draft.fill('public unsent draft retained across cancelled navigation');
  result.before=await ready();
  result.beforeDiagnostics=await app.evaluate(async()=>{const a=global.__navigationAudit;try{return {ok:true,value:await a.bridge.contextCommand(a.record.id,'get-diagnostics')};}catch(error){return {ok:false,error:error.message};}});
  assert.ok(result.before.chat.pageToken);assert.ok(result.before.contacts.pageToken);assert.equal(result.beforeDiagnostics.ok,true);
  await app.evaluate(()=>{const a=global.__navigationAudit,c=a.record.view.webContents;a.events=[];for(const name of ['did-start-navigation','did-navigate','did-finish-load','did-stop-loading'])c.on(name,(event)=>a.events.push({kind:name,isMainFrame:event?.isMainFrame,isSameDocument:event?.isSameDocument,url:c.getURL()}));c.on('did-fail-load',(_event,code,description,url,isMainFrame)=>a.events.push({kind:'did-fail-load',code,description,url,isMainFrame}));});
  result.cancellations=[];let previous=result.before;
  for(let index=1;index<=2;index++){
    await app.evaluate(()=>{global.__navigationAudit.events=[];});heldRoute=null;
    await guest.evaluate(index=>location.assign('https://web.whatsapp.com/public-slow-navigation?attempt='+index),index);
    await until(()=>heldRoute,'held main navigation');
    const navigating=await evidence();assert.equal(navigating.chat.pageToken,'');assert.equal(navigating.contacts.pageToken,'');
    await invoke('navigate',{command:'stop',accountId});
    await until(async()=>!(await app.evaluate(()=>global.__navigationAudit.record.view.webContents.isLoading())),'navigation stop');
    const after=await ready(previous),diagnostic=await diagnostics();
    assert.equal(await guest.evaluate(()=>window.__sameAuditDocument),'public-original-document');assert.equal(guest.url(),result.before.chat.url);
    assert.equal(await draft.innerText(),'public unsent draft retained across cancelled navigation');assert.equal(diagnostic.ok,true);
    assert.notEqual(after.activity.challenge,previous.activity.challenge);assert.notEqual(after.voice.challenge,previous.voice.challenge);assert.ok(after.voice.challenge);
    assert.equal(after.events.some(event=>event.kind==='did-navigate'),false);
    const savedNote='after-cancel-'+index;await note.fill(savedNote);await guest.locator('#messages').click();
    await until(()=>fs.readFileSync(noteFile,'utf8').includes(savedNote),'post-cancel note saved');
    await invoke('navigate',{command:'stop',accountId});await delay(120);const repeatedStop=await evidence();
    assert.equal(repeatedStop.chat.pageToken,after.chat.pageToken);assert.equal(repeatedStop.contacts.pageToken,after.contacts.pageToken);assert.equal(repeatedStop.activity.challenge,after.activity.challenge);assert.equal(repeatedStop.voice.challenge,after.voice.challenge);
    result.cancellations.push({index,after,diagnostics:diagnostic.ok,draftPreserved:true,noteSaved:true,repeatedStopDidNotReinitialize:true});previous=after;
    await heldRoute.abort('aborted').catch(()=>{});heldRoute=null;
  }
  await guest.screenshot({path:path.join(output,'contact-save-after-stop.png')});
  await guest.reload({waitUntil:'domcontentloaded'});const reloaded=await ready(previous);
  assert.equal(await guest.evaluate(()=>window.__sameAuditDocument),undefined);assert.equal((await diagnostics()).ok,true);
  assert.notEqual(reloaded.activity.challenge,previous.activity.challenge);assert.notEqual(reloaded.voice.challenge,previous.voice.challenge);
  await note.fill('after-normal-reload');await guest.locator('#messages').click();await until(()=>fs.readFileSync(noteFile,'utf8').includes('after-normal-reload'),'post-reload note saved');
  result.reload={after:reloaded,newDocument:true,diagnostics:true,noteSaved:true};
  result.confirmed=true;
}catch(error){result.error=error.stack;process.exitCode=1;}finally{
  if(heldRoute)await heldRoute.abort('aborted').catch(()=>{});
  if(app){await app.evaluate(({app})=>app.quit()).catch(()=>{});await app.close().catch(()=>{});}
  result.requests=requests;result.blocked=blocked;
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify({output,confirmed:result.confirmed,error:result.error,cancellations:result.cancellations?.length,reload:result.reload?.newDocument,requests:requests.length,blocked},null,2));
}})();
