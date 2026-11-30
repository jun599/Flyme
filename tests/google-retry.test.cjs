'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{createRequire}=require('node:module');
const source=fs.readFileSync(require.resolve('../src/core.cjs'),'utf8'),tick=()=>new Promise(setImmediate);
function fixture(){
  let now=0,serial=0;const timers=new Map(),timeouts=[],base=Date.UTC(2026,10,11,12);
  const setTimer=(fn,ms)=>{const id=++serial;timers.set(id,{at:now+ms,fn});return id;},clearTimer=id=>timers.delete(id);
  function Signal(){}Object.defineProperty(Signal,Symbol.hasInstance,{value:x=>x instanceof AbortSignal});Signal.any=AbortSignal.any.bind(AbortSignal);Signal.timeout=ms=>{timeouts.push(ms);const controller=new AbortController();setTimer(()=>controller.abort(new DOMException('The operation was aborted due to timeout','TimeoutError')),ms);return controller.signal;};
  class ClockDate extends Date{static now(){return base+now;}}
  const module={exports:{}};vm.runInNewContext(source,{module,exports:module.exports,require:createRequire(require.resolve('../src/core.cjs')),URL,URLSearchParams,AbortSignal:Signal,DOMException,performance:{now:()=>now},Date:ClockDate,setTimeout:setTimer,clearTimeout:clearTimer});
  const advance=async ms=>{const end=now+ms;for(;;){const next=[...timers].filter(([,x])=>x.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=Math.max(now,next[1].at);timers.delete(next[0]);next[1].fn();await tick();}now=end;await tick();};
  return{translate:module.exports.translate,timeouts,now:()=>now,advance,jump:ms=>{now+=ms;},base};
}
const success=()=>Response.json([[['Public translated','Public source']]]),request={text:'Public source',from:'en',to:'zh'};
function run(h,fetcher,extra={},gate){const outcome=h.translate({provider:'google'},{...request,...extra},String,fetcher,gate).then(value=>({ok:true,value}),error=>({ok:false,error}));return outcome;}

test('Google正常请求零退避，同固定GET端点/语言/响应一次完成',async()=>{
  const h=fixture(),calls=[],result=await run(h,async(url,options)=>{calls.push({url,options,at:h.now()});return success();});assert.equal(result.ok,true);assert.equal(calls.length,1);assert.equal(h.now(),0);assert.deepEqual(h.timeouts,[20000]);assert.equal(new URL(calls[0].url).origin,'https://translate.googleapis.com');assert.equal(calls[0].options.redirect,'error');assert.equal(calls[0].options.headers.Authorization,undefined);
});

for(const status of [408,500,502,503,504])test(`Google HTTP${status}仅一次有限补试，错误正文先取消，同段共用20秒预算`,async()=>{
  const h=fixture(),calls=[];let cancelled=false;const outcome=run(h,async(url,options)=>{calls.push({url,signal:options.signal,at:h.now()});return calls.length===1?new Response(new ReadableStream({cancel(){cancelled=true;}},{highWaterMark:0}),{status}):success();});await tick();assert.equal(calls.length,1);assert.equal(cancelled,true);await h.advance(249);assert.equal(calls.length,1);await h.advance(1);const result=await outcome;assert.equal(result.ok,true);assert.equal(calls.length,2);assert.equal(calls[1].url,calls[0].url);assert.deepEqual(h.timeouts,[20000,19750]);
});

for(const code of ['ECONNRESET','EAI_AGAIN','ETIMEDOUT','UND_ERR_SOCKET','net::ERR_NETWORK_CHANGED','net::ERR_CONNECTION_RESET'])test('Google可信瞬时运输错误 '+code+' 可补试一次',async()=>{
  const h=fixture();let calls=0;const outcome=run(h,async()=>{if(++calls===1){if(code.startsWith('net::'))throw Error(code);throw Object.assign(new TypeError('Public transport interrupted'),{cause:{code}});}return success();});await tick();await h.advance(250);assert.equal((await outcome).ok,true);assert.equal(calls,2);
});

for(const status of [400,401,403,404,501])test(`Google HTTP${status}不重试且保留HTTP错误`,async()=>{
  const h=fixture();let calls=0;const result=await run(h,async()=>{calls++;return new Response('Public denied',{status});});assert.equal(result.ok,false);assert.match(result.error.message,new RegExp('HTTP '+status));assert.equal(calls,1);
});

for(const failure of [new TypeError('Failed to fetch'),Object.assign(Error('Public certificate error'),{code:'CERT_HAS_EXPIRED'}),Error('net::ERR_CERT_AUTHORITY_INVALID')])test('Google无明确瞬时依据或证书错误不重试：'+failure.message,async()=>{
  const h=fixture();let calls=0;const result=await run(h,async()=>{calls++;throw failure;});assert.equal(result.ok,false);assert.match(result.error.message,/无法连接 Google/);assert.equal(calls,1);
});

test('Google响应解析/格式/空译文不重试，正文明确瞬时读错误可补试',async()=>{
  for(const response of [new Response('broken json'),Response.json({unexpected:true}),Response.json([[['']]])]){const h=fixture();let calls=0;const result=await run(h,async()=>{calls++;return response;});assert.equal(result.ok,false);assert.equal(calls,1);}
  const h=fixture();let calls=0;const outcome=run(h,async()=>++calls===1?new Response(new ReadableStream({pull(c){c.error(Object.assign(Error('Public body reset'),{code:'ECONNRESET'}));}})):success());await tick();await h.advance(250);assert.equal((await outcome).ok,true);assert.equal(calls,2);
});

test('Google任一响应段缺失或异常都整体失败，不静默拼接部分译文或重试格式错误',async()=>{
  for(const segment of [null,[null,'Public middle'],['','Public middle'],[12,'Public middle'],{0:'Object is not a segment'},'not a segment']){
    const h=fixture();let calls=0;
    const result=await run(h,async()=>{calls++;return Response.json([[['第一段','Public first'],segment,['最后段','Public last']]]);});
    assert.equal(result.ok,false);assert.match(result.error.message,/格式已变化/);assert.equal(calls,1);
  }
  const h=fixture();let calls=0;
  const result=await run(h,async()=>{calls++;return calls===1?success():Response.json([[['第二段开头','Public second start'],[null,'Public second end']]]);},{text:'A'.repeat(1200)+'B'.repeat(1200)+'C'});
  assert.equal(result.ok,false);assert.equal(calls,2,'异常段之后不继续请求或返回此前成功的部分译文');
});

test('Google正常多段保留换行和可选元数据，一次返回完整译文',async()=>{
  const h=fixture();let calls=0;
  const result=await run(h,async()=>{calls++;return Response.json([[['第一段','Public first',null,null,10],['\n','\n'],['最后段','Public last']]]);});
  assert.equal(result.ok,true);assert.equal(result.value.text,'第一段\n最后段');assert.equal(calls,1);
});

test('Google Retry-After秒与HTTP日期被遵守，过长不抢先补试，异常值按默认有限等待',async()=>{
  for(const header of ['1',new Date(Date.UTC(2026,10,11,12,0,1)).toUTCString(),'not-a-date']){const h=fixture();let calls=0;const outcome=run(h,async()=>++calls===1?new Response('',{status:503,headers:{'retry-after':header}}):success());await tick();const wait=header==='not-a-date'?250:1000;await h.advance(wait-1);assert.equal(calls,1);await h.advance(1);assert.equal((await outcome).ok,true);assert.equal(calls,2);}
  for(const header of ['2','60',new Date(Date.UTC(2026,10,11,12,0,10)).toUTCString()]){const h=fixture();let calls=0;const result=await run(h,async()=>{calls++;return new Response('',{status:503,headers:{'retry-after':header}});});assert.equal(result.ok,false);assert.match(result.error.message,/HTTP 503/);assert.equal(calls,1);assert.equal(h.now(),0);}
});

test('Google取消/配置变化在退避中立即结束，第二次请求不开始',async()=>{
  for(const message of ['Public user cancellation','页面或配置已变化，翻译已取消']){const h=fixture(),controller=new AbortController(),reason=Error(message);let calls=0;const outcome=run(h,async()=>{calls++;return new Response('',{status:503});},{signal:controller.signal});await tick();controller.abort(reason);const result=await outcome;assert.equal(result.ok,false);assert.equal(result.error,reason);await h.advance(1000);assert.equal(calls,1);}
});

test('Google每段只有原20秒总预算，超时不再给补试20秒；剩余不足等待时不开始补试',async()=>{
  const h=fixture();let calls=0;const outcome=run(h,async(_url,options)=>{if(++calls===1){await h.advance(19000);return new Response('',{status:503});}return new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));});await tick();await h.advance(250);assert.equal(calls,2);await h.advance(750);const result=await outcome;assert.equal(result.ok,false);assert.equal(result.error.name,'TimeoutError');assert.equal(h.now(),20000);assert.deepEqual(h.timeouts,[20000,750]);
  const late=fixture();let lateCalls=0;const failed=await run(late,async()=>{lateCalls++;await late.advance(19800);return new Response('',{status:503});});assert.equal(failed.ok,false);assert.match(failed.error.message,/HTTP 503/);assert.equal(lateCalls,1);
});

test('Google退避timer晚调度也在第二fetch前核真实deadline，不依赖timeout事件先被派发',async()=>{
  const h=fixture();let calls=0;const outcome=run(h,async()=>++calls===1?new Response('',{status:503}):success());await tick();h.jump(20000);await h.advance(0);const result=await outcome;assert.equal(result.ok,false);assert.equal(result.error.name,'TimeoutError');assert.equal(calls,1);
});

test('Google分段仅补失败段，成功段不重翻且连续失败最多总2次',async()=>{
  const h=fixture(),calls=[],counts=new Map(),source='A'.repeat(1200)+'B'.repeat(1200)+'C';const outcome=run(h,async url=>{const q=new URL(url).searchParams.get('q');calls.push(q);counts.set(q,(counts.get(q)||0)+1);return q.startsWith('B')&&counts.get(q)===1?new Response('',{status:502}):success();},{text:source});await tick();await h.advance(250);assert.equal((await outcome).ok,true);assert.deepEqual(calls.map(x=>x[0]),['A','B','B','C']);assert.deepEqual(h.timeouts,[20000,20000,19750,20000]);
  const failed=fixture();let tries=0;const again=run(failed,async()=>{tries++;return new Response('',{status:503});});await tick();await failed.advance(250);assert.equal((await again).ok,false);assert.equal(tries,2);
});

test('OpenAI付费POST与参数错误不参与Google重试',async()=>{
  const h=fixture();let calls=0;await assert.rejects(h.translate({provider:'openai',endpoint:'https://public.invalid/v1',model:'public'},{...request},String,async()=>{calls++;return new Response('',{status:503});}),/HTTP 503/);assert.equal(calls,1);assert.deepEqual(h.timeouts,[45000]);await assert.rejects(h.translate({provider:'google'},{...request,to:'auto'},String,async()=>{calls++;return success();}),/语言代码/);assert.equal(calls,1);
});

test('Google 429 cancels the response, preserves Retry-After for the shared gate and never starts a local retry', async()=>{
  for (const header of [null,'120','Wed, 11 Nov 2026 12:01:00 GMT']) {
    const h=fixture(),controller=new AbortController();
    let calls=0,cancelled=false,gateError;
    const priority=()=>3;
    const gate={async run(read,options){
      assert.equal(options.signal,controller.signal);assert.equal(options.priority,priority);
      try{return await read();}catch(error){gateError=error;throw error;}
    }};
    const result=await run(h,()=>{
      calls++;
      return new Response(new ReadableStream({cancel(){cancelled=true;}},{highWaterMark:0}),{status:429,headers:header?{'Retry-After':header}:{}});
    },{signal:controller.signal,googlePriority:priority},gate);
    assert.equal(result.error,gateError);assert.equal(gateError.status,429);assert.equal(gateError.retryAfter,header);
    assert.equal(cancelled,true);await h.advance(60000);assert.equal(calls,1);
  }
});

test('Google cooldown admission is outside the segment budget, including a queued retry',async()=>{
  const h=fixture(),calls=[];
  const gate={async run(read){await h.advance(60000);return read();}};
  const task=run(h,()=>{
    calls.push(h.now());
    return calls.length===1?new Response('',{status:503}):success();
  },{},gate);
  await tick();await h.advance(250);
  assert.equal((await task).ok,true);assert.deepEqual(calls,[60000,120250]);
  assert.deepEqual(h.timeouts,[20000,19750]);
});

test('Google probe gets one physical request and requires a valid translation',async()=>{
  const cases=[
    [()=>new Response('',{status:503}), /503/],
    [()=>Response.json({bad:true}), /格式已变化/],
    [()=>Response.json([[['   ']]]), /没有返回译文/],
    [success, null],
  ];
  for(const [makeResponse,expectedError] of cases){
    const h=fixture();let calls=0;
    const gate={run:read=>read(true)};
    const result=await run(h,()=>{calls++;return makeResponse();},{},gate);
    assert.equal(calls,1);
    assert.equal(result.ok,expectedError===null);
    if(expectedError)assert.match(result.error.message,expectedError);
    else assert.equal(result.value.text,'Public translated');
  }
});
