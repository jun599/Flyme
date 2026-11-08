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
