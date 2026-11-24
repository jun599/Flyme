'use strict';
// Production Electron/ChatBridge/renderer/guest chain, authored WA DOM and a
// localhost-only OpenAI-format service. No real account, provider or sending.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{performance}=require('node:perf_hooks');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/whatsapp-archived');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),checks=[],errors=[],requests=[],blockedNetwork=[],accounts=[],switchSamples=[];
const sourceFiles=fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(file=>/\.(?:cjs|js|html|css|wav)$/i.test(file)).map(file=>'src/'+file.replace(/\\/g,'/')).sort();
sourceFiles.push('tests/fixtures/wa-current.html');
const hashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')])),sourceBefore=hashes();
// Establish the empty archived pane synchronously before preload DOMContentLoaded
// captures its first history baseline; never delete an already captured tail.
const fixture=fs.readFileSync(path.join(root,'tests/fixtures/wa-current.html'),'utf8')+'<script>fixture.archived(true);fixture.clear();</script>',holds=new Map();
let app,page,server,error='',passed=false;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label='archived wait',timeout=18000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(e){last=e;}await delay(25);}throw last||Error(label+' timed out');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const events=()=>page.evaluate(()=>window.archivedEvents);
const sent=guest=>guest.evaluate(()=>fixture.sent.slice());
const requestFor=text=>requests.filter(value=>value.text===text);
function pass(label){checks.push(label);console.log('PASS '+label);}
function release(text){const send=holds.get(text);assert.ok(send,'Missing held public response '+text);holds.delete(text);send();}
async function contextReady(account,user='90001',server='lid'){
  const id=user+'@'+server,key=account.platform+':'+id,type=server==='g.us'?'group':server==='newsletter'?'channel':'private';
  const expectedReason=type!=='private'&&account.group!==true?'群组/频道翻译已关闭，消息不会发往翻译服务':'';
  await until(()=>page.evaluate(({id,key,type,expectedReason})=>currentView.chatStatus?.conversationId===id&&currentView.chatStatus?.conversationKey===key&&currentView.chatStatus?.conversationType===type&&currentView.chatStatus?.canCompose&&currentView.chatStatus?.reason===expectedReason,{id,key,type,expectedReason}),'host identifies ready '+key);
}
async function retarget(account,user,server='lid',{archived=true,clear=true}={}){
  const changed=account.currentJID!==user+'@'+server;
  await account.guest.evaluate(({user,server,archived,clear,changed})=>{if(changed)fixture.identity(user,server);fixture.archived(archived);if(changed&&clear)fixture.clear();document.querySelector('#main').classList.toggle('public-navigation');},{user,server,archived,clear,changed});
  account.currentJID=user+'@'+server;
  await contextReady(account,user,server);
}
async function begin(account,text,{waitReady=true}={}){
  const offset=(await events()).length,editor=account.guest.locator('#main footer [contenteditable=true]');
  await editor.fill(text);await editor.press('Enter');
  const event=await until(async()=>(await events()).slice(offset).find(value=>value.accountId===account.id&&value.original===text&&value.stage==='translating'),'native translation intent');
  if(waitReady){
    const ready=await until(async()=>(await events()).slice(offset).find(value=>value.requestId===event.requestId&&value.stage==='ready'),'native draft translation ready');
    assert.equal(ready.stagedNative,true);await until(async()=>await editor.innerText()===ready.text,'translated draft in native composer');
  }
  assert.equal(await page.locator('#modal').evaluate(node=>node.open),false);
  return event;
}
async function confirm(account,text){
  const before=await sent(account.guest),event=await begin(account,text),reply=requestFor(text).at(-1)?.reply;
  const editor=account.guest.locator('#main footer [contenteditable=true]');
  assert.equal(requestFor(text).length,1);assert.equal(await editor.innerText(),reply);assert.deepEqual(await sent(account.guest),before);
  await page.screenshot({path:path.join(output,account.platform+'-archived-confirm.png')});
  await editor.press('Enter');await until(async()=>(await sent(account.guest)).length===before.length+1,'one native fixture submission');
  assert.deepEqual(await sent(account.guest),[...before,reply]);assert.equal(await editor.innerText(),'');
  return event;
}
async function updateTranslation(account,patch){
  await page.evaluate(async({id,patch})=>{const current=(await free.invoke('getState')).accounts.find(value=>value.id===id);await free.invoke('saveAccount',{...current,translation:{...current.translation,...patch}});},{id:account.id,patch});
  if(Object.hasOwn(patch,'group'))account.group=patch.group;
}
async function incoming(account,text,user='90001',server='lid'){
  const id=await account.guest.evaluate(({text,user,server})=>fixture.append(text,{remoteUser:user,remoteServer:server,direction:false}),{text,user,server});
  await until(()=>requestFor(text).length===1,'incoming reaches localhost service');
  const reply=requestFor(text)[0].reply;
  await until(()=>account.guest.locator('[data-id="'+id+'"] .hg-translate-res').textContent().then(value=>value===reply),'incoming result rendered on its message');
  return {id,text,reply};
}
(async()=>{
  server=http.createServer((req,res)=>{let raw='';req.on('data',chunk=>raw+=chunk);req.on('end',()=>{
    try{
      assert.equal(req.method,'POST');assert.equal(req.url,'/v1/chat/completions');const body=JSON.parse(raw),text=body.messages.at(-1).content;
      const record={text,path:req.url,reply:'Public translation '+(requests.length+1),receivedAtMs:performance.now(),held:text.includes('公开延迟'),responded:false};requests.push(record);
      const send=()=>{record.responded=true;record.responseAtMs=performance.now();if(res.destroyed)return;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:record.reply}}]}));};
      if(record.held)holds.set(text,send);else setTimeout(send,25);
    }catch(e){errors.push(e.message);res.statusCode=500;res.end('{}');}
  });});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env});page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.getByTestId('platform-demo').waitFor();
  await app.context().route('**/*',route=>{const url=new URL(route.request().url());if(url.origin==='https://web.whatsapp.com')return route.fulfill({status:200,contentType:'text/html;charset=utf-8',body:fixture});if(url.protocol==='file:'||url.protocol==='data:'||url.protocol==='blob:'||url.hostname==='127.0.0.1')return route.continue();blockedNetwork.push({url:url.origin+url.pathname,resource:route.request().resourceType()});return route.abort();});
  await page.evaluate(()=>{window.archivedEvents=[];free.onChat(value=>window.archivedEvents.push(value));});
  await page.evaluate(endpoint=>free.invoke('saveSettings',{doubleInput:false,confirmSend:true,historyTranslation:false,messageSound:false,messageNotice:'off',translation:{provider:'openai',endpoint,model:'public-archive-model',apiKey:'public-archive-key'}}),'http://127.0.0.1:'+server.address().port+'/v1');
  for(const platform of ['whatsapp','whatsapp-pure']){
    const pages=new Set(app.context().pages());
    await page.evaluate(platform=>free.invoke('saveAccount',{platform,name:'Public '+platform,translation:{incoming:true,outgoing:true,group:false,from:'auto',to:'zh',outgoingTo:'en',prohibitChinese:true}}),platform);
    const id=(await state()).selectedId;await page.getByTestId('nav-workspace').click();
    const guest=await until(()=>app.context().pages().find(value=>value!==page&&!pages.has(value)&&value.url().startsWith('https://web.whatsapp.com/')),'public guest');guest.on('pageerror',e=>errors.push(e.message));await guest.waitForFunction(()=>!!window.fixture);
    const account={platform,id,guest,currentJID:'90001@lid',group:false};accounts.push(account);await retarget(account,'90001');
    assert.equal(await guest.locator('#pane-side').count(),0);assert.equal(await guest.locator('#archived-chats[role=grid] [aria-selected=true]').count(),1);assert.equal(await guest.locator('#messages [data-id]').count(),0);
    pass(platform+': empty archived private chat identified through production host/bridge/preload');
    const arrival=await incoming(account,'Public '+platform+' archived incoming');assert.equal(requestFor(arrival.text).length,1);
    await guest.screenshot({path:path.join(output,platform+'-archived-incoming.png')});pass(platform+': incoming localhost HTTP result appears on the exact archived native message');
    await confirm(account,'公开'+platform+'归档发送');pass(platform+': Chinese Enter stages the HTTP translation, a second native Enter submits exactly once');
    const beforeCancel=await sent(guest),cancelText='公开延迟'+platform+'取消发送',editor=guest.locator('#main footer [contenteditable=true]');
    const cancelled=await begin(account,cancelText,{waitReady:false});await until(()=>holds.has(cancelText));
    await guest.locator('#main > header').click();
    await until(async()=>(await events()).some(value=>value.requestId===cancelled.requestId&&value.stage==='cancelled'),'clicking outside native draft cancels pending translation');
    release(cancelText);assert.deepEqual(await sent(guest),beforeCancel);assert.equal(await editor.innerText(),cancelText);
    pass(platform+': cancelling a pending translation retains the source draft and submits nothing');
    const edited='公开'+platform+'更改后的草稿';const changed=await begin(account,'公开'+platform+'编辑前');
    await editor.fill('');await until(async()=>(await events()).some(value=>value.requestId===changed.requestId&&value.stage==='cancelled'),'discarded draft cancels old confirmation');
    await editor.fill(edited);assert.deepEqual(await sent(guest),beforeCancel);assert.equal(await editor.innerText(),edited);pass(platform+': discarding the staged translation invalidates its confirmation and preserves the replacement draft');
    const lateText='公开延迟'+platform+'旧会话';const late=await begin(account,lateText,{waitReady:false});await until(()=>holds.has(lateText));await retarget(account,'90002');release(lateText);
    await until(async()=>(await events()).some(value=>value.requestId===late.requestId&&value.stage==='cancelled'));await delay(150);
    assert.equal((await events()).filter(value=>value.requestId===late.requestId&&value.stage==='ready').length,0);assert.deepEqual(await sent(guest),beforeCancel);assert.equal(await guest.locator('.hg-translate-res').count(),0);
    pass(platform+': same-name JID switch discards a delayed outgoing translation and sends nothing');
    const lateIncoming='公开延迟'+platform+'旧来信';await guest.evaluate(text=>fixture.append(text,{remoteUser:'90002',direction:false}),lateIncoming);await until(()=>holds.has(lateIncoming));await retarget(account,'90003');release(lateIncoming);await delay(150);
    assert.equal(await guest.locator('.hg-translate-res').count(),0);await incoming(account,'Public '+platform+' new target incoming','90003');
    pass(platform+': delayed old incoming result is absent from the new same-name target while its own arrival translates');
    const old=await begin(account,'公开'+platform+'旧确认');const oldReply=requestFor('公开'+platform+'旧确认').at(-1).reply;await retarget(account,'90004');
    const ended=await until(async()=>(await events()).find(value=>value.requestId===old.requestId&&['cancelled','cancel-failed'].includes(value.stage)),'old confirmation invalidated on target change');
    if(ended.stage==='cancel-failed')assert.match(ended.error,/无法确认原草稿恢复/);
    const stale=await page.evaluate(async({requestId,text})=>{try{return await free.invoke('confirmChatSend',{requestId,action:'send',text});}catch(error){return {ok:false,error:error.message};}},{requestId:old.requestId,text:oldReply});
    assert.notEqual(stale?.ok,true);assert.deepEqual(await sent(guest),beforeCancel);pass(platform+': stale ready confirmation is removed and bridge rejects its old request after target switch');
    for(const [user,server,type]of [['120000-1','g.us','group'],['90005','newsletter','channel']]){
      await updateTranslation(account,{group:false});await retarget(account,user,server);const blockedText='公开'+platform+type+'关闭';const offset=(await events()).length,before=requests.length,beforeGroup=await sent(guest);
      await guest.locator('#main footer [contenteditable=true]').fill(blockedText);await guest.locator('#main footer [contenteditable=true]').press('Enter');
      await until(async()=>(await events()).slice(offset).some(value=>value.stage==='blocked'),'disabled group/channel send blocked');
      await guest.evaluate(({user,server,type})=>fixture.append('Public disabled '+type,{remoteUser:user,remoteServer:server,direction:false}),{user,server,type});await delay(180);assert.equal(requests.length,before);assert.deepEqual(await sent(guest),beforeGroup);
      await retarget(account,'90009');await updateTranslation(account,{group:true});await retarget(account,user,server);await incoming(account,'Public '+platform+' enabled '+type,user,server);await confirm(account,'公开'+platform+type+'开启');
      pass(platform+': archived '+type+' is blocked with group/channel translation off and translates/sends with it enabled');
    }
    await updateTranslation(account,{group:false});await retarget(account,'90001');
    for(let index=0;index<12;index++){
      const archived=index%2===0,user=String(91000+index),start=performance.now();await retarget(account,user,'lid',{archived});await guest.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));switchSamples.push({platform,index,archived,user,elapsedMs:performance.now()-start});
    }
    pass(platform+': 12 alternating main-list/archive target changes retain reliable identity without a send');
  }
  assert.deepEqual(errors,[]);assert.deepEqual(blockedNetwork,[]);assert.deepEqual(hashes(),sourceBefore);
  assert.equal(requests.length,24,'Each variant makes exactly 12 authorized fixture translation requests');
  assert.equal(new Set(requests.map(value=>value.text)).size,requests.length,'No fixture text is submitted to the translator twice');
  const expectedSends=accounts.map(account=>({platform:account.platform,texts:requests.filter(value=>['公开'+account.platform+'归档发送','公开'+account.platform+'group开启','公开'+account.platform+'channel开启'].includes(value.text)).map(value=>value.reply)}));
  for(const account of accounts){const expected=expectedSends.find(value=>value.platform===account.platform).texts;assert.deepEqual(await sent(account.guest),expected);account.sent=await sent(account.guest);}
  assert.ok(requests.every(value=>value.responded));passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  for(const send of holds.values())send();holds.clear();const capturedEvents=page?await events().catch(()=>[]):[];
  const diagnostics={host:page?await page.evaluate(()=>({currentView,modalOpen:document.querySelector('#modal').open})).catch(()=>null):null,guests:[]};
  for(const account of accounts)diagnostics.guests.push({platform:account.platform,value:await account.guest.evaluate(()=>({body:document.body.innerText,sent:fixture.sent,mainMessages:document.querySelector('#messages').innerHTML})).catch(()=>null)});
  for(const account of accounts)if(!account.sent)account.sent=await sent(account.guest).catch(()=>[]);
  if(app)await app.close().catch(()=>{});if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  const samples=switchSamples.map(value=>value.elapsedMs).sort((a,b)=>a-b),timing={load:'Two isolated WA variants; one native guest per account, 12 alternating private targets each; local fixture only, no webpage download or external translation service',measurement:'Node monotonic start before authored navigation to host identity acknowledgement and two guest rAF opportunities; includes Playwright observation overhead',count:samples.length,p95Ms:samples.length?samples[Math.ceil(samples.length*.95)-1]:null,maxMs:samples.at(-1)??null,samples:switchSamples,originalComparison:false};
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,sourceBefore,sourceAfter:hashes(),requests,events:capturedEvents,accounts:accounts.map(({platform,id,sent})=>({platform,id,sent})),blockedNetwork,timing,diagnostics,layoutScope:'Authored archived list outside #pane-side with role=grid and aria-selected=true; the user screenshot live DOM has not been captured or verified',profile,realDataTouched:false,originalExecuted:false,realMessageSent:false,externalApiCalled:false},null,2));console.log(JSON.stringify({passed,checks:checks.length,output}));
});
