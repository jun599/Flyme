'use strict';
// Production main, Store, ChatBridge, preloads and HTTP client. Native calls
// only record public fixture payloads locally; no platform login or delivery.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.resolve(process.env.FREE_CHAT_PARITY_OUTPUT||path.join(root,'output/chat-parity-017'));fs.mkdirSync(base,{recursive:true});const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile');fs.mkdirSync(profile);
const body=fs.readFileSync(path.join(__dirname,'fixtures/chat-parity-017.html')),digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const sourceFiles=fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(file=>fs.statSync(path.join(root,'src',file)).isFile()).map(file=>'src/'+file.replaceAll('\\','/')).sort();const hashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,digest(fs.readFileSync(path.join(root,file)))]));const sourceBefore=hashes();
const checks=[],errors=[],blocked=[],requests=[],processes=[],fixtureResets=[],holds=new Map(),holdTexts=new Set(),failTexts=new Set();let app,page,server,endpoint,passed=false,error='',phase='',failureState,sequence=0;const accounts=new Map();
const A='90011@lid',B='90012@lid',C='90013@lid',PROMPT='Use a short friendly tone for public fixture text.',PERSIST='Public cache persistence probe',LEGACY='Public legacy cached text';
fs.writeFileSync(path.join(profile,'translation-cache.json'),JSON.stringify({'en->zh':{[LEGACY]:'Public manually cached value'}}));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));async function until(fn,ms=18000){let last;for(const start=Date.now();Date.now()-start<ms;){try{const value=await fn();if(value)return value;}catch(e){last=e;}await delay(50);}throw last||Error('Chat parity wait timeout: '+phase);}
const state=()=>page.evaluate(()=>free.invoke('getState')),pass=name=>{checks.push(name);console.log('PASS '+name);};
const response=(res,status,value,record)=>{if(record)record.responseAttemptStatus=status;if(!res.destroyed){res.writeHead(status,{'Content-Type':'application/json'});if(record)record.responseStatus=status;res.end(JSON.stringify(value));}else if(record)record.responseSkippedDestroyed=true;};
const requestFor=text=>requests.filter(value=>value.text===text);
function finish(res,record,fail=false){response(res,fail?503:200,fail?{error:{message:'Public fixture service failure'}}:record.provider==='google'?[[[record.result]]]:{choices:[{message:{content:record.result}}]},record);}
function release(text,fail=false){holdTexts.delete(text);holdTexts.delete('openai:'+text);const values=holds.get(text)||[];holds.delete(text);for(const value of values)finish(value.res,value.record,fail);}
async function launch(){
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION','FREE_CHAT_TEST_PROFILE'])delete env[key];app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,timeout:30000});const processRecord={launcherPid:app.process().pid,mainPid:await app.evaluate(()=>process.pid)};processes.push(processRecord);
  // Native import() must be isolated at Electron's session protocol too;
  // it is not sufficient to rely on Playwright's document routing.
  await app.evaluate(({app,session},{html,module})=>{
    const install=ses=>ses.protocol.handle('https',request=>{
      const url=new URL(request.url),tg=url.origin==='https://web.telegram.org';
      if(tg&&url.pathname==='/a/assets/index-NeLJdjHU.js')return new Response('export{};',{headers:{'content-type':'application/javascript'}});
      if(tg&&url.pathname==='/a/assets/InputText-uDC29-rO.js')return new Response(module,{headers:{'content-type':'application/javascript'}});
      if(url.origin==='https://web.whatsapp.com'||tg&&/^\/(?:k|z|a)(?:\/|$)/.test(url.pathname))return new Response(tg&&/^\/(?:z|a)(?:\/|$)/.test(url.pathname)?html.replace('<title>','<script type="module" src="/a/assets/index-NeLJdjHU.js"></script><link rel="modulepreload" href="/a/assets/InputText-uDC29-rO.js"><title>'):html,{headers:{'content-type':'text/html;charset=utf-8'}});
      return new Response('Non-fixture origin blocked',{status:403});
    });
    install(session.defaultSession);app.on('session-created',install);
  },{html:body.toString(),module:fs.readFileSync(path.join(__dirname,'fixtures/telegram-context-native.mjs'),'utf8')});
  // Only the Google HTTPS transport URL is redirected to a loopback service;
  // the production Google parser/chunking/config path still executes.
  await app.evaluate((_electron,endpoint)=>{const original=globalThis.fetch;globalThis.fetch=(url,options)=>{const target=new URL(String(url));if(target.origin==='https://translate.googleapis.com'&&target.pathname==='/translate_a/single')return original(endpoint.replace(/\/v1$/,'')+'/google'+target.search,options);if(target.hostname!=='127.0.0.1')throw Error('Non-loopback API rejected by public fixture');return original(url,options);};},endpoint);
  await app.context().route('**/*',route=>{const url=new URL(route.request().url());if(url.origin==='https://web.telegram.org'&&url.pathname==='/a/assets/index-NeLJdjHU.js')return route.fulfill({status:200,contentType:'application/javascript',body:'export{};'});if(url.origin==='https://web.telegram.org'&&url.pathname==='/a/assets/InputText-uDC29-rO.js')return route.fulfill({status:200,contentType:'application/javascript',body:fs.readFileSync(path.join(__dirname,'fixtures/telegram-context-native.mjs'))});if(url.origin==='https://web.whatsapp.com'||url.origin==='https://web.telegram.org'&&/^\/(?:k|z|a)(?:\/|$)/.test(url.pathname))return route.fulfill({status:200,contentType:'text/html;charset=utf-8',body:url.origin==='https://web.telegram.org'&&/^\/(?:a|z)(?:\/|$)/.test(url.pathname)?body.toString().replace('<title>','<script type="module" src="/a/assets/index-NeLJdjHU.js"></script><link rel="modulepreload" href="/a/assets/InputText-uDC29-rO.js"><title>'):body});if(['file:','data:','about:'].includes(url.protocol)||url.hostname==='127.0.0.1')return route.continue();blocked.push(url.origin);return route.abort();});
  page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));await page.getByTestId('nav-settings').waitFor();await until(()=>page.evaluate(()=>localeInitialized));assert.equal(path.resolve((await state()).runtime.dataDir),profile);await page.evaluate(()=>{window.fixtureViews={};free.onView(value=>{window.fixtureViews[value.accountId]=value;});});
}
async function shutdown(){if(!app)return;for(const account of (await state()).accounts)if(!account.isOff)await page.evaluate(id=>free.invoke('suspendAccount',{id}),account.id);const child=app.process();await app.evaluate(({app})=>app.quit());await until(()=>child.exitCode!==null);processes.at(-1).exitCode=child.exitCode;assert.equal(child.exitCode,0);app=null;accounts.clear();}
async function add(platform,id){const before=new Set(app.context().pages());if(id)await page.evaluate(id=>free.invoke('resumeAccount',{id}),id);else await page.evaluate(platform=>free.invoke('saveAccount',{platform,name:'Public '+platform,translation:{incoming:true,outgoing:true,from:'en',to:'zh',outgoingTo:'en',prohibitChinese:true,provider:'openai',model:'public-default',group:true}}),platform);id=id||(await state()).selectedId;const guest=await until(()=>app.context().pages().find(value=>value!==page&&!before.has(value)&&!value.isClosed()));guest.on('pageerror',e=>errors.push(e.message));await guest.waitForFunction(()=>!!window.fixture);await page.getByTestId('nav-workspace').click();await until(async()=>await page.evaluate(id=>window.fixtureViews[id]?.conversationId,id)===(platform.startsWith('telegram')?'10001':'90001@lid'));if(platform!=='telegram-z')await until(()=>guest.evaluate(()=>window[Symbol.for('free.rebuild.caption.v1')]?.hooks?.length>0));const account={id,platform,guest};accounts.set(platform,account);return account;}
async function savePrompt(prompt){await page.getByTestId('nav-settings').click();await page.getByTestId('translation-prompt').fill(prompt);await page.getByTestId('save-settings').click();await until(()=>page.evaluate(()=>settingsDirty===false));assert.equal((await state()).settings.translation.prompt,prompt);await page.getByTestId('nav-workspace').click();}
async function sourceSettings(account,peer,provider,model,to){await page.evaluate(input=>free.invoke('saveConversationTranslation',input),{accountId:account.id,conversationId:peer,kind:'private',translation:{incoming:true,from:'en',to,provider,model,group:true}});}
async function insert(account,id,text,remote=A){await account.guest.evaluate(value=>fixture.message(value.text,{id:value.id,remote:value.remote,star:true}),{id,text,remote});return account.guest.locator('[data-public-id="'+id+'"]');}
async function translated(row){await until(async()=>await row.locator('.hg-translate-res').count()===1);return row.locator('.hg-translate-res').innerText();}
async function clearStars(account){await account.guest.evaluate(()=>fixture.clearStars());await delay(150);}
async function openCaption(account){if(account.platform.startsWith('whatsapp'))await account.guest.locator('#caption-open').click();}
async function captionBlocked(account,before,pattern){
  const {guest,platform}=account;
  if(platform.startsWith('whatsapp')){
    const notice=guest.locator('[data-flyme-caption-status]');await until(async()=>{const text=await notice.innerText();return text.includes('未发送')&&pattern.test(text);});
    const after=await guest.evaluate(()=>fixture.stats());assert.equal(after.captionResults.length,before.captionResults.length,'pre-send failure never reaches the native media callback');assert.equal(after.previewOpen,true,'pre-send failure keeps the attachment preview open');
  }else{
    await until(async()=>(await guest.evaluate(()=>fixture.stats())).captionResults.length===before.captionResults.length+1);
    const result=(await guest.evaluate(()=>fixture.stats())).captionResults.at(-1);assert.equal(result.ok,false);assert.match(result.error,pattern);
  }
  assert.equal((await guest.evaluate(()=>fixture.stats())).captions,before.captions);
}
async function captions(account){const {guest,platform}=account;phase='caption-'+platform;const publicText='公开附言_'+platform;await openCaption(account);await guest.locator('#caption-input').fill(publicText);let before=await guest.evaluate(()=>fixture.stats());await guest.locator('#caption-send').click();await until(async()=>(await guest.evaluate(()=>fixture.stats())).captions===before.captions+1);const call=await guest.evaluate(()=>fixture.captionCalls.at(-1));assert.equal(call.caption,requestFor(publicText).at(-1).result);assert.equal(call.receiverBound,true);assert.equal(await guest.locator('#caption-input').inputValue(),publicText);if(platform.startsWith('whatsapp'))assert.equal((await guest.evaluate(()=>fixture.stats())).previewOpen,false);
  const fail='公开附言_FAIL_'+platform;failTexts.add(fail);await openCaption(account);await guest.locator('#caption-input').fill(fail);before=await guest.evaluate(()=>fixture.stats());await guest.locator('#caption-send').click();await captionBlocked(account,before,/失败|未完成|HTTP|503|服务|翻译/);assert.equal(await guest.locator('#caption-input').inputValue(),fail);failTexts.delete(fail);
  for(const change of ['edit','cancel',...(platform.startsWith('whatsapp')?['socket']:[])]){const text='公开附言_HOLD_'+platform+'_'+change;holdTexts.add(text);await openCaption(account);await guest.locator('#caption-input').fill(text);before=await guest.evaluate(()=>fixture.stats());await guest.locator('#caption-send').click();await until(()=>requestFor(text).length===1);if(change==='edit')await guest.locator('#caption-input').fill('公开附言_已编辑');else if(change==='cancel')await guest.locator('#caption-cancel').click();else await guest.evaluate(()=>fixture.bumpSocket());release(text);if(platform.startsWith('whatsapp')){await until(()=>guest.evaluate(()=>window[Symbol.for('free.rebuild.caption.v1')].pending.size===0));const after=await guest.evaluate(()=>fixture.stats());assert.equal(after.captionResults.length,before.captionResults.length,'cancelled preflight never invokes native send');assert.equal(after.previewOpen,change!=='cancel');}else{await until(async()=>(await guest.evaluate(()=>fixture.stats())).captionResults.length===before.captionResults.length+1);assert.equal((await guest.evaluate(()=>fixture.stats())).captionResults.at(-1).ok,false);}assert.equal((await guest.evaluate(()=>fixture.stats())).captions,before.captions);}
  if(platform.startsWith('whatsapp'))await guest.locator('#caption-cancel').click();
  pass(platform+'-native-caption-replacement-failure-edit-cancel-and-socket-generation');
}
async function independentCaptionGuard(account){
  const {id,guest,platform}=account;phase='independent-caption-guard-'+platform;
  const original=(await state()).accounts.find(value=>value.id===id).translation;
  const revision=await guest.evaluate(()=>window[Symbol.for('free.rebuild.caption.v1')].configRevision);
  await page.evaluate(input=>free.invoke('saveAccount',input),{id,translation:{incoming:false,outgoing:false,prohibitChinese:true,to:'en',outgoingTo:'ja'}});
  await until(()=>guest.evaluate(revision=>{const state=window[Symbol.for('free.rebuild.caption.v1')];return state?.enabled&&state.configRevision>revision&&state.hooks.length>0;},revision));
  for(const text of ['公开附言_禁止原文_'+platform,'日本語漢字','한국어漢字']){
    const before=await guest.evaluate(()=>fixture.stats()),api=requests.length;
    await openCaption(account);await guest.locator('#caption-input').fill(text);await guest.locator('#caption-send').click();
    await captionBlocked(account,before,/含汉字.*阻止发送/);
    const after=await guest.evaluate(()=>fixture.stats());assert.equal(after.captions,before.captions,'off-translation Han captions must never reach native attachment submission');assert.equal(await guest.locator('#caption-input').inputValue(),text);assert.equal(requests.length,api,'the independent caption guard must not call a translation service');
  }
  for(const text of ['Public non-Han caption','にほんご','한국어','']){
    const before=await guest.evaluate(()=>fixture.stats()),api=requests.length;
    await openCaption(account);await guest.locator('#caption-input').fill(text);await guest.locator('#caption-send').click();
    await until(async()=>(await guest.evaluate(()=>fixture.stats())).captions===before.captions+1);
    assert.equal((await guest.evaluate(()=>fixture.captionCalls.at(-1))).caption,text);assert.equal(requests.length,api,'non-Han and empty captions pass natively without translation');
  }
  await page.evaluate(input=>free.invoke('saveAccount',input),{id,translation:{incoming:false,outgoing:false,prohibitChinese:false}});
  await until(()=>guest.evaluate(()=>window[Symbol.for('free.rebuild.caption.v1')]?.hooks.length===0));
  const before=await guest.evaluate(()=>fixture.stats()),api=requests.length,text='公开附言_关闭禁汉字_'+platform;
  await openCaption(account);await guest.locator('#caption-input').fill(text);await guest.locator('#caption-send').click();await until(async()=>(await guest.evaluate(()=>fixture.stats())).captions===before.captions+1);
  assert.equal((await guest.evaluate(()=>fixture.captionCalls.at(-1))).caption,text);assert.equal(requests.length,api);
  await page.evaluate(input=>free.invoke('saveAccount',input),{id,translation:original});
  await until(()=>guest.evaluate(()=>{const state=window[Symbol.for('free.rebuild.caption.v1')];return state?.enabled&&state.hooks.length>0;}));
  if(platform.startsWith('whatsapp'))await guest.evaluate(()=>fixture.closeCaption());else await guest.locator('#caption-input').fill('');
  pass(platform+'-caption-Han-guard-independent-of-translation-and-language-non-Han-empty-or-guard-disabled-native-zero-API');
}
async function nativeKeyboardGuard(account){
  const {id,guest,platform}=account;phase='native-keyboard-guard-'+platform;
  const original=(await state()).accounts.find(value=>value.id===id).translation,editor=guest.getByRole('textbox',{name:'Public native composer'});
  await page.evaluate(input=>free.invoke('saveAccount',input),{id,translation:{outgoing:false,incoming:false,prohibitChinese:true}});
  await until(async()=>await page.evaluate(()=>effectiveTranslation().prohibitChinese===true&&effectiveTranslation().outgoing===false));
  for(const enterIsSend of [true,false])for(const key of ['Enter','Control+Enter','Alt+Enter','Shift+Enter','Meta+Enter']){
    await guest.evaluate(value=>Object.assign(fixture.nativeEnter,{composing:false,enterIsSend:value}),enterIsSend);
    const before=(await guest.evaluate(()=>fixture.stats())).textSent.length,api=requests.length;
    await editor.fill('公开中文 keyboard '+key);await editor.press(key);await delay(60);
    assert.equal((await guest.evaluate(()=>fixture.stats())).textSent.length,before,'protected Han must not reach native for '+key+' preference='+enterIsSend);
    assert.equal(requests.length,api,'off-translation guard must not request a translation');assert.match(await editor.innerText(),/公开中文/);
  }
  await guest.evaluate(()=>Object.assign(fixture.nativeEnter,{composing:false,enterIsSend:true}));
  const before=(await guest.evaluate(()=>fixture.stats())).textSent.length;
  await editor.fill('Public native English');await editor.press('Enter');await until(async()=>(await guest.evaluate(()=>fixture.stats())).textSent.length===before+1);
  await page.evaluate(input=>free.invoke('saveAccount',input),{id,translation:original});await editor.fill('');
  pass(platform+'-trusted-native-Enter-five-modifiers-two-preferences-Han-blocked-zero-API-non-Han-native');
}
async function skipTGK(account){phase='tgk-skip';const {guest}=account,editor=guest.getByRole('textbox',{name:'Public native composer'});for(const text of ['123456789','public@example.test','https://example.test/public'])for(const trigger of ['enter','click']){const before=await guest.evaluate(()=>fixture.stats()),api=requests.length;await editor.fill(text);if(trigger==='enter')await editor.press('Enter');else await guest.locator('.chat-input .btn-send.send').click();await until(async()=>(await guest.evaluate(()=>fixture.stats())).textSent.length===before.textSent.length+1);assert.equal((await guest.evaluate(()=>fixture.stats())).textSent.at(-1),text);assert.equal(await editor.innerText(),'');assert.equal(requests.length,api);}
  for(const trigger of ['enter','click']){const text='https://example.test/中文?'+trigger,before=await guest.evaluate(()=>fixture.stats()),api=requests.length;await editor.fill(text);if(trigger==='enter')await editor.press('Enter');else await guest.locator('.chat-input .btn-send.send').click();await until(()=>requestFor(text).length===1);const translatedText=requestFor(text)[0].result;await until(async()=>await editor.innerText()===translatedText);assert.equal((await guest.evaluate(()=>fixture.stats())).textSent.length,before.textSent.length,'first native intent only stages Han URL translation');assert.equal(requests.length,api+1);await editor.press('Enter');await until(async()=>(await guest.evaluate(()=>fixture.stats())).textSent.length===before.textSent.length+1);assert.equal((await guest.evaluate(()=>fixture.stats())).textSent.at(-1),translatedText);assert.equal(requests.length,api+1);}
  await editor.fill('');pass('TGK-digit-email-URL-skip-is-native-once-no-API-Han-URL-requires-translated-stage-and-second-intent');
}
async function retry(account,firstId){phase='retry-'+account.platform;const text='Public retry cache '+account.platform;await account.guest.evaluate(value=>fixture.message(value.text,{id:String(value.id)}),{text,id:firstId});const row=account.guest.locator('[data-public-id="'+firstId+'"]');const first=await translated(row),n=requestFor(text).length;assert.equal(n,1);await row.getByRole('button',{name:'重新翻译',exact:true}).click();await until(async()=>await row.locator('.hg-translate-res').count()===1&&await row.locator('.hg-translate-res').innerText()!==first);const fresh=await translated(row);assert.equal(requestFor(text).length,n+1);await account.guest.evaluate(value=>fixture.message(value.text,{id:String(value.id)}),{text,id:firstId+1});assert.equal(await translated(account.guest.locator('[data-public-id="'+(firstId+1)+'"]')),fresh);assert.equal(requestFor(text).length,n+1);pass(account.platform+'-manual-retry-updates-persistent-cache-consumed-by-next-automatic-message');}
const persistentCaches=()=>Object.fromEntries(fs.readdirSync(profile).filter(name=>/^translation-cache.*\.json$/.test(name)).sort().map(name=>[name,fs.readFileSync(path.join(profile,name),'utf8')]));
let visibilityOtherId;
async function visibility(account){
  const {id,guest,platform}=account,wa=platform.startsWith('whatsapp'),initialPeer=wa?'90001@lid':'10001',alternatePeer=wa?'90002@lid':'10002';
  phase='visibility-'+platform;
  const saved=(await state()).accounts.find(value=>value.id===id),originalTranslation=saved.translation,originalPeer=saved.chatSettings[initialPeer],settings=(await state()).settings,sentBefore=(await guest.evaluate(()=>fixture.stats())).textSent.length;
  let rowNumber=9000+['whatsapp','whatsapp-pure','telegram-k','telegram-z'].indexOf(platform)*100;
  const row=rowId=>guest.locator('[data-public-id="'+rowId+'"]');
  const put=async(text,{old=false,peer=initialPeer,own=false,rowId=String(++rowNumber)}={})=>{
    await guest.evaluate(input=>{
      fixture.message(input.text,{id:input.rowId,remote:input.peer,old:input.old});
      const row=document.querySelector('[data-public-id="'+input.rowId+'"]');
      if(!tg&&input.own){const model=row.__reactProps$public.msg,key=model.id;key.fromMe=true;key._serialized='true_'+input.peer+'_'+input.rowId;row.querySelector('[data-testid="tail-in"]').dataset.testid='tail-out';}
      if(tg){
        const mid=row.dataset.mid||row.dataset.messageId,source=apiManagerProxy.mirrors.messages[peer+'_history'][mid],native=telegramContextFixture.global.messages.byChatId[peer].byId[mid];
        if(input.own){source.pFlags.out=true;native.isOutgoing=true;row.classList.add('is-out','own');}
        if(input.peer!==peer){row.dataset.peerId=input.peer;apiManagerProxy.mirrors.messages[input.peer+'_history']??={};apiManagerProxy.mirrors.messages[input.peer+'_history'][mid]={...source,peerId:Number(input.peer)};telegramContextFixture.global.messages.byChatId[input.peer]??={byId:{}};telegramContextFixture.global.messages.byChatId[input.peer].byId[mid]={...native,chatId:input.peer};telegramContextFixture.global.chats.lastMessageIds.all[input.peer]=Number(mid);}
      }
    },{text,old,peer,own,rowId});
    return rowId;
  };
  const peer=async target=>{
    await guest.evaluate(target=>{
      fixture.clear();
      if(!tg){chat.id=wid(target);chat.__x_id=chat.id;bindChat();document.querySelector('#main>header').dataset.publicPeer=target;}
      else{appImManager.chat.peerId=target;apiManagerProxy.mirrors.peers[target]={_:'user',id:Number(target),pFlags:{}};apiManagerProxy.mirrors.messages[target+'_history']??={};telegramContextFixture.list.chatId=target;telegramContextFixture.global.chats.byId[target]={id:target,type:'chatTypePrivate'};telegramContextFixture.global.messages.byChatId[target]??={byId:{}};const surface=document.querySelector('.tg-surface');surface.dataset.peerId=target;surface.dataset.chatId=target;const input=document.querySelector('.chat-input');if(input)input.dataset.peerId=target;}
    },target);
    await until(async()=>await page.evaluate(id=>window.fixtureViews[id]?.conversationId,id)===target);
  };
  await guest.evaluate(()=>{fixture.clear();fixture.clearStars();});
  await page.evaluate(input=>free.invoke('saveAccount',input),{id,translation:{incoming:true,outgoing:true,from:'en',to:'zh',outgoingTo:'en',provider:'google',group:true}});
  await page.evaluate(input=>free.invoke('saveConversationTranslation',input),{accountId:id,conversationId:initialPeer,kind:'private',translation:{incoming:true,outgoing:true,from:'en',to:'zh',provider:'google',group:true}});
  // A stale stored self-auto preference must never bypass the account master.
  await page.evaluate(()=>free.invoke('saveSettings',{historyTranslation:true,pauseTransFromSelf:false}));
  const seedText='Public visibility cached '+platform,seedId=await put(seedText),seedResult=await translated(row(seedId));
  assert.equal(requestFor(seedText).length,1);assert.equal(requestFor(seedText)[0].provider,'google');
  const staleRefresh=await row(seedId).getByRole('button',{name:'重新翻译',exact:true}).elementHandle();assert.ok(staleRefresh);
  await until(()=>Object.values(persistentCaches()).some(value=>value.includes(seedText)));
  const beforeOffCache=persistentCaches(),lateText='Public visibility held response '+platform;
  holdTexts.add(lateText);const lateId=await put(lateText);await until(()=>requestFor(lateText).length===1);
  await page.evaluate(input=>free.invoke('saveAccount',input),{id,translation:{incoming:false,outgoing:false}});
  await until(async()=>await guest.locator('[data-free-translation]').count()===0);release(lateText);
  const beforeStaleClick=requests.length;assert.equal(await staleRefresh.evaluate(node=>node.isConnected),false);
  await assert.rejects(staleRefresh.click({timeout:700}),/not attached|detached/i,'the browser must reject a trusted click on the removed old refresh control');
  // This second probe is deliberately untrusted: it checks only that an old
  // retained listener cannot turn a synthetic detached-node click into work.
  await staleRefresh.evaluate(node=>node.click());await staleRefresh.dispose();await delay(120);
  assert.equal(requests.length,beforeStaleClick);assert.equal(await guest.locator('[data-free-translation]').count(),0);
  const offRequests=requests.length,cachedId=await put(seedText),freshText='Public visibility uncached off '+platform,freshId=await put(freshText),offOldId=await put('Public visibility uncached off history '+platform,{old:true}),offOwnId=await put('Public visibility own off '+platform,{own:true});
  await row(cachedId).waitFor();await row(freshId).waitFor();await delay(250);
  assert.equal(await guest.locator('[data-free-translation]').count(),0,'off is original text only: no translated text, divider, refresh, smart reply or manual-translation bubble UI');assert.equal(requests.length,offRequests,'master off with peer on and automatic history must make no Google or OpenAI fetch');
  assert.deepEqual(persistentCaches(),beforeOffCache,'closing automatic translation must retain the persistent cache, including a late in-flight response being rejected');
  await guest.evaluate(rowId=>fixture.remove(rowId),freshId);await put(freshText,{rowId:freshId});await row(freshId).waitFor();await delay(180);
  assert.equal(await guest.locator('[data-free-translation]').count(),0,'a remounted off-state row must remain original text only');assert.equal(requests.length,offRequests);
  if(!visibilityOtherId){await page.evaluate(()=>free.invoke('saveAccount',{platform:'demo',name:'Public visibility account switch only',translation:{incoming:false,outgoing:false,prohibitChinese:false}}));visibilityOtherId=(await state()).selectedId;}else await page.evaluate(id=>free.invoke('selectAccount',{id}),visibilityOtherId);
  await page.evaluate(id=>free.invoke('selectAccount',{id}),id);await until(async()=>(await state()).selectedId===id);await delay(180);assert.equal(await guest.locator('[data-free-translation]').count(),0);assert.equal(requests.length,offRequests);
  await page.evaluate(input=>free.invoke('saveConversationTranslation',input),{accountId:id,conversationId:alternatePeer,kind:'private',translation:{incoming:true,outgoing:true,from:'en',to:'zh',provider:'google',group:true}});
  await peer(alternatePeer);const alternateId=await put(seedText,{peer:alternatePeer});await row(alternateId).waitFor();await delay(180);assert.equal(await guest.locator('[data-free-translation]').count(),0);assert.equal(requests.length,offRequests);await peer(initialPeer);
  assert.equal((await guest.evaluate(()=>fixture.stats())).textSent.length,sentBefore,'pre-reload visibility checks never send a native chat message');
  await guest.reload();await guest.waitForFunction(()=>!!window.fixture);
  await guest.evaluate(()=>fixture.clear());
  const refreshedSeed=await put(seedText),refreshedCached=await put(seedText),refreshedFresh=await put('Public visibility fresh after off reload '+platform);
  await row(refreshedSeed).waitFor();await row(refreshedFresh).waitFor();await delay(180);
  assert.equal(await guest.locator('[data-free-translation]').count(),0);assert.equal(requests.length,offRequests);assert.deepEqual(persistentCaches(),beforeOffCache,'account switch, peer change, remount and off-state reload must not delete persistent cache');
  await guest.evaluate(rowId=>fixture.remove(rowId),refreshedFresh);
  const beforeOn=requests.length;
  await page.evaluate(input=>free.invoke('saveAccount',input),{id,translation:{incoming:true,outgoing:true}});
  const restoredSeed=await translated(row(refreshedSeed)),restoredCached=await translated(row(refreshedCached));
  if(wa){assert.equal(restoredSeed,seedResult);assert.equal(restoredCached,seedResult);assert.equal(requests.length,beforeOn,'reopening WA automatic translation restores persisted cached rows without another API request');}
  else{assert.ok(restoredSeed&&restoredCached,'TG native rows resume automatic translation; persistent automatic-cache parity is not assumed');}
  await guest.evaluate(()=>fixture.clear());await page.evaluate(()=>free.invoke('saveSettings',{historyTranslation:false}));
  const historyText='Public visibility uncached old manual '+platform,historyId=await put(historyText,{old:true}),beforeHistory=requests.length;
  await row(historyId).getByRole('button',{name:'手动翻译',exact:true}).waitFor();await delay(180);assert.equal(await row(historyId).locator('.hg-translate-res').count(),0);assert.equal(requests.length,beforeHistory);assert.equal(requestFor(historyText).length,0);
  await page.evaluate(()=>free.invoke('saveSettings',{historyTranslation:true}));await translated(row(historyId));assert.equal(requestFor(historyText).length,1);assert.equal(requestFor(historyText)[0].provider,'google');
  const finalCache=persistentCaches();await page.evaluate(input=>free.invoke('saveAccount',input),{id,translation:{incoming:false,outgoing:false}});await until(async()=>await guest.locator('[data-free-translation]').count()===0);assert.deepEqual(persistentCaches(),finalCache);
  await guest.evaluate(()=>fixture.clear());await page.evaluate(input=>free.invoke('saveAccount',input),{id,translation:originalTranslation});
  if(originalPeer)await page.evaluate(input=>free.invoke('saveConversationTranslation',input),{accountId:id,conversationId:initialPeer,...originalPeer});else await page.evaluate(input=>free.invoke('clearConversationTranslation',input),{accountId:id,conversationId:initialPeer});
  await page.evaluate(input=>free.invoke('clearConversationTranslation',input),{accountId:id,conversationId:alternatePeer});
  await page.evaluate(input=>free.invoke('saveSettings',input),{historyTranslation:settings.historyTranslation,pauseTransFromSelf:settings.pauseTransFromSelf});
  assert.equal(requestFor(freshText).length,0);assert.equal(requestFor('Public visibility own off '+platform).length,0);assert.equal(requestFor('Public visibility uncached off history '+platform).length,0);assert.equal(requestFor('Public visibility fresh after off reload '+platform).length,0);
  assert.equal((await guest.evaluate(()=>fixture.stats())).textSent.length,0,'post-reload visibility checks never send a native chat message');
  pass(platform+'-account-master-original-text-only-no-translation-UI-cache-or-late-results-stale-refresh-rejected-peer-history-on-off-zero-fetch-remount-account-peer-reload-history-priority-cache-retained'+(wa?'-WA-reopen-zero-API':'-TG-reopen-native-path-no-persistent-cache-equivalence-claim'));
}
async function sourceOffVisibility(account){
  const {id,guest,platform}=account,current='90001@lid',nativeSource='15550009011@c.us',saved=(await state()).accounts.find(value=>value.id===id),originalSources=Object.fromEntries([A,nativeSource].map(source=>[source,saved.chatSettings[source]])),originalHistory=(await state()).settings.historyTranslation;
  const setSource=(source,enabled)=>page.evaluate(input=>free.invoke('saveConversationTranslation',input),{accountId:id,conversationId:source,kind:'private',translation:{incoming:enabled,outgoing:enabled,from:'en',to:'zh',provider:'openai',model:'public-source-off',group:true}});
  const put=async(rowId,text,remote,star)=>{await guest.evaluate(value=>fixture.message(value.text,{id:value.rowId,remote:value.remote,star:value.star}),{rowId,text,remote,star});return guest.locator('[data-public-id="'+rowId+'"]');};
  await page.evaluate(()=>free.invoke('saveSettings',{historyTranslation:true}));
  for(const star of [false,true]){
    const mode=star?'starred':'native',source=star?A:nativeSource;phase='source-off-'+platform+'-'+mode;
    await guest.evaluate(({star,nativeSource})=>{fixture.clear();fixture.clearStars();editor.closest('footer').hidden=star;if(star)delete chat.__x_contact;else chat.__x_contact={phoneNumber:wid(nativeSource)};bindChat();document.querySelector('#main').classList.toggle('public-source-alias',!star);},{star,nativeSource});await setSource(source,true);
    const controlText='Public current peer stays enabled '+platform+' '+mode,seedText='Public source peer cached '+platform+' '+mode;
    // A regular native row must belong to the current header's proven aliases.
    // Keep this independent current-LID control in the starred source path;
    // the tested native row uses the bound PN alias and its own stored policy.
    const control=await put('SOURCE-CONTROL-'+platform+'-'+mode,controlText,current,true),controlResult=await translated(control);
    const seed=await put('SOURCE-SEED-'+platform+'-'+mode,seedText,source,star),seedResult=await translated(seed);assert.equal(requestFor(seedText).length,1);assert.equal(requestFor(seedText)[0].model,'public-source-off');
    const oldRefresh=await seed.getByRole('button',{name:'重新翻译',exact:true}).elementHandle(),oldMore=await seed.locator('.lw-more-type').elementHandle();assert.ok(oldRefresh&&oldMore);
    await seed.locator('.lw-more-type').click();const menu=guest.getByRole('menu');await menu.waitFor();const oldMenuItem=await menu.getByRole('menuitem',{name:'使用谷歌重新翻译',exact:true}).elementHandle();assert.ok(oldMenuItem);
    await until(()=>Object.values(persistentCaches()).some(value=>value.includes(seedText)));const beforeOffCache=persistentCaches();
    const lateText='Public source peer held '+platform+' '+mode;holdTexts.add(lateText);const late=await put('SOURCE-LATE-'+platform+'-'+mode,lateText,source,star);await until(()=>requestFor(lateText).length===1);
    await setSource(source,false);await until(async()=>await seed.locator('[data-free-translation]').count()===0);release(lateText);
    await until(async()=>await menu.count()===0);const offRequests=requests.length;
    assert.equal(await translated(control),controlResult,'the currently selected peer remains enabled while the source peer is off');assert.equal(await page.evaluate(()=>effectiveTranslation().incoming),true);
    assert.equal(await oldRefresh.evaluate(node=>node.isConnected),false);assert.equal(await oldMenuItem.evaluate(node=>node.isConnected),false);
    await assert.rejects(oldMenuItem.click({timeout:700}),/not attached|detached/i);
    // These retained-node probes are intentionally untrusted; they do not count
    // as successful platform clicks, only as checks that old listeners stay inert.
    await oldMore.evaluate(node=>node.click());await oldRefresh.evaluate(node=>node.click());await oldMenuItem.evaluate(node=>node.click());
    await Promise.all([oldRefresh.dispose(),oldMore.dispose(),oldMenuItem.dispose()]);
    const cached=await put('SOURCE-CACHED-'+platform+'-'+mode,seedText,source,star),freshText='Public source peer uncached '+platform+' '+mode,fresh=await put('SOURCE-FRESH-'+platform+'-'+mode,freshText,source,star);
    await delay(250);for(const row of [seed,cached,fresh,late])assert.equal(await row.locator('[data-free-translation]').count(),0,'an off native/starred source has no divider, result, manual, refresh or smart reply UI even while the view config is on');
    assert.equal(await menu.count(),0);assert.equal(requests.length,offRequests);assert.equal(requestFor(freshText).length,0);assert.deepEqual(persistentCaches(),beforeOffCache);
    await guest.evaluate(ids=>{for(const id of ids)fixture.remove(id);},['SOURCE-FRESH-'+platform+'-'+mode,'SOURCE-LATE-'+platform+'-'+mode]);
    await setSource(source,true);assert.equal(await translated(seed),seedResult);assert.equal(await translated(cached),seedResult);assert.equal(await translated(control),controlResult);assert.equal(requests.length,offRequests,'reenabling a WA source restores its cache without another API request');
  }
  await guest.evaluate(()=>{fixture.clear();fixture.clearStars();editor.closest('footer').hidden=false;delete chat.__x_contact;bindChat();document.querySelector('#main').classList.remove('public-source-alias');});
  for(const [source,original]of Object.entries(originalSources))if(original)await page.evaluate(input=>free.invoke('saveConversationTranslation',input),{accountId:id,conversationId:source,...original});else await page.evaluate(input=>free.invoke('clearConversationTranslation',input),{accountId:id,conversationId:source});
  await page.evaluate(historyTranslation=>free.invoke('saveSettings',{historyTranslation}),originalHistory);
  // This scenario directly replaces native aliases and ready model collections.
  // Start later independent scenarios through a normal page/ready handshake;
  // do not carry the deliberately removed same-page sequence anchor into them.
  const previousView=await page.evaluate(id=>window.fixtureViews[id],id),beforeReset=await guest.evaluate(()=>({currentModels:chat.msgs._models.length,moduleModels:Msg._models.length,hasAlias:!!chat.__x_contact}));
  await guest.reload();await guest.waitForFunction(()=>!!window.fixture);
  await until(async()=>{const view=await page.evaluate(id=>window.fixtureViews[id],id);return view?.navigationRevision>previousView.navigationRevision&&view.conversationId===current&&view.chatStatus?.canCompose===true&&!view.chatStatus.reason;});
  await until(()=>guest.evaluate(()=>window[Symbol.for('free.rebuild.caption.v1')]?.hooks?.length>0));
  const afterReset=await guest.evaluate(()=>({currentModels:chat.msgs._models.length,moduleModels:Msg._models.length,hasAlias:!!chat.__x_contact}));assert.deepEqual(afterReset,{currentModels:1,moduleModels:1,hasAlias:false});
  fixtureResets.push({platform,beforeReset,afterReset,previousNavigation:previousView.navigationRevision,previousReason:previousView.chatStatus?.reason||'',nextNavigation:await page.evaluate(id=>window.fixtureViews[id].navigationRevision,id),allSourceOffAndReopenAssertionsBeforeReload:true});
  pass(platform+'-native-and-starred-source-peer-off-with-current-view-on-is-original-only-stale-more-refresh-inert-cached-uncached-late-zero-fetch-reenable-restores-cache');
}
(async()=>{
  server=http.createServer((req,res)=>{const parts=[];let total=0;req.on('data',part=>{total+=part.length;if(total>1000000)return req.destroy();parts.push(part);});req.on('end',()=>{try{const url=new URL(req.url,'http://127.0.0.1'),google=url.pathname==='/google';if(!google&&url.pathname!=='/v1/chat/completions')return response(res,404,{error:'Unexpected fixture endpoint'});const value=google?null:JSON.parse(Buffer.concat(parts).toString('utf8')),text=google?url.searchParams.get('q'):value.messages.at(-1).content,record={sequence:++sequence,provider:google?'google':'openai',text,model:value?.model??'',prompt:value?.messages.length===3?value.messages[1].content:'',from:google?url.searchParams.get('sl'):'',to:google?url.searchParams.get('tl'):'',result:'Public result '+sequence};if(text.startsWith('公开附言_'))record.result='Public translated caption '+sequence;requests.push(record);if(holdTexts.has(text)||holdTexts.has(record.provider+':'+text)){record.heldBy=holdTexts.has(text)?text:record.provider+':'+text;const list=holds.get(text)||[];list.push({res,record});holds.set(text,list);return;}finish(res,record,failTexts.has(text));}catch(e){errors.push(e.stack);response(res,500,{error:'Fixture server assertion failed'});}});});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));endpoint='http://127.0.0.1:'+server.address().port+'/v1';
  await launch();await page.evaluate(endpoint=>free.invoke('saveSettings',{translation:{provider:'openai',endpoint,model:'public-default',apiKey:'public-fixture-key'},messageSound:false,messageNotice:'off',historyTranslation:false,confirmSend:false,doubleInput:false}),endpoint);await savePrompt(PROMPT);
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k']){const account=await add(platform);await captions(account);await independentCaptionGuard(account);if(platform.startsWith('whatsapp'))await nativeKeyboardGuard(account);if(platform==='telegram-k'){await skipTGK(account);await retry(account,301);}await visibility(account);if(platform.startsWith('whatsapp'))await sourceOffVisibility(account);if(platform!=='whatsapp')await page.evaluate(id=>free.invoke('suspendAccount',{id}),account.id);}
  const z=await add('telegram-z');await retry(z,401);await visibility(z);await page.evaluate(id=>free.invoke('suspendAccount',{id}),z.id);
  const wa=accounts.get('whatsapp');await page.evaluate(id=>free.invoke('selectAccount',{id}),wa.id);await page.getByTestId('nav-workspace').click();await sourceSettings(wa,A,'openai','public-source-A','zh');await sourceSettings(wa,B,'google','','es');await sourceSettings(wa,C,'openai','public-source-C','zh');await wa.guest.evaluate(()=>fixture.stars());phase='stars-source';
  const common='Public shared source message',a=await insert(wa,'STAR-A',common,A),ar=await translated(a);assert.equal(requestFor(common).at(-1).model,'public-source-A');assert.equal(requestFor(common).at(-1).prompt,'Additional translation preferences:\n'+PROMPT);const b=await insert(wa,'STAR-B',common,B);assert.equal(await translated(b),requestFor(common).at(-1).result);assert.equal(requestFor(common).at(-1).provider,'google');assert.equal(requestFor(common).at(-1).to,'es');const beforeShared=requestFor(common).length,c=await insert(wa,'STAR-C',common,C);assert.equal(await translated(c),ar);assert.equal(requestFor(common).length,beforeShared);await c.getByRole('button',{name:'重新翻译',exact:true}).click();await until(()=>requestFor(common).length===beforeShared+1);assert.equal(requestFor(common).at(-1).model,'public-source-C');await translated(c);pass('WA-starred-source-service-language-prompt-correct-and-original-shared-cache-explicit-retry-model-semantics');
  for(const failed of [false,true]){phase='starred-retarget-'+failed;const text='Public same-row retarget '+failed;holdTexts.add('openai:'+text);const row=await insert(wa,'RETARGET-'+failed,text,A);await until(()=>requestFor(text).length===1);await wa.guest.evaluate(value=>fixture.retargetStar(value.id,value.peer),{id:'RETARGET-'+failed,peer:B});await delay(350);release(text,failed);await until(()=>requestFor(text).some(value=>value.provider==='google'));const result=await translated(row),oldRequest=requestFor(text).find(value=>value.provider==='openai'),newRequest=requestFor(text).find(value=>value.provider==='google');assert.equal(newRequest.responseStatus,200,'new Google source must receive an actual HTTP 200');assert.equal(oldRequest.responseAttemptStatus,failed?503:200);if(!oldRequest.responseSkippedDestroyed)assert.equal(oldRequest.responseStatus,failed?503:200);assert.equal(result,newRequest.result);assert.notEqual(result,requestFor(text)[0].result);await delay(200);assert.equal(await translated(row),result);}pass('WA-same-row-id-and-text-source-retarget-rejects-late-old-success-and-failure');
  await clearStars(wa);phase='prompt-A-cache';const seed=await insert(wa,'PERSIST-A',PERSIST,A),seedResult=await translated(seed);assert.equal(requestFor(PERSIST).length,1);assert.equal(requestFor(PERSIST)[0].prompt,'Additional translation preferences:\n'+PROMPT);await clearStars(wa);await savePrompt('');const waId=wa.id;await shutdown();
  await launch();assert.equal((await state()).settings.translation.prompt,'');const defaultWA=await add('whatsapp',waId);await defaultWA.guest.evaluate(()=>fixture.stars());phase='prompt-default-restart';const fallback=await insert(defaultWA,'PERSIST-DEFAULT',PERSIST,A),defaultResult=await translated(fallback);assert.notEqual(defaultResult,seedResult);assert.equal(requestFor(PERSIST).length,2);assert.equal(requestFor(PERSIST).at(-1).prompt,'');const n=requests.length;assert.equal(await translated(await insert(defaultWA,'LEGACY',LEGACY,A)),'Public manually cached value');assert.equal(requests.length,n);await clearStars(defaultWA);
  await page.getByTestId('nav-settings').click();await page.locator('#clear-translation-cache').click();await page.locator('#confirm-accept').click();await page.getByTestId('nav-workspace').click();await savePrompt(PROMPT);phase='prompt-A-after-global-clear';const fresh=await translated(await insert(defaultWA,'PERSIST-FRESH',PERSIST,A));assert.notEqual(fresh,seedResult);assert.equal(requestFor(PERSIST).length,3);await clearStars(defaultWA);await shutdown();
  await launch();assert.equal((await state()).settings.translation.prompt,PROMPT);const restarted=await add('whatsapp',waId);await restarted.guest.evaluate(()=>fixture.stars());phase='prompt-A-second-restart';const count=requests.length;assert.equal(await translated(await insert(restarted,'PERSIST-RESTART',PERSIST,A)),fresh);assert.equal(requests.length,count);pass('prompt-A-default-normal-restart-global-clear-all-namespaces-return-A-fresh-and-second-restart-persistent-cache');
  await restarted.guest.screenshot({path:path.join(output,'starred-cache.png')});await shutdown();assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);passed=true;
})().catch(async e=>{error=e.stack;try{failureState={phase,accounts:(await state()).accounts.map(value=>({id:value.id,platform:value.platform,isOff:value.isOff})),views:await page.evaluate(()=>window.fixtureViews)};}catch{}console.error(error);console.log(JSON.stringify(failureState));process.exitCode=1;}).finally(async()=>{if(app)await app.close().catch(()=>{});for(const text of holds.keys())release(text,true);if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}const sourceAfter=hashes(),sourceChanged=sourceFiles.filter(file=>sourceBefore[file]!==sourceAfter[file]);if(sourceChanged.length){passed=false;process.exitCode=1;error+='\nProduction source changed during test';}fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,error,phase,failureState,checks,errors,blocked,requests,processes,fixtureResets,profile,sourceBefore,sourceAfter,sourceChanged,fixtureSHA256:digest(body),productionMain:true,productionChatBridge:true,productionPreloads:true,googleTransportLoopbackRewrite:true,originalCacheContract:'from->to + original text, shared across source/model/provider within effective prompt namespace',realDataTouched:false,livePlatform:false,actualMessageDelivery:false,realMessageSent:false,paidAPI:false,originalExecuted:false},null,2));console.log(JSON.stringify({passed,checks,output}));});
