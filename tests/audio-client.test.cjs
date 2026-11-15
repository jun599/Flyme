'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {AUDIO_LIMITS,AudioClientError,transcribeAudio}=require('../src/audio-client.cjs');
const config={endpoint:'https://api.example.test/v1',model:'a-text-model-only',audioModel:'gpt-transcribe',apiKeyEncrypted:'encrypted-fixture'};
const audio={data:new Uint8Array([79,103,103,83,0]),mimeType:'audio/ogg; codecs=opus',filename:'voice.ogg'};
const json=data=>Response.json(data);
const rejectsCode=(promise,code)=>assert.rejects(promise,error=>error instanceof AudioClientError&&error.code===code);

test('音频单次multipart请求复用加密凭据，只使用独立音频模型，原始参数不变',async()=>{
  let requests=0,decoded=0;const before=structuredClone(audio);
  const result=await transcribeAudio(config,{...audio,languages:['en','zh','en']},{decode:encrypted=>{decoded++;assert.equal(encrypted,'encrypted-fixture');return 'fixture-key';},fetcher:async(url,options)=>{
    requests++;assert.equal(url,'https://api.example.test/v1/audio/transcriptions');assert.equal(options.method,'POST');assert.equal(options.redirect,'error');
    assert.deepEqual(options.headers,{Authorization:'Bearer fixture-key'});assert.equal(options.headers['Content-Type'],undefined);
    assert.equal(options.body.get('model'),'gpt-transcribe');assert.equal(options.body.get('response_format'),'json');
    assert.deepEqual(options.body.getAll('languages[]'),['en','zh']);assert.equal(options.body.get('language'),null);
    const file=options.body.get('file');assert.equal(file.name,'voice.ogg');assert.equal(file.type,'audio/ogg');assert.equal(file.size,audio.data.length);assert.deepEqual(new Uint8Array(await file.arrayBuffer()),audio.data);
    return json({text:'Public fixture transcript',languages:[{code:'en',ignored:'not retained'}],usage:{not:'persisted'}});
  }});
  assert.deepEqual(result,{text:'Public fixture transcript',languages:[{code:'en'}]});assert.equal(requests,1);assert.equal(decoded,1);assert.deepEqual(audio,before);
});

test('没有音频模型时拒绝调用，不会回退文字模型；显式音频模型覆盖配置',async()=>{
  let calls=0;const fetcher=async(_url,options)=>{calls++;assert.equal(options.body.get('model'),'custom-audio-model');assert.equal(options.body.get('language'),'en');assert.equal(options.body.get('languages[]'),null);return json({text:'A transcript'});};
  await rejectsCode(transcribeAudio({...config,audioModel:''},audio,{fetcher}),'INVALID_CONFIG');
  await rejectsCode(transcribeAudio({...config,audioModel:undefined},audio,{fetcher}),'INVALID_CONFIG');
  assert.equal(calls,0);
  await transcribeAudio(config,{...audio,model:'custom-audio-model',language:'en'},{fetcher});assert.equal(calls,1);
});

test('API路径归一化，拒绝含账号密码/查询/片段的地址，不跟随重定向',async()=>{
  for(const suffix of ['', '/', '/chat/completions','/models','/audio/transcriptions/']) {
    await transcribeAudio({...config,endpoint:config.endpoint+suffix},audio,{fetcher:async(url,options)=>{assert.equal(url,config.endpoint+'/audio/transcriptions');assert.equal(options.redirect,'error');return json({text:'OK'});}});
  }
  let calls=0;const fetcher=async()=>{calls++;return json({text:'unexpected'});};
  for(const endpoint of ['file:///voice.ogg','https://user:secret@api.example.test/v1','https://api.example.test/v1?key=private','https://api.example.test/v1#fragment','not-a-url'])await rejectsCode(transcribeAudio({...config,endpoint},audio,{fetcher}),'INVALID_CONFIG');
  assert.equal(calls,0);
});

test('空/超限/不支持的音频和文件名、语言列表在网络或解密之前被拒绝',async()=>{
  let calls=0;const options={fetcher:async()=>{calls++;return json({text:'unexpected'});},decode:()=>{calls++;return 'unexpected';}};
  for(const [input,code] of [
    [{...audio,data:new Uint8Array()},'INVALID_INPUT'],[{...audio,data:'blob:https://example.test/voice'},'INVALID_INPUT'],
    [{...audio,mimeType:'text/plain'},'UNSUPPORTED_AUDIO'],[{...audio,filename:'voice.exe'},'INVALID_INPUT'],
    [{...audio,filename:'../voice.ogg'},'INVALID_INPUT'],[{...audio,filename:'C:\\voice.ogg'},'INVALID_INPUT'],
    [{...audio,filename:'voice\n.ogg'},'INVALID_INPUT'],[{...audio,language:'english'},'INVALID_INPUT'],
    [{...audio,language:'en',languages:['en']},'INVALID_INPUT'],[{...audio,languages:[]},'INVALID_INPUT'],
    [{...audio,languages:['en',42]},'INVALID_INPUT'],[{...audio,model:'model\nsecret'},'INVALID_CONFIG']
  ])await rejectsCode(transcribeAudio(config,input,options),code);
  await rejectsCode(transcribeAudio(config,audio,{...options,maxAudioBytes:4}),'AUDIO_TOO_LARGE');
  for(const limits of [{maxAudioBytes:25_000_001},{maxResponseBytes:0},{maxTextChars:NaN},{timeoutMs:120_001}])await rejectsCode(transcribeAudio(config,audio,{...options,...limits}),'INVALID_INPUT');
  assert.equal(calls,0);assert.equal(AUDIO_LIMITS.maxAudioBytes,25_000_000);
});

test('文档允许的容器及默认文件名保留正确MIME，兼容本机无鉴权服务',async()=>{
  for(const [mimeType,extension] of [['audio/flac','flac'],['audio/mpeg','mp3'],['video/mp4','mp4'],['audio/x-m4a','m4a'],['application/ogg','ogg'],['audio/x-wav','wav'],['audio/webm','webm']]) {
    await transcribeAudio({...config,endpoint:'http://127.0.0.1:7777/v1',apiKeyEncrypted:''},{data:audio.data,mimeType},{fetcher:async(url,options)=>{
      assert.equal(url,'http://127.0.0.1:7777/v1/audio/transcriptions');assert.deepEqual(options.headers,{});assert.equal(options.body.get('file').name,'audio.'+extension);assert.equal(options.body.get('file').type,mimeType);return json({text:'OK'});
    }});
  }
});

test('鉴权/权限/限流/文件过大和服务错误独立反馈，不读取服务错误正文且不重试',async()=>{
  for(const [status,code] of [[401,'UNAUTHORIZED'],[403,'FORBIDDEN'],[429,'RATE_LIMITED'],[413,'AUDIO_TOO_LARGE'],[503,'HTTP_ERROR'],[302,'HTTP_ERROR']]) {
    let calls=0;
    await assert.rejects(transcribeAudio(config,audio,{fetcher:async()=>{calls++;return new Response('fixture-private-key remote detail',{status});}}),error=>error.code===code&&error.status===status&&!/private|remote detail/.test(error.message));
    assert.equal(calls,1);
  }
});

test('取消前不解密也不联网；请求中取消即使transport不响应signal也终止',async()=>{
  const before=new AbortController();before.abort(new Error('private abort detail'));let calls=0;
  await rejectsCode(transcribeAudio(config,audio,{signal:before.signal,decode:()=>{calls++;return '';},fetcher:async()=>{calls++;}}),'CANCELLED');assert.equal(calls,0);
  const during=new AbortController();let requestSignal;
  const pending=transcribeAudio(config,audio,{signal:during.signal,fetcher:async(_url,options)=>{requestSignal=options.signal;during.abort(new Error('private detail'));return new Promise(()=>{});}});
  await rejectsCode(pending,'CANCELLED');assert.equal(requestSignal.aborted,true);
});

test('请求超时覆盖整次传输，transport或响应流挂起都不能假成功',async()=>{
  await rejectsCode(transcribeAudio(config,audio,{timeoutMs:5,fetcher:async()=>new Promise(()=>{})}),'TIMEOUT');
  let cancelled=false;
  const stream=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"text":"partial'));},cancel(){cancelled=true;}});
  await rejectsCode(transcribeAudio(config,audio,{timeoutMs:5,fetcher:async()=>new Response(stream,{headers:{'content-type':'application/json'}})}),'TIMEOUT');
  assert.equal(cancelled,true);
});

test('响应大小按流的字节实时限制，忽略虚假Content-Length也拒绝',async()=>{
  let cancelled=false;
  const stream=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('123456789'));},cancel(){cancelled=true;}});
  await rejectsCode(transcribeAudio(config,audio,{maxResponseBytes:8,fetcher:async()=>new Response(stream,{headers:{'content-type':'application/json','content-length':'1'}})}),'RESPONSE_TOO_LARGE');assert.equal(cancelled,true);
  await rejectsCode(transcribeAudio(config,audio,{maxResponseBytes:10,fetcher:async()=>new Response('{}',{headers:{'content-type':'application/json','content-length':'11'}})}),'RESPONSE_TOO_LARGE');
});

test('只接受完整JSON文字，不把HTML/错误对象/空文字/超长/坏语言信息视作成功',async()=>{
  const invalid=[new Response('{"text":"OK"}',{headers:{'content-type':'text/html'}}),new Response('{"text":',{headers:{'content-type':'application/json'}}),json({text:''}),json({text:'  '}),json({text:4}),json({error:{message:'private'},text:'partial'}),json({text:'OK',languages:[{code:4}]}),json({text:'OK',languages:['en']})];
  for(const response of invalid)await rejectsCode(transcribeAudio(config,audio,{fetcher:async()=>response}),'INVALID_RESPONSE');
  await rejectsCode(transcribeAudio(config,audio,{maxTextChars:2,fetcher:async()=>json({text:'long'})}),'TEXT_TOO_LARGE');
});

test('UTF8分块有效；无效编码/网络错误/密钥解密错误不会泄露内部信息',async()=>{
  const bytes=new TextEncoder().encode(JSON.stringify({text:'你好，公开测试'}));
  const stream=new ReadableStream({start(controller){for(const byte of bytes)controller.enqueue(Uint8Array.of(byte));controller.close();}});
  assert.deepEqual(await transcribeAudio(config,audio,{fetcher:async()=>new Response(stream,{headers:{'content-type':'application/json'}})}),{text:'你好，公开测试'});
  await rejectsCode(transcribeAudio(config,audio,{fetcher:async()=>new Response(new Uint8Array([255]),{headers:{'content-type':'application/json'}})}),'INVALID_RESPONSE');
  for(const [options,code] of [[{fetcher:async()=>{throw new Error('private transport key');}},'NETWORK_ERROR'],[{decode:()=>{throw new Error('private decrypt key');}},'INVALID_CONFIG'],[{decode:()=> 'private\r\nkey'},'INVALID_CONFIG']])await assert.rejects(transcribeAudio(config,audio,options),error=>error.code===code&&!/private/.test(error.message));
});

test('Gemini显式provider走原生inline音频，保持转写输出和独立模型契约',async()=>{
  const native={...config,provider:'gemini',endpoint:'https://generativelanguage.googleapis.com/v1beta',audioModel:'gemini-3.5-flash-lite'};
  let calls=0;
  const result=await transcribeAudio(native,audio,{fetcher:async(url,options)=>{
    calls++;assert.equal(url,native.endpoint+'/models/gemini-3.5-flash-lite:generateContent');assert.equal(options.headers['x-goog-api-key'],'encrypted-fixture');const body=JSON.parse(options.body);
    assert.equal(body.contents[0].parts[0].inlineData.mimeType,'audio/ogg');return json({candidates:[{content:{parts:[{text:'Native transcript'}]},finishReason:'STOP'}]});
  }});
  assert.equal(calls,1);assert.deepEqual(result,{text:'Native transcript'});
});

test('Gemini错误映射原音频错误契约，旧不匹配配置不会解密或联网',async()=>{
  const native={...config,provider:'gemini',endpoint:'https://generativelanguage.googleapis.com/v1beta',audioModel:'gemini-3.5-flash-lite'};
  let calls=0;
  await rejectsCode(transcribeAudio({...native,configurationError:'private draft detail'},audio,{decode:()=>{calls++;return 'key';},fetcher:()=>{calls++;}}),'INVALID_CONFIG');assert.equal(calls,0);
  await rejectsCode(transcribeAudio(native,audio,{fetcher:async()=>new Response('private detail',{status:429})}),'RATE_LIMITED');
  await rejectsCode(transcribeAudio(native,audio,{maxTextChars:2,fetcher:async()=>json({candidates:[{content:{parts:[{text:'long'}]},finishReason:'STOP'}]})}),'TEXT_TOO_LARGE');
  await rejectsCode(transcribeAudio(native,audio,{timeoutMs:5,fetcher:async()=>new Promise(()=>{})}),'TIMEOUT');
  await rejectsCode(transcribeAudio(native,audio,{fetcher:async()=>json({promptFeedback:{blockReason:'SAFETY'}})}),'FORBIDDEN');
});

test('旧OpenAI协议不被官方Gemini地址静默改路由',async()=>{
  let calls=0;
  await rejectsCode(transcribeAudio({...config,provider:'openai',endpoint:'https://generativelanguage.googleapis.com/v1beta/openai'},audio,{fetcher:async()=>{calls++;return json({text:'unexpected'});}}),'INVALID_CONFIG');assert.equal(calls,0);
});
