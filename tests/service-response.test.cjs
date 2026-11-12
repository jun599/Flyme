'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readJSONResponse,completionText,checkCompletionChoice,MAX_JSON_BYTES}=require('../src/service-response.cjs');
const {translate}=require('../src/core.cjs'),{listModels,askAIStream}=require('../src/openai-client.cjs');

test('JSON读取按UTF8字节限额且跨字节边界保留内容，读完释放锁',async()=>{
  const value={text:'公开🙂'},bytes=new TextEncoder().encode(JSON.stringify(value));let offset=0;
  const response=new Response(new ReadableStream({pull(controller){if(offset<bytes.length)controller.enqueue(bytes.slice(offset,++offset));else controller.close();}},{highWaterMark:0}));
  assert.deepEqual(await readJSONResponse(response,{maxBytes:bytes.length}),value);assert.equal(response.body.locked,false);
  const shorter=new Response(bytes);await assert.rejects(readJSONResponse(shorter,{maxBytes:bytes.length-1}),/响应过大/);assert.equal(shorter.body.locked,false);
  assert.equal(MAX_JSON_BYTES,2_000_000);
});
test('Content-Length过大不读取即取消；缺少或虚假小值仍由实际字节限制',async()=>{
  for(const declared of ['999999999',null,'1']){
    let pulls=0,cancelled=false;const body=new ReadableStream({pull(controller){pulls++;controller.enqueue(new Uint8Array(9).fill(32));},cancel(){cancelled=true;}},{highWaterMark:0});
    const response=new Response(body,{headers:declared===null?{}:{'content-length':declared}});await assert.rejects(readJSONResponse(response,{maxBytes:8}),/响应过大/);assert.equal(cancelled,true);assert.equal(response.body.locked,false);assert.equal(pulls,declared==='999999999'?0:1);
  }
});
test('无效UTF8、空body、截断JSON和非字节分片明确拒绝，不替换乱码或假成功',async()=>{
  const prefix=new TextEncoder().encode('{"text":"'),suffix=new TextEncoder().encode('"}'),invalid=new Uint8Array([...prefix,255,...suffix]);
  for(const response of [new Response(invalid),new Response(null,{status:204}),new Response(''),new Response('{"text":'),new Response(new ReadableStream({start(controller){controller.enqueue('not bytes');controller.close();}}))]){
    await assert.rejects(readJSONResponse(response,{invalidMessage:'public invalid JSON'}),/public invalid JSON/);if(response.body)assert.equal(response.body.locked,false);
  }
});
test('读取期间取消会中断不响应transport signal的停滞body，取消与释放锁均执行',async()=>{
  const controller=new AbortController(),reason=Error('public cancellation');let cancelled=false;
  const response=new Response(new ReadableStream({pull(){return new Promise(()=>{});},cancel(){cancelled=true;}},{highWaterMark:0}));
  const timer=setTimeout(()=>controller.abort(reason),5);try{await assert.rejects(readJSONResponse(response,{signal:controller.signal}),error=>error===reason);}finally{clearTimeout(timer);}
  assert.equal(cancelled,true);assert.equal(response.body.locked,false);
});
test('已经取消时不读取body仍取消它，cleanup拒绝不掩盖读取错误',async()=>{
  const controller=new AbortController();controller.abort(Error('public before read'));let pulls=0,cancelled=false;
  const response=new Response(new ReadableStream({pull(){pulls++;},cancel(){cancelled=true;}},{highWaterMark:0}));await assert.rejects(readJSONResponse(response,{signal:controller.signal}),/public before read/);assert.equal(pulls,0);assert.equal(cancelled,true);assert.equal(response.body.locked,false);
  const rejecting=new Response(new ReadableStream({pull(c){c.enqueue(new Uint8Array(9));},cancel(){return Promise.reject(Error('public cleanup detail'));}},{highWaterMark:0}));await assert.rejects(readJSONResponse(rejecting,{maxBytes:8}),/响应过大/);assert.equal(rejecting.body.locked,false);
});
for(const kind of ['google','libretranslate','openai','models','ai'])test(kind+' 自有总超时不会被调用方signal替代，body停滞仍取消且保留超时错误',async t=>{
  const original=AbortSignal.timeout;const requested=[];t.mock.method(AbortSignal,'timeout',ms=>{requested.push(ms);return original(5);});
  const controller=new AbortController();let cancelled=false,captured;
  const fetcher=async(_url,options)=>{captured=options.signal;return new Response(new ReadableStream({pull(){return new Promise(()=>{});},cancel(){cancelled=true;}},{highWaterMark:0}),{headers:{'content-type':'application/json'}});};
  const keeper=setTimeout(()=>{},500);try{
    const config={provider:kind,endpoint:'https://public.invalid/v1',model:'public'};
    const task=kind==='models'?listModels(config,{signal:controller.signal,fetcher}):kind==='ai'?askAIStream(config,[{role:'user',content:'Public question'}],{signal:controller.signal,fetcher}):translate(config,{text:'Public source',from:'en',to:'zh',signal:controller.signal},String,fetcher);
    await assert.rejects(task,error=>error.name==='TimeoutError');assert.equal(controller.signal.aborted,false);assert.equal(captured.aborted,true);assert.equal(cancelled,true);assert.deepEqual(requested,[kind==='google'||kind==='models'?20000:kind==='ai'?120000:45000]);
  }finally{clearTimeout(keeper);}
});
for(const kind of ['google','libretranslate','openai','models','ai'])test(kind+' HTTP失败不读取远端私密错误body并取消连接流',async()=>{
  let pulls=0,cancelled=false;const config={provider:kind,endpoint:'https://public.invalid/v1',model:'public'};
  const fetcher=async()=>new Response(new ReadableStream({pull(controller){pulls++;controller.enqueue(new TextEncoder().encode('remote private detail'));},cancel(){cancelled=true;}},{highWaterMark:0}),{status:429});
  const task=kind==='models'?listModels(config,{fetcher}):kind==='ai'?askAIStream(config,[{role:'user',content:'Public question'}],{fetcher}):translate(config,{text:'Public source',from:'en',to:'zh'},String,fetcher);
  await assert.rejects(task,error=>/429/.test(error.message)&&!error.message.includes('remote private detail'));assert.equal(pulls,0);assert.equal(cancelled,true);
});
test('Google响应头前的自有超时保留TimeoutError，不改写成普通网络故障或重试',async t=>{
  const original=AbortSignal.timeout;const requested=[];t.mock.method(AbortSignal,'timeout',ms=>{requested.push(ms);return original(5);});
  const controller=new AbortController();let calls=0,captured;
  const fetcher=(_url,options)=>{calls++;captured=options.signal;return new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));};
  const keeper=setTimeout(()=>{},500);try{
    const task=translate({provider:'google'},{text:'Public source',from:'en',to:'zh',signal:controller.signal},String,fetcher);
    await assert.rejects(task,error=>error===captured.reason&&error.name==='TimeoutError');
    assert.equal(controller.signal.aborted,false);assert.equal(captured.aborted,true);assert.equal(calls,1);assert.deepEqual(requested,[20000]);
  }finally{clearTimeout(keeper);}
});
test('Google响应头前的主动取消保持原原因，普通连接失败仍不给出远端私密细节',async()=>{
  const controller=new AbortController(),reason=Error('Public explicit cancellation');let calls=0;
  const task=translate({provider:'google'},{text:'Public source',from:'en',to:'zh',signal:controller.signal},String,(_url,options)=>{calls++;return new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));});
  controller.abort(reason);await assert.rejects(task,error=>error===reason);assert.equal(calls,1);
  await assert.rejects(translate({provider:'google'},{text:'Public source',from:'en',to:'zh'},String,async()=>{throw new TypeError('remote private connection detail');}),error=>/无法连接 Google/.test(error.message)&&!error.message.includes('remote private'));
});
test('完成状态检查拒绝明确失败，保留stop、缺省/null及既有兼容终止标记',()=>{
  for(const reason of ['length','content_filter','tool_calls','function_call'])assert.throws(()=>completionText({choices:[{finish_reason:reason,message:{content:'partial'}}]}));
  for(const reason of [undefined,null,'stop','compatible-end']){assert.doesNotThrow(()=>checkCompletionChoice({finish_reason:reason}));assert.equal(completionText({choices:[{finish_reason:reason,message:{content:'Public complete'}}]}),'Public complete');}
  assert.throws(()=>completionText({error:{message:'remote private detail'},choices:[{message:{content:'partial'}}]}),error=>!error.message.includes('remote private detail'));
});

test('共享OpenAI完成读取显式识别拒答，默认JSON读取保留原错语义且AI调用可指定固定码',async()=>{
  assert.throws(()=>completionText({choices:[{message:{content:'Public content',refusal:'PRIVATE_PUBLIC_REFUSAL'},finish_reason:'stop'}]}),error=>error.code==='AI_REFUSED'&&!error.message.includes('PRIVATE_PUBLIC_REFUSAL'));
  assert.throws(()=>completionText({choices:[{message:{content:'partial'},finish_reason:'length'}]}),error=>error.code==='AI_LIMIT');
  await assert.rejects(readJSONResponse(new Response('{'),{invalidMessage:'Public invalid JSON'}),error=>error.message==='Public invalid JSON'&&!Object.hasOwn(error,'code'));
  await assert.rejects(readJSONResponse(new Response('{'),{invalidMessage:'Public invalid JSON',invalidCode:'AI_INVALID_RESPONSE'}),error=>error.code==='AI_INVALID_RESPONSE');
  await assert.rejects(readJSONResponse(new Response('123'),{maxBytes:2,tooLargeCode:'AI_LIMIT'}),error=>error.code==='AI_LIMIT');
  await assert.rejects(translate({provider:'openai',endpoint:'https://public.invalid/v1',model:'public'},{text:'Public source',from:'en',to:'zh'},String,async()=>Response.json({choices:[{message:{content:null,refusal:'PRIVATE_PUBLIC_REFUSAL'},finish_reason:'stop'}]})),error=>error.code==='AI_REFUSED'&&!error.message.includes('PRIVATE_PUBLIC_REFUSAL'));
});

test('JSON可选readError只转换实际读取拒绝，默认保持原错误；获取/解析异常不冒充读流故障',async()=>{
  const original=new Error('PRIVATE_PUBLIC_READ_DETAIL'),failed=()=>new Response(new ReadableStream({pull(controller){controller.error(original);}}));let conversions=0;
  await assert.rejects(readJSONResponse(failed()),error=>error===original);
  const readError=()=>{conversions++;return Object.assign(new Error('Public transport read failed'),{code:'AI_NETWORK'});};
  await assert.rejects(readJSONResponse(failed(),{readError}),error=>error.code==='AI_NETWORK'&&!error.message.includes(original.message));assert.equal(conversions,1);
  await assert.rejects(readJSONResponse(new Response('{'),{readError,invalidCode:'AI_INVALID_RESPONSE'}),error=>error.code==='AI_INVALID_RESPONSE');assert.equal(conversions,1);
  const response=Response.json({public:true}),reader=response.body.getReader();
  try{await assert.rejects(readJSONResponse(response,{readError}),error=>error.code==='ERR_INVALID_STATE');assert.equal(conversions,1);}
  finally{reader.releaseLock();await response.body.cancel();}
});
