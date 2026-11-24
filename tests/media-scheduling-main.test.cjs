'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {NativeSubmitGuard}=require('../src/native-submit-guard.cjs');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
const code=source.slice(source.indexOf('async function messagePlatform('),source.indexOf('async function messageJobBinding('));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function harness({canonical=uid=>uid}={}){
  const accounts=new Map(),views=new Map(),calls=[],commits=[],gates=[],timings=[],nativeSubmits=new NativeSubmitGuard();
  const scope={readOnlyInspection:false,quitting:false,accountById:id=>accounts.get(id),views,nativeSubmits,runMessagePlatform:function nativeFixture(){},runTaskMediaPlatform:function mediaFixture(){},store:{effectiveTranslation:()=>({})},prohibitsChinese:()=>false,performance,messageJobMetrics:{record:value=>timings.push(value)},recordDiagnostic(){},diagnosticErrorCode:()=> 'PUBLIC_ERROR',require};
  scope.requireTaskMedia=()=>({submissionChunks(){throw Error('Stub executor does not read files');}});
  // The production host still owns preparation, canonical peer guard and
  // current-view checks. This gate stands in for the complete media executor.
  scope.executeTaskMedia=async({input,beginSubmit})=>{if(!await beginSubmit())return{submitted:false,state:'not-submitted',code:'cancelled-before-submit'};commits.push(input);return new Promise((resolve,reject)=>gates.push({resolve,reject,input}));};
  vm.runInNewContext(code+'\nthis.submit=messagePlatform;',scope);
  function add(id){
    accounts.set(id,{id,platform:'whatsapp',isOff:false});
    const record={navigationRevision:1,view:{webContents:{isDestroyed:()=>false,executeJavaScript:async program=>{
      const prefix='('+scope.runMessagePlatform.toString()+')(',payload=JSON.parse(program.slice(prefix.length,-1));calls.push({accountId:id,...payload});
      if(payload.action==='prepare')return {ready:true,prepared:true,ownerId:payload.ownerId,operationId:payload.operationId,sessionId:'public-session',targetUid:canonical(payload.uid)};
      return {submitted:false,state:'not-submitted'};
    }}}};views.set(id,record);return record;
  }
  let serial=0;
  const submit=(id,uid,signal)=>scope.submit(id,'submit',{accountId:id,jobId:'public-job',ownerId:'123@c.us',uid,kind:'broadcast',text:'Public fixture',mediaList:[{assetId:'public-asset'}],attemptId:'public-attempt-'+(++serial),signal,beforeCommit:()=>true});
  return {scope,add,submit,calls,commits,gates,timings,nativeSubmits};
}
const ack={submitted:true,state:'submitted'};

test('主进程媒体：同账号不同群和不同账号同时进入，单群后项按实际原生Promise顺序',async()=>{
  const h=harness();h.add('a');h.add('b');
  const first=h.submit('a','11@g.us'),second=h.submit('a','22@g.us'),other=h.submit('b','11@g.us');await flush();
  assert.deepEqual(h.commits.map(value=>[value.accountId,value.uid]),[['a','11@g.us'],['a','22@g.us'],['b','11@g.us']]);
  const same=h.submit('a','11@g.us');await flush();assert.equal(h.commits.length,3);
  h.gates[1].resolve(ack);h.gates[2].resolve(ack);await Promise.all([second,other]);assert.equal(h.commits.length,3,'other peers cannot release the original peer');
  h.gates[0].resolve(ack);await first;await flush();assert.equal(h.commits.length,4);h.gates[3].resolve(ack);assert.equal((await same).submitted,true);
  assert.equal(h.nativeSubmits.pending('a'),false);assert.equal(h.timings.length,4);assert.ok(h.timings.every(value=>value.phase==='media-queue'&&value.durationMs>=0));
});

test('主进程媒体：原始号码和别名解析为同一实际目标时排队，轮到后重新prepare不复用过期slot',async()=>{
  const h=harness({canonical:()=> '99@lid'});h.add('a');
  const first=h.submit('a','11@c.us');await flush();const alias=h.submit('a','99@lid');await flush();
  assert.equal(h.commits.length,1);assert.deepEqual(h.calls.map(value=>value.action),['prepare','prepare','cancel']);
  h.gates[0].resolve(ack);await first;await flush();assert.deepEqual(h.calls.map(value=>value.action),['prepare','prepare','cancel','prepare']);assert.equal(h.commits.length,2);
  h.gates[1].resolve(ack);assert.equal((await alias).submitted,true);
});

test('主进程媒体：队列中取消不提交，原生已执行的取消不提前放行同群',async()=>{
  const h=harness();h.add('a');const a=new AbortController(),b=new AbortController();
  const first=h.submit('a','11@g.us',a.signal);await flush();const cancelled=h.submit('a','11@g.us',b.signal),third=h.submit('a','11@g.us');await flush();a.abort();b.abort();await flush();
  assert.equal(h.commits.length,1);assert.equal(h.nativeSubmits.pending('a','11@g.us'),true);
  h.gates[0].resolve(ack);assert.equal((await first).submitted,true);assert.equal((await cancelled).code,'cancelled-before-submit');await flush();assert.equal(h.commits.length,2);
  h.gates[1].resolve(ack);assert.equal((await third).submitted,true);
});

test('主进程媒体：排队期间实际目标或登录会话变化，重新prepare不允许提交',async()=>{
  for(const change of ['target','session']){
    let target='99@lid';const h=harness({canonical:()=>target}),view=h.add('a');
    const first=h.submit('a','11@c.us');await flush();const alias=h.submit('a','99@lid');await flush();
    if(change==='target')target='88@lid';else{const execute=view.view.webContents.executeJavaScript;view.view.webContents.executeJavaScript=async code=>({...await execute(code),sessionId:'public-new-session'});}
    h.gates[0].resolve(ack);await first;assert.equal((await alias).code,'native-target-binding-unavailable');assert.equal(h.commits.length,1);assert.equal(h.nativeSubmits.pending('a'),false);
  }
});
