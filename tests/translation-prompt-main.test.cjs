'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {translationPromptIdentity}=require('../src/core.cjs');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
function harness(){
  const calls=[],services={one:{provider:'openai',prompt:'Use formal language',endpoint:'https://one.invalid/v1',model:'one'},two:{provider:'openai',prompt:'Use casual language',endpoint:'https://two.invalid/v1',model:'two'},google:{provider:'google'}};
  const scope={readOnlyInspection:false,translationAttempts:new Map(),translationPromptIdentity,decode:value=>value,recordDiagnostic:()=>{},diagnosticErrorCode:()=>'',store:{state:{selectedId:'account',settings:{translation:{provider:'openai',prompt:'Translate concisely'},ai:{endpoint:'https://assistant.invalid/v1',model:'assistant',prompt:'assistant-only'},removeEndpoint:false}},translationService:(id,conversation)=>{calls.push({id,conversation});return services[conversation]||services.one;}},translate:async(service,input)=>{calls.push({service:JSON.parse(JSON.stringify(service)),text:input.text});return{text:'result'};}};
  const serviceStart=source.indexOf('async function withCurrentService('),serviceEnd=source.indexOf('function isForegroundView(',serviceStart);
  const start=source.indexOf('function translationCacheIdentity('),end=source.indexOf('async function exportConfiguration(',start);assert.ok(start>0&&end>start);vm.runInNewContext(source.slice(serviceStart,serviceEnd)+source.slice(start,end),scope);
  return {scope,calls,services};
}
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
