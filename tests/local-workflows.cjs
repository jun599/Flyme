'use strict';
// This suite runs only the rewritten desktop app, isolated profiles, and loopback fixtures.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {createHash}=require('node:crypto');
let playwright;
try {playwright=require('playwright');}
catch {playwright=require(process.env.FREE_PLAYWRIGHT_PATH||'C:\\Users\\Administrator\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\node_modules\\playwright');}
const root=path.resolve(__dirname,'..'),outputRoot=path.join(root,'output','local-workflows');
fs.mkdirSync(outputRoot,{recursive:true});
const output=fs.mkdtempSync(path.join(outputRoot,'run-')),profile=path.join(output,'profile');
fs.mkdirSync(profile);
const checks=[],failed=[],pageErrors=[],requests=[],screenshots=[],serviceRaces=[],smartRaces=[],processEvents=[],shutdowns=[];
const timers=new Set();
const sourceFiles=fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(file=>/\.(?:cjs|js|html|css|wav)$/i.test(file)).map(file=>'src/'+file.replace(/\\/g,'/')).sort();
const currentSourceHashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const startingSourceHashes=currentSourceHashes();
let server,browser,electronApp,appProcess,page,endpoint,startupLog='',phase='startup',serviceProbe=null,smartProbe=null,runtimeVersion={};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(callback,timeout=15000) {
  const end=Date.now()+timeout;let last;
  while (Date.now()<end) {try {const value=await callback();if(value)return value;}catch(error){last=error;}await wait(80);}
  throw last||new Error('等待超时：'+phase);
}
function later(callback,ms) {const timer=setTimeout(()=>{timers.delete(timer);callback();},ms);timers.add(timer);return timer;}
function checked(id,detail) {checks.push({id,detail});console.log('PASS '+id+' '+detail);}
async function snapshot(name) {await page.screenshot({path:path.join(output,name)});screenshots.push(name);}
async function state() {return page.evaluate(()=>window.free.invoke('getState'));}
async function selected(id) {await until(async()=>(await state()).selectedId===id);}
async function modalClosed() {await until(()=>page.locator('#modal').evaluate(el=>!el.open));}
async function setServiceModel(kind,value){await page.locator('#setting-'+kind+'-model').selectOption('__custom__');await page.locator('#setting-'+kind+'-custom-model').fill(value);}
async function saveSettings() {
  const draft=await page.evaluate(()=>{const read=kind=>{const get=field=>document.querySelector('#setting-'+kind+'-'+field).value.trim(),model=get('model');return{endpoint:get('endpoint'),model:model==='__custom__'?get('custom-model'):model,...(kind==='translation'?{provider:['openai','gemini','custom'].includes(get('provider'))?'openai':get('provider'),prompt:get('prompt')}:{})};};return{theme:document.querySelector('#setting-theme').value,layout:document.querySelector('#setting-layout').value,helperStyle:document.querySelector('#setting-helper-style').value,translation:read('translation'),ai:read('ai'),keys:{translation:!!document.querySelector('#setting-translation-key').value.trim(),ai:!!document.querySelector('#setting-ai-key').value.trim()}};});
  const {keys,...expected}=draft,savedBefore=(await state()).settings;
  for(const kind of ['translation','ai']){
    const changed=keys[kind]||Object.entries(expected[kind]).some(([key,value])=>(savedBefore[kind][key]||'')!==value);
    if(!changed||kind==='translation'&&expected.translation.provider==='none')continue;
    await page.locator('#'+kind+'-test').click();await until(async()=>await page.locator('#'+kind+'-test').isEnabled()&&/^测试成功：/.test(await page.locator('#'+kind+'-test-result').innerText()));
  }
  await page.getByTestId('save-settings').click();
  await until(async()=>{
    if(!await page.getByTestId('save-settings').isEnabled()||!await page.evaluate(()=>!settingsDirty))return false;
    const saved=(await state()).settings;
    return ['theme','layout','helperStyle'].every(key=>saved[key]===expected[key])&&['translation','ai'].every(kind=>Object.entries(expected[kind]).every(([key,value])=>saved[kind][key]===(key==='endpoint'&&value?new URL(value).href:value)));
  });
}
async function sidebar(platform) {await page.locator(`[data-platform-family="${platform}"]`).click();}
async function select(id) {await page.locator(`[data-select-account="${id}"] .account-tab-name`).click();await selected(id);}
async function currentMenuAction(selector) {await page.getByTestId('nav-workspace').click();const id=(await state()).selectedId;await page.locator(`[data-select-account="${id}"] .account-tab-name`).click({button:'right'});if(!await page.locator(selector).isVisible())await page.locator('#menu-local-more').click();await page.locator(selector).click();}
async function clickSmartReply() {await currentMenuAction('#menu-smart-reply');}
async function showSmartResult() {await page.getByTestId('nav-settings').click();await page.locator('#smart-reply-last').click();}
async function boot() {
  const debugPort=await new Promise(resolve=>{const probe=http.createServer();probe.listen(0,'127.0.0.1',()=>{const port=probe.address().port;probe.close(()=>resolve(port));});});
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile,FREE_REBUILD_DEBUG_PORT:String(debugPort)};delete env.ELECTRON_RUN_AS_NODE;delete env.FREE_REBUILD_READONLY_INSPECTION;
  // This suite drives visible native controls. SW_HIDE can keep Electron's
  // window hidden even while CDP reports document.hidden=false and accepts clicks.
  electronApp=await playwright._electron.launch({executablePath:path.join(root,'runtime','electron.exe'),cwd:root,env});appProcess=electronApp.process();
  await electronApp.evaluate(({session},origin)=>{const fetch=globalThis.fetch;globalThis.fetch=(url,options)=>{const target=new URL(String(url));if(target.origin===origin)return fetch(url,options);if(target.href==='https://api.openai.com/v1/models')return Promise.resolve(Response.json({data:[]}));throw Error('Local workflow rejects external API: '+target.origin);};session.fromPartition('flyme-google-translation',{cache:false}).fetch=async url=>{if(new URL(String(url)).origin!=='https://translate.googleapis.com')throw Error('Unexpected Google fixture target');return Response.json([[['Public Google fixture translation']]]);};},endpoint);
  const child=appProcess;processEvents.push({event:'spawn',pid:child.pid,at:new Date().toISOString()});
  child.on('exit',(code,signal)=>processEvents.push({event:'exit',pid:child.pid,code,signal,at:new Date().toISOString()}));
  child.on('close',(code,signal)=>processEvents.push({event:'close',pid:child.pid,code,signal,at:new Date().toISOString()}));
  appProcess.stderr.on('data',data=>{startupLog+=data.toString();});appProcess.stdout.on('data',data=>{startupLog+=data.toString();});
  browser=await until(async()=>{if(appProcess.exitCode!==null)throw new Error('应用提前退出：'+startupLog.slice(-3000));try{return await playwright.chromium.connectOverCDP('http://127.0.0.1:'+debugPort,{timeout:700});}catch{return null;}},25000);
  page=await until(()=>browser.contexts().flatMap(context=>context.pages()).find(candidate=>candidate.url().endsWith('/renderer/index.html')));
  page.setDefaultTimeout(10000);page.on('pageerror',error=>pageErrors.push(error.message));
  await page.getByTestId('platform-demo').waitFor();
  const current=await state();assert.equal(path.resolve(current.runtime.dataDir),path.resolve(profile));
  runtimeVersion={version:current.runtime.version,electron:current.runtime.electron,chrome:current.runtime.chrome,node:current.runtime.node};
}
async function stop() {
  const started=Date.now(),record={pid:appProcess?.pid,startedAt:new Date().toISOString()};shutdowns.push(record);
  if(page&&!page.isClosed()) {
    await page.evaluate(()=>window.free.invoke('saveSettings',{clientCloseType:2}));
    assert.equal((await state()).settings.clientCloseType,2,'退出检查先显式选择原退出系统策略');
    record.beforeClose=await page.evaluate(()=>({currentPage,selectedId:state.selectedId,clientShowType:state.settings.clientShowType,clientCloseType:state.settings.clientCloseType,activeElement:document.activeElement?.id}));
  }
  if(page&&!page.isClosed()) await page.evaluate(()=>window.free.invoke('window',{command:'close'})).catch(()=>{});
  try {if(appProcess)await until(()=>appProcess.exitCode!==null,10000);}
  catch(error) {
    record.elapsedMs=Date.now()-started;record.pageClosed=page?.isClosed();record.exitCode=appProcess?.exitCode;record.signalCode=appProcess?.signalCode;
    try{record.remainingPages=browser.contexts().flatMap(context=>context.pages()).filter(page=>!page.isClosed()).map(page=>page.url());}catch{}
    fs.writeFileSync(path.join(output,'shutdown-timeout.json'),JSON.stringify({record,processEvents},null,2));throw error;
  }
  record.elapsedMs=Date.now()-started;record.exitCode=appProcess?.exitCode;assert.equal(record.exitCode,0,'应用应正常退出，不将信号终止算通过');
  if(browser) await browser.close().catch(()=>{});if(electronApp)await electronApp.close().catch(()=>{});browser=null;electronApp=null;page=null;
}
async function guest(id) {
  return until(async()=>{
    for(const candidate of browser.contexts().flatMap(context=>context.pages()).filter(candidate=>!candidate.isClosed()&&candidate!==page)) {
      try {if(await candidate.evaluate(()=>localStorage.getItem('local-workflow-account'))===id)return candidate;}catch{}
    }
    return null;
  });
}
async function add(platform,name) {
  const before=new Set(browser.contexts().flatMap(context=>context.pages()));
  await page.getByTestId('nav-home').click();await page.getByTestId('platform-'+platform).getByRole('button').click();
  await page.getByTestId('account-name').fill(name);
  if(platform==='custom') {
    await page.getByTestId('account-url').fill(endpoint+'/chat');
    await page.locator('#account-form details').filter({hasText:'自定义网页 · 高级适配设置'}).locator('summary').click();
    await page.getByTestId('account-selector-incoming').fill('#messages .message:not(.mine)');
    await page.getByTestId('account-selector-composer').fill('#message');
    await page.getByTestId('account-selector-send').fill('#composer button');
  } else {await page.getByTestId('account-auto-translation').check();}
  await page.getByTestId('account-save').click();await modalClosed();
  const id=(await state()).selectedId;
  const target=await until(()=>browser.contexts().flatMap(context=>context.pages()).find(candidate=>!before.has(candidate)&&candidate!==page&&!candidate.isClosed()));
  await target.locator('#message').waitFor();target.setDefaultTimeout(10000);
  await target.evaluate(id=>localStorage.setItem('local-workflow-account',id),id);
  return {id,page:target};
}
async function mark(target,id,kind) {
  await target.evaluate(({id,kind})=>{document.body.dataset.freeConversation=id;document.body.dataset.freeConversationType=kind;}, {id,kind});
  await until(()=>page.evaluate(({id,kind})=>currentView.chatStatus?.conversationId===id&&currentView.chatStatus?.conversationType===kind,{id,kind}));
  await wait(180); // Allow the explicit new-context history baseline to settle before adding a new message.
}
async function append(target,text) {await target.evaluate(text=>{const element=document.createElement('div');element.className='message';element.textContent=text;document.querySelector('#messages').append(element);},text);}
async function translated(text) {return until(()=>requests.find(request=>request.kind==='translation'&&request.text===text));}
async function notUploaded(text) {await wait(350);assert.ok(!requests.some(request=>request.kind==='translation'&&request.text===text),'自动限制未阻止上传：'+text);}
async function conversationKind(kind) {
  await page.locator('#conversation-label').click();await page.locator('#conversation-kind-form [name=kind]').selectOption(kind);
  await page.locator('#conversation-kind-form button[type=submit]').click();await modalClosed();
  await until(()=>page.evaluate(kind=>currentView.chatStatus?.conversationType===kind,kind));
}
async function startServer() {
  const fixture='<!doctype html><html><head><title>Local workflow fixture</title></head><body data-free-conversation="custom-private" data-free-conversation-type="private"><header>Loopback fixture</header><main id="messages"><div class="message">Existing local history</div></main><form id="composer"><input id="message"><button>Send locally</button></form><script>window.fixtureSent=[];document.querySelector("#composer").onsubmit=e=>{e.preventDefault();const input=document.querySelector("#message");window.fixtureSent.push(input.value);input.value=""}</script></body></html>';
  server=http.createServer((req,res)=>{
    if(req.method==='GET') {
      if(/\/v1\/models$/.test(req.url)) {
        const respond=()=>{if(res.destroyed)return;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:[{id:'old-query-model'}]}));};
        if(serviceProbe?.path===req.url) {serviceProbe.received=true;serviceProbe.release=respond;}else respond();
      }
      else {res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);}return;
    }
    let raw='';req.on('data',chunk=>raw+=chunk);req.on('end',()=>{
      let body;try{body=JSON.parse(raw);}catch{res.writeHead(400);res.end('{}');return;}
      const instruction=body.messages?.find(message=>message.role==='system')?.content??'',isTranslation=instruction.startsWith('Translate '),isSmartReply=instruction.startsWith('Draft one '),text=body.messages?.at(-1)?.content;
      const entry={kind:isTranslation?'translation':isSmartReply?'smart-reply':'ai',url:req.url,model:body.model,text,stream:body.stream,...(instruction?{instruction}:{}),authorization:req.headers.authorization==='Bearer local-fixture-key'};requests.push(entry);
      if(isSmartReply) {
        if(body.stream!==true) {res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'Smart reply fixture requires streaming'}}));return;}
        const probe=smartProbe,reply=probe?.reply??'Smart contextual reply';
        const respond=()=>{if(res.destroyed)return;res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{index:0,delta:{content:reply},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');};
        res.on('close',()=>{entry.aborted=!res.writableEnded;});
        if(probe?.hold) {probe.received=true;probe.request=entry;probe.release=respond;}else respond();
        return;
      }
      if(serviceProbe?.path===req.url&&(!serviceProbe.text||serviceProbe.text===text)) {
        serviceProbe.received=true;
        serviceProbe.release=()=>{
          if(res.destroyed)return;
          if(isTranslation) {res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:'Old service translation result'}}]}));}
          else {res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{index:0,delta:{content:'Old service AI result'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');}
        };
        return;
      }
      if(isTranslation) {res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:'Mock translation: '+text}}]}));return;}
      if(body.stream!==true) {res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'Fixture requires streaming'}}));return;}
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});res.flushHeaders();
      const delta=content=>res.write('data: '+JSON.stringify({choices:[{index:0,delta:{content},finish_reason:null}]})+'\n\n');
      const first=later(()=>{if(!res.destroyed)delta('First streamed ');},60);
      const finish=later(()=>{if(res.destroyed)return;delta('answer');res.write('data: '+JSON.stringify({choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');res.end();},text==='Cancel this fixture'?10000:800);
      res.on('close',()=>{clearTimeout(first);clearTimeout(finish);timers.delete(first);timers.delete(finish);entry.aborted=!res.writableEnded;});
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));endpoint='http://127.0.0.1:'+server.address().port;
}
async function serviceQueryRaces() {
  phase='service-query-race';await page.getByTestId('nav-settings').click();
  for(const action of ['listModels','testAI','testTranslation']) {
    const kind=action==='testTranslation'?'translation':'ai',oldEndpoint=endpoint+'/old-'+action+'/v1',newEndpoint=endpoint+'/new-'+action+'/v1';
    await page.locator('#setting-'+kind+'-endpoint').fill(oldEndpoint);await setServiceModel(kind,'old-'+action);await page.locator('#setting-'+kind+'-key').fill('local-fixture-key');await saveSettings();
    serviceProbe={path:'/old-'+action+'/v1/'+(action==='listModels'?'models':'chat/completions'),...(action==='testTranslation'?{text:'Hello world'}:{}),received:false,release:null};
    await page.evaluate(action=>{
      window.localWorkflowServiceProbe={settled:false};
      window.free.invoke(action,action==='listModels'?{kind:'ai'}:undefined).then(value=>{window.localWorkflowServiceProbe={settled:true,rejected:false,value};},error=>{window.localWorkflowServiceProbe={settled:true,rejected:true,error:error.message};});
    },action);
    await until(()=>serviceProbe.received);
    assert.equal(await page.evaluate(()=>window.localWorkflowServiceProbe.settled),false,'旧服务请求应仍处于受控等待中');
    await page.locator('#setting-'+kind+'-endpoint').fill(newEndpoint);await setServiceModel(kind,'new-'+action);await page.locator('#setting-'+kind+'-key').fill('local-fixture-key');await saveSettings();
    serviceProbe.release();
    const stale=await until(()=>page.evaluate(()=>window.localWorkflowServiceProbe.settled?window.localWorkflowServiceProbe:null));
    assert.equal(stale.rejected,true,action+'不应返回旧服务结果');assert.match(stale.error,/配置.*变化|服务.*变化|设置.*变化|失效|更改|修改/);
    const current=(await state()).settings[kind];assert.equal(current.endpoint,newEndpoint);assert.equal(current.model,'new-'+action);assert.equal(current.hasApiKey,true);
    serviceRaces.push({action,kind,oldEndpoint,newEndpoint,rejected:stale.rejected,error:stale.error});serviceProbe=null;
  }
  for(const [kind,model] of [['translation','fixture-translation'],['ai','fixture-ai']]) {await page.locator('#setting-'+kind+'-endpoint').fill(endpoint+'/v1');await setServiceModel(kind,model);await page.locator('#setting-'+kind+'-key').fill('local-fixture-key');}
  await saveSettings();checked('service-query-race','listModels/testAI/testTranslation在旧服务等待期间经设置UI更换地址与模型，旧IPC结果均拒绝，新配置不被覆盖');
}
function smartMessages(request) {
  return request.text.split('\n').map(line=>{const match=/^([XY])：(.*)$/.exec(line);assert.ok(match,'智能回复必须保留每条消息的双方身份');return {sender:match[1]==='X'?'self':'other',text:match[2]};});
}
async function smartReplyWorkflows(b,web) {
  phase='smart-reply';await page.getByTestId('translation-scope').selectOption('account');await page.getByTestId('auto-translation-toggle').uncheck();
  await until(async()=>(await state()).accounts.find(account=>account.id===b.id).translation.incoming===false);
  await mark(b.page,'smart-private','private');
  const beforeRequests=requests.length;
  await b.page.evaluate(()=>{
    const list=document.querySelector('#messages');list.replaceChildren();
    for(let index=1;index<=14;index++) {const node=document.createElement('div');node.className='message'+(index%2===0?' mine':'');node.append(document.createTextNode('Context '+String(index).padStart(2,'0')));const metadata=document.createElement('span');metadata.className='time';metadata.textContent=' excluded-timestamp';node.append(metadata);list.append(node);}
  });
  await b.page.locator('#message').fill('Smart prefix: ');const beforeSent=await b.page.locator('#messages .mine').count();
  assert.equal(requests.length,beforeRequests,'构造上下文和输入草稿不能自行请求智能回复');
  await until(()=>page.getByTestId('smart-reply').isEnabled());await clickSmartReply();
  await until(()=>b.page.locator('#message').inputValue().then(value=>value==='Smart prefix: Smart contextual reply'));
  const request=requests.slice(beforeRequests).find(request=>request.kind==='smart-reply'),messages=smartMessages(request);
  assert.equal(messages.length,10);assert.equal(messages[0].text,'Context 05');assert.equal(messages.at(-1).text,'Context 14');
  assert.ok(messages.some(message=>message.sender==='self')&&messages.some(message=>message.sender==='other'));assert.ok(messages.every(message=>!message.text.includes('excluded-timestamp')));assert.ok(request.text.length<=30000);
  assert.equal(request.model,'fixture-ai');assert.equal(request.stream,true);assert.equal(request.authorization,true);assert.equal(await b.page.locator('#messages .mine').count(),beforeSent);
  assert.equal(requests.slice(beforeRequests).filter(request=>request.kind==='smart-reply').length,1);assert.deepEqual(await page.evaluate(()=>window.free.invoke('getAIHistory')),[]);
  await showSmartResult();assert.equal(await page.getByTestId('smart-reply-result-text').inputValue(),'Smart contextual reply');await page.locator('#smart-reply-result-close').click();await page.getByTestId('nav-workspace').click();

  const beforeDenied=requests.length;
  for(const kind of ['unknown','group']) {
    await mark(b.page,'smart-'+kind,kind);assert.equal(await page.getByTestId('smart-reply').isDisabled(),true);
    const rejected=await page.evaluate(async({id,key})=>{try{await window.free.invoke('generateSmartReply',{accountId:id,conversationKey:key});return false;}catch{return true;}},{id:b.id,key:'demo:smart-'+kind});
    assert.equal(rejected,true);assert.equal(requests.length,beforeDenied,'未知类型或关闭群翻译不得发起智能回复API');
  }
  await page.locator('#conversation-label').click();await page.locator('#conversation-kind-form [name=kind]').selectOption('private');await page.locator('#conversation-kind-form button[type=submit]').click();await modalClosed();
  await until(async()=>(await state()).accounts.find(account=>account.id===b.id).chatSettings['smart-group']?.kind==='private');
  assert.equal(await page.evaluate(()=>currentView.chatStatus.conversationType),'group');assert.equal(await page.getByTestId('smart-reply').isDisabled(),true);
  const stalePrivateRejected=await page.evaluate(async id=>{try{await window.free.invoke('generateSmartReply',{accountId:id,conversationKey:'demo:smart-group'});return false;}catch{return true;}},b.id);
  assert.equal(stalePrivateRejected,true);assert.equal(requests.length,beforeDenied,'可靠群类型不能被陈旧manual private覆盖并外发AI');
  smartRaces.push({trigger:'detected-group-stale-private',rejected:true,aiRequests:0});
  await mark(b.page,'smart-before-switch','private');smartProbe={hold:true,reply:'Late object reply'};
  await clickSmartReply();await until(()=>smartProbe.received);
  await mark(b.page,'smart-after-switch','private');await b.page.locator('#message').fill('New recipient draft');
  await until(()=>page.evaluate(()=>!smartReplyBusy));await until(()=>smartProbe.request.aborted===true);smartProbe.release();await wait(150);
  assert.equal(await b.page.locator('#message').inputValue(),'New recipient draft');assert.equal(await b.page.locator('#messages .mine').count(),beforeSent);
  smartRaces.push({trigger:'conversation-change',aborted:smartProbe.request.aborted,draftPreserved:true});smartProbe=null;

  await b.page.locator('#message').fill('Service updated draft');smartProbe={hold:true,reply:'Late service reply'};
  await clickSmartReply();await until(()=>smartProbe.received);await page.getByTestId('nav-settings').click();
  await setServiceModel('ai','changed-smart-model');await saveSettings();await until(()=>page.evaluate(()=>!smartReplyBusy));await until(()=>smartProbe.request.aborted===true);smartProbe.release();
  await page.getByTestId('nav-workspace').click();assert.equal(await b.page.locator('#message').inputValue(),'Service updated draft');assert.equal(await b.page.locator('#messages .mine').count(),beforeSent);
  smartRaces.push({trigger:'service-config-change',aborted:smartProbe.request.aborted,draftPreserved:true});smartProbe=null;
  await page.getByTestId('nav-settings').click();await setServiceModel('ai','fixture-ai');await saveSettings();await page.getByTestId('nav-workspace').click();

  await sidebar('custom');await selected(web.id);await mark(web.page,'custom-smart','private');
  await web.page.evaluate(()=>{const list=document.querySelector('#messages');list.replaceChildren();for(let index=1;index<=12;index++){const node=document.createElement('div');node.className='message';node.textContent='Incoming '+String(index).padStart(2,'0');list.append(node);}const own=document.createElement('div');own.className='message mine';own.textContent='Unmapped own message must stay local';list.append(own);});
  await web.page.locator('#message').fill('Incoming prefix: ');const beforeIncoming=requests.length;
  await until(()=>page.getByTestId('smart-reply').isEnabled());await clickSmartReply();await until(()=>web.page.locator('#message').inputValue().then(value=>value==='Incoming prefix: Smart contextual reply'));
  const incomingMessages=smartMessages(requests.slice(beforeIncoming).find(request=>request.kind==='smart-reply'));
  assert.equal(incomingMessages.length,10);assert.equal(incomingMessages[0].text,'Incoming 03');assert.ok(incomingMessages.every(message=>message.sender==='other'&&!message.text.includes('Unmapped own')));
  assert.deepEqual(await web.page.evaluate(()=>window.fixtureSent),[]);await page.getByTestId('nav-settings').click();assert.match(await page.locator('#smart-reply-note').innerText(),/仅使用可识别来信/);
  await showSmartResult();assert.match(await page.getByTestId('smart-reply-result-scope').innerText(),/仅使用.*来信/);await page.locator('#smart-reply-result-close').click();
  await snapshot('smart-reply-incoming-only.png');await sidebar('demo');await selected(b.id);
  assert.equal(await b.page.locator('#message').inputValue(),'Service updated draft');await page.getByTestId('auto-translation-toggle').check();
  checked('smart-reply','真实宿主按钮只发送最近10条可识别上下文；双向/仅来信范围明确，仅追加草稿不发送，unknown/群关闭不请求，切对象/配置中止旧请求且不串填');
}
async function main() {
  await startServer();await boot();
  phase='removed-import';
  assert.equal(await page.locator('#import-config,[data-testid="import-config"]').count(),0);
  const rejected=await page.evaluate(async()=>{try{await window.free.invoke('importConfig');return {rejected:false};}catch(error){return {rejected:true,message:error.message};}});
  assert.equal(rejected.rejected,true);assert.match(rejected.message,/不支持|无权|未知|允许/);
  assert.deepEqual((await state()).accounts,[]);
  checked('import-removed','真实界面无导入入口，旧importConfig IPC被拒绝，现有状态不变');
  await snapshot('home.png');

  phase='settings-and-credentials';
  await page.getByTestId('nav-settings').click();
  await page.locator('#setting-layout').selectOption('vertical');await page.locator('#setting-message-sound').uncheck();await page.locator('#setting-message-notice').selectOption('off');
  await page.locator('#setting-translation-provider').selectOption('custom');await page.locator('#setting-translation-endpoint').fill(endpoint+'/v1');await setServiceModel('translation','fixture-translation');await page.locator('#setting-translation-key').fill('local-fixture-key');
  await page.locator('#setting-ai-provider').selectOption('custom');await page.locator('#setting-ai-endpoint').fill(endpoint+'/v1');await setServiceModel('ai','fixture-ai');await page.locator('#setting-ai-key').fill('local-fixture-key');await saveSettings();
  let saved=await state();assert.equal(saved.settings.layout,'vertical');assert.equal(saved.settings.translation.hasApiKey,true);assert.equal(saved.settings.ai.hasApiKey,true);
  assert.equal(saved.settings.translation.apiKeyEncrypted,undefined);assert.equal(saved.settings.ai.apiKeyEncrypted,undefined);
  assert.equal(await page.locator('#setting-translation-key').inputValue(),'');assert.equal(await page.locator('#setting-ai-key').inputValue(),'');
  assert.ok(!fs.readFileSync(path.join(profile,'state.json'),'utf8').includes('local-fixture-key'));
  await page.locator('#setting-translation-provider').selectOption('google');await saveSettings();saved=await state();
  assert.equal(saved.settings.translation.provider,'google');assert.equal(saved.settings.translation.endpoint,endpoint+'/v1');assert.equal(saved.settings.translation.model,'fixture-translation');assert.equal(saved.settings.translation.hasApiKey,true);
  await page.locator('#setting-translation-provider').selectOption('custom');await saveSettings();
  checked('settings-credentials','表单保存纵向布局及OpenAI配置；Google切换保留自购配置，密钥加密保存且不回显');

  phase='accounts-and-platform-memory';
  const a=await add('demo','Workflow A'),b=await add('demo','Workflow B'),web=await add('custom','Loopback web');
  await sidebar('demo');await selected(b.id);await select(a.id);await sidebar('custom');await selected(web.id);await sidebar('demo');await selected(a.id);
  assert.equal((await state()).currentByPlatform.demo,a.id);assert.equal((await state()).currentByPlatform.custom,web.id);
  assert.equal(await page.locator('#page-workspace').evaluate(el=>el.classList.contains('layout-vertical')),true);
  checked('platform-memory','通过平台导航恢复各平台上次账号，纵向布局实际渲染');

  phase='group-multi-drag';
  await currentMenuAction('#menu-web-tools');await page.locator('#manage-groups').click();
  await page.locator('#group-add').click();await page.locator('#group-name').fill('流程销售');await page.locator('#group-confirm').click();
  await until(async()=>(await state()).groups.some(group=>group.name==='流程销售'));if(!await page.locator('#groups-list').isVisible())await page.locator('#manage-groups').click();await until(()=>page.locator('#groups-list').innerText().then(text=>text.includes('流程销售')));await page.locator('#groups-done').click();await page.getByTestId('nav-workspace').click();
  const group=(await state()).groups.find(group=>group.name==='流程销售');assert.equal(group.platform,'demo');
  await page.locator(`[data-select-account="${a.id}"] .account-tab-name`).click({modifiers:['Control']});
  await page.locator(`[data-select-account="${b.id}"] .account-tab-name`).click({modifiers:['Control']});
  assert.equal(await page.locator('.account-item.selected-drag').count(),2);
  await page.locator(`[data-select-account="${a.id}"]`).dragTo(page.locator(`[data-group-id="${group.id}"] .account-group-heading`));
  await until(async()=>{const value=await state();return value.accounts.filter(account=>[a.id,b.id].includes(account.id)).every(account=>account.groupId===group.id);});
  assert.equal(await page.locator(`[data-group-id="${group.id}"] [data-select-account]`).count(),2);
  checked('vertical-group-multi-drag','真实Ctrl多选与拖动将两个账号移入当前平台分组');

  phase='suspend-and-reopen';
  await select(a.id);await page.locator(`[data-select-account="${a.id}"] .account-tab-name`).click({button:'right'});await page.locator('#menu-suspend').click();await modalClosed();
  saved=await state();assert.equal(saved.selectedId,a.id);assert.equal(saved.accounts.find(account=>account.id===a.id).isOff,true);
  await page.getByTestId('reopen-account').waitFor();await until(()=>a.page.isClosed());
  await page.getByTestId('reopen-account').click();await until(async()=>(await state()).accounts.find(account=>account.id===a.id).isOff===false);
  a.page=await guest(a.id);assert.equal(await a.page.evaluate(()=>localStorage.getItem('local-workflow-account')),a.id);
  checked('suspend-reopen','关闭会话保留选中账号和元数据、释放guest；显式重开复用隔离会话');

  phase='conversation-gates-and-overrides';
  await mark(a.page,'private-a','private');await append(a.page,'Private incoming fixture');
  const privateRequest=await translated('Private incoming fixture');assert.equal(privateRequest.model,'fixture-translation');assert.equal(privateRequest.authorization,true);
  await mark(a.page,'group-a','group');await append(a.page,'Group data stays local');await notUploaded('Group data stays local');
  await mark(a.page,'unknown-a','unknown');await append(a.page,'Unknown data stays local');await notUploaded('Unknown data stays local');
  await conversationKind('private');
  saved=await state();assert.equal(saved.accounts.find(account=>account.id===a.id).chatSettings['unknown-a'].kind,'private');
  await append(a.page,'User marked private fixture');await translated('User marked private fixture');
  await mark(a.page,'group-a','group');await page.getByTestId('translation-scope').selectOption('conversation');
  await page.getByTestId('quick-to').selectOption('es');await until(async()=>(await state()).accounts.find(account=>account.id===a.id).chatSettings['group-a']?.translation.to==='es');
  await page.getByTestId('quick-provider').selectOption('openai');await until(async()=>(await state()).accounts.find(account=>account.id===a.id).chatSettings['group-a']?.translation.provider==='openai');
  await page.getByTestId('quick-model').fill('object-model');await page.getByTestId('quick-model').press('Tab');
  await until(async()=>(await state()).accounts.find(account=>account.id===a.id).chatSettings['group-a']?.translation.model==='object-model');
  assert.equal((await state()).accounts.find(account=>account.id===a.id).translation.group,false);
  assert.equal(await page.getByTestId('quick-group').isDisabled(),true);assert.equal(await page.getByTestId('quick-group').isChecked(),false);
  await append(a.page,'Account group master off stays local');await notUploaded('Account group master off stays local');
  await page.getByTestId('translation-scope').selectOption('account');await page.getByTestId('quick-group').click();await page.locator('#confirm-accept').click();await modalClosed();
  await until(async()=>(await state()).accounts.find(account=>account.id===a.id).translation.group===true);
  await page.getByTestId('translation-scope').selectOption('conversation');assert.equal(await page.getByTestId('quick-group').isEnabled(),true);assert.equal(await page.getByTestId('quick-group').isChecked(),true);
  await page.getByTestId('quick-group').uncheck();await until(async()=>(await state()).accounts.find(account=>account.id===a.id).chatSettings['group-a']?.translation.group===false);
  await append(a.page,'Conversation group off stays local');await notUploaded('Conversation group off stays local');
  await page.getByTestId('quick-group').click();await page.locator('#confirm-accept').click();await modalClosed();
  await until(async()=>(await state()).accounts.find(account=>account.id===a.id).chatSettings['group-a']?.translation.group===true);
  assert.equal(await page.getByTestId('quick-group').isChecked(),true);
  assert.equal(await page.getByTestId('quick-to').inputValue(),'es');assert.equal(await page.getByTestId('quick-provider').inputValue(),'openai');assert.equal(await page.getByTestId('quick-model').inputValue(),'object-model');
  await wait(180);await append(a.page,'Enabled group fixture');const groupRequest=await translated('Enabled group fixture');assert.equal(groupRequest.model,'object-model');assert.match(groupRequest.instruction,/from auto to es/);
  assert.ok(groupRequest.text==='Enabled group fixture');
  await page.locator('#conversation-reset').click();await until(async()=>!(await state()).accounts.find(account=>account.id===a.id).chatSettings['group-a']);
  assert.equal(await page.getByTestId('quick-group').isChecked(),true,'恢复对象设置后继承已开启的账号群总开关');
  await page.getByTestId('translation-scope').selectOption('account');await page.getByTestId('quick-group').uncheck();await until(async()=>(await state()).accounts.find(account=>account.id===a.id).translation.group===false);
  await page.getByTestId('translation-scope').selectOption('conversation');assert.equal(await page.getByTestId('quick-group').isDisabled(),true);assert.equal(await page.getByTestId('quick-group').isChecked(),false);
  await wait(150);await append(a.page,'Reset group stays local');await notUploaded('Reset group stays local');
  await mark(a.page,'private-a','private');await page.getByTestId('translation-scope').selectOption('account');
  checked('conversation-gates-overrides','真实guest识别private/group/unknown；账号群总开关关闭时对象开关禁用且不上传；账号开启后对象可关闭或确认开启，保留对象模型/语言；恢复继承后关闭账号总开关仍不上传');

  phase='shared-style-and-channel';
  await page.getByTestId('quick-font-size').selectOption('22');
  await page.getByTestId('quick-font-color').focus();
  await page.getByTestId('quick-font-color').evaluate(el=>{el.value='#123456';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});
  await page.getByTestId('quick-font-color').press('Tab');
  await until(async()=>(await state()).sharedStyles.demo?.fontColor==='#123456');
  await select(b.id);assert.equal(await page.getByTestId('quick-font-size').inputValue(),'22');assert.equal(await page.getByTestId('quick-font-color').inputValue(),'#123456');
  await mark(b.page,'private-b','private');await append(b.page,'Shared style fixture');await translated('Shared style fixture');
  const style=await until(()=>b.page.locator('[data-free-translation]').first().evaluate(el=>({size:el.style.fontSize,color:el.style.color})).catch(()=>null));
  assert.equal(style.size,'22px');assert.equal(style.color,'rgb(18, 52, 86)');
  await page.getByTestId('quick-provider').selectOption('google');await until(async()=>(await state()).accounts.find(account=>account.id===b.id).translation.provider==='google');
  await page.getByTestId('quick-provider').selectOption('openai');await until(async()=>(await state()).accounts.find(account=>account.id===b.id).translation.provider==='openai');
  await page.getByTestId('quick-model').fill('account-model');
  await append(b.page,'Model field status fixture');await translated('Model field status fixture');
  await until(()=>page.evaluate(()=>currentView.chatStatus?.observedNewMessages>=2));
  assert.equal(await page.getByTestId('quick-model').inputValue(),'account-model','后台状态刷新不能覆盖正在编辑的模型草稿');
  await page.getByTestId('quick-model').press('Tab');await until(async()=>(await state()).accounts.find(account=>account.id===b.id).translation.model==='account-model');
  assert.equal((await state()).settings.translation.hasApiKey,true);
  await sidebar('custom');assert.equal(await page.getByTestId('quick-font-size').inputValue(),'16');await sidebar('demo');await selected(b.id);
  checked('shared-style-channel','同平台字号颜色经快捷条同步并实际影响译文，其他平台隔离；账号Google/OpenAI通道及模型可保存');

  phase='quick-reply-draft-only';
  await b.page.locator('#message').fill('Existing draft: ');const beforeSent=await b.page.locator('#messages .mine').count(),beforeRequests=requests.length;
  await page.getByTestId('nav-replies').click();await page.getByTestId('add-reply').click();
  assert.equal(await page.locator('[name=group]').getAttribute('maxlength'),'60');assert.equal(await page.getByTestId('reply-text').getAttribute('maxlength'),'20000');
  await page.getByTestId('reply-title').fill('Local phrase');await page.getByTestId('reply-text').fill('Phrase stays draft');await page.getByTestId('reply-save').click();await modalClosed();
  await page.locator('[data-fill-reply]').click();await until(()=>b.page.locator('#message').inputValue().then(value=>value==='Existing draft: Phrase stays draft'));
  assert.equal(await b.page.locator('#messages .mine').count(),beforeSent);assert.equal(requests.length,beforeRequests);assert.equal(await page.locator('#modal').evaluate(el=>el.open),false);
  checked('quick-reply-draft-only','快捷回复经真实按钮追加到已有草稿，不发送、不请求翻译；UI上限与核心一致');

  await smartReplyWorkflows(b,web);

  phase='helper-modes';
  await page.getByTestId('nav-settings').click();await page.locator('#setting-helper-style').selectOption('page');await saveSettings();
  await page.getByTestId('nav-ai').click();assert.equal(await page.locator('#page-ai').isVisible(),true);assert.equal(await page.locator('#page-workspace').isVisible(),false);
  await page.getByTestId('nav-settings').click();await page.locator('#setting-helper-style').selectOption('panel');await saveSettings();
  await page.getByTestId('nav-ai').click();assert.equal(await page.locator('#page-ai').isVisible(),true);assert.equal(await page.locator('#page-workspace').isVisible(),true);
  const chatBounds=await page.getByTestId('guest-area').boundingBox(),aiBounds=await page.locator('#page-ai').boundingBox();
  assert.ok(chatBounds.width>100&&aiBounds.width>100&&chatBounds.x+chatBounds.width<=aiBounds.x,'助手面板不能覆盖原生聊天guest区域');
  checked('helper-modes','助手整页与聊天并排面板可经设置切换，实际guest区域与助手区域不重叠');

  phase='ai-stream-cancel-delete';
  await page.getByTestId('nav-ai').click();await page.getByTestId('ai-input').fill('Stream this fixture');await page.getByTestId('ai-send').click();
  await until(()=>page.getByTestId('ai-stream').textContent().then(text=>text==='First streamed '));assert.equal(await page.getByTestId('ai-send').isDisabled(),true);
  await until(()=>page.locator('#ai-messages .assistant .ai-message-content').innerText().then(text=>text==='First streamed answer'));
  await until(async()=>(await page.evaluate(()=>window.free.invoke('getAIHistory'))).length===2);
  assert.ok(requests.some(request=>request.kind==='ai'&&request.stream===true&&request.authorization));
  await page.getByTestId('ai-input').fill('Cancel this fixture');await page.getByTestId('ai-send').click();await until(()=>page.getByTestId('ai-stream').textContent().then(text=>text==='First streamed '));
  await page.getByTestId('ai-cancel').click();await until(()=>page.getByTestId('ai-send').isEnabled());
  assert.equal(await page.getByTestId('ai-input').inputValue(),'Cancel this fixture');assert.equal((await page.evaluate(()=>window.free.invoke('getAIHistory'))).length,2);
  await until(()=>requests.find(request=>request.text==='Cancel this fixture')?.aborted===true);
  await page.locator('[data-delete-ai]').click();await page.locator('#confirm-accept').click();await modalClosed();
  assert.deepEqual(await page.evaluate(()=>window.free.invoke('getAIHistory')),[]);
  checked('ai-stream-cancel-delete','UI显示真实SSE增量，停止生成中止本机请求并恢复问题、保留历史；删除按钮删除整对问答');

  await serviceQueryRaces();

  phase='restart-persistence';
  await page.getByTestId('nav-workspace').click();await sidebar('custom');await sidebar('demo');await selected(b.id);await snapshot('vertical-workspace.png');
  await stop();await boot();
  saved=await state();assert.equal(saved.settings.layout,'vertical');assert.equal(saved.currentByPlatform.demo,b.id);assert.equal(saved.currentByPlatform.custom,web.id);
  assert.equal(saved.accounts.filter(account=>[a.id,b.id].includes(account.id)).every(account=>account.groupId===group.id),true);
  assert.equal(saved.sharedStyles.demo.fontSize,22);assert.equal(saved.sharedStyles.demo.fontColor,'#123456');
  assert.equal(saved.accounts.find(account=>account.id===a.id).chatSettings['unknown-a'].kind,'private');
  assert.equal(saved.accounts.find(account=>account.id===b.id).translation.model,'account-model');assert.equal(saved.quickReplies.length,1);
  await sidebar('demo');await selected(b.id);assert.equal(await page.getByTestId('quick-font-size').inputValue(),'22');
  assert.deepEqual(pageErrors,[]);await snapshot('restart-workspace.png');
  checked('restart-persistence','实际退出并重启后，平台记忆、分组成员、样式、对象标记、账号模型与快捷回复恢复，无渲染异常');
  await stop();
}
function result() {
  const sourceHashes=currentSourceHashes(),sourceChangedDuringRun=sourceFiles.filter(file=>sourceHashes[file]!==startingSourceHashes[file]);
  if(sourceChangedDuringRun.length) {failed.push({id:'source-stability',error:'测试运行期间业务源码发生变化',files:sourceChangedDuringRun});process.exitCode=1;}
  return {passed:failed.length===0,checkedAt:new Date().toISOString(),runtimeVersion,startingSourceHashes,sourceHashes,sourceChangedDuringRun,checks,failed,profile,output,screenshots,pageErrors,serviceRaces,smartRaces,processEvents,shutdowns,requests:requests.map(({authorization,...entry})=>({...entry,authorized:authorization})),exitCode:appProcess?.exitCode};
}
main().catch(async error=>{
  const failure={id:phase,error:error.message,stack:error.stack};
  if(page&&!page.isClosed()) {
    try {failure.context=await page.evaluate(()=>({currentPage,modalActive,currentView,selectedId:state.selectedId,nativeModalDepth:state.runtime.nativeModalDepth,documentHidden:document.hidden,viewPayload:viewPayload(),toast:document.querySelector('#toast')?.textContent,modalTitle:document.querySelector('#modal-title')?.textContent,modalError:document.querySelector('#modal-error')?.textContent}));await snapshot('failure.png');}catch(captureError){failure.captureError=captureError.message;}
  }
  failed.push(failure);console.error(error.stack);process.exitCode=1;
}).finally(async()=>{
  if(browser)await browser.close().catch(()=>{});
  if(appProcess&&appProcess.exitCode===null)appProcess.kill();
  for(const timer of timers)clearTimeout(timer);
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  const report=result();report.startupLog=startupLog.slice(-5000);const serialized=JSON.stringify(report,null,2);fs.writeFileSync(path.join(output,'results.json'),serialized);fs.writeFileSync(path.join(outputRoot,'results.json'),serialized);console.log(serialized);
});
