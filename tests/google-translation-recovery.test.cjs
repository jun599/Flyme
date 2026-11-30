'use strict';
// Real core.translate and TranslationQueue; Google URL is rewritten only in the
// injected fetch transport to an owned 127.0.0.1 HTTP server. No external fetch.
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {translate}=require('../src/core.cjs'),{TranslationQueue}=require('../src/translation-queue.cjs');
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/google-translation-recovery-20261102');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-'));
const files=['src/core.cjs','src/translation-queue.cjs','src/service-response.cjs','src/chat-bridge.cjs','src/chat-preload.cjs','tests/google-translation-recovery.test.cjs'];
const hashes=()=>Object.fromEntries(files.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const report={passed:false,output,sourcesBefore:hashes(),cases:[],realDataTouched:false,realAccountsUsed:false,externalNetworkUsed:false,messagesSent:false,timing:'Production 20000ms Google timeouts are not mocked or accelerated'};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(read,label,timeout=1500){for(const end=Date.now()+timeout;Date.now()<end;){if(read())return;await delay(5);}throw Error(label+' timed out');}
let planned=0;
function check(name,operation){planned++;test(name,{timeout:27000},async t=>{const result={name,passed:false},start=performance.now();report.cases.push(result);try{await operation(t,result);result.passed=true;}catch(error){result.error=error.stack;throw error;}finally{result.elapsedMs=Math.round(performance.now()-start);}});}
function response(text){return JSON.stringify([[["公开恢复译文："+text,text,null,null]],null,'en']);}
async function fixture(t,mode){
  const requests=[],responses=[];
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1'),text=url.searchParams.get('q'),record={text,closed:false};requests.push(record);res.on('close',()=>{record.closed=true;});
    const good=()=>{res.writeHead(200,{'content-type':'application/json'});res.end(response(text));};
    if(!text.endsWith(' first')){good();return;}
    if(mode==='slow-success'){setTimeout(good,80);return;}
    if(/^http-/.test(mode)){res.writeHead(Number(mode.slice(5)),{'content-type':'application/json'});res.end('{"error":"PUBLIC_REMOTE_ERROR_DETAIL"}');return;}
    if(mode==='invalid-json'){res.writeHead(200,{'content-type':'application/json'});res.end('{"broken":');return;}
    if(mode==='invalid-shape'){res.writeHead(200,{'content-type':'application/json'});res.end('{"unexpected":true}');return;}
    if(mode==='empty-translation'){res.writeHead(200,{'content-type':'application/json'});res.end('[[["","source",null,null]],null,"en"]');return;}
    if(mode==='socket-close'){req.socket.destroy();return;}
    if(mode==='hanging-headers')return;
    if(mode==='hanging-body'){res.writeHead(200,{'content-type':'application/json'});res.write('[[["');return;}
    throw Error('Unknown local fixture mode');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const fetcher=async(input,options)=>{
    const original=new URL(input);assert.equal(original.origin,'https://translate.googleapis.com');assert.equal(original.pathname,'/translate_a/single');assert.equal(original.searchParams.get('tl'),'zh-CN');assert.equal(original.searchParams.get('sl'),'en');assert.ok(original.searchParams.get('q').startsWith('Public recovery '));
    const local=new URL('http://127.0.0.1:'+server.address().port+'/google');local.search=original.search;
    const received=await fetch(local,options);responses.push({text:original.searchParams.get('q'),received});return received;
  };
  return {requests,responses,fetcher};
}
function queue(t){const value=new TranslationQueue({limit:1,receivingLimit:1,perAccount:1});t.after(()=>value.close());return value;}
function run(value,owner,text,fetcher,options){return value.run(owner,'incoming',signal=>translate({provider:'google'},{text,from:'en',to:'zh',signal},String,fetcher),options);}
function empty(value){assert.equal(value.active(),0);assert.equal(value.jobs.size,0);assert.equal(value.waiting.length,0);}
async function failureThenNext(t,result,mode,accept,{realTimeout=false}={}){
  const local=await fixture(t,mode),value=queue(t),owner={},firstText='Public recovery '+mode+' first',secondText='Public recovery '+mode+' next';
  const start=performance.now(),first=run(value,owner,firstText,local.fetcher);let failure;
  const rejected=assert.rejects(first,error=>{failure=error;return accept(error);});
  const second=run(value,owner,secondText,local.fetcher);
  assert.equal(value.active(),1);assert.equal(value.waiting.length,1);
  await rejected;result.failureMs=Math.round(performance.now()-start);result.failure={name:failure.name,message:failure.message};
  const next=await second;assert.equal(next.text,'公开恢复译文：'+secondText);empty(value);
  const expectedAttempts=['http-500','http-503','socket-close'].includes(mode)?2:1;
  assert.equal(local.requests.filter(request=>request.text===firstText).length,expectedAttempts,'Only eligible transient failures receive one bounded retry');assert.equal(local.requests.filter(request=>request.text===secondText).length,1);result.firstAttempts=expectedAttempts;
  assert.doesNotMatch(failure.message,/PUBLIC_REMOTE_ERROR_DETAIL/);
  if(realTimeout){assert.ok(result.failureMs>=19000&&result.failureMs<26000,'The real 20 second Google deadline must release the slot');assert.equal(local.requests[0].text,firstText);}
  const firstBody=local.responses.find(item=>item.text===firstText)?.received.body;
  if(firstBody)assert.equal(firstBody.locked,false,'Response reader cannot retain its lock after failure');
  result.requests=local.requests;result.next=next;result.queueEmpty=true;
}
check('Google 慢响应成功后，同账号等待消息继续执行，不丢消息',async(t,result)=>{
  const local=await fixture(t,'slow-success'),value=queue(t),owner={};
  const first=run(value,owner,'Public recovery slow first',local.fetcher),second=run(value,owner,'Public recovery slow next',local.fetcher);
  await until(()=>local.requests.length===1,'first request started');await delay(20);assert.equal(local.requests.length,1);assert.equal(value.waiting.length,1);
  assert.deepEqual(await Promise.all([first,second]),[{text:'公开恢复译文：Public recovery slow first'},{text:'公开恢复译文：Public recovery slow next'}]);empty(value);result.requests=local.requests;result.queueEmpty=true;
});
for(const status of [429,500,503])check('Google HTTP '+status+' 明确拒绝，取消错误body且后续消息恢复',async(t,result)=>failureThenNext(t,result,'http-'+status,error=>new RegExp('HTTP '+status).test(error.message)));
for(const [mode,match]of [['invalid-json',/格式已变化/],['invalid-shape',/格式已变化/],['empty-translation',/没有返回译文/],['socket-close',/无法连接 Google/]])check('Google '+mode+' 不伪装成功或卡住后续消息',async(t,result)=>failureThenNext(t,result,mode,error=>match.test(error.message)));
check('Google 响应头永久不返回：生产20秒超时释放slot并继续下一条',async(t,result)=>failureThenNext(t,result,'hanging-headers',error=>error.name==='TimeoutError',{realTimeout:true}));
check('Google 响应正文永久挂起：生产20秒超时取消reader并继续下一条',async(t,result)=>failureThenNext(t,result,'hanging-body',error=>error.name==='TimeoutError',{realTimeout:true}));
check('取消单个进行中的Google请求立即释放slot；已排队下一条成功',async(t,result)=>{
  const local=await fixture(t,'hanging-headers'),value=queue(t),owner={},controller=new AbortController(),reason=Error('Public user cancellation');
  const first=run(value,owner,'Public recovery explicit-cancel first',local.fetcher,{signal:controller.signal}),rejected=assert.rejects(first,error=>error===reason),next=run(value,owner,'Public recovery explicit-cancel next',local.fetcher);
  await until(()=>local.requests.length===1,'headers request started');const start=performance.now();controller.abort(reason);await rejected;assert.equal((await next).text,'公开恢复译文：Public recovery explicit-cancel next');empty(value);result.releaseMs=Math.round(performance.now()-start);assert.ok(result.releaseMs<1500);result.requests=local.requests;result.queueEmpty=true;
});
check('取消整批Google任务不启动旧等待项，新任务不被无视signal的旧transport拖住',async(t,result)=>{
  const value=queue(t),owner={},calls=[];let resolveOld;
  const fetcher=(input,options)=>{const text=new URL(input).searchParams.get('q');calls.push(text);if(text.endsWith(' first'))return new Promise(resolve=>{resolveOld=resolve;});return Promise.resolve(new Response(response(text)));};
  const first=run(value,owner,'Public recovery cohort first',fetcher),obsolete=run(value,owner,'Public recovery cohort obsolete',fetcher),rejected=Promise.all([assert.rejects(first,/Public cohort cancelled/),assert.rejects(obsolete,/Public cohort cancelled/)]);
  value.cancel(owner,'Public cohort cancelled');await rejected;empty(value);
  assert.equal((await run(value,owner,'Public recovery cohort fresh',fetcher)).text,'公开恢复译文：Public recovery cohort fresh');empty(value);
  resolveOld(new Response(response('Public recovery cohort first')));await delay(10);empty(value);assert.deepEqual(calls,['Public recovery cohort first','Public recovery cohort fresh']);result.calls=calls;result.queueEmpty=true;result.ignoringSignalMock='Deliberate non-native fetch: cancel still releases the slot; not evidence of a production fetch timeout bug';
});
test.after(()=>{report.sourcesAfter=hashes();report.sourcesUnchanged=JSON.stringify(report.sourcesBefore)===JSON.stringify(report.sourcesAfter);report.passed=report.cases.length===planned&&report.cases.every(result=>result.passed)&&report.sourcesUnchanged;fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,checks:report.cases.length,output,sourcesUnchanged:report.sourcesUnchanged}));});
