'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {translate:translateCore}=require('../src/core.cjs');
const {GoogleCooldown}=require('../src/google-cooldown.cjs');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
function harness(fetcher,core=translateCore){
  const start=source.indexOf('function translate(service,input,decode) {'),end=source.indexOf('\nlet win,store,',start);assert.ok(start>0&&end>start);
  const partitions=[],requests=[],scope={googleCooldown:new GoogleCooldown(),translateCore:core,session:{fromPartition(name,options){partitions.push({name,options});return{fetch:async(url,init)=>{requests.push({url,init});return fetcher(url,init);}};}}};
  vm.runInNewContext(source.slice(start,end)+';globalThis.run=translate;',scope);return{run:scope.run,partitions,requests};
}
test('Google生产入口使用非持久独立Chromium会话，保持参数且不附带账号cookie或API凭据',async()=>{
  let decoded=0;const h=harness(async()=>new Response(JSON.stringify([[['你好','Hello']]]),{headers:{'content-type':'application/json'}}));
  const controller=new AbortController(),result=await h.run({provider:'google',endpoint:'https://unused.invalid',apiKeyEncrypted:'private-fixture'},{text:'Hello',from:'en',to:'zh',signal:controller.signal},()=>{decoded++;throw Error('Google must not decode a key');});
  assert.equal(result.text,'你好');assert.equal(decoded,0);assert.equal(h.partitions.length,1);assert.equal(h.partitions[0].name,'flyme-google-translation');assert.equal(h.partitions[0].options.cache,false);assert.equal(h.partitions[0].name.startsWith('persist:'),false);
  const request=h.requests[0],url=new URL(request.url);assert.equal(url.origin,'https://translate.googleapis.com');assert.equal(url.pathname,'/translate_a/single');assert.equal(url.searchParams.get('q'),'Hello');assert.equal(url.searchParams.get('sl'),'en');assert.equal(url.searchParams.get('tl'),'zh-CN');assert.equal(request.init.credentials,'omit');assert.equal(request.init.redirect,'error');assert.equal(request.init.headers.Accept,'application/json');assert.equal(Object.hasOwn(request.init.headers,'Authorization'),false);assert.equal(JSON.stringify(request).includes('private-fixture'),false);
});
test('Google Chromium请求保留主动取消及响应校验，429仅沿原传输有界补试',async()=>{
  const h=harness((_url,init)=>new Promise((_resolve,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true}))),controller=new AbortController(),reason=Error('Public cancellation');
  const task=h.run({provider:'google'},{text:'Hello',from:'en',to:'zh',signal:controller.signal},String);controller.abort(reason);await assert.rejects(task,error=>error===reason);assert.equal(h.requests.length,1);
  const denied=harness(async()=>new Response('<html>invalid</html>'));
  await assert.rejects(denied.run({provider:'google'},{text:'Hello',from:'en',to:'zh'},String),/格式已变化/);
  assert.equal(denied.requests.length,1);
  let attempts=0;
  const limited=harness(async()=> ++attempts===1 ? new Response(null,{status:429,headers:{'Retry-After':'1'}}) : Response.json([[['你好','Hello']]]));
  assert.equal((await limited.run({provider:'google'},{text:'Hello',from:'en',to:'zh'},String)).text,'你好');
  assert.equal(attempts,2);assert.equal(limited.partitions.length,1);
  for(const request of limited.requests){assert.equal(request.url,limited.requests[0].url);assert.equal(request.init.credentials,'omit');}
});
test('OpenAI和其他服务保留原Core调用，不创建Chromium或改写网络选项',async()=>{
  const calls=[],h=harness(()=>assert.fail('Chromium must be unused'),(...args)=>{calls.push(args);return Promise.resolve({text:'Public result'});}),decode=value=>value;
  for(const provider of ['openai','libretranslate','none']){const config={provider},input={text:'Hello',from:'en',to:'zh'};await h.run(config,input,decode);assert.equal(calls.at(-1).length,3);assert.equal(calls.at(-1)[0],config);assert.equal(calls.at(-1)[1],input);assert.equal(calls.at(-1)[2],decode);}
  assert.equal(h.partitions.length,0);assert.equal(h.requests.length,0);
});
