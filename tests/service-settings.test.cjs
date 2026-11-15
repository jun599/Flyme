'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create,normalizedDraft,CUSTOM_MODEL}=require('../src/renderer/service-settings.js');
const config=require('../src/service-config.js');

// Bounded native-select semantics: assigning an absent option cannot preserve its value.
class Node{
  constructor(tag='INPUT',id=''){this.tagName=tag;this.id=id;this.children=[];this._value='';this.disabled=false;this.hidden=false;this.textContent='';this.attributes={};const classes=new Set();this.classList={add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name)};}
  get value(){return this.tagName==='SELECT'&&!this.children.some(node=>node.value===this._value)?'':this._value;}
  set value(value){this._value=String(value);}
  append(node){this.children.push(node);}
  replaceChildren(...nodes){this.children=nodes;this._value=nodes[0]?.value||'';}
  setAttribute(name,value){this.attributes[name]=value;}
  querySelector(selector){const match=selector.match(/option\[value="(.+)"\]/);return match?this.children.find(node=>node.value===match[1])||null:null;}
  focus(){this.focused=true;}
}
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function fixture(overrides={}){
  const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,new Node(/setting-(translation|ai|voice)-(provider|model)$/.test(id)?'SELECT':'INPUT',id));return nodes.get(id);};
  const document={getElementById:node,createElement:tag=>new Node(tag.toUpperCase())};
  for(const kind of ['translation','ai','voice']){
    const profile=node(`setting-${kind}-provider`);
    for(const value of [...(kind==='translation'?['none','google']:[]),'openai','gemini','custom']){const option=new Node('OPTION');option.value=value;profile.append(option);}
  }
  const calls=[],handlers=new Map();let edits=0;
  const controller=create({document,config,onEdit:()=>edits++,invoke:async(action,payload)=>{calls.push({action,payload:structuredClone(payload)});return handlers.has(action)?handlers.get(action)(payload):['listModels','voiceModels'].includes(action)?{models:['public-a','public-b']}:action==='testVoice'?{transcript:'Public sample transcript',translation:'公开样本译文',elapsedMs:5}:{text:'公开测试结果',elapsedMs:5};}});
  const settings={translation:{provider:'openai',endpoint:'http://127.0.0.1:23456/v1',model:'saved-translation',prompt:'',hasApiKey:true},ai:{endpoint:'http://127.0.0.1:23456/ai',model:'saved-ai',hasApiKey:true},voice:{enabled:false,reuseTranslation:true,endpoint:'',audioModel:'gpt-transcribe',hasApiKey:false},...overrides};
  controller.fill(settings);controller.bind();
  function edit(id,value){if(typeof value==='boolean')node(id).checked=value;else node(id).value=value;controller.handleInput({target:node(id)});}
  function profile(kind,value){edit(`setting-${kind}-provider`,value);node(`setting-${kind}-provider`).onchange();}
  return {controller,node,settings,calls,handlers,edit,profile,edits:()=>edits};
}

test('初次填充不联网，未知已存模型完整保留，普通保存不要求测试',()=>{
  const f=fixture();assert.equal(f.calls.length,0);assert.equal(f.node('setting-translation-provider').value,'custom');assert.equal(f.node('setting-translation-endpoint').readOnly,false);
  assert.equal(f.node('setting-translation-model').value,'saved-translation');assert.equal(f.controller.read('ai').model,'saved-ai');assert.doesNotThrow(()=>f.controller.assertCanSave());
  f.controller.handleInput({target:{id:'setting-theme'}});f.controller.fill({...f.settings,theme:'dark'},{saved:true});assert.equal(f.calls.length,0);assert.doesNotThrow(()=>f.controller.assertCanSave());
});

test('仅改翻译或普通设置保持旧AI缺省provider，不废弃在途AI测试',async()=>{
  for(const endpoint of [config.profiles.openai.endpoint,'http://127.0.0.1:23456/legacy','https://generativelanguage.googleapis.com/v1beta/openai']){
    const ai={endpoint,model:'saved-ai',hasApiKey:true},f=fixture({ai}),before=JSON.stringify(ai),held=deferred();
    assert.equal(Object.hasOwn(normalizedDraft('ai',ai),'provider'),false);assert.equal(Object.hasOwn(f.controller.read('ai'),'provider'),false);
    f.handlers.set('testAI',()=>held.promise);const pending=f.controller.test('ai');f.edit('setting-translation-prompt','new public preference');await f.controller.test('translation');f.controller.assertCanSave();
    const submittedAI=f.controller.read('ai');assert.deepEqual(submittedAI,{endpoint,model:'saved-ai',apiKey:''});
    const saved={...f.settings,translation:{...f.settings.translation,prompt:'new public preference'}};f.controller.fill(saved,{preserveDraft:true});f.controller.fill(saved,{saved:true});
    assert.equal(f.node('ai-test').disabled,true);assert.equal(JSON.stringify(saved.ai),before);assert.equal(Object.hasOwn(f.controller.read('ai'),'provider'),false);
    f.controller.handleInput({target:{id:'setting-theme'}});f.controller.fill({...saved,theme:'dark'},{saved:true});assert.doesNotThrow(()=>f.controller.assertCanSave());assert.equal(Object.hasOwn(f.controller.read('ai'),'provider'),false);
    held.resolve({text:'Public legacy AI result'});assert.equal(await pending,true);assert.match(f.node('ai-test-result').textContent,/Public legacy AI result/);
  }
});

test('只有明确选择AI服务才持久化provider，已有显式provider继续保留',async()=>{
  for(const profile of ['openai','gemini','custom']){
    const f=fixture();f.profile('ai',profile);assert.equal(f.controller.read('ai').provider,profile==='gemini'?'gemini':'openai');
    const model=profile==='custom'?'saved-ai':config.getModels({kind:'ai',provider:profile})[0];f.edit('setting-ai-model',model);await f.controller.test('ai');f.controller.assertCanSave();
    const saved={...f.settings,ai:{...f.controller.read('ai'),hasApiKey:true}};f.controller.fill(saved,{preserveDraft:true});f.controller.fill(saved,{saved:true});assert.equal(f.controller.read('ai').provider,profile==='gemini'?'gemini':'openai');assert.equal(fixture(saved).controller.read('ai').provider,profile==='gemini'?'gemini':'openai');
  }
});

test('官方服务自动只读地址，Gemini原生provider持久化；改址清未保存Key且不选第一模型',()=>{
  const f=fixture();f.edit('setting-translation-key','public-old-key');f.profile('translation','gemini');
  assert.equal(f.node('setting-translation-endpoint').value,config.profiles.gemini.endpoint);assert.equal(f.node('setting-translation-endpoint').readOnly,true);assert.equal(f.node('setting-translation-key').value,'');assert.equal(f.controller.read('translation').provider,'gemini');assert.equal(f.controller.read('translation').model,'');assert.equal(f.calls.length,0);assert.equal(f.node('setting-voice-provider').value,'gemini');
  f.edit('setting-translation-key','public-gemini-key');f.profile('translation','custom');assert.equal(f.node('setting-translation-key').value,'public-gemini-key');assert.equal(f.node('setting-translation-endpoint').readOnly,false);
  f.edit('setting-translation-endpoint','http://127.0.0.1:23456/other');assert.equal(f.node('setting-translation-key').value,'');assert.match(f.node('translation-test-result').textContent,/重新填写对应 Key/);
});

test('Google和none保留已有自购服务字段，停用无需测试',()=>{
  const f=fixture();f.profile('translation','google');assert.equal(f.controller.read('translation').endpoint,f.settings.translation.endpoint);assert.equal(f.controller.read('translation').model,'saved-translation');assert.equal(f.node('setting-translation-prompt').disabled,true);assert.throws(()=>f.controller.assertCanSave(),/先测试/);
  f.profile('translation','custom');assert.equal(f.controller.read('translation').model,'saved-translation');assert.doesNotThrow(()=>f.controller.assertCanSave());f.profile('translation','none');assert.doesNotThrow(()=>f.controller.assertCanSave());
});

test('模型列表只由交互读取，保留当前模型；失败保留选项，自定义模型作为真实草稿',async()=>{
  const f=fixture();assert.equal(await f.controller.loadModels('translation'),true);assert.equal(f.calls[0].action,'listModels');assert.equal(f.calls[0].payload.draft.model,'saved-translation');assert.equal(f.node('setting-translation-model').value,'saved-translation');
  assert.equal(await f.controller.loadModels('translation'),false);assert.equal(f.calls.length,1);
  f.edit('setting-translation-key','new-public-key');f.handlers.set('listModels',()=>{throw new Error('HTTP 404');});const before=f.node('setting-translation-model').children.map(option=>option.value);assert.equal(await f.controller.loadModels('translation'),false);assert.deepEqual(f.node('setting-translation-model').children.map(option=>option.value),before);assert.match(f.node('translation-model-list-status').textContent,/HTTP 404.*保留当前模型/);
  f.edit('setting-translation-model',CUSTOM_MODEL);assert.equal(f.node('translation-custom-model-field').hidden,false);f.edit('setting-translation-custom-model',' custom-public-model ');assert.equal(f.controller.read('translation').model,'custom-public-model');
});

test('空模型列表不误选第一项；迟到旧地址列表不能覆写当前服务',async()=>{
  const f=fixture(),old=deferred();f.handlers.set('listModels',()=>old.promise);const pending=f.controller.loadModels('ai');f.edit('setting-ai-endpoint','http://127.0.0.1:23456/new');f.handlers.set('listModels',()=>({models:[]}));await f.controller.loadModels('ai');old.resolve({models:['wrong-old-model']});await pending;
  assert.equal(f.node('setting-ai-model').value,'saved-ai');assert.ok(!f.node('setting-ai-model').children.some(option=>option.value==='wrong-old-model'));assert.match(f.node('ai-model-list-status').textContent,/未列出适用模型/);
});

test('测试当前草稿不保存；每个服务独立通过后才允许改变配置',async()=>{
  const f=fixture();f.edit('setting-translation-prompt','new public preference');f.edit('setting-ai-model',CUSTOM_MODEL);f.edit('setting-ai-custom-model','new-public-ai');assert.throws(()=>f.controller.assertCanSave(),/翻译/);
  assert.equal(await f.controller.test('translation'),true);assert.match(f.node('translation-test-result').textContent,/测试成功.*尚未保存/);assert.equal(f.calls[0].payload.draft.prompt,'new public preference');assert.equal(f.settings.translation.prompt,'');assert.throws(()=>f.controller.assertCanSave(),/AI/);
  assert.equal(await f.controller.test('ai'),true);assert.doesNotThrow(()=>f.controller.assertCanSave());assert.equal(f.calls.some(call=>call.action==='saveSettings'),false);
  f.edit('setting-translation-prompt','another public preference');assert.throws(()=>f.controller.assertCanSave(),/翻译/);
});

test('旧测试成功/失败/finally不能覆盖新测试；失败保留草稿并禁止保存',async()=>{
  const f=fixture(),old=deferred(),next=deferred();f.edit('setting-ai-key','public-key-a');f.handlers.set('testAI',()=>old.promise);const first=f.controller.test('ai');f.edit('setting-ai-key','public-key-b');f.handlers.set('testAI',()=>next.promise);const second=f.controller.test('ai');
  old.reject(new Error('old failure'));assert.equal(await first,false);assert.equal(f.node('ai-test').disabled,true);assert.match(f.node('ai-test-result').textContent,/正在使用/);
  next.resolve({text:'new public response'});assert.equal(await second,true);assert.equal(f.node('ai-test').disabled,false);assert.match(f.node('ai-test-result').textContent,/new public response/);
  f.edit('setting-ai-key','public-key-c');f.handlers.set('testAI',()=>({text:'  '}));assert.equal(await f.controller.test('ai'),false);assert.match(f.node('ai-test-result').textContent,/测试失败/);assert.equal(f.node('setting-ai-key').value,'public-key-c');assert.throws(()=>f.controller.assertCanSave(),/AI/);
});

test('主题和语音保存不废弃进行中的文字测试，真正服务更改才失效',async()=>{
  const f=fixture(),held=deferred();f.handlers.set('testTranslation',()=>held.promise);const pending=f.controller.test('translation');f.controller.handleInput({target:{id:'setting-voice-model'}});f.controller.fill({...f.settings,voice:{audioModel:'other'}},{saved:true});assert.equal(f.node('translation-test').disabled,true);held.resolve({text:'public continued response'});assert.equal(await pending,true);assert.match(f.node('translation-test-result').textContent,/public continued response/);
  const stale=deferred();f.handlers.set('testTranslation',()=>stale.promise);const old=f.controller.test('translation');f.edit('setting-translation-prompt','unsaved public preference');const next={...f.settings,translation:{...f.settings.translation,model:'external-public-model'}};f.controller.fill(next,{preserveDraft:true});assert.equal(f.node('setting-translation-prompt').value,'unsaved public preference');stale.resolve({text:'stale response'});assert.equal(await old,false);assert.doesNotMatch(f.node('translation-test-result').textContent,/stale response/);assert.throws(()=>f.controller.assertCanSave(),/翻译/);
});

test('成功保存后密钥不回显，重启恢复已存模型与官方预设',async()=>{
  const f=fixture();f.profile('ai','gemini');f.edit('setting-ai-model',config.getModels({kind:'ai',provider:'gemini'})[0]);f.edit('setting-ai-key','public-new-key');await f.controller.test('ai');f.controller.assertCanSave();
  const saved={...f.settings,ai:{provider:'gemini',endpoint:config.profiles.gemini.endpoint,model:config.getModels({kind:'ai',provider:'gemini'})[0],hasApiKey:true}};f.controller.fill(saved,{preserveDraft:true});f.controller.fill(saved,{saved:true});assert.equal(f.node('setting-ai-key').value,'');assert.match(f.node('ai-test-result').textContent,/已保存/);assert.doesNotThrow(()=>f.controller.assertCanSave());
  const restarted=fixture(saved);assert.equal(restarted.node('setting-ai-provider').value,'gemini');assert.equal(restarted.node('setting-ai-model').value,config.getModels({kind:'ai',provider:'gemini'})[0]);assert.equal(restarted.node('setting-ai-endpoint').readOnly,true);assert.equal(restarted.calls.length,0);
});

test('保存回填后端归一化地址，无新Key也不误拦下一次普通设置保存',async()=>{
  const f=fixture({translation:{provider:'openai',endpoint:'https://public.invalid/v1',model:'public-model',prompt:'',hasApiKey:false}});
  f.edit('setting-translation-endpoint','https://PUBLIC.invalid:443/v1');assert.equal(await f.controller.test('translation'),true);f.controller.assertCanSave();
  f.controller.fill(f.settings,{preserveDraft:true});f.controller.fill(f.settings,{saved:true});
  assert.equal(f.node('setting-translation-endpoint').value,'https://public.invalid/v1');assert.doesNotThrow(()=>f.controller.assertCanSave());
  f.controller.handleInput({target:{id:'setting-theme'}});assert.doesNotThrow(()=>f.controller.assertCanSave());
});

test('三类官方服务未填写Key也立即展示适用目录，官方不出现自定义模型入口',()=>{
  for(const kind of ['translation','ai','voice'])for(const provider of ['openai','gemini']){
    const service={provider,endpoint:config.profiles[provider].endpoint,model:'',prompt:'',enabled:false,reuseTranslation:false,audioModel:'',hasApiKey:false};
    const f=fixture({[kind]:service}),values=f.node(`setting-${kind}-model`).children.map(option=>option.value);
    assert.ok(config.getModels({kind,provider}).every(model=>values.includes(model)),`${kind}/${provider} catalogue`);assert.ok(!values.includes(CUSTOM_MODEL));assert.equal(f.node(`setting-${kind}-endpoint`).readOnly,true);assert.equal(f.calls.length,0);assert.equal(f.controller.read(kind).provider,provider);
  }
});

test('Google隐藏整个无关字段并保留API配置，旧Google兼容端点不迁移成原生Gemini',()=>{
  const endpoint='https://generativelanguage.googleapis.com/v1beta/openai',f=fixture({translation:{provider:'openai',endpoint,model:'old-compatible-model',hasApiKey:true}});
  assert.equal(f.node('setting-translation-provider').value,'custom');assert.equal(f.controller.read('translation').provider,'openai');assert.equal(f.controller.read('translation').endpoint,endpoint);
  f.profile('translation','google');for(const id of ['translation-model-field','translation-endpoint-field','translation-key-field','translation-prompt-field','translation-prompt-controls','translation-model-list-status','translation-key-status'])assert.equal(f.node(id).hidden,true,id);
  assert.equal(f.controller.read('translation').endpoint,endpoint);assert.equal(f.controller.read('translation').model,'old-compatible-model');
});

test('模型验证只合并适用能力，保留官方已存旧模型并拒绝图片/语音输出模型',async()=>{
  const f=fixture({ai:{provider:'gemini',endpoint:config.profiles.gemini.endpoint,model:'old-gemini-model',hasApiKey:true}});f.handlers.set('listModels',()=>({models:['gemini-3.8-flash','gemini-image-model','gemini-tts-model']}));
  await f.controller.loadModels('ai');const values=f.node('setting-ai-model').children.map(option=>option.value);assert.equal(f.node('setting-ai-model').value,'old-gemini-model');assert.ok(values.includes('gemini-3.8-flash'));assert.ok(!values.includes('gemini-image-model'));assert.ok(!values.includes('gemini-tts-model'));assert.ok(!values.includes(CUSTOM_MODEL));
});

test('旧语音复用只展示有效地址，普通保存与只换模型不隐式升级旧协议',async()=>{
  const f=fixture({voice:{enabled:false,reuseTranslation:true,endpoint:'http://127.0.0.1:23456/independent-old',audioModel:'old-audio',hasApiKey:false}});
  assert.equal(f.node('setting-voice-endpoint').value,f.settings.translation.endpoint);assert.equal(f.controller.read('voice').endpoint,'http://127.0.0.1:23456/independent-old');assert.equal(f.controller.read('voice').provider,undefined);assert.doesNotThrow(()=>f.controller.assertCanSave());
  f.edit('setting-voice-model',CUSTOM_MODEL);f.edit('setting-voice-custom-model','new-audio');assert.equal(f.controller.read('voice').provider,undefined);assert.throws(()=>f.controller.assertCanSave(),/语音/);await f.controller.test('voice');assert.doesNotThrow(()=>f.controller.assertCanSave());
  const submitted=f.calls.find(call=>call.action==='testVoice').payload;assert.equal(submitted.draft.provider,undefined);assert.equal(submitted.draft.audioModel,'new-audio');assert.equal(submitted.translationDraft.endpoint,f.settings.translation.endpoint);
  const independent=fixture({voice:{enabled:false,reuseTranslation:false,endpoint:config.profiles.gemini.endpoint,audioModel:'gemini-3.8-flash'}});assert.equal(independent.node('setting-voice-provider').value,'gemini');assert.equal(independent.controller.read('voice').provider,undefined);assert.doesNotThrow(()=>independent.controller.assertCanSave());
});

test('语音独立服务不复制文字地址模型，停用不gate而重新启用须测试',async()=>{
  const f=fixture({voice:{provider:'gemini',enabled:true,reuseTranslation:false,endpoint:config.profiles.gemini.endpoint,audioModel:'gemini-3.8-flash',hasApiKey:true}});
  assert.equal(f.controller.read('voice').endpoint,config.profiles.gemini.endpoint);assert.equal(f.controller.read('voice').audioModel,'gemini-3.8-flash');assert.equal(f.node('voice-key-field').hidden,false);
  f.edit('setting-voice-enabled',false);assert.doesNotThrow(()=>f.controller.assertCanSave());const saved={...f.settings,voice:{...f.settings.voice,enabled:false}};f.controller.fill(saved,{preserveDraft:true});f.controller.fill(saved,{saved:true});f.edit('setting-voice-enabled',true);assert.throws(()=>f.controller.assertCanSave(),/语音/);assert.equal(await f.controller.test('voice'),true);assert.doesNotThrow(()=>f.controller.assertCanSave());
});

test('语音转写成功与文字翻译失败分开显示，文字改动不让转写结果冒充新译文',async()=>{
  const f=fixture();f.edit('setting-voice-model',CUSTOM_MODEL);f.edit('setting-voice-custom-model','public-voice-model');f.handlers.set('testVoice',()=>({transcript:'Public transcript',translationError:'HTTP 503'}));assert.equal(await f.controller.test('voice'),true);assert.match(f.node('voice-test-status').textContent,/转写测试成功.*文字翻译失败.*HTTP 503/);assert.equal(f.node('voice-test-status').classList.contains('test-failed'),false);assert.doesNotThrow(()=>f.controller.assertCanSave());
  const held=deferred();f.handlers.set('testVoice',()=>held.promise);const pending=f.controller.test('voice');f.edit('setting-translation-prompt','new preference');held.resolve({transcript:'Second public transcript',translation:'old translation'});assert.equal(await pending,true);assert.match(f.node('voice-test-status').textContent,/文字翻译设置已更改/);assert.doesNotMatch(f.node('voice-test-status').textContent,/old translation/);
});

test('复用凭据更改使旧语音结果失效，但关闭的旧语音不阻断文字保存',async()=>{
  const f=fixture(),held=deferred();f.handlers.set('testVoice',()=>held.promise);const pending=f.controller.test('voice');f.edit('setting-translation-key','new-public-key');held.resolve({transcript:'stale transcript',translation:'stale translation'});assert.equal(await pending,false);assert.doesNotMatch(f.node('voice-test-status').textContent,/stale transcript/);
  await f.controller.test('translation');assert.doesNotThrow(()=>f.controller.assertCanSave());
  f.edit('setting-voice-enabled',true);assert.throws(()=>f.controller.assertCanSave(),/语音/);f.handlers.set('testVoice',()=>({transcript:'Current transcript'}));await f.controller.test('voice');assert.doesNotThrow(()=>f.controller.assertCanSave());
});

test('真实页面入口加载共享配置，删除读取按钮并保留账号快捷栏datalist',()=>{
  const fs=require('node:fs'),page=fs.readFileSync(require.resolve('../src/renderer/index.html'),'utf8'),app=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');
  const ids=[...page.matchAll(/\sid="([^"]+)"/g)].map(match=>match[1]);assert.equal(new Set(ids).size,ids.length,'Page IDs must remain unique, including the existing AI status banner');
  assert.ok(page.indexOf('src="../service-config.js"')<page.indexOf('src="service-settings.js"'));assert.ok(page.indexOf('src="service-settings.js"')<page.indexOf('src="app.js"'));
  for(const kind of ['translation','ai']){assert.match(page,new RegExp('<select id="setting-'+kind+'-model"'));assert.doesNotMatch(page,new RegExp('id="'+kind+'-models-load"'));assert.match(page,new RegExp('<datalist id="'+kind+'-models"'));}
  assert.match(app,/serviceSettings\.assertCanSave\(\)/);assert.match(app,/translation:serviceSettings\.read\('translation'\),ai:serviceSettings\.read\('ai'\)/);
  assert.match(app,/voice:serviceSettings\.read\('voice'\)/);assert.match(page,/<select id="setting-voice-model"/);assert.doesNotMatch(page,/id="voice-models-read"/);assert.doesNotMatch(app,/function voiceServiceAction|function invalidateVoiceTools/);
});
