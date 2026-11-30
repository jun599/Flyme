'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const core=require('../src/core.cjs'),client=require('../src/openai-client.cjs'),audio=require('../src/audio-client.cjs');
const {profiles,isGeminiEndpoint}=require('../src/service-config.js');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
const section=(start,end)=>{const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a);return source.slice(a,b);};
const clone=value=>JSON.parse(JSON.stringify(value));
function harness(t){
  const base=path.resolve(__dirname,'../output/service-draft-tests');fs.mkdirSync(base,{recursive:true});const dir=fs.mkdtempSync(path.join(base,'run-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const encode=value=>'sealed:'+value,decode=value=>{assert.ok(value.startsWith('sealed:'));return value.slice(7);},store=new core.Store(path.join(dir,'state.json'),encode),calls=[],diagnostics=[],handlers=new Map();
  store.saveSettings({translation:{provider:'openai',endpoint:'https://saved-text.invalid/v1',model:'saved-text',apiKey:'public-saved-text-key'},ai:{endpoint:'https://saved-ai.invalid/v1',model:'saved-ai',apiKey:'public-saved-ai-key'}});
  const frame={url:'file:///public-desktop/index.html'},contents={mainFrame:frame},scope={store,encode,decode,serviceConfig:core.serviceConfig,voiceConfig:core.voiceConfig,resolveVoiceService:core.resolveVoiceService,isGeminiEndpoint,AbortController,Uint8Array,readOnlyInspection:false,quitting:false,googleServiceQueries:new Set(),serviceDraftQueries:new Set(),recordDiagnostic:(...args)=>diagnostics.push(args),diagnosticErrorCode:error=>error.code||'',fs,path,__dirname:path.resolve(__dirname,'../src'),win:{webContents:contents},isDesktopURL:url=>url===frame.url,ipcMain:{handle:(name,handler)=>handlers.set(name,handler)}};
  let respond=async(url,options)=>{
    if(isGeminiEndpoint(url)){
      if(new URL(url).pathname.endsWith('/models'))return Response.json({models:[{name:'models/gemini-3.8-flash',supportedGenerationMethods:['generateContent']},{name:'models/gemini-image',supportedGenerationMethods:['generateContent']}]});
      const body=JSON.parse(options.body),stream=url.includes('streamGenerateContent'),text=stream?'Public AI reply':body.contents[0]?.parts[0]?.inlineData?'Public audio transcript':'公开译文';
      const result={candidates:[{content:{role:'model',parts:[{text}]},finishReason:'STOP'}]};
      return stream?new Response('data: '+JSON.stringify(result)+'\n\n',{headers:{'Content-Type':'text/event-stream'}}):Response.json(result);
    }
    if(url.startsWith('https://translate.googleapis.com/'))return Response.json([[['公开音频译文']]]);
    return url.endsWith('/models')?Response.json({data:[{id:'public-model'}]}):url.endsWith('/audio/transcriptions')?Response.json({text:'Public audio transcript'}):JSON.parse(options.body).stream?new Response('data: '+JSON.stringify({choices:[{delta:{content:'Public AI reply'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}}):Response.json({choices:[{message:{content:'公开译文'},finish_reason:'stop'}]});
  };
  const fetcher=async(url,options)=>{calls.push({url,options});return respond(url,options);};
  scope.translate=(config,input,decoder)=>core.translate(config,input,decoder,fetcher);
  scope.askAIStream=(config,messages,options)=>client.askAIStream(config,messages,{...options,fetcher});
  scope.listModels=(config,options)=>client.listModels(config,{...options,fetcher});
  scope.transcribeAudio=(config,input,options)=>audio.transcribeAudio(config,input,{...options,fetcher});
  const names=['testTranslation','testAI','listModels','testVoice','voiceModels'];
  const actionLines=source.split(/\r?\n/).filter(line=>names.some(name=>line.startsWith('  '+name+':')));assert.equal(actionLines.length,names.length);
  vm.runInNewContext(section('async function withCurrentService(','function isForegroundView(')+'\nglobalThis.actions={\n'+actionLines.join('\n')+'\n};\n'+section("  ipcMain.handle('free:invoke'",'  // Only the isolated desktop preload'),scope);
  const event={sender:contents,senderFrame:frame},invoke=(action,payload,eventOverride=event)=>handlers.get('free:invoke')(eventOverride,action,payload);
  return{scope,store,calls,diagnostics,invoke,event,respond:fn=>{respond=fn;}};
}

test('翻译与AI测试使用当前草稿，模型/密钥进入mock请求但不落盘、不回显',async t=>{
  const h=harness(t),before=JSON.stringify(h.store.state),bytes=fs.readFileSync(h.store.file,'utf8'),live=new AbortController();h.scope.googleServiceQueries.add(live);
  const translation=await h.invoke('testTranslation',{draft:{provider:'gemini',endpoint:profiles.gemini.endpoint,model:'gemini-3.8-flash',apiKey:'public-draft-key',prompt:'Public preference'}});
  assert.equal(translation.text,'公开译文');assert.ok(Number.isFinite(translation.elapsedMs));
  assert.equal(h.calls[0].url,profiles.gemini.endpoint+'/models/gemini-3.8-flash:generateContent');assert.equal(h.calls[0].options.headers['x-goog-api-key'],'public-draft-key');assert.equal(h.calls[0].options.headers.Authorization,undefined);
  const body=JSON.parse(h.calls[0].options.body);assert.equal(body.contents.at(-1).parts[0].text,'Hello world');assert.match(body.contents[0].parts[0].text,/Public preference/);assert.match(body.systemInstruction.parts[0].text,/Translate.*en.*zh/);
  const ai=await h.invoke('testAI',{draft:{provider:'gemini',endpoint:profiles.gemini.endpoint,model:'gemini-3.8-flash',apiKey:'public-draft-ai-key'}});
  assert.equal(ai.text,'Public AI reply');assert.equal(JSON.parse(h.calls[1].options.body).contents[0].parts[0].text,'Reply with OK.');
  assert.equal(JSON.stringify([translation,ai]).includes('key'),false);assert.equal(JSON.stringify(h.store.state),before);assert.equal(fs.readFileSync(h.store.file,'utf8'),bytes);
  assert.equal(h.scope.serviceDraftQueries.size,0);assert.equal(h.scope.googleServiceQueries.has(live),true);assert.equal(live.signal.aborted,false);assert.equal(h.diagnostics.length,0);
});

test('模型读取允许空model；草稿空Key仅同址继承，换址或明确清除不继承',async t=>{
  const h=harness(t);
  const result=await h.invoke('listModels',{kind:'translation',draft:{provider:'openai',endpoint:'https://saved-text.invalid/v1',model:'',apiKey:''}});
  assert.deepEqual(clone(result),{models:['public-model']});assert.equal(h.calls.at(-1).options.headers.Authorization,'Bearer public-saved-text-key');
  await assert.rejects(h.invoke('listModels',{kind:'ai',draft:{provider:'gemini',endpoint:profiles.gemini.endpoint,model:'',apiKey:''}}),/API Key/);
  const native=await h.invoke('listModels',{kind:'ai',draft:{provider:'gemini',endpoint:profiles.gemini.endpoint,model:'',apiKey:'public-list-key'}});assert.deepEqual(clone(native),{models:['gemini-3.8-flash']});assert.equal(new URL(h.calls.at(-1).url).pathname,'/v1beta/models');assert.equal(h.calls.at(-1).options.headers.Authorization,undefined);
  await h.invoke('listModels',{kind:'translation',draft:{model:'',clearApiKey:true}});assert.equal(h.calls.at(-1).options.headers.Authorization,undefined);
  const count=h.calls.length;
  await assert.rejects(h.invoke('testTranslation',{draft:{model:''}}),/翻译模型/);
  await assert.rejects(h.invoke('testAI',{draft:{model:''}}),/模型/);
  await assert.rejects(h.invoke('testTranslation',{draft:{apiKeyEncrypted:'untrusted-cipher'}}),/不能包含已加密/);
  await assert.rejects(h.invoke('listModels',{kind:'unknown',draft:{}}),/服务类型/);
  for(const draft of [null,[],{endpoint:'file:///private'},{apiKey:'x'.repeat(4001)}])await assert.rejects(h.invoke('testTranslation',{draft}));
  assert.equal(h.calls.length,count);assert.equal(h.scope.serviceDraftQueries.size,0);
});

test('旧无draft调用继续读取已保存服务，草稿请求不受未保存语音组合阻断',async t=>{
  const h=harness(t);h.store.saveSettings({voice:{enabled:true,audioModel:'public-audio'}});
  await h.invoke('testTranslation');assert.equal(h.calls.at(-1).url,'https://saved-text.invalid/v1/chat/completions');
  await h.invoke('testAI');assert.equal(h.calls.at(-1).url,'https://saved-ai.invalid/v1/chat/completions');
  await h.invoke('listModels',{kind:'ai'});assert.equal(h.calls.at(-1).options.headers.Authorization,'Bearer public-saved-ai-key');
  const before=JSON.stringify(h.store.state),bytes=fs.readFileSync(h.store.file,'utf8');
  await h.invoke('testTranslation',{draft:{provider:'gemini',endpoint:profiles.gemini.endpoint,model:'gemini-3.8-flash',apiKey:'public-gemini-key'}});
  assert.equal(h.store.voiceService().endpoint,'https://saved-text.invalid/v1');assert.equal(JSON.stringify(h.store.state),before);assert.equal(fs.readFileSync(h.store.file,'utf8'),bytes);
});

test('并行草稿捕获各自服务，保存live配置不撤销草稿或改写其请求',async t=>{
  const h=harness(t),pending=[];h.respond((_url,options)=>new Promise(resolve=>pending.push({resolve,options})));
  const first=h.invoke('testTranslation',{draft:{endpoint:'https://draft-one.invalid/v1',model:'one',apiKey:'public-one'}});
  const second=h.invoke('testTranslation',{draft:{endpoint:'https://draft-two.invalid/v1',model:'two',apiKey:'public-two'}});
  assert.equal(h.scope.serviceDraftQueries.size,2);h.store.saveSettings({translation:{model:'new-live-model'}});
  assert.equal(pending[0].options.signal.aborted,false);assert.equal(pending[1].options.signal.aborted,false);
  pending[1].resolve(Response.json({choices:[{message:{content:'Second'},finish_reason:'stop'}]}));assert.equal((await second).text,'Second');assert.equal(h.scope.serviceDraftQueries.size,1);
  pending[0].resolve(Response.json({choices:[{message:{content:'First'},finish_reason:'stop'}]}));assert.equal((await first).text,'First');assert.equal(h.scope.serviceDraftQueries.size,0);
  assert.equal(h.store.state.settings.translation.model,'new-live-model');assert.equal(JSON.parse(h.calls[0].options.body).model,'one');assert.equal(JSON.parse(h.calls[1].options.body).model,'two');
});

test('草稿接口保留桌面主frame身份校验，guest/subframe/只读请求不能发网络',async t=>{
  const h=harness(t),payload={draft:{model:'public-draft'}};
  await assert.rejects(h.invoke('testTranslation',payload,{sender:{},senderFrame:h.event.senderFrame}),/无权调用/);
  await assert.rejects(h.invoke('testTranslation',payload,{sender:h.event.sender,senderFrame:{url:h.event.senderFrame.url}}),/无权调用/);
  h.scope.readOnlyInspection=true;await assert.rejects(h.invoke('testTranslation',payload),/只读/);assert.equal(h.calls.length,0);
});

test('旧Gemini兼容语音仍明确拒绝，独立语音保存路径继续可用',async t=>{
  const h=harness(t);h.store.saveSettings({translation:{endpoint:profiles.gemini.endpoint+'/openai',model:'public-gemini'}});
  for(const action of ['testVoice','voiceModels'])await assert.rejects(h.invoke(action),/旧 Gemini 兼容/);
  h.store.saveSettings({translation:{provider:'google'}});await assert.rejects(h.invoke('testVoice'),/旧 Gemini 兼容/);assert.equal(h.calls.length,0);
  h.store.saveSettings({voice:{reuseTranslation:false,endpoint:'https://voice.invalid/v1',audioModel:'public-audio',apiKey:'public-voice-key'}});
  const result=await h.invoke('testVoice');assert.equal(result.transcript,'Public audio transcript');assert.equal(h.calls.at(-1).url,'https://voice.invalid/v1/audio/transcriptions');
});

test('原生语音草稿先转写再走Google文字，未保存也可测试且不会混用Key',async t=>{
  const h=harness(t),before=JSON.stringify(h.store.state),bytes=fs.readFileSync(h.store.file,'utf8');
  const draft={provider:'gemini',enabled:true,reuseTranslation:false,endpoint:profiles.gemini.endpoint,audioModel:'gemini-3.8-flash',apiKey:'public-audio-key'};
  const result=await h.invoke('testVoice',{draft,translationDraft:{provider:'google'}});
  assert.equal(result.transcript,'Public audio transcript');assert.equal(result.translation,'公开音频译文');assert.equal(h.calls.length,2);
  assert.equal(h.calls[0].options.headers['x-goog-api-key'],'public-audio-key');assert.equal(h.calls[1].options.headers['x-goog-api-key'],undefined);assert.ok(h.calls[1].url.startsWith('https://translate.googleapis.com/'));
  const body=JSON.parse(h.calls[0].options.body);assert.ok(body.contents[0].parts[0].inlineData.data.length);assert.equal(body.contents[0].parts[0].inlineData.mimeType,'audio/wav');
  assert.equal(JSON.stringify(h.store.state),before);assert.equal(fs.readFileSync(h.store.file,'utf8'),bytes);assert.equal(h.scope.serviceDraftQueries.size,0);
  await assert.rejects(h.invoke('testVoice',{draft:{...draft,reuseTranslation:true},translationDraft:{provider:'openai'}}),/同一服务商和地址/);
  await assert.rejects(h.invoke('testVoice',{draft,translationDraft:{apiKeyEncrypted:'untrusted'}}),/不能包含已加密/);
  assert.equal(h.calls.length,2);
  const models=await h.invoke('voiceModels',{draft:{...draft,audioModel:''}});assert.deepEqual(clone(models),{models:['gemini-3.8-flash']});
});

test('语音复用原生Gemini的草稿密钥；文字失败单独报告，不把转写失败伪装成功',async t=>{
  const h=harness(t),draft={provider:'gemini',reuseTranslation:true,endpoint:profiles.gemini.endpoint,audioModel:'gemini-3.8-flash'};
  const translationDraft={provider:'gemini',endpoint:profiles.gemini.endpoint,model:'gemini-3.5-flash-lite',apiKey:'public-reused-key'};
  const result=await h.invoke('testVoice',{draft,translationDraft});assert.equal(result.transcript,'Public audio transcript');assert.equal(result.translation,'公开译文');
  assert.ok(h.calls.every(call=>call.options.headers['x-goog-api-key']==='public-reused-key'));assert.ok(h.calls[0].url.includes('gemini-3.8-flash'));assert.ok(h.calls[1].url.includes('gemini-3.5-flash-lite'));
  h.respond(async(_url,options)=>{if(JSON.parse(options.body).contents[0].parts[0].inlineData)return Response.json({candidates:[{content:{parts:[{text:'Public audio transcript'}]},finishReason:'STOP'}]});return new Response('',{status:403});});
  const failedText=await h.invoke('testVoice',{draft,translationDraft});assert.equal(failedText.transcript,'Public audio transcript');assert.match(failedText.translationError,/403/);assert.equal(failedText.translation,undefined);
  h.respond(async()=>new Response('',{status:401}));await assert.rejects(h.invoke('testVoice',{draft,translationDraft}),error=>error.code==='UNAUTHORIZED');
});

test('独立语音查询和转写不被尚未填完的文字配置阻断；文字错误单独返回',async t=>{
  const h=harness(t),draft={provider:'gemini',reuseTranslation:false,endpoint:profiles.gemini.endpoint,audioModel:'gemini-3.8-flash',apiKey:'public-independent-key'};
  for(const translationDraft of [{provider:'openai',endpoint:'not-complete'},{provider:'gemini',endpoint:''}]){
    const before=h.calls.length;
    assert.deepEqual(clone(await h.invoke('voiceModels',{draft,translationDraft})),{models:['gemini-3.8-flash']});
    const result=await h.invoke('testVoice',{draft,translationDraft});assert.equal(result.transcript,'Public audio transcript');assert.match(result.translationError,/地址/);assert.equal(result.translation,undefined);assert.equal(h.calls.length,before+2);
    await assert.rejects(h.invoke('testVoice',{draft:{...draft,reuseTranslation:true},translationDraft}),/地址/);assert.equal(h.calls.length,before+2);
  }
});

test('退出清理会取消草稿请求，晚到成功结果不能越过退出边界',async t=>{
  const h=harness(t);let release,closedMenus=0;h.respond(()=>new Promise(resolve=>{release=resolve;}));
  const task=h.invoke('testTranslation',{draft:{model:'public-draft'}}),bytes=fs.readFileSync(h.store.file,'utf8');
  Object.assign(h.scope,{googleCooldown:{close(){}},shown:true,activationTicket:0,nativeContextMenus:{close(){closedMenus++;assert.equal(h.scope.quitting,true);}},appUpdate:null,messageNotices:new Map(),proxyInspector:null,mediaLocalSync:null,messageJobProgress:null,messageJobMetrics:{close(){}},backgroundViews:null,chatBridge:null,messageJobsShutdownTask:Promise.resolve(),taskMediaBridge:null,activityBridge:null,voiceShutdownTask:Promise.resolve(),telegramLocalization:null,aiRequests:new Map(),views:new Map()});
  vm.runInNewContext(section('function beginShutdown(','function recordDiagnostic(')+'\nbeginShutdown();',h.scope);
  assert.equal(closedMenus,1,'退出边界必须关闭原生菜单，避免迟到选择执行动作');
  assert.equal(h.calls[0].options.signal.aborted,true);release(Response.json({choices:[{message:{content:'Late'},finish_reason:'stop'}]}));
  await assert.rejects(task,error=>error.name==='AbortError');assert.equal(h.scope.serviceDraftQueries.size,0);assert.equal(fs.readFileSync(h.store.file,'utf8'),bytes);
  await assert.rejects(h.invoke('testTranslation',{draft:{model:'public-draft'}}),/当前状态/);
});
