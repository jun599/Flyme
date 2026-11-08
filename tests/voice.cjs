'use strict';
// Real production Electron/preload/IPC/HTTP path, but only public native-contract
// fixtures and loopback API servers. This never logs into a platform or calls a
// paid transcription service, and is not evidence of real platform acceptance.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/voice');fs.mkdirSync(base,{recursive:true});const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile');
const checks=[],errors=[],requests=[],blocked=[];let app,page,server,passed=false,error='',audioMode='ok',translationMode='ok',audioCount=0,translationCount=0,abortedAudio=0,lastId='',endpoint='';
const sourceFiles=fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(file=>fs.statSync(path.join(root,'src',file)).isFile()).map(file=>'src/'+file.replaceAll('\\','/')).sort();
const hashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));const sourceBefore=hashes();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,duration=15000){let last;for(let start=Date.now();Date.now()-start<duration;){try{const value=await fn();if(value)return value;}catch(e){last=e;}await delay(50);}throw last||new Error('voice fixture wait timeout');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
function pass(name){checks.push(name);console.log('PASS '+name);}
const response=(res,status,value)=>{if(res.destroyed)return;res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
const fixture=platform=>String.raw`<!doctype html><meta charset="utf-8"><title>Public native audio contract fixture</title>
<style>body{font:15px Arial;margin:0;background:#fafafa}#pane-side,.chatlist{width:240px;float:left;padding:10px}#main,.bubbles{margin-left:260px;min-height:330px;padding:15px}.voice-row{padding:18px;margin:12px;background:#e2f7d7;border:1px solid #b9d5b0;width:400px}footer,.chat-input{padding:15px} [contenteditable]{min-height:30px;border:1px solid #ccc}.chat-input{margin-left:260px}</style>
<body><h1>公开音频合同 fixture · 不使用真实消息</h1><script>
const platform=${JSON.stringify(platform)},wa=platform!=='telegram-k',bytes=Uint8Array.of(79,103,103,83,1),peer=wa?'10001@lid':'10001';
const blob=new Blob([bytes],{type:'audio/ogg'}),nativeWid={server:'lid',user:'10001',_serialized:peer},nativeId={_serialized:'false_'+peer+'_PUBLICVOICE',id:'PUBLICVOICE',remote:nativeWid,fromMe:false};
const doc={id:'87654321',type:'voice',mime_type:'audio/ogg',size:bytes.length};
const message=wa?{id:nativeId,__x_id:nativeId,type:'ptt',mimetype:'audio/ogg',size:bytes.length,mediaData:{mediaStage:'RESOLVED'},mediaObject:{filehash:'public-audio-hash'},__x_t:1700000000,__x_star:false,isNewMsg:false}:{peerId:peer,mid:42,pFlags:{},date:1700000000,media:{document:doc}};
for(const key of ['body','caption','contact','formattedTitle','name'])Object.defineProperty(message,key,{get(){throw Error('This fixture forbids private content reads: '+key);}});
let downloads=0,available=true;
message.downloadMedia=async options=>{downloads++;if(JSON.stringify(options)!==JSON.stringify({downloadEvenIfExpensive:true,rmrReason:1,isUserInitiated:true}))throw Error('wrong native download options');};
const chat={__x_id:nativeWid,__x_archive:false,archive:false,__x_mute:{expiration:0},mute:{expiration:0},__x_unreadCount:0,__x_pendingInitialLoading:false,msgs:{_models:[message],msgLoadState:{__x_contextLoaded:true,__x_noEarlierMsgs:true,__x_isLoadingEarlierMsgs:false,__x_isLoadingRecentMsgs:false,__x_isLoadingAroundMsgs:false,__x_isRepairingMsgHistory:false}}};
const Msg={_models:[message],get:key=>available&&key===nativeId._serialized?message:undefined,on(){},off(){}},Socket={state:'CONNECTED',hasSynced:true,on(){},off(){}};
const manager={async downloadMedia(options){if(!available||options.media!==doc)throw Error('unbound media');downloads++;return blob;}};
window.require=name=>{if(name==='WAWebCollections')return {Msg,Chat:{get:()=>chat}};if(name==='WAWebSocketModel')return {Socket};if(name==='WAWebMediaInMemoryBlobCache')return {InMemoryMediaBlobCache:{get:hash=>hash==='public-audio-hash'?blob:undefined}};if(name==='WAWebChatCollection')return {ChatCollection:{_models:[chat]}};if(name==='WAWebFrontendChatGetters')return {getShouldAppearInList:()=>true};throw Error('unavailable module');};
let row;
if(wa){document.body.insertAdjacentHTML('beforeend','<aside id="pane-side"><div aria-selected="true">公开会话</div></aside><main id="main"><header>公开会话</header><div class="message-in voice-row" data-id="PUBLICVOICE" data-testid="msg-container">公开音频（5字节合同载荷，非真实录音）</div><footer><div contenteditable="true" role="textbox"></div><button aria-label="Send">Send</button></footer></main>');row=document.querySelector('[data-id="PUBLICVOICE"]');Object.defineProperty(row,'__reactProps$public',{value:{msg:message}});for(const node of [document.querySelector('#main > header'),document.querySelector('#pane-side [aria-selected="true"]')])Object.defineProperty(node,'__reactProps$public',{value:{chat}});}
else {document.body.insertAdjacentHTML('beforeend','<aside class="chatlist"><div class="chatlist-chat active" data-peer-id="10001">公开会话</div></aside><div class="bubbles"><div class="bubble"><div class="audio voice-row" data-peer-id="10001" data-mid="42">公开原生语音合同（非真实录音）</div></div></div><div class="chat-input" data-peer-id="10001"><div class="input-message-input" contenteditable="true" role="textbox"></div><button class="btn-send send">Send</button></div>');row=document.querySelector('.audio');row.message=message;window.appDownloadManager=manager;
  // Supply the same public native metadata read by today's production context
  // adapter; DOM peer labels alone do not establish a real Telegram identity.
  window.appImManager={chat:{peerId:peer}};
  window.apiManagerProxy={mirrors:{peers:{[peer]:{_:'user',id:Number(peer),pFlags:{}}},messages:{[peer+'_history']:{42:message}}}};
}
window.fixture={downloads:()=>downloads,unbind(){available=false;if(!wa)delete window.appDownloadManager;},bind(){available=true;if(!wa)window.appDownloadManager=manager;},native:{message,doc}};
</script></body>`;

async function launch(){
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const name of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[name];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env});page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));await page.getByTestId('platform-demo').waitFor();assert.equal(path.resolve((await state()).runtime.dataDir),profile);
  await app.context().route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin==='https://web.whatsapp.com')return route.fulfill({status:200,contentType:'text/html;charset=utf-8',body:fixture('whatsapp')});
    if(url.origin==='https://web.telegram.org'&&/^\/k(?:\/|$)/.test(url.pathname))return route.fulfill({status:200,contentType:'text/html;charset=utf-8',body:fixture('telegram-k')});
    if(['file:','data:','about:'].includes(url.protocol)||url.hostname==='127.0.0.1')return route.continue();
    blocked.push(url.origin);return route.abort('blockedbyclient');
  });
}
async function add(platform){
  const before=new Set(app.context().pages());await page.evaluate(platform=>free.invoke('saveAccount',{platform,name:'Public voice '+platform,translation:{from:'auto',to:'zh',incoming:false,outgoing:false}}),platform);const id=(await state()).selectedId;await page.getByTestId('nav-workspace').click();
  const guest=await until(()=>app.context().pages().find(candidate=>candidate!==page&&!before.has(candidate)&&!candidate.isClosed()));guest.on('pageerror',e=>errors.push(e.message));
  await guest.locator('h1').waitFor();
  return {id,guest,button:guest.getByRole('button',{name:'语音翻译',exact:true}),result:guest.locator('[data-free-voice-result]')};
}
async function clear(guest){await page.evaluate(()=>free.invoke('clearTranslationCache'));await until(async()=>await guest.locator('[data-free-voice-result]').innerText()==='');}

(async()=>{
  server=http.createServer((req,res)=>{
    const chunks=[];let total=0;req.on('data',chunk=>{total+=chunk.length;if(total>1_000_000){req.destroy();return;}chunks.push(chunk);});
    req.on('end',()=>{try{
      const raw=Buffer.concat(chunks);
      if(req.url==='/v1/audio/transcriptions'){
        audioCount++;const contentType=req.headers['content-type']??'';assert.match(contentType,/multipart\/form-data; boundary=/);assert.ok(raw.includes(Buffer.from([79,103,103,83,1])));const text=raw.toString('latin1');assert.match(text,/name="model"\r\n\r\nfixture-audio-model\r\n/);assert.match(text,/name="response_format"\r\n\r\njson\r\n/);assert.match(text,/filename="voice\.ogg"/);assert.equal(req.headers.authorization,'Bearer public-fixture-key');
        requests.push({type:'audio',multipart:true,byteLength:raw.length,authMatched:true});
        if(audioMode==='hold'){res.on('close',()=>{abortedAudio++;});return;}
        response(res,audioMode==='unauthorized'?401:200,audioMode==='unauthorized'?{error:{message:'fixture auth failure'}}:{text:'Public audio contract transcript'});return;
      }
      if(req.url==='/v1/chat/completions'){
        translationCount++;const body=JSON.parse(raw.toString('utf8'));assert.equal(body.model,'fixture-text-model');assert.ok(JSON.stringify(body.messages).includes('Public audio contract transcript'));requests.push({type:'translation',model:body.model});
        response(res,translationMode==='fail'?503:200,translationMode==='fail'?{error:{message:'public fixture failure'}}:{choices:[{message:{content:'公开语音合同译文'}}]});return;
      }
      response(res,404,{error:'Unexpected local fixture request'});
    }catch(e){errors.push(e.message);response(res,500,{error:'Fixture assertion failed'});}});
  });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));endpoint='http://127.0.0.1:'+server.address().port+'/v1';
  await launch();await page.evaluate(endpoint=>free.invoke('saveSettings',{voice:{enabled:false,reuseTranslation:true,audioModel:'fixture-audio-model'},ai:{endpoint,model:'fixture-text-model',apiKey:'public-fixture-key'},translation:{provider:'openai',endpoint,model:'fixture-text-model',apiKey:'public-fixture-key'},messageSound:false,messageNotice:'off'}),endpoint);
  let final;
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k']){
    const account=await add(platform);lastId=account.id;final=account;const {id,guest,button,result}=account;
    if(platform==='whatsapp'){
      assert.equal(await button.count(),0,'Voice disabled has no upload controls');await assert.rejects(page.evaluate(()=>free.invoke('saveSettings',{voice:{enabled:true,audioModel:''}})),/语音识别模型|音频转写模型/);assert.equal(audioCount,0);assert.equal(translationCount,0);pass('voice-disabled-and-missing-separate-audio-model-reject-before-upload-without-text-model-fallback');
      await page.evaluate(()=>free.invoke('saveSettings',{voice:{enabled:true,reuseTranslation:true,audioModel:'fixture-audio-model'}}));
    }
    const beforeAudio=audioCount,beforeText=translationCount;await button.click();await until(async()=>/公开语音合同译文/.test(await result.innerText()));assert.equal(audioCount,beforeAudio+1);assert.equal(translationCount,beforeText+1);assert.match(await result.innerText(),/Public audio contract transcript/);assert.equal(await guest.locator('[contenteditable="true"]').innerText(),'');
    pass(platform+'-production-native-audio-to-multipart-transcription-to-text-translation-to-same-bubble');
    await result.evaluate(node=>node.dataset.fixtureRetained='yes');
    await page.evaluate(id=>free.invoke('saveAccount',{id,translation:{fontSize:23,fontColor:'#123456'}}),id);await until(async()=>await result.evaluate(node=>getComputedStyle(node).fontSize)==='23px');assert.equal(await result.getAttribute('data-fixture-retained'),'yes');assert.match(await result.innerText(),/公开语音合同译文/);assert.equal(audioCount,beforeAudio+1);assert.equal(translationCount,beforeText+1);
    await button.click();await until(async()=>/公开语音合同译文/.test(await result.innerText()));assert.equal(audioCount,beforeAudio+1);assert.equal(translationCount,beforeText+1);
    pass(platform+'-completed-node-restyles-without-replacement-or-api-and-manual-cache-hit-does-not-repeat-api');
    await guest.screenshot({path:path.join(output,platform+'-voice.png')});

    await clear(guest);translationMode='fail';const failedAudio=audioCount;await button.click();await until(async()=>/未完成|服务/.test(await result.innerText()));assert.equal(audioCount,failedAudio+1);const failedText=translationCount;
    translationMode='ok';await button.click();await until(async()=>/公开语音合同译文/.test(await result.innerText()));assert.equal(audioCount,failedAudio+1);assert.equal(translationCount,failedText+1);
    pass(platform+'-translation-failure-keeps-transcript-and-manual-retry-only-calls-text-service');

    await clear(guest);audioMode='hold';const heldAudio=audioCount,heldText=translationCount,closed=abortedAudio;await button.click();await until(()=>audioCount===heldAudio+1);await guest.getByRole('button',{name:'取消',exact:true}).click();await until(async()=>/已取消/.test(await result.innerText()));await until(()=>abortedAudio>closed);assert.equal(translationCount,heldText);audioMode='ok';
    pass(platform+'-cancel-aborts-real-loopback-http-audio-request-and-never-starts-text-api');

    const noUpload=audioCount;await guest.evaluate(()=>fixture.unbind());await until(async()=>await guest.getByRole('button',{name:'语音翻译',exact:true}).count()===0);await delay(450);assert.equal(audioCount,noUpload);await guest.evaluate(()=>fixture.bind());await until(async()=>await guest.getByRole('button',{name:'语音翻译',exact:true}).count()===1);
    pass(platform+'-unmatched-native-contract-hides-capability-and-never-uploads');
    await button.click();await until(async()=>/公开语音合同译文/.test(await result.innerText()));
    await page.evaluate(id=>free.invoke('suspendAccount',{id}),id);await until(()=>guest.isClosed());
  }
  const cache=fs.readFileSync(path.join(profile,'voice-cache.json'),'utf8');assert.ok(!cache.includes('public-fixture-key'));assert.ok(!cache.includes('OggS'));assert.ok(!cache.includes(endpoint));assert.match(cache,/audio->transcript/);
  const persistedAudio=audioCount,persistedText=translationCount;assert.ok((await state()).accounts.every(account=>account.isOff));await app.close();app=null;
  await launch();const before=new Set(app.context().pages());await page.evaluate(id=>free.invoke('resumeAccount',{id}),lastId);await page.getByTestId('nav-workspace').click();
  const restarted=await until(()=>app.context().pages().find(candidate=>candidate!==page&&!before.has(candidate)&&!candidate.isClosed()));await restarted.getByRole('button',{name:'语音翻译',exact:true}).waitFor();await restarted.getByRole('button',{name:'语音翻译',exact:true}).click();await until(async()=>/公开语音合同译文/.test(await restarted.locator('[data-free-voice-result]').innerText()));assert.equal(audioCount,persistedAudio);assert.equal(translationCount,persistedText);
  pass('restart-with-isolated-persistent-text-only-cache-hits-without-repeated-audio-or-text-api');
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app)await app.close().catch(()=>{});if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  const sourceAfter=hashes(),changed=sourceFiles.filter(file=>sourceBefore[file]!==sourceAfter[file]);if(changed.length){passed=false;process.exitCode=1;error+='\nProduction source changed during test: '+changed.join(',');}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,blocked,requests,audioCount,translationCount,abortedAudio,profile,sourceBefore,sourceAfter,sourceChanged:changed,realDataTouched:false,originalExecuted:false,realPlatformAccepted:false,paidApiCalled:false,chatMessageSent:false,nativeContract:'output/acceptance/voice-source/source.json'},null,2));console.log(JSON.stringify({passed,checks,output}));
});
