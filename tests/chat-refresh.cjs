'use strict';
// Isolated real-Electron DOM timing regression. No real account/profile/service.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),argument=process.argv.indexOf('--source'),sourceRoot=argument<0?root:path.resolve(process.argv[argument+1]);
const source=[path.join(sourceRoot,'src/chat-preload.cjs'),path.join(sourceRoot,'chat-preload.cjs')].find(file=>fs.existsSync(file));
assert.ok(source,'--source must contain src/chat-preload.cjs or chat-preload.cjs');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),before=hash(source),hostFiles=['tests/fixtures/chat-main.cjs','tests/fixtures/chat-page.html','tests/fixtures/wa-current.html','src/chat-bridge.cjs'],hostHashes=Object.fromEntries(hostFiles.map(file=>[file,hash(path.join(root,file))]));
const base=path.join(root,'output/nine-fixes-20261101/guest/electron');fs.mkdirSync(base,{recursive:true});
const run=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(run,'profile'),runtime=path.join(run,'runtime'),entry=path.join(runtime,'resources/app');fs.mkdirSync(profile);
function links(from,to){fs.mkdirSync(to,{recursive:true});for(const item of fs.readdirSync(from,{withFileTypes:true})){if(from===path.join(root,'runtime/resources')&&item.name==='app')continue;const a=path.join(from,item.name),b=path.join(to,item.name);item.isDirectory()?links(a,b):fs.linkSync(a,b);}}
links(path.join(root,'runtime'),runtime);fs.mkdirSync(entry,{recursive:true});
fs.writeFileSync(path.join(entry,'package.json'),JSON.stringify({name:'isolated-chat-refresh',version:'1.0.0',main:'index.cjs'}));
// Only the derived test preload introduces controllable timing; production has
// no fixture channel, fault state, public bridge or altered identity guard.
const derived=`'use strict';
const {ipcRenderer:refreshIpc}=require('electron');
const refreshInvoke=refreshIpc.invoke.bind(refreshIpc);
function refreshBoundary(payload,settlement){
  let fault;try{fault=JSON.parse(document.documentElement.getAttribute('data-refresh-fault')||'null');}catch{return null;}
  if(!fault||fault.text!==payload.text)return null;
  document.documentElement.removeAttribute('data-refresh-fault');
  const row=[...document.querySelectorAll('#messages [data-refresh-case]')].find(node=>node.getAttribute('data-refresh-case')===payload.text);
  if(!row)throw Error('Refresh fixture row disappeared before its boundary');
  const parent=row.parentNode,next=row.nextSibling,at=performance.now();
  if(fault.mode==='remount-scan')document.dispatchEvent(new CustomEvent('fixture-refresh-capture',{detail:payload.text}));
  if(fault.mode==='peer')document.dispatchEvent(new CustomEvent('fixture-refresh-peer'));
  else row.remove();
  refreshIpc.send('fixture:refresh-boundary',{text:payload.text,mode:fault.mode,settlement,connected:row.isConnected,at});
  if(['detach','detach-scan','remount-scan'].includes(fault.mode))setTimeout(()=>{
    if(fault.mode==='remount-scan')document.dispatchEvent(new CustomEvent('fixture-refresh-remount',{detail:payload.text}));
    else parent.insertBefore(row,next?.parentNode===parent?next:null);
    const restored=[...parent.querySelectorAll('[data-refresh-case]')].find(node=>node.getAttribute('data-refresh-case')===payload.text);
    refreshIpc.send('fixture:refresh-reattach',{text:payload.text,connected:!!restored?.isConnected,gapMs:performance.now()-at});
  },fault.mode==='detach'?0:200);
  return fault.mode;
}
refreshIpc.invoke=(channel,payload)=>{
  const response=refreshInvoke(channel,payload);
  if(channel!=='free:chat:translate')return response;
  refreshIpc.send('fixture:refresh-request',{text:payload.text,retry:payload.retry===true,conversationKey:payload.conversationKey});
  return response.then(result=>{
    const mode=refreshBoundary(payload,'resolved');
    return mode==='peer'?{...result,text:'STALE_OLD_PEER_RESULT'}:result;
  },error=>{refreshBoundary(payload,'rejected');throw error;});
};
`;
fs.writeFileSync(path.join(entry,'index.cjs'),`'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{app,ipcMain}=require('electron');
assert.equal(app.isReady(),false);assert.equal(app.getAppPath(),${JSON.stringify(entry)});assert.equal(process.env.FREE_REBUILD_DATA_DIR,${JSON.stringify(profile)});
global.refreshBlocked=[];global.refreshTrace=[];
app.on('web-contents-created',(_event,contents)=>contents.session.webRequest.onBeforeRequest((request,callback)=>{const allowed=/^(file|data|about):/.test(request.url);if(!allowed)global.refreshBlocked.push(new URL(request.url).protocol);callback({cancel:!allowed});}));
for(const kind of ['boundary','reattach','request'])ipcMain.on('fixture:refresh-'+kind,(event,payload)=>global.refreshTrace.push({guest:event.sender.id,kind,...payload}));
require(${JSON.stringify(path.join(root,'tests/fixtures/chat-main.cjs'))});
fs.writeFileSync(path.join(process.env.FREE_CHAT_TEST_PROFILE,'controlled-chat-preload.cjs'),${JSON.stringify(derived)}+fs.readFileSync(${JSON.stringify(source)},'utf8'));
`);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate,timeout=2500){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const value=await predicate();if(value)return value;}catch(error){last=error;}await sleep(25);}throw last||Error('Refresh fixture timed out');}
let app,identity;const checks=[],failures=[],errors=[];
const config=platform=>({platform,translation:{incoming:true,outgoing:true,from:'auto',to:'zh',outgoingTo:'en',group:false,fontSize:16,fontColor:'#218b80'},settings:{historyTranslation:true,confirmSend:true,doubleInput:false,removeEndpoint:false},serviceProvider:'openai',serviceReady:true,configRevision:1});
const events=(id,channel)=>app.evaluate((_electron,{id,channel})=>global.chatFixture.events.filter(item=>item.guest===id&&item.channel===channel).map(item=>item.payload),{id,channel});
const calls=(id,text)=>app.evaluate((_electron,{id,text})=>global.chatFixture.translations.filter(item=>item.guest===id&&item.text===text),{id,text});
const trace=(id,text)=>app.evaluate((_electron,{id,text})=>global.refreshTrace.filter(item=>item.guest===id&&item.text===text),{id,text});
async function check(name,operation){try{await operation();checks.push({name,passed:true});}catch(error){const failure={name,error:error.stack};checks.push({name,passed:false});failures.push(failure);console.error(name+': '+error.message);}}
async function open(platform){
  const modern=platform.startsWith('whatsapp');
  const [page,id]=await Promise.all([app.waitForEvent('window'),app.evaluate((_electron,kind)=>global.chatFixture.open(kind),modern?'whatsapp-modern':platform)]);
  page.on('pageerror',error=>errors.push({platform,error:error.message}));await page.waitForFunction(()=>!!window.fixture);await until(async()=>(await events(id,'ready')).length,8000);
  await app.evaluate((_electron,{id,config})=>global.chatFixture.config(id,config),{id,config:config(platform)});
  await until(async()=>(await events(id,'status')).some(value=>value.canRead&&value.conversationId),8000);
  await page.evaluate(modern=>{
    window.refreshRendered=[];
    const captured=new Map();
    document.addEventListener('fixture-refresh-capture',event=>{const row=[...document.querySelectorAll('#messages [data-refresh-case]')].find(node=>node.dataset.refreshCase===event.detail);captured.set(event.detail,{row,parent:row.parentNode,next:row.nextSibling});});
    document.addEventListener('fixture-refresh-remount',event=>{
      const {row,parent,next}=captured.get(event.detail),copy=row.cloneNode(true);
      for(const key of Object.getOwnPropertyNames(row).filter(key=>key.startsWith('__reactProps$')||key.startsWith('__reactFiber$')))Object.defineProperty(copy,key,Object.getOwnPropertyDescriptor(row,key));
      parent.insertBefore(copy,next?.parentNode===parent?next:null);captured.delete(event.detail);
    });
    new MutationObserver(()=>{for(const node of document.querySelectorAll('.hg-translate-res'))if(!refreshRendered.includes(node.textContent))refreshRendered.push(node.textContent);}).observe(document.querySelector('#messages'),{childList:true,subtree:true,characterData:true});
    document.addEventListener('fixture-refresh-peer',()=>{
      if(modern)fixture.identity('90002','lid');
      else{const root=document.querySelector('section');if(root.hasAttribute('data-peer-id')){root.dataset.peerId='1002';for(const row of root.querySelectorAll('[data-mid]'))row.dataset.peerId='1002';}else root.dataset.chatId='1002';}
      document.querySelector('section').classList.toggle('fixture-peer-changed');
    });
  },modern);
  return{page,id,platform,modern};
}
async function append(guest,text,mode='',quoted=false){
  return guest.page.evaluate(({text,mode,quoted})=>{
    if(mode)document.documentElement.setAttribute('data-refresh-fault',JSON.stringify({text,mode}));
    fixture.append(text);const row=document.querySelector('#messages').lastElementChild.matches('[role="row"]')?document.querySelector('#messages').lastElementChild.querySelector('[data-id]'):document.querySelector('#messages').lastElementChild;
    row.setAttribute('data-refresh-case',text);
    if(quoted){const quote=document.createElement('blockquote');quote.innerHTML='<span class="selectable-text" data-testid="selectable-text">PRIVATE_QUOTE_MUST_STAY_LOCAL</span>';row.prepend(quote);}
    return text;
  },{text,mode,quoted});
}
const inspect=(guest,text)=>guest.page.evaluate(text=>{const row=[...document.querySelectorAll('#messages [data-refresh-case]')].find(node=>node.getAttribute('data-refresh-case')===text);return{connected:!!row,result:row?.querySelector('.hg-translate-res')?.textContent||'',translations:row?.querySelectorAll('[data-free-translation]').length||0,failed:!!row?.querySelector('.hg-translate-error'),rendered:window.refreshRendered.slice()};},text);
async function runPlatform(platform){
  const guest=await open(platform),label=kind=>'Public refresh '+platform+' '+kind;
  await check(platform+' normal quoted body is translated without quote upload',async()=>{
    const text=await append(guest,label('quote'),'',true);await until(async()=>(await inspect(guest,text)).result==='译文：'+text);
    assert.equal((await calls(guest.id,text)).length,1);assert.equal((await inspect(guest,text)).translations,1);
    const requests=await app.evaluate((_electron,id)=>global.chatFixture.translations.filter(item=>item.guest===id).map(item=>item.text),guest.id);assert.ok(requests.every(value=>!value.includes('PRIVATE_QUOTE_MUST_STAY_LOCAL')));
  });
  await check(platform+' successful detached completion resumes after reattach without refresh',async()=>{
    const text=await append(guest,label('success'),'detach');await until(async()=>(await trace(guest.id,text)).some(item=>item.kind==='reattach'));
    await until(async()=>(await inspect(guest,text)).result==='译文：'+text);
    const state=await inspect(guest,text),details=await trace(guest.id,text);assert.equal(state.translations,1);assert.equal((await calls(guest.id,text)).length,1,'A settled success is held locally, so the service must not be called again');
    assert.equal(details.filter(item=>item.kind==='request').length,1);assert.equal(details.find(item=>item.kind==='boundary').connected,false);assert.ok(details.find(item=>item.kind==='reattach').gapMs<60,'Reattach must occur before the 60 ms production scan');
    await sleep(180);assert.equal((await trace(guest.id,text)).filter(item=>item.kind==='request').length,1);
  });
  await check(platform+' rejected detached completion stays failed until trusted manual retry',async()=>{
    const text=label('reject');await app.evaluate(()=>global.chatFixture.failures(true));await append(guest,text,'detach');
    try{
      await until(async()=>(await trace(guest.id,text)).some(item=>item.kind==='reattach'));
      await until(async()=>(await inspect(guest,text)).failed);await sleep(220);
      assert.equal((await calls(guest.id,text)).length,1);assert.equal((await trace(guest.id,text)).filter(item=>item.kind==='request').length,1,'A real service failure must not auto retry after remount');
      await app.evaluate(()=>global.chatFixture.failures(false));
      await guest.page.locator('[data-refresh-case]').filter({hasText:text}).locator('.hg-translate-error').click();
      await until(async()=>(await inspect(guest,text)).result==='译文：'+text);assert.equal((await calls(guest.id,text)).length,2);
      assert.equal((await trace(guest.id,text)).filter(item=>item.kind==='request').at(-1).retry,true);
    }finally{await app.evaluate(()=>global.chatFixture.failures(false));}
  });
  await check(platform+' explicit retry success waits for complete remount without another service call',async()=>{
    const text=await append(guest,label('explicit retry'));await until(async()=>(await inspect(guest,text)).result==='译文：'+text);
    await guest.page.evaluate(text=>document.documentElement.setAttribute('data-refresh-fault',JSON.stringify({text,mode:'detach'})),text);
    await guest.page.locator('[data-refresh-case]').filter({hasText:text}).locator('[aria-label="重新翻译"]').click();
    await until(async()=>(await trace(guest.id,text)).some(item=>item.kind==='reattach'));
    await until(async()=>(await inspect(guest,text)).result==='译文：'+text);await sleep(180);
    const details=await trace(guest.id,text);assert.equal(details.filter(item=>item.kind==='request').length,2);assert.equal((await calls(guest.id,text)).length,2);assert.equal(details.filter(item=>item.kind==='request').at(-1).retry,true);
    assert.equal((await inspect(guest,text)).translations,1);
  });
  for(const history of [false,true])for(const mode of ['detach-scan','remount-scan'])await check(platform+` explicit retry across a full scan (${history?'auto':'manual'} history, ${mode}) reuses its result`,async()=>{
    const nextConfig=config(platform);nextConfig.settings.historyTranslation=history;await app.evaluate((_electron,{id,config})=>global.chatFixture.config(id,config),{id:guest.id,config:nextConfig});await sleep(100);
    const text=await append(guest,label(history+' '+mode));
    await until(async()=>(await inspect(guest,text)).result==='译文：'+text); // New TG arrivals remain eligible with manual history.
    await guest.page.evaluate(({text,mode})=>document.documentElement.setAttribute('data-refresh-fault',JSON.stringify({text,mode})),{text,mode});
    await guest.page.locator('[data-refresh-case]').filter({hasText:text}).locator('[aria-label="重新翻译"]').click();
    await until(async()=>(await trace(guest.id,text)).some(item=>item.kind==='reattach'));
    await until(async()=>(await inspect(guest,text)).result==='译文：'+text);await sleep(150);
    const details=await trace(guest.id,text);assert.ok(details.find(item=>item.kind==='reattach').gapMs>=150);assert.equal(details.filter(item=>item.kind==='request').length,2);assert.ok(details.findIndex(item=>item.kind==='request'&&item.retry)<details.findIndex(item=>item.kind==='boundary'));assert.equal((await calls(guest.id,text)).length,2);assert.equal((await inspect(guest,text)).translations,1);
  });
  if(platform.startsWith('telegram-'))await check(platform+' stable message frontier survives removed tail and empty list without translating old history',async()=>{
    const nextConfig=config(platform);nextConfig.settings.historyTranslation=false;await app.evaluate((_electron,{id,config})=>global.chatFixture.config(id,config),{id:guest.id,config:nextConfig});
    await sleep(100);const beforeNotices=(await events(guest.id,'new-message')).length;
    await guest.page.evaluate(()=>{window.removedRefreshRows=[...document.querySelector('#messages').children];for(const row of removedRefreshRows)row.remove();});await sleep(120);
    const first=await append(guest,label('first after empty'));await until(async()=>(await inspect(guest,first)).result==='译文：'+first);
    assert.equal((await events(guest.id,'new-message')).length,beforeNotices+1);assert.equal((await calls(guest.id,first)).length,1);
    await guest.page.evaluate(()=>{const root=document.querySelector('#messages');for(const row of removedRefreshRows)root.prepend(row);fixture.append('Public old unmounted history',{id:1,prepend:true});});await sleep(180);
    assert.equal((await calls(guest.id,'Public old unmounted history')).length,0);assert.equal((await events(guest.id,'new-message')).length,beforeNotices+1);
  });
  await check(platform+' permanently removed row never displays or retries old result',async()=>{
    const text=await append(guest,label('removed'),'remove');await until(async()=>(await trace(guest.id,text)).some(item=>item.kind==='boundary'));await sleep(220);
    const state=await inspect(guest,text);assert.equal(state.connected,false);assert.ok(!state.rendered.includes('译文：'+text));assert.equal((await trace(guest.id,text)).filter(item=>item.kind==='request').length,1);assert.equal((await calls(guest.id,text)).length,1);
  });
  await check(platform+' same ID and text on changed peer rejects old marked response',async()=>{
    const previous=(await events(guest.id,'context')).at(-1).conversationKey,text=await append(guest,label('peer'),'peer');await until(async()=>(await trace(guest.id,text)).some(item=>item.kind==='boundary'));
    await until(async()=>(await events(guest.id,'context')).at(-1).conversationKey!==previous);await sleep(250);
    assert.ok(!(await inspect(guest,text)).rendered.includes('STALE_OLD_PEER_RESULT'),'Old response must never appear even briefly before a scan clears it');
  });
  assert.equal(await guest.page.evaluate(()=>fixture.sent.length),0,'Incoming lifecycle tests must not send outgoing messages');
  await guest.page.close();
}
(async()=>{
  let launchError='',blocked=[];
  try{
    const env={...process.env,FREE_CHAT_TEST_PROFILE:profile,FREE_REBUILD_DATA_DIR:profile};delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_PATH;delete env.NODE_OPTIONS;
    app=await pw._electron.launch({executablePath:path.join(runtime,'electron.exe'),cwd:run,env,timeout:25000});await app.firstWindow();
    identity=await app.evaluate(({app})=>({pid:process.pid,exe:process.execPath,appPath:app.getAppPath(),profile:app.getPath('userData'),session:app.getPath('sessionData')}));
    assert.equal(identity.appPath,entry);assert.equal(identity.profile,profile);assert.equal(identity.session,profile);
    for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])await runPlatform(platform);
  }catch(error){launchError=error.stack;console.error(launchError);}
  finally{
    let boundaries=[];if(app){blocked=await app.evaluate(()=>global.refreshBlocked).catch(()=>['inventory-failed']);boundaries=await app.evaluate(()=>global.refreshTrace).catch(()=>[]);await app.close();}
    const after=hash(source),hostAfter=Object.fromEntries(hostFiles.map(file=>[file,hash(path.join(root,file))])),hostUnchanged=JSON.stringify(hostAfter)===JSON.stringify(hostHashes);
    const passed=!launchError&&!failures.length&&!errors.length&&!blocked.length&&before===after&&hostUnchanged&&checks.length===42;
    const report={at:new Date().toISOString(),passed,sourceRoot,sourceFile:source,sourceBefore:before,sourceAfter:after,hostHashes,hostUnchanged,run,profile,identity,checks,failures,launchError,errors,blockedNetwork:blocked,boundaries,realDataRead:false,externalMessages:false,scope:'Real sandboxed/context-isolated Electron DOM with production guest preload, production ChatBridge and in-process mock service. Only test-derived preload wraps translate promise settlement to control a row lifecycle boundary. No real platform/network/physical desktop presentation.'};
    fs.writeFileSync(path.join(run,'final-results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed,checks:checks.length,failed:failures.length,report:path.join(run,'final-results.json'),launchError}));if(!passed)process.exitCode=1;
  }
})();
