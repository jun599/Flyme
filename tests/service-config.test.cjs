'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {profiles,inferProfile,isGeminiEndpoint,getModels,modelSupports}=require('../src/service-config.js');
const {Store,DEFAULT_SETTINGS,settingsConfig,serviceConfig,translationPromptIdentity,resolveVoiceService}=require('../src/core.cjs');
const {transcribeAudio}=require('../src/audio-client.cjs');
const encode=value=>'sealed:'+value;
function isolated(t){
  const base=path.resolve(__dirname,'../output/service-config-tests');fs.mkdirSync(base,{recursive:true});
  const dir=fs.mkdtempSync(path.join(base,'run-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return new Store(path.join(dir,'state.json'),encode);
}

test('官方预设在 Node 与 renderer 使用同一 UMD API，识别地址但不改写自定义地址',()=>{
  const browser={URL};vm.runInNewContext(fs.readFileSync(require.resolve('../src/service-config.js'),'utf8'),browser);
  assert.deepEqual(JSON.parse(JSON.stringify(browser.FreeServiceConfig.profiles)),profiles);
  assert.ok(Object.isFrozen(profiles)&&Object.isFrozen(profiles.gemini));
  for(const id of ['openai','gemini'])for(const suffix of id==='gemini'?['','/']:['','/','/chat/completions','/chat/completions/','/models','/models/']){
    const endpoint=profiles[id].endpoint+suffix;assert.equal(inferProfile(endpoint),id);assert.equal(browser.FreeServiceConfig.inferProfile(endpoint),id);
  }
  for(const endpoint of ['',null,'bad','https://api.openai.com.example/v1','https://public.invalid/v1','https://api.openai.com/v1?tenant=public','https://name:password@api.openai.com/v1','https://api.openai.com:8443/v1'])assert.equal(inferProfile(endpoint),'custom');
  assert.equal(isGeminiEndpoint(profiles.gemini.endpoint+'/chat/completions'),true);
  assert.equal(isGeminiEndpoint('https://generativelanguage.googleapis.com/other/path'),true);
  assert.equal(isGeminiEndpoint('https://generativelanguage.googleapis.com.example/v1'),false);
  assert.equal(isGeminiEndpoint('bad'),false);
  assert.equal(inferProfile(profiles.gemini.endpoint+'/openai'),'custom');
  assert.equal(inferProfile(profiles.gemini.endpoint+'/models'),'custom');
  for(const kind of ['translation','ai','voice'])for(const provider of ['openai','gemini'])assert.ok(getModels({kind,provider}).length);
  assert.equal(modelSupports({kind:'voice',provider:'gemini',model:'gemini-3.8-flash'}),true);
  assert.equal(modelSupports({kind:'voice',provider:'gemini',model:'gemini-unverified'}),false);
  assert.equal(modelSupports({kind:'text',provider:'gemini',model:'gemini-image'}),false);
});

test('草稿与保存共用服务字段校验和密钥规则，模型读取独立允许空模型',()=>{
  const previous=settingsConfig({translation:{provider:'openai',endpoint:'https://public.invalid/v1',model:'old-model',prompt:'Public preference',apiKey:'public-key'}},DEFAULT_SETTINGS,encode);
  const before=JSON.stringify(previous),draft={provider:'gemini',endpoint:profiles.gemini.endpoint,model:'gemini-3.8-flash',apiKey:'public-new-key',prompt:'New preference'};
  const config=serviceConfig(draft,previous.translation,{kind:'translation',encode});
  assert.deepEqual(config,settingsConfig({translation:draft},previous,encode).translation);
  assert.equal(config.provider,'gemini');assert.equal(config.apiKeyEncrypted,'sealed:public-new-key');assert.equal(Object.hasOwn(config,'apiKey'),false);
  assert.notEqual(translationPromptIdentity(config),translationPromptIdentity({...config,prompt:'Other preference'}));
  assert.equal(serviceConfig({apiKey:''},previous.translation,{kind:'translation',encode}).apiKeyEncrypted,'sealed:public-key');
  assert.equal(serviceConfig({endpoint:profiles.gemini.endpoint,apiKey:''},previous.translation,{kind:'translation',encode}).apiKeyEncrypted,'');
  assert.equal(serviceConfig({clearApiKey:true},previous.translation,{kind:'translation',encode}).apiKeyEncrypted,'');
  assert.equal(serviceConfig({model:''},previous.translation,{kind:'translation',encode,requireModel:false}).model,'');
  assert.throws(()=>serviceConfig({model:''},previous.translation,{kind:'translation',encode}),/翻译模型/);
  for(const invalid of [[],{provider:'gemini'},{endpoint:'file:///private'},{model:'x'.repeat(201)},{apiKey:'x'.repeat(4001)}])assert.throws(()=>serviceConfig(invalid,previous.translation,{kind:'translation',encode}));
  assert.equal(JSON.stringify(previous),before);
});

test('Gemini 原生配置保存重启保留 provider，关闭语音不阻断文字设置',t=>{
  const store=isolated(t);store.saveSettings({translation:{provider:'gemini',endpoint:profiles.gemini.endpoint,model:'gemini-3.8-flash',apiKey:'public-key'}});
  const bytes=fs.readFileSync(store.file,'utf8'),loaded=new Store(store.file,encode);
  assert.equal(loaded.state.settings.translation.provider,'gemini');assert.equal(loaded.state.settings.voice.enabled,false);assert.equal(loaded.state.settings.voice.reuseTranslation,true);
  assert.deepEqual(loaded.state.settings.translation,store.state.settings.translation);assert.equal(fs.readFileSync(store.file,'utf8'),bytes);
  assert.equal(loaded.public().settings.translation.hasApiKey,true);assert.equal(JSON.stringify(loaded.public()).includes('public-key'),false);
});

test('Gemini语音仅同协议同址复用；Google文字保持独立；错配原子拒绝',t=>{
  const store=isolated(t);store.saveSettings({translation:{provider:'openai',endpoint:'https://text.invalid/v1',model:'public-text',apiKey:'public-text-key'},voice:{enabled:true,audioModel:'public-audio'}});
  store.saveSettings({translation:{provider:'google'}});assert.equal(store.voiceService().endpoint,'https://text.invalid/v1');
  store.saveSettings({voice:{enabled:true,provider:'openai',endpoint:'https://text.invalid/v1'}});
  const before=JSON.stringify(store.state),bytes=fs.readFileSync(store.file,'utf8');
  assert.throws(()=>store.saveSettings({translation:{provider:'gemini',endpoint:profiles.gemini.endpoint,model:'gemini-3.8-flash'}}),/同一服务商和地址/);
  assert.equal(JSON.stringify(store.state),before);assert.equal(fs.readFileSync(store.file,'utf8'),bytes);
  store.saveSettings({voice:{enabled:true,provider:'gemini',endpoint:profiles.gemini.endpoint,audioModel:'gemini-3.5-flash-lite'},translation:{provider:'gemini',endpoint:profiles.gemini.endpoint,model:'gemini-3.8-flash',apiKey:'public-gemini-key'}});
  assert.equal(store.voiceService().provider,'gemini');assert.equal(store.voiceService().apiKeyEncrypted,'sealed:public-gemini-key');assert.equal(store.voiceService().audioModel,'gemini-3.5-flash-lite');
  store.saveSettings({translation:{provider:'google'}});
  assert.equal(store.voiceService().provider,'gemini');assert.equal(store.voiceService().apiKeyEncrypted,'sealed:public-gemini-key');
  store.saveSettings({voice:{enabled:true,provider:'openai',reuseTranslation:false,endpoint:'https://voice.invalid/v1',audioModel:'public-audio',apiKey:'public-voice-key'}});
  assert.equal(store.voiceService().endpoint,'https://voice.invalid/v1');assert.equal(store.voiceService().apiKeyEncrypted,'sealed:public-voice-key');
});

test('历史已保存Gemini语音配置仍可读取，但音频上传在网络和解密前明确失败',async t=>{
  const store=isolated(t);store.saveSettings({translation:{provider:'openai',endpoint:profiles.gemini.endpoint+'/openai',model:'public-gemini',apiKey:'public-key'}});
  const legacy=structuredClone(store.state);legacy.settings.voice.enabled=true;fs.writeFileSync(store.file,JSON.stringify(legacy));const bytes=fs.readFileSync(store.file,'utf8');
  const loaded=new Store(store.file,encode);assert.equal(loaded.state.settings.voice.enabled,true);assert.equal(fs.readFileSync(store.file,'utf8'),bytes);
  await assert.rejects(transcribeAudio(loaded.voiceService(),{data:new Uint8Array([1]),mimeType:'audio/wav',filename:'public.wav'},{decode:()=>assert.fail('不能解密无效ASR服务'),fetcher:()=>assert.fail('不能请求无效ASR服务')}),error=>error.code==='INVALID_CONFIG'&&/Gemini.*独立/.test(error.message));
  assert.equal(loaded.state.settings.translation.provider,'openai');assert.equal(loaded.state.settings.translation.endpoint,profiles.gemini.endpoint+'/openai');
});

test('原生Gemini缓存与旧兼容路径分离，空prompt也不能混用',()=>{
  const config={provider:'gemini',endpoint:profiles.gemini.endpoint,model:'gemini-3.8-flash',prompt:''};
  assert.notEqual(translationPromptIdentity(config),'');
  assert.notEqual(translationPromptIdentity(config),translationPromptIdentity({...config,provider:'openai'}));
  assert.notEqual(translationPromptIdentity(config),translationPromptIdentity({...config,model:'gemini-3.5-flash-lite'}));
});

test('旧语音跟随已保存地址而不迁移；明确服务商错配时不提供其他Key',()=>{
  const text={provider:'gemini',endpoint:profiles.gemini.endpoint,apiKeyEncrypted:'sealed:public-gemini'};
  const legacy={enabled:false,reuseTranslation:true,endpoint:'https://legacy-unused.invalid/v1',audioModel:'gpt-transcribe'};
  assert.equal(resolveVoiceService(legacy,text).endpoint,text.endpoint);assert.equal(legacy.endpoint,'https://legacy-unused.invalid/v1');
  const result=resolveVoiceService({...legacy,provider:'openai'},text);
  assert.equal(result.apiKeyEncrypted,'');assert.match(result.configurationError,/同一服务商和地址/);
});
