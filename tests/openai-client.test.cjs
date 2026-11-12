'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {askAIStream,listModels}=require('../src/openai-client.cjs');
const config={endpoint:'https://api.example.test/v1',model:'user-selected-model',apiKeyEncrypted:'encrypted'};
const messages=[{role:'user',content:'Public fixture'}];
function stream(parts) {return new Response(new ReadableStream({start(controller){const bytes=new TextEncoder().encode(parts);for(let i=0;i<bytes.length;i+=7)controller.enqueue(bytes.slice(i,i+7));controller.close();}}),{headers:{'Content-Type':'text/event-stream'}});}
test('OpenAI SSE增量跨UTF8边界、空usage块与结束标记，密钥仅在请求鉴权',async()=>{
  const deltas=[];
  const result=await askAIStream(config,messages,{decode:()=> 'fixture-key',onDelta:e=>deltas.push(e.text),fetcher:async(url,options)=>{
    assert.equal(url,'https://api.example.test/v1/chat/completions');assert.equal(options.headers.Authorization,'Bearer fixture-key');
    assert.deepEqual(JSON.parse(options.body),{model:config.model,messages,stream:true,store:false});
    return stream('data: {"choices":[{"index":0,"delta":{"content":"你好"}}]}\r\n\r\ndata: {"choices":[{"index":0,"delta":{"content":" world"},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{}}\n\ndata: [DONE]\n\n');
  }});
  assert.equal(result.text,'你好 world');assert.deepEqual(deltas,['你好','你好 world']);
});
test('不完整流、服务错误、取消不返回假成功，JSON同响应兼容无需重复请求',async()=>{
  await assert.rejects(askAIStream(config,messages,{fetcher:async()=>stream('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n')}),/提前结束/);
  await assert.rejects(askAIStream(config,messages,{fetcher:async()=>new Response('{}',{status:401})}),/401/);
  const abort=new AbortController();abort.abort();
  await assert.rejects(askAIStream(config,messages,{signal:abort.signal,fetcher:async()=>stream('data: [DONE]\n\n')}));
  let requests=0;assert.equal((await askAIStream(config,messages,{fetcher:async()=>{requests++;return Response.json({choices:[{message:{content:'one response'}}]});}})).text,'one response');assert.equal(requests,1);
});
test('模型列表读取实际返回ID，不预设付费模型能力',async()=>{
  const result=await listModels({...config,endpoint:config.endpoint+'/chat/completions'},{fetcher:async(url)=>{assert.equal(url,'https://api.example.test/v1/models');return Response.json({data:[{id:'model-b'},{id:'model-a'},{id:'model-a'},{}]});}});
  assert.deepEqual(result,{models:['model-a','model-b']});
});
test('智能回复提示与引用上下文分层传入，同一请求且不修改调用方历史',async()=>{
  const original=structuredClone(messages);
  const result=await askAIStream(config,messages,{system:'Draft one reply from quoted context.',fetcher:async(_url,options)=>{
    assert.deepEqual(JSON.parse(options.body).messages,[{role:'system',content:'Draft one reply from quoted context.'},...original]);
    return Response.json({choices:[{message:{content:'A draft only'}}]});
  }});
  assert.equal(result.text,'A draft only');assert.deepEqual(messages,original);
});

for(const [reason,message]of [['length',/截断/],['content_filter',/过滤/],['tool_calls',/工具调用/],['function_call',/工具调用/]])test('JSON与SSE明确未完成状态 '+reason+' 都拒绝，不返回部分回答',async()=>{
  const delta=[],json={choices:[{index:0,finish_reason:reason,message:{content:'Public partial answer'}}]};
  await assert.rejects(askAIStream(config,messages,{onDelta:value=>delta.push(value),fetcher:async()=>Response.json(json)}),message);assert.deepEqual(delta,[]);
  await assert.rejects(askAIStream(config,messages,{fetcher:async()=>stream('data: '+JSON.stringify({choices:[{index:0,finish_reason:reason,delta:{content:'Public partial answer'}}]})+'\n\ndata: [DONE]\n\n')}),message);
});
test('JSON兼容未带finish_reason与明确stop，合法UTF8文本保持完整',async()=>{
  for(const reason of [undefined,null,'stop']){
    const text='Public answer 你好',response={choices:[{message:{content:text},...(reason===undefined?{}:{finish_reason:reason})}]};
    assert.equal((await askAIStream(config,messages,{fetcher:async()=>Response.json(response)})).text,text);
  }
});
for(const kind of ['models','ai'])test(kind+' JSON超过2MB时停止读取并取消流，不完整缓冲8MiB',async()=>{
  let bytes=0,cancelled=false,eof=false;
  const response=new Response(new ReadableStream({pull(controller){if(bytes<8*1024*1024){bytes+=65536;controller.enqueue(new Uint8Array(65536).fill(32));}else{eof=true;controller.close();}},cancel(){cancelled=true;}},{highWaterMark:0}),{headers:{'content-type':'application/json','content-length':'1'}});
  const operation=kind==='models'?listModels(config,{fetcher:async()=>response}):askAIStream(config,messages,{fetcher:async()=>response});
  await assert.rejects(operation,/响应过大/);assert.ok(bytes<8*1024*1024);assert.equal(eof,false);assert.equal(cancelled,true);
});

test('SSE MIME按标准essence归一化，JSON兼容与非法类型释放保持明确',async()=>{
  const raw='data: '+JSON.stringify({choices:[{index:0,delta:{content:'Public reply'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n';
  for(const type of ['Text/Event-Stream; charset=UTF-8','TEXT/EVENT-STREAM']){
    assert.equal((await askAIStream(config,messages,{fetcher:async()=>new Response(raw,{headers:{'content-type':type}})})).text,'Public reply');
  }
  assert.equal((await askAIStream(config,messages,{fetcher:async()=>new Response(JSON.stringify({choices:[{message:{content:'Public JSON'}}]}))})).text,'Public JSON');
  let cancelled=false;const response=new Response(new ReadableStream({cancel(){cancelled=true;}},{highWaterMark:0}),{headers:{'content-type':'not a valid MIME'}});
  await assert.rejects(askAIStream(config,messages,{fetcher:async()=>response}),error=>error.code==='AI_INVALID_RESPONSE');assert.equal(cancelled,true);
});

test('JSON与SSE拒答统一拒绝，不把拒答正文交给增量回填',async()=>{
  for(const content of [null,'','Public content alongside refusal'])for(const mode of ['json','sse']){
    const deltas=[],choice={index:0,finish_reason:'stop',...(mode==='json'?{message:{content,refusal:'PRIVATE_PUBLIC_FIXTURE_REFUSAL'}}:{delta:{content,refusal:'PRIVATE_PUBLIC_FIXTURE_REFUSAL'}})};
    const response=mode==='json'?Response.json({choices:[choice]}):stream('data: '+JSON.stringify({choices:[choice]})+'\n\ndata: [DONE]\n\n');
    await assert.rejects(askAIStream(config,messages,{onDelta:value=>deltas.push(value),fetcher:async()=>response}),error=>error.code==='AI_REFUSED'&&!error.message.includes('PRIVATE_PUBLIC_FIXTURE_REFUSAL'));
    assert.deepEqual(deltas,[]);
  }
});

test('reasoning不当回复，终止标记和正式文本的完整性边界不放宽',async()=>{
  const reasoning='data: '+JSON.stringify({choices:[{index:0,delta:{reasoning_content:'PRIVATE_PUBLIC_REASONING'}}]})+'\n\n';
  const answer=reasoning+'data: '+JSON.stringify({choices:[{index:0,delta:{content:'Public final'},finish_reason:'stop'}]})+'\n\n';
  assert.equal((await askAIStream(config,messages,{fetcher:async()=>stream(answer)})).text,'Public final');
  await assert.rejects(askAIStream(config,messages,{fetcher:async()=>stream(reasoning+'data: [DONE]\n\n')}),error=>error.code==='AI_INVALID_RESPONSE'&&!error.message.includes('PRIVATE_PUBLIC_REASONING'));
  await assert.rejects(askAIStream(config,messages,{fetcher:async()=>stream('data: '+JSON.stringify({choices:[{index:0,delta:{content:'Public partial'},finish_reason:'compatible-end'}]})+'\n\n')}),error=>error.code==='AI_INCOMPLETE');
});

test('AI固定配置/HTTP/网络错误不带远端body、解密详情或URL，且不自动重试',async()=>{
  const secret='PRIVATE_PUBLIC_FIXTURE_DETAIL';let requests=0;
  await assert.rejects(askAIStream({...config,model:''},messages,{fetcher:async()=>{requests++;}}),error=>error.code==='AI_CONFIG');
  await assert.rejects(askAIStream(config,[{role:'user',content:'x'.repeat(30001)}],{fetcher:async()=>{requests++;}}),error=>error.code==='AI_INPUT');
  await assert.rejects(askAIStream(config,messages,{decode:()=>{throw Error(secret);},fetcher:async()=>{requests++;}}),error=>error.code==='AI_CONFIG'&&!error.message.includes(secret));
  assert.equal(requests,0);
  await assert.rejects(askAIStream(config,messages,{fetcher:async()=>{requests++;return new Response(secret,{status:429});}}),error=>error.code==='AI_HTTP'&&error.status===429&&!error.message.includes(secret));
  await assert.rejects(askAIStream(config,messages,{fetcher:async()=>{requests++;throw new TypeError(secret);}}),error=>error.code==='AI_NETWORK'&&!error.message.includes(secret));
  assert.equal(requests,2);
  await assert.rejects(listModels(config,{fetcher:async()=>Response.json({data:'bad'})}),error=>error.code==='AI_INVALID_RESPONSE');
  await assert.rejects(askAIStream(config,messages,{fetcher:async()=>Response.error()}),error=>error.code==='AI_INVALID_RESPONSE'&&!Object.hasOwn(error,'status'));
});

test('SSE非法字节/格式和既定输出/字节限制给出固定码且释放流',async()=>{
  const valid='data: '+JSON.stringify({choices:[{index:0,delta:{content:'x'.repeat(30001)},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n';
  const huge='data: '+JSON.stringify({choices:[{index:0,delta:{reasoning_content:'r'.repeat(2_000_001)}}]})+'\n\n';
  for(const raw of [valid,huge]){
    const response=new Response(raw,{headers:{'content-type':'text/event-stream'}});
    await assert.rejects(askAIStream(config,messages,{fetcher:async()=>response}),error=>error.code==='AI_LIMIT');assert.equal(response.body.locked,false);
  }
  for(const raw of [new Uint8Array([255]),'data: {"choices":{}}\n\n','data: {"choices":[null]}\n\n']){
    const response=new Response(raw,{headers:{'content-type':'text/event-stream'}});
    await assert.rejects(askAIStream(config,messages,{fetcher:async()=>response}),error=>error.code==='AI_INVALID_RESPONSE');assert.equal(response.body.locked,false);
  }
});

for(const cooperative of [true,false])for(const cancelKind of ['timeout','caller'])test(`SSE ${cancelKind}取消${cooperative?'同signal兼容transport':'停滞transport'}：停止读取、释放锁且保留固定原因`,async t=>{
  const native=AbortSignal.timeout,requested=[];t.mock.method(AbortSignal,'timeout',ms=>{requested.push(ms);return native(cancelKind==='timeout'?10:1000);});
  const caller=new AbortController();let response,captured,bodyController,cancelled=false,requests=0;
  const fetcher=async(_url,options)=>{
    requests++;captured=options.signal;
    const aborted=()=>bodyController.error(captured.reason);
    response=new Response(new ReadableStream({start(controller){bodyController=controller;if(cooperative)captured.addEventListener('abort',aborted,{once:true});},pull(){return new Promise(()=>{});},cancel(){cancelled=true;captured.removeEventListener('abort',aborted);}},{highWaterMark:0}),{headers:{'content-type':'text/event-stream'}});
    return response;
  };
  const keeper=setTimeout(()=>{},500),timer=cancelKind==='caller'?setTimeout(()=>caller.abort(new Error('PRIVATE_PUBLIC_CANCEL_REASON')),10):null;
  try{
    await assert.rejects(askAIStream(config,messages,{signal:caller.signal,fetcher}),error=>error.code===(cancelKind==='timeout'?'AI_TIMEOUT':'AI_CANCELLED')&&error.name===(cancelKind==='timeout'?'TimeoutError':'AbortError')&&!error.message.includes('PRIVATE_PUBLIC_CANCEL_REASON'));
    assert.equal(requests,1);assert.equal(captured.aborted,true);assert.equal(caller.signal.aborted,cancelKind==='caller');assert.equal(response.body.locked,false);if(!cooperative)assert.equal(cancelled,true);assert.deepEqual(requested,[120000]);
  }finally{clearTimeout(keeper);if(timer)clearTimeout(timer);}
});

for(const mode of ['json','sse','models'])test(mode+' 已锁定的原生Response是客户端未知状态错误，不误报网络或抢占reader',async()=>{
  const response=mode==='json'?Response.json({choices:[{message:{content:'Public reply'},finish_reason:'stop'}]}):mode==='sse'?stream('data: {"choices":[{"index":0,"delta":{"content":"Public reply"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'):Response.json({data:[{id:'public-model'}]});
  const reader=response.body.getReader();let calls=0;
  try{
    const options={fetcher:async()=>{calls++;return response;}};
    await assert.rejects(mode==='models'?listModels(config,options):askAIStream(config,messages,options),error=>error.code==='AI_UNKNOWN'&&!/网络|连接/.test(error.message));
    assert.equal(calls,1);assert.equal(response.body.locked,true);assert.equal((await reader.read()).value instanceof Uint8Array,true);
  }finally{reader.releaseLock();await response.body.cancel();}
});

for(const mode of ['normal','malformed-json','malformed-sse','fetch-reject','read-reject-json','read-reject-sse'])test(mode+' 分类边界明确，格式和内部错误不落万能网络兜底',async()=>{
  const secret='PRIVATE_PUBLIC_CLASSIFICATION_CANARY';let calls=0;
  const fetcher=async()=>{
    calls++;
    if(mode==='fetch-reject')throw new TypeError(secret);
    if(mode.startsWith('read-reject-'))return new Response(new ReadableStream({pull(controller){controller.error(new TypeError(secret));}}),{headers:{'content-type':mode.endsWith('sse')?'text/event-stream':'application/json'}});
    if(mode==='malformed-json')return Response.json('not a completion object');
    if(mode==='malformed-sse')return stream('data: {\n\n');
    return Response.json({choices:[{message:{content:'Public reply'},finish_reason:'stop'}]});
  };
  if(mode==='normal')assert.equal((await askAIStream(config,messages,{fetcher})).text,'Public reply');
  else await assert.rejects(askAIStream(config,messages,{fetcher}),error=>error.code===(mode.startsWith('malformed-')?'AI_INVALID_RESPONSE':'AI_NETWORK')&&!error.message.includes(secret));
  assert.equal(calls,1);
});

test('reader.read边界的ERR_INVALID_STATE也不伪装成网络，取消和超时仍独立',async()=>{
  for(const contentType of ['application/json','text/event-stream']){
    const response=new Response('Public unused response',{headers:{'content-type':contentType}}),reader=response.body.getReader();reader.releaseLock();
    // An invalid adapter returns a released native reader. Its read() rejects
    // with the platform ERR_INVALID_STATE, rather than a transport failure.
    Object.defineProperty(response.body,'getReader',{value:()=>reader});
    try{await assert.rejects(askAIStream(config,messages,{fetcher:async()=>response}),error=>error.code==='AI_UNKNOWN'&&!/网络|连接/.test(error.message));}
    finally{await response.body.cancel();}
  }
});
