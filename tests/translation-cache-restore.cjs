'use strict';
// Production desktop, host, cache and guest preloads. All platform pages and
// translation responses are public fixtures in isolated account sessions.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const disappearing=process.argv.includes('--disappearing');
const {Store}=require('../src/core.cjs'),root=path.resolve(__dirname,'..'),base=path.join(root,disappearing?'output/web-disappearing-groups':'output/translation-restore-20261116/windows');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile');
const files=['src/main.cjs','src/core.cjs','src/chat-bridge.cjs','src/chat-preload.cjs','src/translation-cache.cjs','src/telegram-context-preload.cjs','tests/translation-cache-restore.cjs'];
if(disappearing)files.push('tests/helpers/web-disappearing.cjs','tests/fixtures/chat-page.html','tests/fixtures/wa-current.html');
const hashes=()=>Object.fromEntries(files.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const report={passed:false,output,profile,checks:[],errors:[],transport:[],sourcesBefore:hashes(),realAccountsUsed:false,realDataTouched:false,realMessagesSent:false,externalServicesUsed:false,scope:'Production desktop/cache/guest with native metadata fixtures; not acceptance of current live platform DOM or network'};
const accounts=[];let app,desktop;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label,timeout=12000){let last;for(const end=Date.now()+timeout;Date.now()<end;){try{const v=await fn();if(v)return v;}catch(e){last=e;}await wait(35);}throw last||Error(label+' timed out');}
const state=()=>desktop.evaluate(()=>free.invoke('getState'));
const invoke=(action,input={})=>desktop.evaluate(({action,input})=>free.invoke(action,input),{action,input});
const isWA=g=>g.platform.startsWith('whatsapp');
const peer=(g,which='A',kind='private')=>isWA(g)?(which==='A'?'90001':'90002')+'@'+(kind==='group'?'g.us':'lid'):(kind==='group'?'-':'')+(which==='A'?'1001':'1002');
const selector=(g,id)=>isWA(g)?'[data-id="'+id+'"]':g.platform==='telegram-k'?'[data-mid="'+id+'"]':'[data-message-id="'+id+'"]';
const row=(g,id)=>g.page.locator(selector(g,id));
async function callCount(text){return app.evaluate((_e,text)=>globalThis.restoreCalls.filter(v=>v.text===text).length,text);}
function pass(label){report.checks.push(label);console.log('PASS '+label);}
function environment(){const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','NODE_PATH','NODE_OPTIONS','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];return env;}
async function launch(){
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env:environment(),args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND'],timeout:30000});
  const identity=await app.evaluate(({app})=>({pid:process.pid,profile:process.env.FREE_REBUILD_DATA_DIR,userData:app.getPath('userData')}));assert.equal(identity.profile,profile);assert.equal(path.resolve(identity.userData),path.join(profile,'browser'));(report.identities??=[]).push(identity);
  const wa=fs.readFileSync(path.join(__dirname,'fixtures/wa-current.html'),'utf8').replace("identity();fixture.append('Current structure history',{timestamp:midnight-1});fixture.append('Own history',{own:true,timestamp:midnight-1});","identity();");
  const tg=fs.readFileSync(path.join(__dirname,'fixtures/chat-page.html'),'utf8').replace("fixture.append('History must stay local',{old:true});fixture.append('Own history',{own:true,old:true});",'');
  const esm=fs.readFileSync(path.join(__dirname,'fixtures/telegram-context-native.mjs'),'utf8');
  await app.evaluate(({app,session},{wa,tg,esm})=>{
    globalThis.restoreCalls=[];globalThis.restoreBlocked=[];
    globalThis.restoreHolds=new Map();
    globalThis.fetch=async()=>{throw Error('Public test forbids external Node fetch');};
    const google=url=>url.origin==='https://translate.googleapis.com'&&url.pathname==='/translate_a/single'&&url.searchParams.get('q')?.startsWith('Public restore ');
    async function translationReply(url) {
      const text=url.searchParams.get('q');
      globalThis.restoreCalls.push({text,at:Date.now()});
      if(text.startsWith('Public restore disappearing delayed ')){
        await new Promise(resolve=>globalThis.restoreHolds.set(text,resolve));
      }
      return new Response(JSON.stringify([[['公开缓存译文：'+text,text,null,null]],null,'en']),{headers:{'content-type':'application/json'}});
    }
    const allowed=url=>google(url)||url.origin==='https://web.whatsapp.com'&&['/translation-restore-fixture','/favicon.ico'].includes(url.pathname)||url.origin==='https://web.telegram.org'&&['/k/','/a/','/a/assets/index-NeLJdjHU.js','/a/assets/InputText-uDC29-rO.js','/favicon.ico'].includes(url.pathname);
    const install=ses=>{ses.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(details,callback)=>{const url=new URL(details.url),ok=allowed(url);if(!ok)globalThis.restoreBlocked.push({origin:url.origin,path:url.pathname});callback({cancel:!ok});});ses.protocol.handle('https',request=>{const url=new URL(request.url);if(google(url))return translationReply(url);if(url.origin==='https://web.whatsapp.com'&&url.pathname==='/translation-restore-fixture')return new Response(wa,{headers:{'content-type':'text/html;charset=utf-8'}});if(url.origin==='https://web.telegram.org'){
      if(['/k/','/a/'].includes(url.pathname)){const html=url.pathname==='/a/'?tg.replace('<title>','<script type="module" src="/a/assets/index-NeLJdjHU.js"></script><link rel="modulepreload" href="/a/assets/InputText-uDC29-rO.js"><title>'):tg;return new Response(html,{headers:{'content-type':'text/html;charset=utf-8'}});}
      if(url.pathname==='/a/assets/index-NeLJdjHU.js')return new Response('export {};',{headers:{'content-type':'text/javascript'}});if(url.pathname==='/a/assets/InputText-uDC29-rO.js')return new Response(esm,{headers:{'content-type':'text/javascript'}});
    }return new Response(null,{status:204});});};install(session.defaultSession);app.on('session-created',install);
  },{wa,tg,esm});
  desktop=await app.firstWindow();desktop.on('pageerror',e=>report.errors.push('host:'+e.message));await desktop.getByTestId('platform-demo').waitFor();
}
async function stop(){if(!app)return;let blocked;try{report.transport.push(...await app.evaluate(()=>globalThis.restoreCalls));blocked=await app.evaluate(()=>{for(const resume of globalThis.restoreHolds.values())resume();globalThis.restoreHolds.clear();return globalThis.restoreBlocked;});}finally{await app.close();app=null;}assert.deepEqual(blocked,[]);}
async function ready(g,which='A',kind='private'){await until(()=>desktop.evaluate(({id,peer})=>currentView.accountId===id&&currentView.conversationId===peer&&currentView.chatStatus?.canRead,{id:g.id,peer:peer(g,which,kind)}),g.platform+' native peer '+which+' '+kind);}
async function select(g){await invoke('selectAccount',{id:g.id});await desktop.getByTestId('nav-workspace').click();await ready(g,g.which||'A',g.kind||'private');}
async function open(platform,id){const before=new Set(app.context().pages()),url=platform.startsWith('whatsapp')?'https://web.whatsapp.com/translation-restore-fixture':`https://web.telegram.org/${platform==='telegram-k'?'k':'a'}/?platform=${platform}`;
  await invoke('saveAccount',id?{id,isOff:false}:{platform,name:'Public restore '+platform,url,translation:{provider:'google',incoming:true,outgoing:true,group:true,from:'en',to:'zh',outgoingTo:'en'}});const snapshot=await state();const g={id:id||snapshot.selectedId,platform,which:'A',kind:'private'};await desktop.getByTestId('nav-workspace').click();g.page=await until(()=>app.context().pages().find(page=>!before.has(page)&&page!==desktop&&!page.isClosed()),platform+' new guest');g.page.on('pageerror',e=>report.errors.push(platform+':'+e.message));await g.page.waitForFunction(()=>!!window.fixture);await ready(g);return g;}
async function conversation(g,which='A',kind='private'){await g.page.evaluate(({wa,which,kind})=>{if(wa){fixture.clear();fixture.identity(which==='A'?'90001':'90002',kind==='group'?'g.us':'lid');document.querySelector('#main').classList.toggle('public-conversation-change');}else fixture.conversation(kind,which);},{wa:isWA(g),which,kind});g.which=which;g.kind=kind;await ready(g,which,kind);}
async function append(g,text,id){const timestamp=Math.floor(Date.now()/1000)-172800;return g.page.evaluate(({wa,text,id,timestamp,which,kind})=>wa?fixture.append(text,{id,remoteUser:which==='A'?'90001':'90002',remoteServer:kind==='group'?'g.us':'lid',timestamp}):fixture.append(text,{id,timestamp}),{wa:isWA(g),text,id,timestamp,which:g.which,kind:g.kind});}
async function translated(g,id,text){await until(async()=>await g.page.evaluate(({selector,text})=>document.querySelector(selector)?.querySelector('.hg-translate-res')?.textContent==='公开缓存译文：'+text,{selector:selector(g,id),text}),g.platform+' restored '+text);}
async function noTranslations(g){await until(()=>g.page.locator('[data-free-translation]').count().then(n=>n===0),g.platform+' disabled has no display');}
async function enabled(g,key,value){await invoke('saveAccount',{id:g.id,translation:{[key]:value}});await until(()=>desktop.evaluate(({key,value})=>currentView.effectiveTranslation?.[key]===value,{key,value}),key+' saved');}
async function checkAccount(g){await select(g);const text='Public restore '+g.platform+' original history',id=isWA(g)?'public-restore-1':'5001';g.text=text;g.messageId=id;await append(g,text,id);
  await g.page.evaluate(()=>{window.restoreClicks=[];document.addEventListener('click',event=>restoreClicks.push({trusted:event.isTrusted,text:event.target.textContent}),true);});
  await row(g,id).getByRole('button',{name:'手动翻译',exact:true}).click();await translated(g,id,text);assert.equal(await callCount(text),1);pass(g.platform+': explicit translation of old message');
  const other=accounts.find(v=>v.id!==g.id);await select(other);await select(g);await translated(g,id,text);assert.equal(await callCount(text),1);pass(g.platform+': account tab switch restores without API');
  await conversation(g,'B');assert.equal(await g.page.locator('[data-free-translation]').count(),0);await conversation(g,'A');await append(g,text,id);await translated(g,id,text);assert.equal(await callCount(text),1);pass(g.platform+': same-account A → B → A restores cached history without API');
  await g.page.evaluate(({wa,id,selector,text})=>{const row=document.querySelector(selector);if(wa){row.parentElement.remove();fixture.remount(id,text);}else{row.remove();const clone=row.cloneNode(true);for(const node of clone.querySelectorAll('[data-free-translation]'))node.remove();document.querySelector('#messages').append(clone);}},{wa:isWA(g),id,selector:selector(g,id),text});await translated(g,id,text);assert.equal(await callCount(text),1);pass(g.platform+': new physical message row restores without API');
  await enabled(g,'incoming',false);await noTranslations(g);await conversation(g,'B');await conversation(g,'A');await append(g,text,id);await wait(250);await noTranslations(g);assert.equal(await callCount(text),1);await enabled(g,'incoming',true);await translated(g,id,text);assert.equal(await callCount(text),1);pass(g.platform+': automatic switch hides cached content and re-enable reuses it');
  await conversation(g,'A','group');const groupText='Public restore '+g.platform+' group history',groupId=isWA(g)?'public-restore-group':'6001';await append(g,groupText,groupId);await row(g,groupId).getByRole('button',{name:'手动翻译',exact:true}).click();await translated(g,groupId,groupText);assert.equal(await callCount(groupText),1);await enabled(g,'group',false);await noTranslations(g);await conversation(g,'B');await conversation(g,'A','group');await append(g,groupText,groupId);await wait(250);await noTranslations(g);assert.equal(await callCount(groupText),1);await enabled(g,'group',true);await translated(g,groupId,groupText);assert.equal(await callCount(groupText),1);pass(g.platform+': group switch blocks cached display and API, re-enable restores');
  await conversation(g,'A');await append(g,text,id);await translated(g,id,text);await g.page.reload();await g.page.waitForFunction(()=>!!window.fixture);await ready(g);await append(g,text,id);await translated(g,id,text);assert.equal(await callCount(text),1);pass(g.platform+': page reload restores cached history without API');await g.page.screenshot({path:path.join(output,g.platform+'-restored.png')});assert.deepEqual(await g.page.evaluate(()=>fixture.sent),[]);
}
(async()=>{fs.mkdirSync(profile);const seed=new Store(path.join(profile,'state.json'));seed.saveSettings({messageSound:false,messageNotice:'off',clientCloseType:2,historyTranslation:false});await seed.closeNavigation();await launch();assert.equal((await state()).accounts.length,0);
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])accounts.push(await open(platform));
  if(disappearing){
    await require('./helpers/web-disappearing.cjs').run({app,accounts,select,conversation,callCount,row,translated,pass,wait,until,stop,profile,output});
    assert.deepEqual(report.errors,[]);report.passed=true;return;
  }
  for(const g of accounts)await checkAccount(g);
  for(const g of accounts)await invoke('suspendAccount',{id:g.id});await stop();pass('normal application exit flushes caches, account configurations retained');
  const stored=JSON.parse(fs.readFileSync(path.join(profile,'state.json'),'utf8'));assert.equal(stored.accounts.length,4);assert.ok(stored.accounts.every(a=>a.isOff));await launch();
  for(const old of accounts){const g=await open(old.platform,old.id);await append(g,old.text,old.messageId);await translated(g,old.messageId,old.text);assert.equal(await callCount(old.text),0);assert.deepEqual(await g.page.evaluate(()=>fixture.sent),[]);pass(old.platform+': fresh main process reads durable cached translation with zero service calls');}
  assert.deepEqual(report.errors,[]);report.passed=true;
})().catch(async e=>{report.error=e.stack;console.error(e);process.exitCode=1;if(desktop&&!desktop.isClosed()){report.failureView=await desktop.evaluate(()=>currentView).catch(()=>null);await desktop.screenshot({path:path.join(output,'failed-host.png')}).catch(()=>{});report.guestFailures=[];for(const g of accounts)if(!g.page.isClosed())report.guestFailures.push({platform:g.platform,...await g.page.evaluate(()=>({messages:document.querySelector('#messages')?.innerHTML,clicks:window.restoreClicks,sent:fixture.sent}))});}}).finally(async()=>{try{await stop();}catch(e){report.closeError=e.stack;report.passed=false;process.exitCode=1;}report.sourcesAfter=hashes();report.sourcesUnchanged=JSON.stringify(report.sourcesBefore)===JSON.stringify(report.sourcesAfter);if(!report.sourcesUnchanged){report.passed=false;process.exitCode=1;}fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,output,error:report.error,sourcesUnchanged:report.sourcesUnchanged}));});
