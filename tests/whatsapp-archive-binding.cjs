'use strict';
// Production host/bridge/renderer/preload; public DOM and localhost translator.
// No platform login, real message, user profile, or remote translation request.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),crypto=require('node:crypto');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/whatsapp-archive-binding');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),checks=[],requests=[],errors=[],accounts=[],blockedNetwork=[],holds=new Map();
const files=['src/chat-preload.cjs','src/chat-bridge.cjs','src/renderer/app.js','tests/fixtures/wa-current.html'];
const hashes=()=>Object.fromEntries(files.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const beforeHashes=hashes(),fixture=fs.readFileSync(path.join(root,'tests/fixtures/wa-current.html'),'utf8')+'<script>fixture.archived(true);fixture.clear();fixture.editorIdentity();fixture.archiveShape("outside-grid");</script>';
let app,page,server,error='',passed=false;const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label,timeout=18000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(e){last=e;}await delay(30);}throw last||Error(label+' timed out');}
const events=()=>page.evaluate(()=>window.archiveBindingEvents),state=()=>page.evaluate(()=>free.invoke('getState'));
const editor=account=>account.guest.locator('#main footer [contenteditable=true]');
const submits=account=>account.guest.evaluate(()=>fixture.sentTargets.slice());
function pass(label){checks.push(label);console.log('PASS '+label);}
async function ready(account,peer='90001@lid'){
  await until(()=>page.evaluate(({peer,platform})=>currentView.conversationId===peer&&currentView.conversationKey===platform+':'+peer&&currentView.conversationType==='private'&&currentView.reason===''&&currentView.chatStatus?.canCompose,{peer,platform:account.platform}),'ready native context '+peer);
}
async function stage(account,text){
  const offset=(await events()).length,prior=await submits(account);
  await editor(account).fill(text);await editor(account).press('Enter');
  const event=await until(async()=>(await events()).slice(offset).find(event=>event.accountId===account.id&&event.original===text&&event.stage==='ready'),'translated draft ready');
  await until(()=>editor(account).innerText().then(value=>value===event.text),'translated draft inserted');
  assert.equal(await page.locator('#modal').evaluate(node=>node.open),false);assert.deepEqual(await submits(account),prior);
  assert.equal(requests.filter(value=>value.text===text).length,1);return event;
}
async function submit(account,text,peer='90001@lid'){
  const before=await submits(account),event=await stage(account,text);
  await editor(account).press('Enter');await until(async()=>(await submits(account)).length===before.length+1,'one fixture submission');
  assert.deepEqual((await submits(account)).at(-1),{text:event.text,peer});
  await delay(100);assert.equal((await submits(account)).length,before.length+1);
}
async function target(account,user){
  await account.guest.evaluate(user=>{fixture.identity(user);fixture.clear();fixture.editorIdentity();fixture.archiveShape('outside-grid');},user);
  await ready(account,user+'@lid');
}
(async()=>{
  server=http.createServer((req,res)=>{let raw='';req.on('data',chunk=>raw+=chunk);req.on('end',()=>{try{
    assert.equal(req.url,'/v1/chat/completions');assert.equal(req.method,'POST');const body=JSON.parse(raw),text=body.messages.at(-1).content;
    const record={text,reply:'Public archive reply '+(requests.length+1),responded:false};requests.push(record);
    const respond=()=>{record.responded=true;if(res.destroyed)return;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:record.reply}}]}));};
    if(text.includes('延迟'))holds.set(text,respond);else respond();
  }catch(e){errors.push(e.message);res.statusCode=500;res.end('{}');}});});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env});page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.getByTestId('platform-demo').waitFor();
  await app.context().route('**/*',route=>{const url=new URL(route.request().url());if(url.origin==='https://web.whatsapp.com')return route.fulfill({status:200,contentType:'text/html;charset=utf-8',body:fixture});if(['file:','data:','blob:'].includes(url.protocol)||url.hostname==='127.0.0.1')return route.continue();blockedNetwork.push(url.origin+url.pathname);return route.abort();});
  await page.evaluate(()=>{window.archiveBindingEvents=[];free.onChat(event=>window.archiveBindingEvents.push(event));});
  await page.evaluate(endpoint=>free.invoke('saveSettings',{doubleInput:false,confirmSend:true,historyTranslation:false,messageSound:false,messageNotice:'off',translation:{provider:'openai',endpoint,model:'public-archive-binding',apiKey:'public-test-key'}}),'http://127.0.0.1:'+server.address().port+'/v1');
  for(const platform of ['whatsapp','whatsapp-pure']){
    const existing=new Set(app.context().pages());
    await page.evaluate(platform=>free.invoke('saveAccount',{platform,name:'Public archive '+platform,translation:{incoming:true,outgoing:true,group:false,from:'auto',to:'zh',outgoingTo:'en',prohibitChinese:true}}),platform);
    const id=(await state()).selectedId;await page.getByTestId('nav-workspace').click();
    const guest=await until(()=>app.context().pages().find(value=>value!==page&&!existing.has(value)&&value.url().startsWith('https://web.whatsapp.com/')),'public guest');
    guest.on('pageerror',e=>errors.push(e.message));await guest.waitForFunction(()=>!!window.fixture);const account={id,platform,guest};accounts.push(account);await ready(account);
    for(const mode of ['outside-grid','unmounted','hidden','nested']){
      await guest.evaluate(mode=>fixture.archiveShape(mode),mode);await ready(account);
      await submit(account,'公开'+platform+'归档'+mode);pass(platform+': '+mode+' Chinese Enter translates, second Enter submits once to the exact peer');
    }
    const incoming='Public '+platform+' archived incoming',messageId=await guest.evaluate(text=>fixture.append(text,{direction:false}),incoming);
    await until(()=>requests.some(value=>value.text===incoming),'incoming translation requested');
    await until(()=>guest.locator('[data-id="'+messageId+'"] .hg-translate-res').textContent().then(value=>value===requests.find(item=>item.text===incoming).reply),'incoming translation visible');
    pass(platform+': incoming translation still appears on the exact archived message');
    // The editor may temporarily carry an invalid own binding while its parent
    // and the selected archived row still reference the previous valid peer.
    await guest.evaluate(()=>{
      const editor=document.querySelector('#main footer [contenteditable=true]');
      editor.__reactFiber$archive.memoizedProps.chat={__x_id:{user:'90001',server:'lid',_serialized:'invalid'}};
    });
    const draft='公开'+platform+'绑定异常保留草稿',invalidOffset=(await events()).length;
    const prior=await submits(account),priorRequests=requests.length;
    await editor(account).fill(draft);await editor(account).press('Enter');
    await until(async()=>(await events()).slice(invalidOffset).some(event=>event.stage==='blocked'&&event.code==='conversation-unavailable'),'invalid editor binding blocks Enter');
    assert.equal(await editor(account).innerText(),draft);assert.deepEqual(await submits(account),prior);assert.equal(requests.length,priorRequests);
    await guest.evaluate(()=>{fixture.editorIdentity();document.querySelector('#main').classList.toggle('public-recovered');});await ready(account);
    assert.equal(await editor(account).innerText(),draft);assert.deepEqual(await submits(account),prior);assert.equal(requests.length,priorRequests);
    pass(platform+': invalid nearest editor binding blocks Enter despite matching parent and selected row, preserves draft, and does not submit on recovery');
    // Explicit native editor conflict must not fall back to the agreeing sidebar.
    await guest.evaluate(()=>{fixture.archiveShape('nested');fixture.editorIdentity('99999');document.querySelector('#main').classList.toggle('public-conflict');});
    await until(()=>page.evaluate(()=>!currentView.conversationKey),'conflict reflected');
    const original='公开'+platform+'保留草稿',before=await submits(account),requestCount=requests.length,offset=(await events()).length;
    await editor(account).fill(original);await editor(account).press('Enter');
    await until(async()=>(await events()).slice(offset).some(event=>event.code==='conversation-conflict'),'specific conflict notice');
    assert.equal(await editor(account).innerText(),original);assert.equal(requests.length,requestCount);assert.deepEqual(await submits(account),before);
    assert.equal(await page.locator('#chat-action-notice').isVisible(),true);
    await guest.evaluate(()=>{fixture.editorIdentity();document.querySelector('#main').classList.toggle('public-recovered');});await ready(account);
    await until(()=>page.locator('#chat-action-notice').isHidden(),'obsolete notice cleared');
    assert.equal(await editor(account).innerText(),original);assert.equal(requests.length,requestCount);assert.deepEqual(await submits(account),before);
    pass(platform+': conflicting editor blocks before API, preserves draft, recovery clears notice without an automatic send');
    // A late translation may not write into a different same-named native peer.
    const late='公开'+platform+'延迟旧会话',lateOffset=(await events()).length;
    await editor(account).fill(late);await editor(account).press('Enter');await until(()=>holds.has(late),'held translation');
    await target(account,'90002');const release=holds.get(late);holds.delete(late);release();
    await until(async()=>(await events()).slice(lateOffset).some(event=>event.original===late&&event.stage==='cancelled'),'old outgoing request cancelled');
    await delay(150);assert.equal(await editor(account).innerText(),late);assert.deepEqual(await submits(account),before);
    await submit(account,'公开'+platform+'新目标','90002@lid');pass(platform+': same-name target switch rejects delayed old reply and new intent sends to the new peer only');
    account.sent=await submits(account);
  }
  assert.deepEqual(errors,[]);assert.deepEqual(blockedNetwork,[]);assert.deepEqual(hashes(),beforeHashes);assert.equal(requests.length,14);assert.equal(new Set(requests.map(value=>value.text)).size,requests.length);passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  for(const respond of holds.values())respond();holds.clear();const capturedEvents=page?await events().catch(()=>[]):[];
  const diagnostics={host:page?await page.evaluate(()=>currentView).catch(()=>null):null,guests:[]};
  for(const account of accounts)diagnostics.guests.push({platform:account.platform,state:await account.guest.evaluate(()=>({draft:fixture.value(),sent:fixture.sentTargets,body:document.body.innerText})).catch(()=>null)});
  if(app)await app.close().catch(()=>{});if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,beforeHashes,afterHashes:hashes(),requests,events:capturedEvents,accounts:accounts.map(({id,platform,sent})=>({id,platform,sent})),blockedNetwork,diagnostics,profile,realDataTouched:false,realMessageSent:false,externalApiCalled:false,scope:'Public synthetic archive layouts, committed native editor fixture and localhost translator; not live platform acceptance'},null,2));
  console.log(JSON.stringify({passed,checks:checks.length,output}));
});
