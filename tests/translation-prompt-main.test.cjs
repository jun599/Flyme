'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {translationPromptIdentity}=require('../src/core.cjs');
const {isGeminiEndpoint}=require('../src/service-config.js');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
function harness(){
  const calls=[],services={one:{provider:'openai',prompt:'Use formal language',endpoint:'https://one.invalid/v1',model:'one'},two:{provider:'openai',prompt:'Use casual language',endpoint:'https://two.invalid/v1',model:'two'},google:{provider:'google'}};
  const scope={readOnlyInspection:false,AbortController,googleServiceQueries:new Set(),translationAttempts:new Map(),translationPromptIdentity,decode:value=>value,recordDiagnostic:()=>{},diagnosticErrorCode:()=>'',store:{state:{selectedId:'account',settings:{translation:{provider:'openai',prompt:'Translate concisely'},ai:{endpoint:'https://assistant.invalid/v1',model:'assistant',prompt:'assistant-only'},removeEndpoint:false}},translationService:(id,conversation)=>{calls.push({id,conversation});return services[conversation]||services.one;}},translate:async(service,input)=>{calls.push({service:JSON.parse(JSON.stringify(service)),text:input.text});return{text:'result'};}};
  scope.isGeminiEndpoint=isGeminiEndpoint;
  const serviceStart=source.indexOf('async function withCurrentService('),serviceEnd=source.indexOf('function isForegroundView(',serviceStart);
  const start=source.indexOf('function translationCacheIdentity('),end=source.indexOf('async function exportConfiguration(',start);assert.ok(start>0&&end>start);vm.runInNewContext(source.slice(serviceStart,serviceEnd)+source.slice(start,end),scope);
  return {scope,calls,services};
}
function savedSettings(h){
  const {settingsConfig,DEFAULT_SETTINGS}=require('../src/core.cjs'),store=h.scope.store;
  store.state.settings=structuredClone(DEFAULT_SETTINGS);store.state.settings.translation={...DEFAULT_SETTINGS.translation,provider:'google'};
  store.voiceService=()=>store.state.settings.voice;store.commit=value=>{store.state=value;};
  const scope={...h.scope,settingsConfig,encode:value=>value,structuredClone,applyWindowPresentation:(_settings,persist)=>persist(),updateLoginStartup:({persist})=>{persist();return{};},app:{},process:{execPath:'public-app'},loginStartupStatus:null,applyTheme(){},telegramLocalization:null,voiceBridge:null,signalClients:null,chatBridge:{update(){}},aiRequests:new Map(),views:new Map(),sendState:()=>({})};
  const start=source.indexOf('  saveSettings:input=>{'),end=source.indexOf('  setLocale:',start);
  vm.runInNewContext('globalThis.save=({'+source.slice(start,end)+'}).saveSettings;',scope);return scope.save;
}

test('独立Google翻译在配置保存后中止旧请求和退避，不继续补试；仅切账号不取消',async()=>{
  const {translate}=require('../src/core.cjs'),h=harness(),save=savedSettings(h);let calls=0,resolveStarted;
  const started=new Promise(resolve=>{resolveStarted=resolve;});
  h.scope.translate=(config,input,decode)=>translate(config,input,decode,async()=>{calls++;resolveStarted();return new Response('public busy',{status:429,headers:{'Retry-After':'1'}});});
  const task=h.scope.translateTool({text:'Public stale configuration',from:'en',to:'zh'});
  await started;save({translation:{provider:'openai',endpoint:'https://unused.invalid/v1',model:'public-model'}});
  await assert.rejects(task,error=>error.code==='SERVICE_CONFIG_CHANGED');
  await new Promise(resolve=>setTimeout(resolve,1050));assert.equal(calls,1);assert.equal(h.scope.googleServiceQueries.size,0);
  save({translation:{provider:'google'}});let finish;
  h.scope.translate=(_config,input)=>new Promise(resolve=>{finish=()=>{assert.equal(input.signal.aborted,false);resolve({text:'Public current result'});};});
  const current=h.scope.translateTool({text:'Public independent tool',from:'en',to:'zh'});h.scope.store.state.selectedId='other-account';save({spellcheck:false});finish();
  assert.equal((await current).text,'Public current result');assert.equal(h.scope.googleServiceQueries.size,0);
});

test('独立Google工具成功、失败均清理取消控制器；OpenAI服务不加入Google控制集',async()=>{
  const h=harness(),save=savedSettings(h);
  for(const failing of [false,true]){
    h.scope.translate=async(_config,input)=>{assert.equal(input.signal instanceof AbortSignal,true);assert.equal(h.scope.googleServiceQueries.size,1);if(failing)throw Error('Public terminal Google failure');return{text:'Public successful Google'};};
    const task=h.scope.translateTool({text:'Public lifecycle',from:'en',to:'zh'});
    if(failing)await assert.rejects(task,/Public terminal/);else assert.equal((await task).text,'Public successful Google');
    assert.equal(h.scope.googleServiceQueries.size,0);
  }
  save({translation:{provider:'openai',endpoint:'https://unused.invalid/v1',model:'public-model'}});
  h.scope.translate=async(_config,input)=>{assert.equal(input.signal,undefined);assert.equal(h.scope.googleServiceQueries.size,0);return{text:'Public OpenAI'};};
  assert.equal((await h.scope.translateTool({text:'Public unchanged route',from:'en',to:'zh'})).text,'Public OpenAI');
});
test('实际主进程翻译回调以消息来源对象选择服务和prompt缓存，当前header不能覆盖来源',async()=>{
  const h=harness(),record={id:'account',context:{conversationId:'one'}};
  assert.notEqual(h.scope.translationCacheIdentity('account','one'),h.scope.translationCacheIdentity('account','two'));
  assert.equal(h.scope.translationCacheIdentity('account','google'),'');assert.equal(h.scope.translationCacheIdentity('account','one','google'),'');
  await h.scope.translateFor({text:'Public fixture',from:'en',to:'zh'},record,undefined,{conversationId:'two'});
  assert.equal(h.calls.at(-1).service.model,'two');assert.equal(h.calls.at(-1).service.prompt,'Use casual language');assert.equal(h.calls.at(-2).conversation,'two');
});
test('GPT手动重译使用翻译prompt和助手连接，Google不附带prompt，默认prompt回原缓存身份',async()=>{
  const h=harness(),record={id:'account',context:{conversationId:'one'}};
  await h.scope.translateFor({text:'Public fixture',from:'en',to:'zh'},record,'openai');
  assert.equal(h.calls.at(-1).service.endpoint,'https://assistant.invalid/v1');assert.equal(h.calls.at(-1).service.prompt,'Translate concisely');assert.notEqual(h.calls.at(-1).service.prompt,'assistant-only');
  assert.equal(h.scope.translationCacheIdentity('account','one','openai'),translationPromptIdentity({...h.scope.store.state.settings.translation,provider:'openai'}));
  await h.scope.translateFor({text:'Public fixture',from:'en',to:'zh'},record,'google');assert.deepEqual(h.calls.at(-1).service,{provider:'google'});
  h.scope.store.state.settings.translation.prompt='  ';assert.equal(h.scope.translationCacheIdentity('account','one','openai'),'');
});
test('生产ChatBridge构造明确接入缓存identity与source subject，不依赖默认空identity',()=>{
  const line=source.split(/\r?\n/).find(value=>value.includes('chatBridge=new ChatBridge('));assert.ok(line);
  assert.match(line,/getCacheIdentity:translationCacheIdentity/);
  assert.match(line,/translate:\(input,record,subject\)=>translateFor\(input,record,undefined,subject\)/);
  assert.match(line,/translateOverride:\(input,record,provider,subject\)=>translateFor\(input,record,provider,subject\)/);
});

test('AI重译遵循助手的Gemini协议，缓存与原兼容服务隔离且只取翻译prompt',async()=>{
  const h=harness(),settings=h.scope.store.state.settings;
  const old=h.scope.translationCacheIdentity('account','one','openai');
  settings.ai={provider:'gemini',endpoint:'https://generativelanguage.googleapis.com/v1beta',model:'gemini-3.8-flash'};
  await h.scope.translateFor({text:'Public source',from:'en',to:'zh'},{id:'account'},'openai');
  const service=h.calls.at(-1).service;assert.equal(service.provider,'gemini');assert.equal(service.prompt,settings.translation.prompt);
  assert.equal(h.scope.translationCacheIdentity('account','one','openai'),translationPromptIdentity(service));
  assert.notEqual(h.scope.translationCacheIdentity('account','one','openai'),old);
});

test('生产语音缓存身份纳入句号设置，两向切换可复用且不混读旧格式未知的缓存',()=>{
  const service={provider:'google'},seen=[],store={state:{settings:{removeEndpoint:false}},translationService:(id,cid)=>{seen.push([id,cid]);return service;}};
  const line=source.split(/\r?\n/).find(value=>value.trim().startsWith('getTranslationIdentity:'));assert.ok(line);
  const callback=vm.runInNewContext('('+line.trim().slice('getTranslationIdentity:'.length).replace(/,$/,'')+')',{store});
  const identity=()=>callback('public-account','public-conversation'),withPeriod=identity(),legacyIdentity=JSON.stringify(service);
  store.state.settings.removeEndpoint=true;const withoutPeriod=identity();
  assert.notEqual(withPeriod,withoutPeriod);assert.notEqual(withPeriod,legacyIdentity);assert.notEqual(withoutPeriod,legacyIdentity);
  store.state.settings.removeEndpoint=false;assert.equal(identity(),withPeriod);
  store.state.settings.removeEndpoint=true;assert.equal(identity(),withoutPeriod);
  assert.deepEqual(seen,Array.from({length:4},()=>['public-account','public-conversation']));
});

test('独立工具只使用全局服务和显式语言，不读取账号覆盖、自动翻译开关或附带上下文',async()=>{
  const h=harness(),settings=h.scope.store.state.settings;settings.removeEndpoint=true;
  h.scope.store.translationService=()=>{throw Error('独立工具不得读取账号服务');};
  h.scope.store.state.accounts=[{id:'account',translation:{incoming:false,outgoing:false,from:'en',to:'zh',provider:'google'}}];
  let received;h.scope.translate=async(service,input)=>{received={service:JSON.parse(JSON.stringify(service)),input:JSON.parse(JSON.stringify(input))};return{text:'Public tool result.'};};
  const result=await h.scope.translateTool({text:'Public tool input',from:'zh',to:'es',accountId:'foreign',conversationId:'other-chat',emotion:'热情'});
  assert.equal(result.text,'Public tool result');assert.deepEqual(received.service,settings.translation);
  assert.deepEqual(received.input,{text:'Public tool input',from:'zh',to:'es'});assert.equal(h.scope.translationAttempts.size,0);
  h.scope.store.state.selectedId=null;assert.equal((await h.scope.translateTool({text:'No selected account',from:'auto',to:'de'})).text,'Public tool result');
  assert.match(source,/translate:input=>translateTool\(input\)/);
});

test('独立工具拒绝服务或格式变更的旧结果，账号切换和工具语言保存不撤销显式请求',async()=>{
  for(const change of ['service','format','account']){
    const h=harness();let finish;h.scope.translate=()=>new Promise(resolve=>{finish=resolve;});
    const task=h.scope.translateTool({text:'Public deferred tool input',from:'en',to:'fr'});
    if(change==='service')h.scope.store.state.settings.translation={provider:'google'};
    if(change==='format')h.scope.store.state.settings.removeEndpoint=true;
    if(change==='account'){h.scope.store.state.selectedId='other-account';h.scope.store.state.settings.translationTool={from:'ja',to:'de'};}
    finish({text:'Public deferred result.'});
    if(change==='account')assert.equal((await task).text,'Public deferred result.');else await assert.rejects(task,/配置已变化|格式设置已变化/);
  }
});

test('独立工具在服务边界拒绝目标auto、无效源语言及未配置服务，不回退账号服务',async()=>{
  const h=harness(),{translate}=require('../src/core.cjs');let fetches=0;
  h.scope.translate=(service,input,decode)=>translate(service,input,decode,async()=>{fetches++;throw Error('不得请求外部服务');});
  h.scope.store.translationService=()=>{throw Error('不得回退账号服务');};
  for(const request of [{text:'Public',from:'en',to:'auto'},{text:'Public',from:'bad language',to:'zh'}])await assert.rejects(h.scope.translateTool(request),/语言代码/);
  h.scope.store.state.settings.translation={provider:'none'};await assert.rejects(h.scope.translateTool({text:'Public',from:'en',to:'zh'}),/配置翻译服务/);
  h.scope.readOnlyInspection=true;await assert.rejects(h.scope.translateTool({text:'Public',from:'en',to:'zh'}),/只读/);assert.equal(fetches,0);
});

test('生产语音测试读取已保存独立服务，关闭时允许显式测试；旧配置迟到结果丢弃且与文字配置互不干扰',async()=>{
  const h=harness();let voice={enabled:false,endpoint:'https://audio.invalid/v1',apiKeyEncrypted:'public-cipher-fixture',audioModel:'public-audio-model'},release;
  h.scope.store.voiceService=()=>voice;
  const operation=h.scope.withVoiceService(config=>{assert.equal(config.audioModel,'public-audio-model');return new Promise(resolve=>{release=resolve;});});
  h.scope.store.state.settings.translation.model='different-text-model';release({transcript:'Public transcription'});assert.equal((await operation).transcript,'Public transcription');
  const stale=h.scope.withVoiceService(()=>new Promise(resolve=>{release=resolve;}));voice={...voice,audioModel:'changed-audio-model'};release({transcript:'Old public transcript'});await assert.rejects(stale,/语音服务配置已变化.*丢弃/);
  voice={...voice,audioModel:''};await assert.rejects(h.scope.withVoiceService(()=>assert.fail('Missing ASR model must not request')),/保存有效/);assert.equal((await h.scope.withVoiceService(async()=>({models:['public-model']}),false)).models[0],'public-model');
  h.scope.readOnlyInspection=true;await assert.rejects(h.scope.withVoiceService(()=>assert.fail('Inspection must not request'),false),/只读/);
});

test('生产ChatBridge文字设置不包含语音配置；仅语音改动通知独立桥，不撤销文字任务',()=>{
  const {settingsConfig,DEFAULT_SETTINGS}=require('../src/core.cjs'),h=harness();
  const line=source.split(/\r?\n/).find(value=>value.includes('chatBridge=new ChatBridge('));
  const callbacks={...h.scope,ipcMain:{},views:new Map(),path:require('node:path'),dataDir:'public-fixture',ChatBridge:function(config){this.config=config;},accountById:()=>{},startupLocale:'zh-CN',metadataInspection:false,requestNativeUnread:()=>{},onNativeUnread:()=>{},actions:{},win:{isDestroyed:()=>true},reportPlatformView:()=>{}};
  vm.runInNewContext('let chatBridge;'+line+';globalThis.callbacks=chatBridge.config;',callbacks);
  assert.equal(Object.hasOwn(callbacks.callbacks.getSettings(),'voice'),false);assert.equal(Object.hasOwn(callbacks.callbacks.getSettings(),'audioModel'),false);
  const changed=[],store={state:{settings:structuredClone(DEFAULT_SETTINGS)},voiceService(){const voice=this.state.settings.voice;return{...voice};},commit(value){this.state=value;}};
  const actionScope={store,settingsConfig,encode:value=>value,structuredClone,applyWindowPresentation:(_settings,persist)=>persist(),updateLoginStartup:({persist})=>{persist();return{};},app:{},process:{execPath:'public-app'},loginStartupStatus:null,applyTheme:()=>{},telegramLocalization:null,voiceBridge:{update:()=>changed.push('voice')},chatBridge:{update:()=>changed.push('text')},aiRequests:new Map(),views:new Map(),sendState:()=>({})};
  const start=source.indexOf('  saveSettings:input=>{'),end=source.indexOf('  setLocale:',start);
  vm.runInNewContext('globalThis.save=({'+source.slice(start,end)+'}).saveSettings;',actionScope);
  const before=JSON.stringify(store.state.settings.translation);actionScope.save({voice:{enabled:true,reuseTranslation:false,endpoint:'https://audio.invalid/v1',audioModel:'public-audio-model',apiKey:'public-test-key'}});
  assert.deepEqual(changed,['voice']);assert.equal(JSON.stringify(store.state.settings.translation),before);
  actionScope.save({voice:{audioModel:'public-audio-model'}});assert.deepEqual(changed,['voice']);
});
