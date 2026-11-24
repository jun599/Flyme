'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {VoiceBridge}=require('../src/voice-bridge.cjs');
const fs=require('node:fs'),path=require('node:path');
function cacheDirectory(t){const root=path.resolve(__dirname,'../output/voice-unit-cache');fs.mkdirSync(root,{recursive:true});const directory=fs.mkdtempSync(path.join(root,'case-'));t.after(()=>{assert.equal(path.dirname(path.resolve(directory)),root);fs.rmSync(directory,{recursive:true,force:true});});return directory;}
const bytes=new Uint8Array([79,103,103,83,1]);
function harness(t,platform='whatsapp',callbacks={}) {
  const ipcMain=new EventEmitter(),handlers=new Map();ipcMain.handle=(name,callback)=>handlers.set(name,callback);
  const contents=new EventEmitter(),sent=[];contents.isDestroyed=()=>false;contents.loading=false;contents.isLoadingMainFrame=()=>contents.loading;contents.mainFrame={url:platform==='telegram-k'?'https://web.telegram.org/k/':platform==='telegram-z'?'https://web.telegram.org/a/':'https://web.whatsapp.com/'};contents.send=(name,payload)=>sent.push({name,payload});
  const context={conversationId:'123456789@lid',conversationKey:platform+':123456789@lid',conversationType:'private'};
  const record={id:'public-account',view:{webContents:contents},chatConfigRevision:1,context},account={id:record.id,platform,isOff:false},views=new Map([[record.id,record]]);
  const config={enabled:true,endpoint:'https://api.example.test/v1',apiKeyEncrypted:'encrypted-fixture',audioModel:'gpt-transcribe'},translation={incoming:true,outgoing:true,from:'auto',to:'zh',fontSize:16,fontColor:'#18a058'},calls=[];
  let selected=record.id,readOnly=false,serviceIdentity='fixture-translation-service';
  const bridge=new VoiceBridge({ipcMain,views,cacheFile:callbacks.cacheFile,getAccount:()=>account,getSelectedId:()=>selected,isReadOnly:()=>readOnly,getConfig:()=>config,getTranslation:()=>translation,getTranslationIdentity:()=>serviceIdentity,
    verifyContext:(r,p)=>{if(r.context.conversationId!==p.conversationId||r.context.conversationKey!==p.conversationKey||r.chatConfigRevision!==p.configRevision)throw new Error('changed');return translation;},
    transcribe:async(input,signal)=>{calls.push({type:'transcribe',input,signal});return callbacks.transcribe?callbacks.transcribe(input,signal):{text:'Public audio fixture'};},
    translate:async(text,from,to,options)=>{calls.push({type:'translate',text,from,to,options});return callbacks.translate?callbacks.translate(text,from,to,options):{text:'公开音频测试'};}
  });t.after(()=>bridge.close());bridge.register(record);contents.emit('dom-ready');
  let challenge=sent.at(-1).payload.challenge;const event={sender:contents,senderFrame:contents.mainFrame};
  const ready=(pageToken='public-voice-page',nonce=challenge)=>ipcMain.emit('free:voice:ready',event,{pageToken,challenge:nonce});ready();
  const payload=(extra={})=>({pageToken:'public-voice-page',challenge,configRevision:record.chatConfigRevision,conversationId:context.conversationId,conversationKey:context.conversationKey,anchor:'public-message-anchor',...extra});
  const begin=(extra={},origin=event)=>handlers.get('free:voice:begin')(origin,payload(extra));
  const run=(requestId,extra={},origin=event)=>handlers.get('free:voice:transcribe')(origin,payload({requestId,data:bytes,mimeType:'audio/ogg',...extra}));
  return {bridge,ipcMain,contents,record,account,views,event,config,translation,calls,sent,payload,begin,run,ready,selected:value=>{selected=value;},readOnly:value=>{readOnly=value;},service:value=>{serviceIdentity=value;},newChallenge:()=>{challenge=sent.at(-1).payload.challenge;return challenge;}};
}
function anotherVoicePage(h,id) {
  const wc=new EventEmitter(),sent=[];wc.isDestroyed=()=>false;wc.mainFrame={url:'https://web.whatsapp.com/'};wc.send=(name,payload)=>sent.push({name,payload});
  const record={id,view:{webContents:wc},chatConfigRevision:1,context:{...h.record.context}};h.views.set(id,record);h.bridge.register(record);wc.emit('dom-ready');
  const event={sender:wc,senderFrame:wc.mainFrame},challenge=sent.find(value=>value.name==='free:voice:challenge').payload.challenge,pageToken='public-page-'+id;
  h.ipcMain.emit('free:voice:ready',event,{pageToken,challenge});
  const payload={...h.payload(),pageToken,challenge,automatic:true};
  return {record,event,payload};
}

test('四平台取消导航后同文档取得新语音nonce，旧任务保持取消且重复stop不重新握手',async t=>{
 for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){
  const h=harness(t,platform),old=h.payload(),request=h.begin(),challenges=()=>h.sent.filter(value=>value.name==='free:voice:challenge').length,count=challenges(),configs=h.sent.filter(value=>value.name==='free:voice:config').length;
  h.contents.loading=true;h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});assert.equal(h.bridge.requests.size,0);
  h.contents.emit('did-stop-loading');assert.equal(challenges(),count);h.contents.loading=false;h.contents.emit('did-stop-loading');assert.equal(challenges(),count+1);
  assert.equal(h.sent.filter(value=>value.name==='free:voice:config').length,configs,'旧文档仅续发nonce，不重复配置以免重置guest历史语音边界');
  assert.notEqual(h.newChallenge(),old.challenge);h.ready(old.pageToken,old.challenge);assert.throws(()=>h.begin());h.ready();
  await assert.rejects(h.run(request.requestId));assert.equal(h.calls.length,0);const fresh=h.begin();assert.ok(fresh.requestId);h.contents.emit('did-stop-loading');assert.equal(challenges(),count+1);
 }
});

test('语音恢复拒绝新frame/URL/已提交文档及关闭状态，同文档导航不重复发challenge',t=>{
 for(const change of [h=>{h.contents.mainFrame={url:h.contents.mainFrame.url};},h=>{h.contents.mainFrame.url+='other';},h=>h.contents.emit('did-navigate'),h=>h.contents.emit('dom-ready'),h=>h.bridge.close(),h=>h.readOnly(true),h=>h.account.isOff=true,h=>h.views.clear()]){
  const h=harness(t);h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});change(h);const count=h.sent.length;h.contents.emit('did-stop-loading');assert.equal(h.sent.length,count);
 }
 const h=harness(t),count=h.sent.length;h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:true});h.contents.emit('did-stop-loading');assert.equal(h.sent.length,count);
});

test('双WA/TGK/TGZ独立能力仅手动begin后接受原生音频，转写→文字翻译，只回文本',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']) {
    const h=harness(t,platform);assert.deepEqual(h.calls,[]);
    const {requestId}=h.begin();assert.deepEqual(h.calls,[]);
    const result=await h.run(requestId);assert.deepEqual(result,{transcript:'Public audio fixture',text:'公开音频测试',cached:false,cacheSaved:true});
    assert.deepEqual(h.calls.map(call=>call.type),['transcribe','translate']);
    const input=h.calls[0].input;assert.equal(input.model,'gpt-transcribe');assert.equal(input.config.apiKeyEncrypted,'encrypted-fixture');assert.equal(input.filename,'voice.ogg');assert.equal(input.mimeType,'audio/ogg');assert.deepEqual(input.data,bytes);
    assert.equal(h.calls[1].from,'auto');assert.equal(h.calls[1].to,'zh');assert.equal(h.calls[1].options.record,h.record);
    assert.equal(h.bridge.requests.size,0);assert.equal(Object.keys(result).some(key=>/key|config|endpoint|data/.test(key)),false);
  }
});

test('消息翻译总闸关闭时语音手动与自动均不得上传，重开保留历史手动处理',async t=>{
  const h=harness(t);h.config.enabled=false;assert.throws(()=>h.begin(),/语音翻译已关闭/);assert.equal(h.calls.length,0);
  h.config.enabled=true;h.translation.incoming=false;assert.throws(()=>h.begin({automatic:true}),/自动翻译已关闭/);
  assert.throws(()=>h.begin(),/自动翻译已关闭/);assert.equal(h.calls.length,0);
  h.translation.incoming=true;const manual=h.begin();await h.run(manual.requestId);assert.equal(h.calls.length,2);
  h.bridge.update();const pushed=h.sent.at(-1);assert.equal(pushed.name,'free:voice:config');assert.deepEqual(pushed.payload,{enabled:true,automatic:true});assert.ok(!JSON.stringify(pushed.payload).includes('encrypted'));
});

test('四平台消息语音begin/run同时受总闸与严格群类型策略控制，旧token不能上传',async t=>{
  const {ChatBridge}=require('../src/chat-bridge.cjs');
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])for(const kind of ['private','group','channel','unknown'])for(const incoming of [false,true])for(const group of [false,true])await t.test(`${platform}/${kind}/${incoming}/${group}`,async t=>{
    const h=harness(t,platform);h.record.context.conversationType=kind;Object.assign(h.translation,{incoming,group});
    const chat={getAccount:()=>h.account,getTranslation:()=>h.translation,effectiveConversationType:ChatBridge.prototype.effectiveConversationType};
    h.bridge.verifyContext=(record,payload)=>ChatBridge.prototype.contextPolicy.call(chat,record,payload);
    const allowed=incoming&&(kind==='private'||group&&['group','channel'].includes(kind));
    if(!allowed){assert.throws(()=>h.begin());assert.throws(()=>h.begin({automatic:true}));assert.equal(h.bridge.requests.size,0);assert.equal(h.calls.length,0);return;}
    const request=h.begin();h.translation.incoming=false;
    await assert.rejects(h.run(request.requestId),/自动翻译已关闭/);assert.equal(h.calls.length,0);h.bridge.update();assert.equal(h.bridge.requests.size,0);
    h.translation.incoming=true;const next=h.begin();await h.run(next.requestId);assert.deepEqual(h.calls.map(value=>value.type),['transcribe','translate']);
  });
});

test('消息总闸关闭不清语音成功缓存，重开同音频复用且不再次调用服务',async t=>{
  const directory=cacheDirectory(t),file=path.join(directory,'voice-cache.json'),h=harness(t,'whatsapp',{cacheFile:file}),first=h.begin();
  const value=await h.run(first.requestId);assert.equal(value.cached,false);assert.equal(h.calls.length,2);const before=fs.readFileSync(file,'utf8');
  h.translation.incoming=false;h.bridge.update();assert.throws(()=>h.begin(),/自动翻译已关闭/);assert.equal(fs.readFileSync(file,'utf8'),before);assert.equal(h.calls.length,2);
  h.translation.incoming=true;const next=h.begin(),restored=await h.run(next.requestId);assert.equal(restored.cached,true);assert.equal(restored.text,value.text);assert.equal(h.calls.length,2);assert.equal(fs.readFileSync(file,'utf8'),before);
});

test('消息总闸关闭取消已开始语音，不将迟到转写送往文字API',async t=>{
  let release;const h=harness(t,'whatsapp',{transcribe:()=>new Promise(resolve=>release=resolve)}),request=h.begin(),running=h.run(request.requestId),rejected=assert.rejects(running,/取消/);
  await new Promise(setImmediate);assert.equal(h.calls.length,1);h.translation.incoming=false;h.bridge.update();await rejected;assert.equal(h.calls[0].signal.aborted,true);assert.equal(h.bridge.requests.size,0);
  release({text:'Public late transcript'});await new Promise(setImmediate);assert.equal(h.calls.filter(value=>value.type==='translate').length,0);
});

test('后台自动语音共享并发1的独立队列；切换账号只取消手动任务，不取消自动任务',async t=>{
  const releases=[];let active=0,peak=0;
  const h=harness(t,'whatsapp',{transcribe:async()=>{active++;peak=Math.max(peak,active);try{return await new Promise(resolve=>releases.push(resolve));}finally{active--;}}});
  const first=h.begin({automatic:true}),running=h.run(first.requestId,{automatic:true});await new Promise(setImmediate);assert.equal(h.calls.length,1);
  const wc=new EventEmitter(),sent=[];wc.isDestroyed=()=>false;wc.mainFrame={url:'https://web.whatsapp.com/'};wc.send=(name,payload)=>sent.push({name,payload});
  const record={id:'public-second',view:{webContents:wc},chatConfigRevision:1,context:{...h.record.context}};h.views.set(record.id,record);h.bridge.register(record);wc.emit('dom-ready');
  const event={sender:wc,senderFrame:wc.mainFrame},challenge=sent.find(value=>value.name==='free:voice:challenge').payload.challenge;
  h.ipcMain.emit('free:voice:ready',event,{pageToken:'second-public-page',challenge});
  const payload={...h.payload(),pageToken:'second-public-page',challenge,automatic:true},second=h.bridge.begin(event,payload);
  const queued=h.bridge.run(event,{...payload,requestId:second.requestId,data:Uint8Array.of(2,3),mimeType:'audio/ogg'});await new Promise(setImmediate);assert.equal(h.calls.length,1);assert.equal(h.bridge.waiting.length,1);
  h.selected(record.id);h.bridge.cancelManual(h.record.id);assert.ok(h.bridge.requests.has(first.requestId));assert.throws(()=>h.begin(),/当前语音/);
  releases[0]({text:'Public first'});await running;await new Promise(setImmediate);assert.equal(h.calls.filter(value=>value.type==='transcribe').length,2);assert.equal(peak,1);
  releases[1]({text:'Public second'});await queued;assert.equal(h.bridge.active,null);assert.equal(h.bridge.waiting.length,0);assert.equal(h.bridge.requests.size,0);
});

test('排队语音取消不执行API，自动请求不能在run阶段冒充手动或跨配置结果回填',async t=>{
  let release;const h=harness(t,'whatsapp',{transcribe:()=>new Promise(resolve=>{release=resolve;})});
  const first=h.begin({automatic:true});await assert.rejects(h.run(first.requestId),/语音翻译任务/);assert.equal(h.calls.length,0);
  const running=h.run(first.requestId,{automatic:true});await new Promise(setImmediate);h.config.enabled=false;h.bridge.update();await assert.rejects(running,/取消/);release({text:'Late public response'});await new Promise(setImmediate);assert.equal(h.calls.filter(value=>value.type==='translate').length,0);assert.equal(h.bridge.requests.size,0);
});

test('语音待处理字节最多25MB、metadata最多16条；取消立即释放队列音频并允许后续任务',async t=>{
  let release;const h=harness(t,'whatsapp',{transcribe:()=>new Promise(resolve=>{release=resolve;})});
  const first=h.begin({automatic:true}),running=h.run(first.requestId,{automatic:true});await new Promise(setImmediate);
  const second=anotherVoicePage(h,'queue-second'),request=h.bridge.begin(second.event,second.payload);
  const queued=h.bridge.run(second.event,{...second.payload,requestId:request.requestId,data:new Uint8Array(13_000_000),mimeType:'audio/ogg'});await new Promise(setImmediate);
  assert.equal(h.bridge.queuedAudioBytes,13_000_000);const pending=h.bridge.requests.get(request.requestId);assert.equal(pending.audio.data.byteLength,13_000_000);
  const third=anotherVoicePage(h,'queue-third'),overflow=h.bridge.begin(third.event,third.payload);
  await assert.rejects(h.bridge.run(third.event,{...third.payload,requestId:overflow.requestId,data:new Uint8Array(13_000_000),mimeType:'audio/ogg'}),/队列音频较多.*尚未上传/);
  assert.equal(h.calls.filter(value=>value.type==='transcribe').length,1);assert.equal(h.bridge.requests.has(overflow.requestId),false);
  const cancelled=assert.rejects(queued,/取消/);h.bridge.cancel(pending);assert.equal(pending.audio,null);assert.equal(h.bridge.queuedAudioBytes,0);await cancelled;
  for(let index=0;index<15;index++){const page=anotherVoicePage(h,'metadata-'+index);h.bridge.begin(page.event,page.payload);}
  const last=anotherVoicePage(h,'metadata-overflow');assert.throws(()=>h.bridge.begin(last.event,last.payload),/任务较多/);assert.equal(h.bridge.requests.size,16);
  release({text:'Public completed voice'});await running;assert.equal(h.bridge.queuedAudioBytes,0);
});

test('语音缓存使用异步writer，慢写入时实际文字翻译仍完成；关闭取消语音等待并清理writer',async t=>{
  const {ChatBridge}=require('../src/chat-bridge.cjs'),h=harness(t);let releaseWrite,writeStarted;
  const writing=new Promise(resolve=>{writeStarted=resolve;});
  h.bridge.diskCache.set=()=>{throw Error('语音不可使用同步写入');};
  h.bridge.diskCache.setAsync=()=>{writeStarted();return new Promise(resolve=>{releaseWrite=resolve;});};
  const {requestId}=h.begin(),voice=h.run(requestId);await writing;
  const ipcMain=new EventEmitter();ipcMain.handle=()=>{};
  const contents={isDestroyed:()=>false},record={id:'public-text-only',view:{webContents:contents},chatRevision:1,context:{conversationId:'public-text-chat',conversationKey:'public-text-context',conversationType:'private'}};
  const chat=new ChatBridge({ipcMain,views:new Map([[record.id,record]]),getAccount:()=>({platform:'demo',translation:{incoming:true,from:'auto',to:'zh'}}),getService:()=>({provider:'google'}),getSelectedId:()=>record.id,translate:async()=>({text:'文字未被语音写盘阻塞'}),getSettings:()=>({historyTranslation:true}),send:()=>{},report:()=>{}});
  t.after(async()=>{chat.close();await chat.closeCaches();});
  const translated=await chat.incoming(record,{direction:'incoming',text:'Public text during voice writer wait',conversationId:record.context.conversationId,conversationKey:record.context.conversationKey});
  assert.equal(translated.text,'文字未被语音写盘阻塞');assert.equal(h.bridge.active?.id,requestId);assert.equal(h.calls.filter(value=>value.type==='translate').length,0);
  const cancelled=assert.rejects(voice,/取消/);await h.bridge.close();await cancelled;releaseWrite();await new Promise(setImmediate);assert.equal(h.calls.filter(value=>value.type==='translate').length,0);assert.equal(h.bridge.requests.size,0);
});

test('外域/子frame/非目标平台/只读/非选中/关闭账号以及未知参数都在读取音频前拒绝',t=>{
  for(const change of [h=>h.readOnly(true),h=>h.selected('another-account'),h=>h.account.isOff=true,h=>h.account.platform='telegram-z',h=>h.views.clear(),h=>h.contents.mainFrame.url='https://web.whatsapp.com.evil.test/']) {
    const h=harness(t);change(h);assert.throws(()=>h.begin());assert.deepEqual(h.calls,[]);
  }
  const h=harness(t);for(const extra of [{endpoint:'https://evil.test'},{url:'blob:https://evil.test/audio'},{path:'C:/audio.ogg'},{model:'text-model'},{pageToken:'old-page-token'},{challenge:'old-challenge'},{configRevision:0},{anchor:'bad'},{conversationId:'another-peer'}])assert.throws(()=>h.begin(extra));
  assert.throws(()=>h.begin({}, {sender:h.contents,senderFrame:{url:h.contents.mainFrame.url}}));
  const tg=harness(t,'telegram-k');tg.contents.mainFrame.url='https://web.telegram.org/a/';assert.throws(()=>tg.begin());
  const z=harness(t,'telegram-z');for(const url of ['https://web.telegram.org/k/','https://web.telegram.org.evil.test/a/']){z.contents.mainFrame.url=url;assert.throws(()=>z.begin());}
  for(const url of ['https://web.telegram.org/a/','https://web.telegram.org/z/']){z.contents.mainFrame.url=url;assert.equal(typeof z.begin().requestId,'string');}
  h.config.audioModel='';assert.throws(()=>h.begin(),/音频转写模型/);assert.deepEqual(h.calls,[]);
});

test('音频字节和MIME有界，未开始/重复上传/越权目标不能触发服务',async t=>{
  const h=harness(t);await assert.rejects(h.run('not-started-request'));
  for(const extra of [{data:new Uint8Array()},{data:'base64-do-not-accept'},{data:new Uint8Array(25_000_001)},{mimeType:'application/octet-stream'},{mimeType:'audio/ogg; codecs=opus'}]) {
    const {requestId}=h.begin();await assert.rejects(h.run(requestId,extra));
  }
  assert.equal(h.calls.length,0);
  const {requestId}=h.begin();await h.run(requestId);await assert.rejects(h.run(requestId));assert.equal(h.calls.length,2);
});

test('取消中断忽略signal的transport，晚到的转写不再进入翻译',async t=>{
  let resolve;const h=harness(t,'whatsapp',{transcribe:()=>new Promise(done=>{resolve=done;})});
  const {requestId}=h.begin(),running=h.run(requestId);await new Promise(setImmediate);
  h.ipcMain.emit('free:voice:cancel',h.event,h.payload({requestId}));
  await assert.rejects(running,/取消/);assert.equal(h.calls[0].signal.aborted,true);resolve({text:'Late transcript'});await new Promise(setImmediate);
  assert.equal(h.calls.filter(call=>call.type==='translate').length,0);assert.equal(h.bridge.transcriptCache.size,0);
});

test('账号/页面/对象/模型/服务变化废弃在途结果，不依赖页面主动cancel',async t=>{
  for(const change of [h=>h.selected('other'),h=>h.record.context={...h.record.context,conversationId:'different-peer'},h=>h.config.audioModel='other-audio',h=>h.service('different-service'),h=>h.readOnly(true),h=>h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false})]) {
    let resolve;const h=harness(t,'whatsapp',{translate:()=>new Promise(done=>{resolve=done;})});const {requestId}=h.begin(),running=h.run(requestId);await new Promise(setImmediate);change(h);
    if(h.bridge.requests.has(requestId))h.bridge.update(h.record.id);
    await assert.rejects(running,/取消/);resolve({text:'late translation'});await new Promise(setImmediate);assert.equal(h.bridge.cache.size,0);
  }
});

test('配置watch主动终止已失效任务，纯样式不抹掉完成缓存',async t=>{
  const h=harness(t);let {requestId}=h.begin();await h.run(requestId);
  h.translation.fontColor='#123456';h.translation.fontSize=22;h.record.chatConfigRevision++;h.bridge.update(h.record.id);
  ({requestId}=h.begin());assert.equal((await h.run(requestId)).cached,true);assert.equal(h.calls.length,2);
  const waiting=h.begin();h.record.context={...h.record.context,conversationId:'changed'};
  await new Promise(resolve=>setTimeout(resolve,150));assert.equal(h.bridge.requests.has(waiting.requestId),false);
});

test('转写成功但翻译失败保留文字，手动重试只翻译；音频/模型/服务/语言决定缓存身份',async t=>{
  let fail=true;const h=harness(t,'whatsapp',{translate:async()=>{if(fail)throw new Error('private provider payload');return {text:'公开译文'};}});
  let {requestId}=h.begin();await assert.rejects(h.run(requestId),error=>!/private/.test(error.message));assert.deepEqual(h.calls.map(call=>call.type),['transcribe','translate']);assert.equal(h.bridge.transcriptCache.size,1);assert.equal(h.bridge.cache.size,0);
  fail=false;({requestId}=h.begin());await h.run(requestId);assert.equal(h.calls.filter(call=>call.type==='transcribe').length,1);assert.equal(h.calls.filter(call=>call.type==='translate').length,2);
  h.translation.to='en';({requestId}=h.begin());await h.run(requestId);assert.equal(h.calls.filter(call=>call.type==='transcribe').length,1);assert.equal(h.calls.filter(call=>call.type==='translate').length,3);
  h.service('other-translation-api');({requestId}=h.begin());await h.run(requestId);assert.equal(h.calls.filter(call=>call.type==='transcribe').length,1);
  h.config.audioModel='custom-audio';({requestId}=h.begin());await h.run(requestId);assert.equal(h.calls.filter(call=>call.type==='transcribe').length,2);
  h.config.endpoint='https://other.example.test/v1';({requestId}=h.begin());await h.run(requestId);assert.equal(h.calls.filter(call=>call.type==='transcribe').length,3);
  ({requestId}=h.begin());await h.run(requestId,{data:Uint8Array.of(1,2,3)});assert.equal(h.calls.filter(call=>call.type==='transcribe').length,4);
});

test('服务失败没有自动重试，鉴权/限流/超时可读且不暴露私有响应',async t=>{
  for(const code of ['UNAUTHORIZED','RATE_LIMITED','TIMEOUT','NETWORK_ERROR']) {
    const h=harness(t,'whatsapp',{transcribe:async()=>{const error=new Error('private API key and response');error.code=code;throw error;}});const {requestId}=h.begin();await assert.rejects(h.run(requestId),error=>!/private/.test(error.message));assert.equal(h.calls.length,1);assert.equal(h.bridge.requests.size,0);assert.equal(h.bridge.cache.size,0);
  }
});

test('导航后旧nonce/ready/上传不能越界；重复ready不能替换已建立能力',async t=>{
  const h=harness(t),old=h.payload(),oldRequest=h.begin().requestId;h.ready('another-page-token');
  assert.doesNotThrow(()=>h.begin());
  h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});h.ready();assert.throws(()=>h.begin());
  h.contents.emit('dom-ready');h.newChallenge();h.ready(old.pageToken,old.challenge);assert.throws(()=>h.begin());
  h.ready();await assert.rejects(h.run(oldRequest));assert.notEqual(h.payload().challenge,old.challenge);
  const {requestId}=h.begin();await h.run(requestId);assert.equal(h.calls.length,2);
});

test('状态只接收固定元数据，新任务撤销同页旧任务，close清理全部音频文字缓存',async t=>{
  const h=harness(t),status={pageToken:h.payload().pageToken,challenge:h.payload().challenge,state:'ready',reason:'',count:2};
  h.ipcMain.emit('free:voice:status',h.event,{...status,body:'must-not-cross'});assert.equal(h.record.voiceStatus,null);
  h.ipcMain.emit('free:voice:status',h.event,status);assert.deepEqual(h.record.voiceStatus,{state:'ready',reason:'',count:2});
  h.ipcMain.emit('free:voice:status',h.event,{...status,state:'unavailable',reason:'voice-history-limit'});assert.deepEqual(h.record.voiceStatus,{state:'unavailable',reason:'voice-history-limit',count:2});
  h.ipcMain.emit('free:voice:status',h.event,{...status,state:'unavailable',reason:'arbitrary-private-body'});assert.equal(h.record.voiceStatus.reason,'voice-history-limit');
  for(const reason of ['native-module-not-declared','native-module-load-failed','native-contract-unavailable','native-voice-unavailable']) {
    h.ipcMain.emit('free:voice:status',h.event,{...status,state:'unavailable',reason});assert.equal(h.record.voiceStatus.reason,reason);
  }
  const first=h.begin();const second=h.begin();await assert.rejects(h.run(first.requestId));await h.run(second.requestId);
  h.bridge.close();assert.equal(h.bridge.requests.size,0);assert.equal(h.bridge.cache.size,0);assert.equal(h.bridge.transcriptCache.size,0);assert.throws(()=>h.begin());
});

test('转写和译文持久缓存重启命中；原始音频/密钥不落盘，模型语言与服务身份隔离',async t=>{
  const directory=cacheDirectory(t),cacheFile=path.join(directory,'voice-cache.json');
  const first=harness(t,'whatsapp',{cacheFile});let {requestId}=first.begin();await first.run(requestId);await first.bridge.close();
  const raw=fs.readFileSync(cacheFile,'utf8');assert.equal(/encrypted-fixture|api\.example\.test|T2dn|79,103,103/.test(raw),false);assert.match(raw,/audio->transcript/);assert.match(raw,/Public audio fixture/);
  const next=harness(t,'whatsapp',{cacheFile});({requestId}=next.begin());assert.equal((await next.run(requestId)).cached,true);assert.equal(next.calls.length,0);
  next.translation.to='en';({requestId}=next.begin());await next.run(requestId);assert.deepEqual(next.calls.map(call=>call.type),['translate']);
  next.config.audioModel='different-transcriber';({requestId}=next.begin());await next.run(requestId);assert.equal(next.calls.filter(call=>call.type==='transcribe').length,1);
  next.service('another-translation-service');({requestId}=next.begin());await next.run(requestId);assert.equal(next.calls.filter(call=>call.type==='transcribe').length,1);
});

test('缓存写失败仍返回已取得结果，手动再次点击不重复付费；损坏缓存保留原件并明确报错',async t=>{
  const directory=cacheDirectory(t);
  const blocker=path.join(directory,'not-a-directory');fs.writeFileSync(blocker,'fixture blocker');const h=harness(t,'whatsapp',{cacheFile:path.join(blocker,'voice-cache.json')});
  let {requestId}=h.begin();const result=await h.run(requestId);assert.equal(result.cacheSaved,false);assert.match(result.cacheErrorCode,/^[A-Z_0-9]+$/);assert.equal(result.text,'公开音频测试');assert.equal(h.calls.length,2);
  ({requestId}=h.begin());assert.equal((await h.run(requestId)).cacheSaved,false);assert.equal(h.calls.length,2);assert.equal(fs.readFileSync(blocker,'utf8'),'fixture blocker');
  const bad=path.join(directory,'corrupt.json');fs.writeFileSync(bad,'{ broken fixture cache');const corrupt=harness(t,'whatsapp',{cacheFile:bad});assert.throws(()=>corrupt.begin(),/缓存无法读取.*保留原文件/);assert.equal(fs.readFileSync(bad,'utf8'),'{ broken fixture cache');assert.equal(corrupt.calls.length,0);
  const invalid=path.join(directory,'invalid.json');fs.writeFileSync(invalid,JSON.stringify({'auto->zh':{['a'.repeat(64)]:'not valid voice JSON'}}));const malformed=harness(t,'whatsapp',{cacheFile:invalid});assert.throws(()=>malformed.begin(),/缓存无法读取/);assert.equal(malformed.calls.length,0);
});

test('清空缓存先取消在途任务，晚结果不能重新写入；文件失败保留旧缓存和原文件',async t=>{
  const directory=cacheDirectory(t),cacheFile=path.join(directory,'voice-cache.json');
  let resolve;const waiting=harness(t,'whatsapp',{cacheFile,transcribe:()=>new Promise(done=>{resolve=done;})});
  let {requestId}=waiting.begin();const running=waiting.run(requestId);await new Promise(setImmediate);const cancelled=assert.rejects(running,/取消/);await waiting.bridge.clearCache();await cancelled;resolve({text:'late public fixture'});await new Promise(setImmediate);assert.deepEqual(JSON.parse(fs.readFileSync(cacheFile,'utf8')),{});assert.equal(waiting.calls.filter(call=>call.type==='translate').length,0);
  const h=harness(t,'whatsapp',{cacheFile});({requestId}=h.begin());await h.run(requestId);const original=fs.readFileSync(cacheFile,'utf8'),blocker=path.join(directory,'blocker');fs.writeFileSync(blocker,'fixture');h.bridge.diskCache.file=path.join(blocker,'cache.json');
  const before=h.sent.length;await assert.rejects(h.bridge.clearCache(),/清空失败.*原缓存已保留/);assert.equal(h.sent.length,before);assert.equal(fs.readFileSync(cacheFile,'utf8'),original);({requestId}=h.begin());assert.equal((await h.run(requestId)).cached,true);assert.equal(h.calls.length,2);
  h.bridge.diskCache.file=cacheFile;await h.bridge.clearCache();assert.deepEqual(JSON.parse(fs.readFileSync(cacheFile,'utf8')),{});assert.equal(h.bridge.cache.size,0);assert.equal(h.bridge.transcriptCache.size,0);assert.equal(h.sent.at(-1).name,'free:voice:clear');assert.equal(h.sent.at(-1).payload.pageToken,h.payload().pageToken);
});
