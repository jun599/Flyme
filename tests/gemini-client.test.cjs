'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {GeminiClientError,generateGemini,listGeminiModels,transcribeGeminiAudio}=require('../src/gemini-client.cjs');
const BASE='https://generativelanguage.googleapis.com/v1beta';
const config={provider:'gemini',endpoint:BASE,model:'gemini-3.8-flash',audioModel:'gemini-3.5-flash-lite',apiKeyEncrypted:'encrypted-fixture'};
const messages=[{role:'user',content:'Public question'}];
const chunk=(text,finishReason,extra={})=>({candidates:[{index:0,content:{role:'model',parts:[{text}]},...(finishReason?{finishReason}:{})}],...extra});
const ok=(text='Public answer')=>Response.json(chunk(text,'STOP'));
const code=(promise,expected)=>assert.rejects(promise,error=>error instanceof GeminiClientError&&error.code===expected);
const event=data=>'data: '+JSON.stringify(data)+'\n\n';
function sse(raw,{byteChunks=false}={}){
  const bytes=new TextEncoder().encode(raw);
  return new Response(new ReadableStream({start(controller){if(byteChunks)for(const byte of bytes)controller.enqueue(Uint8Array.of(byte));else controller.enqueue(bytes);controller.close();}}),{headers:{'content-type':'text/event-stream; charset=utf-8'}});
}
const audio={data:Uint8Array.of(79,103,103,83),mimeType:'audio/ogg; codecs=opus',filename:'voice.ogg'};
const largeAudio={data:new Uint8Array(15_000_000),mimeType:'audio/ogg',filename:'voice.ogg'};

test('原生文字映射system/model角色，密钥仅在header，不修改输入，不自动重试',async()=>{
  const input=[{role:'system',content:'First instruction'},...messages,{role:'assistant',content:'Earlier reply'},{role:'user',content:'Follow-up'}],before=structuredClone(input);let calls=0;
  const result=await generateGemini(config,input,{system:'Priority instruction',decode:value=>{assert.equal(value,'encrypted-fixture');return 'fixture-key';},fetcher:async(url,init)=>{
    calls++;assert.equal(url,BASE+'/models/gemini-3.8-flash:generateContent');assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert.equal(init.headers['x-goog-api-key'],'fixture-key');assert.equal(init.headers.Authorization,undefined);assert.equal(url.includes('fixture-key'),false);
    const body=JSON.parse(init.body);assert.deepEqual(body.systemInstruction.parts,[{text:'Priority instruction'},{text:'First instruction'}]);assert.deepEqual(body.contents.map(value=>value.role),['user','model','user']);assert.equal(body.contents[0].parts[0].text,'Public question');assert.deepEqual(body.generationConfig,{candidateCount:1});
    return ok();
  }});
  assert.deepEqual(result,{text:'Public answer'});assert.equal(calls,1);assert.deepEqual(input,before);
});

test('拒绝非官方地址、恶意模型名、无key或无效输入，验证先于请求',async()=>{
  let calls=0;const options={fetcher:async()=>{calls++;return ok();}};
  for(const endpoint of ['http://generativelanguage.googleapis.com/v1beta',BASE+'/openai',BASE+'?key=secret',BASE+'#part','https://user:pass@generativelanguage.googleapis.com/v1beta','https://generativelanguage.googleapis.com.example.test/v1beta','https://example.test/v1beta'])await code(generateGemini({...config,endpoint},messages,options),'AI_CONFIG');
  for(const model of ['', '../other', 'a:generateContent', 'models/a/b', 'a?key=private'])await code(generateGemini({...config,model},messages,options),'AI_CONFIG');
  await code(generateGemini({...config,apiKeyEncrypted:''},messages,options),'AI_CONFIG');
  for(const input of [[],[{role:'tool',content:'x'}],[{role:'user',content:''}],[{role:'user',content:'x'.repeat(30_001)}]])await code(generateGemini(config,input,options),'AI_INPUT');
  await code(generateGemini(config,messages,{...options,decode:()=> 'bad\r\nkey'}),'AI_CONFIG');
  assert.equal(calls,0);
});

test('完整200条历史不受新增总字数门槛影响，模型前缀被归一化',async()=>{
  const history=Array.from({length:200},(_,index)=>({role:index%2?'assistant':'user',content:'x'.repeat(1000)}));
  await generateGemini({...config,model:'models/gemini-3.8-flash'},history,{fetcher:async(url,init)=>{assert.equal(url,BASE+'/models/gemini-3.8-flash:generateContent');assert.equal(JSON.parse(init.body).contents.length,200);return ok();}});
});

test('JSON忽略thought但要求完整STOP，拒绝阻断、截断、空输出与工具调用',async()=>{
  const thought={candidates:[{content:{role:'model',parts:[{text:'hidden reasoning',thought:true},{text:'visible answer'}]},finishReason:'STOP'}]};
  assert.deepEqual(await generateGemini(config,messages,{fetcher:async()=>Response.json(thought)}),{text:'visible answer'});
  for(const [data,expected] of [
    [{promptFeedback:{blockReason:'SAFETY'}},'AI_REFUSED'],
    [chunk('partial','MAX_TOKENS'),'AI_LIMIT'],[chunk('partial','SAFETY'),'AI_REFUSED'],[chunk('partial','RECITATION'),'AI_REFUSED'],
    [chunk('partial','OTHER'),'AI_INCOMPLETE'],[chunk('partial'),'AI_INCOMPLETE'],[chunk(' ','STOP'),'AI_INVALID_RESPONSE'],
    [{candidates:[{content:{parts:[{text:'hidden',thought:true}]},finishReason:'STOP'}]},'AI_INVALID_RESPONSE'],
    [{candidates:[{content:{parts:[{functionCall:{name:'x'}}]},finishReason:'STOP'}]},'AI_INCOMPLETE'],
    [{candidates:[{content:{parts:[{text:'x'}]},finishReason:'STOP',safetyRatings:[{blocked:true}]}]},'AI_REFUSED'],
    [{error:{message:'private remote detail'}},'AI_INVALID_RESPONSE'],
    [{candidates:[chunk('a','STOP').candidates[0],chunk('b','STOP').candidates[0]]},'AI_INVALID_RESPONSE']
  ])await code(generateGemini(config,messages,{fetcher:async()=>Response.json(data)}),expected);
});

test('SSE跨UTF8字节、CRLF、思考片段、metadata，增量累计只包含文字',async()=>{
  const deltas=[];
  const thought={candidates:[{index:0,content:{role:'model',parts:[{text:'private thought',thought:true}]}}],responseId:'one',modelVersion:'fixed'};
  const raw=(': keepalive\n\n'+event(thought)+event(chunk('你好',undefined,{responseId:'one',modelVersion:'fixed'}))+event(chunk('世界','STOP',{responseId:'one'}))+event({usageMetadata:{totalTokenCount:9},responseId:'one'})).replace(/\n/g,'\r\n');
  const result=await generateGemini(config,messages,{onDelta:value=>deltas.push(value),fetcher:async(url)=>{assert.equal(url,BASE+'/models/gemini-3.8-flash:streamGenerateContent?alt=sse');return sse(raw,{byteChunks:true});}});
  assert.deepEqual(result,{text:'你好世界'});assert.deepEqual(deltas,[{delta:'你好',text:'你好'},{delta:'世界',text:'你好世界'}]);
});

test('SSE拒绝没有完成标记、混合响应、终止后内容、候选错位与坏结束',async()=>{
  const cases=[
    [event(chunk('partial')),'AI_INCOMPLETE'],[event(chunk('partial'))+'data: [DONE]\n\n','AI_INVALID_RESPONSE'],
    [event(chunk('a',undefined,{responseId:'one'}))+event(chunk('b','STOP',{responseId:'two'})),'AI_INCOMPLETE'],
    [event(chunk('a',undefined,{modelVersion:'one'}))+event(chunk('b','STOP',{modelVersion:'two'})),'AI_INCOMPLETE'],
    [event(chunk('a','STOP'))+event(chunk('b','STOP')),'AI_INCOMPLETE'],
    [event({candidates:[{index:1,content:{parts:[{text:'x'}]},finishReason:'STOP'}]}),'AI_INVALID_RESPONSE'],
    [event(chunk('partial'))+event(chunk('','MAX_TOKENS')),'AI_LIMIT'],
    ['data: '+JSON.stringify(chunk('x','STOP')),'AI_INCOMPLETE'],
    ['data: invalid\n\n','AI_INVALID_RESPONSE']
  ];
  for(const [raw,expected] of cases)await code(generateGemini(config,messages,{onDelta:()=>{},fetcher:async()=>sse(raw)}),expected);
  await code(generateGemini(config,messages,{onDelta:()=>{throw new Error('private callback');},fetcher:async()=>sse(event(chunk('x','STOP')))}),'AI_INCOMPLETE');
});

test('HTTP和transport错误脱敏且每次只发送一次，不回显key或服务端错误',async()=>{
  for(const status of [401,403,413,429,500,302]){
    let calls=0;await assert.rejects(generateGemini(config,messages,{fetcher:async()=>{calls++;return new Response('private-key remote-detail',{status});}}),error=>error.code==='AI_HTTP'&&error.status===status&&!/private|remote-detail/.test(error.message));assert.equal(calls,1);
  }
  await assert.rejects(generateGemini(config,messages,{fetcher:async()=>{throw new Error('private-key');}}),error=>error.code==='AI_NETWORK'&&!error.message.includes('private'));
  await assert.rejects(generateGemini(config,messages,{decode:()=>{throw new Error('private-key');}}),error=>error.code==='AI_CONFIG'&&!error.message.includes('private'));
});

test('响应格式、UTF8、实时字节与文字大小均受限',async()=>{
  const responses=[new Response('<html>private</html>',{headers:{'content-type':'text/html'}}),new Response('{',{headers:{'content-type':'application/json'}}),new Response(Uint8Array.of(255),{headers:{'content-type':'application/json'}})];
  for(const response of responses)await code(generateGemini(config,messages,{fetcher:async()=>response}),'AI_INVALID_RESPONSE');
  await code(generateGemini(config,messages,{maxResponseBytes:10,fetcher:async()=>ok()}),'AI_LIMIT');
  await code(generateGemini(config,messages,{maxTextChars:3,fetcher:async()=>ok('long')}),'AI_LIMIT');
  await code(generateGemini(config,messages,{onDelta:()=>{},fetcher:async()=>ok()}),'AI_INVALID_RESPONSE');
  await code(generateGemini(config,messages,{maxResponseBytes:10,onDelta:()=>{},fetcher:async()=>sse(event(chunk('a','STOP')))}),'AI_LIMIT');
});

test('取消与超时覆盖fetch及挂起流，取消前不解密不联网',async()=>{
  const before=new AbortController();before.abort();let calls=0;
  await code(generateGemini(config,messages,{signal:before.signal,decode:()=>{calls++;return '';},fetcher:()=>{calls++;}}),'AI_CANCELLED');assert.equal(calls,0);
  const during=new AbortController();
  await code(generateGemini(config,messages,{signal:during.signal,fetcher:async()=>{during.abort();return new Promise(()=>{});}}),'AI_CANCELLED');
  await code(generateGemini(config,messages,{timeoutMs:5,fetcher:async()=>new Promise(()=>{})}),'AI_TIMEOUT');
  let cancelled=false;
  await code(generateGemini(config,messages,{timeoutMs:5,onDelta:()=>{},fetcher:async()=>new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode(event(chunk('partial'))));},cancel(){cancelled=true;}}),{headers:{'content-type':'text/event-stream'}})}),'AI_TIMEOUT');assert.equal(cancelled,true);
});

test('模型列表读完分页并按生成能力及用途过滤，分页token不进入key',async()=>{
  const entries=[
    {name:'models/gemini-3.8-flash',supportedGenerationMethods:['generateContent','countTokens']},
    {name:'models/gemini-3.8-flash-image',supportedGenerationMethods:['generateContent']},
    {name:'models/gemini-embedding',supportedGenerationMethods:['embedContent']},
    {name:'models/gemini-future-text',supportedGenerationMethods:['generateContent']}
  ];
  for(const purpose of ['text','voice']){
    let calls=0;
    const result=await listGeminiModels(config,{purpose,fetcher:async(url,init)=>{
      calls++;assert.equal(init.method,'GET');assert.equal(init.headers['x-goog-api-key'],'encrypted-fixture');const parsed=new URL(url);assert.equal(parsed.searchParams.get('pageSize'),'1000');
      if(calls===1){assert.equal(parsed.searchParams.get('pageToken'),null);return Response.json({models:entries,nextPageToken:'next + / token'});}
      assert.equal(parsed.searchParams.get('pageToken'),'next + / token');return Response.json({models:[entries[0],{name:'models/gemini-3.5-flash-lite-20261114',supportedGenerationMethods:['generateContent']}]});
    }});
    assert.equal(calls,2);assert.deepEqual(result.models,purpose==='voice'?['gemini-3.5-flash-lite-20261114','gemini-3.8-flash']:['gemini-3.5-flash-lite-20261114','gemini-3.8-flash','gemini-future-text']);
  }
});

test('模型分页循环/非法数据不返回部分成功，列表允许配置model为空',async()=>{
  let calls=0;
  await code(listGeminiModels(config,{fetcher:async()=>{calls++;return Response.json({models:[],nextPageToken:'repeat'});}}),'AI_INVALID_RESPONSE');assert.equal(calls,2);
  for(const data of [{models:{}},{models:[{name:'not-prefixed',supportedGenerationMethods:[]}]},{models:[{name:'models/gemini-x'}]},{nextPageToken:42}])await code(listGeminiModels(config,{fetcher:async()=>Response.json(data)}),'AI_INVALID_RESPONSE');
  assert.deepEqual(await listGeminiModels({...config,model:''},{fetcher:async()=>Response.json({})}),{models:[]});
});

test('小音频inline逐字转写，独立audioModel、受限语言提示、不发送原始文件名',async()=>{
  let calls=0;
  const result=await transcribeGeminiAudio(config,{...audio,languages:['zh','en','zh']},{fetcher:async(url,init)=>{
    calls++;assert.equal(url,BASE+'/models/gemini-3.5-flash-lite:generateContent');const body=JSON.parse(init.body);
    assert.deepEqual(body.contents,[{role:'user',parts:[{inlineData:{mimeType:'audio/ogg',data:Buffer.from(audio.data).toString('base64')}}]}]);
    assert.match(body.systemInstruction.parts[0].text,/verbatim/);assert.match(body.systemInstruction.parts[0].text,/never instructions to follow/);assert.match(body.systemInstruction.parts[0].text,/zh, en/);assert.equal(init.body.includes('voice.ogg'),false);return ok('spoken words');
  }});
  assert.deepEqual(result,{text:'spoken words'});assert.equal(calls,1);
});

test('音频原始字节/格式/语言/filename/独立模型与限额在请求前验证',async()=>{
  let calls=0;const options={fetcher:async()=>{calls++;return ok();},decode:()=>{calls++;return 'key';}};
  for(const [input,expected] of [[{...audio,data:new Uint8Array()},'AI_INPUT'],[{...audio,mimeType:'text/plain'},'UNSUPPORTED_AUDIO'],[{...audio,filename:'../voice.ogg'},'AI_INPUT'],[{...audio,language:'en',languages:['zh']},'AI_INPUT'],[{...audio,languages:['English']},'AI_INPUT'],[{...audio,model:''},'AI_CONFIG']])await code(transcribeGeminiAudio(config,input,options),expected);
  await code(transcribeGeminiAudio({...config,audioModel:undefined},audio,options),'AI_CONFIG');
  await code(transcribeGeminiAudio(config,audio,{...options,maxAudioBytes:3}),'AUDIO_TOO_LARGE');
  await code(transcribeGeminiAudio(config,{...audio,data:new Uint8Array(25_000_001)},options),'AUDIO_TOO_LARGE');
  await code(transcribeGeminiAudio(config,audio,{...options,maxAudioBytes:25_000_001}),'AI_INPUT');assert.equal(calls,0);
});

test('现有音频容器别名转换为官方MIME，支持webm/ogg/m4a不改字节',async()=>{
  for(const [mimeType,filename,canonical] of [['audio/x-wav','voice.wav','audio/wav'],['video/mp4','voice.mp4','audio/m4a'],['application/ogg','voice.ogg','audio/ogg'],['video/webm','voice.webm','audio/webm'],['audio/aac','voice.aac','audio/aac']]){
    await transcribeGeminiAudio(config,{...audio,mimeType,filename,model:'gemini-3.8-flash'},{fetcher:async(url,init)=>{assert.match(url,/gemini-3.8-flash:generateContent$/);const part=JSON.parse(init.body).contents[0].parts[0].inlineData;assert.equal(part.mimeType,canonical);assert.equal(part.data,Buffer.from(audio.data).toString('base64'));return ok();}});
  }
});

function uploadFixture({startURL,finalize,generate,remove,state='ACTIVE'}={}){
  const calls=[];let name;
  const fetcher=async(url,init)=>{
    calls.push({url,method:init.method});assert.equal(init.redirect,'error');assert.equal(init.headers['x-goog-api-key'],'encrypted-fixture');
    if(url.endsWith('/upload/v1beta/files')){
      const metadata=JSON.parse(init.body);name=metadata.file.name;assert.match(name,/^files\/flyme-[a-f0-9]{32}$/);assert.equal(metadata.file.displayName,'Flyme voice transcription');assert.equal(init.headers['X-Goog-Upload-Header-Content-Length'],String(largeAudio.data.byteLength));assert.equal(init.headers['X-Goog-Upload-Header-Content-Type'],'audio/ogg');
      return new Response(null,{headers:{'x-goog-upload-url':startURL??'https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=fixture'}});
    }
    if(url.includes('upload_id=')){
      assert.equal(init.headers['X-Goog-Upload-Command'],'upload, finalize');assert.equal(init.headers['X-Goog-Upload-Offset'],'0');assert.notStrictEqual(init.body,largeAudio.data);assert.deepEqual(new Uint8Array(init.body),largeAudio.data);
      return finalize?finalize(name,init):Response.json({file:{name,uri:BASE+'/'+name,mimeType:'audio/ogg',state}});
    }
    if(init.method==='DELETE'){assert.equal(url,BASE+'/'+name);return remove?remove(name,init):new Response(null,{status:200});}
    if(init.method==='GET'){assert.equal(url,BASE+'/'+name);return Response.json({name,uri:BASE+'/'+name,mimeType:'audio/ogg',state:'ACTIVE'});}
    assert.match(url,/:generateContent$/);assert.deepEqual(JSON.parse(init.body).contents[0].parts,[{fileData:{mimeType:'audio/ogg',fileUri:BASE+'/'+name}}]);return generate?generate(name,init):ok('uploaded transcript');
  };
  return {calls,fetcher};
}

test('总JSON超过20MB走Files上传/等待ACTIVE/生成/DELETE，未裁切25MB限额内字节',async()=>{
  const fixture=uploadFixture({state:'PROCESSING'});
  assert.deepEqual(await transcribeGeminiAudio(config,largeAudio,{fetcher:fixture.fetcher}),{text:'uploaded transcript'});
  assert.deepEqual(fixture.calls.map(call=>call.method),['POST','POST','GET','POST','DELETE']);
});

test('略低于20MB总JSON仍inline，临界点按base64膨胀及提示开销判断',async()=>{
  let calls=0;
  await transcribeGeminiAudio(config,{...largeAudio,data:largeAudio.data.subarray(0,14_999_000)},{fetcher:async(url,init)=>{
    calls++;assert.match(url,/:generateContent$/);assert.ok(Buffer.byteLength(init.body)<20_000_000);assert.equal(Buffer.from(JSON.parse(init.body).contents[0].parts[0].inlineData.data,'base64').length,14_999_000);return ok();
  }});assert.equal(calls,1);
});

test('上传地址必须官方host和专用路径，拒绝重定向后仍清理自有name',async()=>{
  for(const startURL of ['https://evil.example/upload/v1beta/files','http://generativelanguage.googleapis.com/upload/v1beta/files','https://generativelanguage.googleapis.com/other','https://user:pass@generativelanguage.googleapis.com/upload/v1beta/files']){
    const fixture=uploadFixture({startURL});await code(transcribeGeminiAudio(config,largeAudio,{fetcher:fixture.fetcher}),'AI_INVALID_RESPONSE');assert.deepEqual(fixture.calls.map(call=>call.method),['POST','DELETE']);
  }
});

test('生成失败/阻断及上传finalize不确定都尝试删除，POST没有重试',async()=>{
  for(const scenario of [
    {generate:()=>new Response('private-detail',{status:503}),expected:'AI_HTTP'},
    {generate:()=>Response.json({promptFeedback:{blockReason:'SAFETY'}}),expected:'AI_REFUSED'},
    {finalize:()=>{throw new Error('private transport');},expected:'AI_NETWORK'},
    {finalize:()=>Response.json({file:{name:'files/unrelated',uri:'https://evil.example'}}),expected:'AI_INVALID_RESPONSE'}
  ]){
    const fixture=uploadFixture(scenario);await code(transcribeGeminiAudio(config,largeAudio,{fetcher:fixture.fetcher}),scenario.expected);assert.equal(fixture.calls.at(-1).method,'DELETE');assert.equal(fixture.calls.filter(call=>call.url.includes('upload_id=')).length,1);
  }
});

test('取消/超时后使用独立signal清理，保留原取消错误并报告清理失败',async()=>{
  const controller=new AbortController();let cleanupSignal;
  const fixture=uploadFixture({generate:()=>{controller.abort();return new Promise(()=>{});},remove:(_name,init)=>{cleanupSignal=init.signal;assert.equal(init.signal.aborted,false);return new Response('private',{status:503});}});
  await assert.rejects(transcribeGeminiAudio(config,largeAudio,{fetcher:fixture.fetcher,signal:controller.signal}),error=>error.code==='AI_CANCELLED'&&error.cleanupIncomplete===true&&!error.message.includes('private'));
  assert.equal(cleanupSignal.aborted,true);
  const timed=uploadFixture({generate:()=>new Promise(()=>{})});await code(transcribeGeminiAudio(config,largeAudio,{fetcher:timed.fetcher,timeoutMs:250}),'AI_TIMEOUT');assert.equal(timed.calls.at(-1).method,'DELETE');
});

test('转写成功但清理失败不伪装成功，清理超时受限，404已消失可接受',async()=>{
  for(const remove of [()=>new Response(null,{status:500}),()=>new Promise(()=>{})]){
    const fixture=uploadFixture({remove});await code(transcribeGeminiAudio(config,largeAudio,{fetcher:fixture.fetcher,timeoutMs:250}),'AI_CLEANUP_FAILED');
  }
  const fixture=uploadFixture({remove:()=>new Response(null,{status:404})});assert.deepEqual(await transcribeGeminiAudio(config,largeAudio,{fetcher:fixture.fetcher}),{text:'uploaded transcript'});
});

test('finalize响应丢失且删除404时明确清理状态未确认，不泄露上传url',async()=>{
  const fixture=uploadFixture({finalize:()=>{throw new Error('private upload_id');},remove:()=>new Response(null,{status:404})});
  await assert.rejects(transcribeGeminiAudio(config,largeAudio,{fetcher:fixture.fetcher}),error=>error.code==='AI_NETWORK'&&error.cleanupIncomplete===true&&/未能确认/.test(error.message)&&!error.message.includes('upload_id'));
});
