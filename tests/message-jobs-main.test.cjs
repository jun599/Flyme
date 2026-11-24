'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {NativeSubmitGuard}=require('../src/native-submit-guard.cjs');
const {prohibitsChinese}=require('../src/core.cjs');
const {executeTaskMedia}=require('../src/task-media-submit.cjs');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
const code=source.slice(source.indexOf('async function messagePlatform('),source.indexOf('function diagnosticErrorCode('));
function harness({bindings=[{ready:true,ownerId:'123@c.us'}],isOff=false}={}){
  const account={id:'a',platform:'whatsapp',isOff,translation:{outgoing:false,incoming:false,prohibitChinese:false}},record={starting:false,navigationRevision:1,view:{webContents:{isDestroyed:()=>false,isLoading:()=>false}}},calls=[],policies=new Map(),policyReads=[],timings=[];
  const scope={readOnlyInspection:false,quitting:false,accountById:()=>account,views:new Map([['a',record]]),nativeSubmits:new NativeSubmitGuard(),runMessagePlatform:()=>{},runTelegramAMessage:function publicTelegramA(){},store:{effectiveTranslation:(id,peer)=>{policyReads.push({id,peer});return policies.get(peer)||account.translation;}},prohibitsChinese,Date,JSON,require:name=>name==='node:crypto'?require('node:crypto'):{setTimeout:async(_ms,_value,{signal})=>{signal?.throwIfAborted();}},recordDiagnostic:()=>{},diagnosticErrorCode:()=> 'PUBLIC_TEST_FAILURE',getView:async()=>record};
  Object.assign(scope,{performance,messageJobMetrics:{record:value=>timings.push(value)}});
  record.view.webContents.executeJavaScript=async()=>{calls.push('native');return bindings[Math.min(calls.length-1,bindings.length-1)];};
  vm.runInNewContext(code+'\nthis.binding=messageJobBinding;this.platform=messagePlatform;',scope);
  return{scope,account,record,calls,policies,policyReads,timings};
}

test('刷新对象列表将原owner透传给原页面校验，不默默读取新登录账号列表',async()=>{
  const code=source.slice(source.indexOf('  messageTargets:'),source.indexOf('  saveMessageJob:async ')),calls=[];
  const scope={messagePlatform:async(...args)=>{calls.push(args);return{targetState:'error',code:'login-owner-changed'};}};
  vm.runInNewContext('this.actions={'+code+'};',scope);
  await scope.actions.messageTargets({accountId:'a',ownerId:'old-owner'});await scope.actions.messageTargets({accountId:'a'});
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[['a','targets',{ownerId:'old-owner'}],['a','targets',{}]]);
});
test('冷启动owner先出现也继续等待真实发送接口，不把未就绪永久判成绑定失败',async()=>{
  const h=harness({bindings:[{ready:false,ownerId:'123@c.us'},{ready:true,ownerId:'123@c.us'}]});
  const result=await h.scope.binding('a');assert.equal(result.ready,true);assert.equal(result.ownerId,'123@c.us');assert.equal(h.calls.length,2);assert.equal(h.timings.length,1);assert.equal(h.timings[0].phase,'binding');assert.ok(Number.isFinite(h.timings[0].durationMs)&&h.timings[0].durationMs>=0);
});
test('暂停账号不重建网页；同账号另一群原生提交不阻止读取绑定',async()=>{
  const h=harness({isOff:true});let opens=0;h.scope.getView=async()=>{opens++;return h.record;};h.scope.views.clear();
  assert.equal((await h.scope.binding('a')).ready,false);assert.equal(opens,0);assert.equal(h.calls.length,0);
  h.account.isOff=false;h.scope.views.set('a',h.record);let settle;const task=h.scope.nativeSubmits.run('a','456@g.us',h.record,()=>new Promise(resolve=>settle=resolve));
  assert.equal((await h.scope.binding('a')).ready,true);assert.equal(h.calls.length,1);settle();await task;
});
test('宿主原生调用守卫跨外层超时保留且导航后结果只能未明，不能重发',async()=>{
  for(const platform of ['whatsapp','telegram-k','telegram-z']){
    let settle,commits=0;const h=telegramHarness(input=>input.action==='prepare'?prepared(input):input.action==='commit'?(commits++,new Promise(resolve=>settle=resolve)):{submitted:false});h.account.platform=platform;
    const input={...telegramInput(),...(platform==='whatsapp'?{ownerId:'123@c.us',uid:'456@c.us'}:{})};
    const first=h.scope.platform('a','submit',input);while(!settle)await Promise.resolve();assert.equal(h.scope.nativeSubmits.pending('a'),true);
    const duplicate=h.scope.platform('a','submit',{...input,attemptId:'public-other-attempt'});await new Promise(resolve=>setImmediate(resolve));assert.equal(commits,1);
    h.record.navigationRevision++;settle({ready:true,submitted:true,ownerId:input.ownerId,targetUid:input.uid,messageId:'public-local'});const result=await first;assert.equal(result.uncertain,true);assert.equal(result.code,'page-changed');assert.equal((await duplicate).submitted,false);assert.equal(commits,1);assert.equal(h.scope.nativeSubmits.pending('a'),false);
  }
});

function telegramHarness(handler,mediaHandler){
  const h=harness();h.account.platform='telegram-k';h.requests=[];
  h.scope.runTaskMediaPlatform=function publicNativeMediaFixture(){};
  h.record.view.webContents.executeJavaScript=program=>{
    const mediaPrefix='('+h.scope.runTaskMediaPlatform.toString()+')(',media=program.startsWith(mediaPrefix),runner=h.account.platform==='telegram-z'?h.scope.runTelegramAMessage:h.scope.runMessagePlatform,prefix=media?mediaPrefix:'('+runner.toString()+')(';assert.equal(program.startsWith(prefix),true);assert.equal(program.endsWith(')'),true);
    const input=JSON.parse(program.slice(prefix.length,-1));h.requests.push(input);return Promise.resolve().then(()=>(media?mediaHandler:handler)(input,h));
  };
  return h;
}
const prepared=input=>({ready:true,prepared:true,submitted:false,ownerId:input.ownerId,operationId:input.operationId,sessionId:'public-session-1',targetUid:input.uid});
const telegramInput=signal=>({ownerId:'123',uid:'menu_456',text:'Public two-phase fixture',mediaList:[],attemptId:'public-attempt-12345678',signal,recordTextSubmission:async()=>true});

test('TG预检从不占用原生提交锁；只有同一已准备操作可进入一次commit',async()=>{
  let releasePrepare,releaseCommit;
  const h=telegramHarness(input=>input.action==='prepare'?new Promise(resolve=>releasePrepare=()=>resolve(prepared(input))):input.action==='commit'?new Promise(resolve=>releaseCommit=resolve):{submitted:false});
  const controller=new AbortController(),work=h.scope.platform('a','submit',telegramInput(controller.signal));
  await Promise.resolve();assert.equal(h.scope.nativeSubmits.pending('a'),false);releasePrepare();
  while(!releaseCommit)await Promise.resolve();assert.equal(h.scope.nativeSubmits.pending('a'),true);
  assert.deepEqual(h.requests.map(value=>value.action),['prepare','commit']);assert.equal(h.requests[0].operationId,h.requests[1].operationId);
  assert.equal(Object.hasOwn(h.requests[0],'signal'),false);assert.equal(Object.hasOwn(h.requests[0],'attemptId'),false);
  releaseCommit({ready:true,submitted:true,state:'submitted',ownerId:'123'});assert.equal((await work).submitted,true);assert.equal(h.scope.nativeSubmits.pending('a'),false);
});

test('TG异步预检期间取消，即使页面取消IPC失败也永不commit',async()=>{
  let release;const diagnostics=[];
  const h=telegramHarness(input=>{if(input.action==='prepare')return new Promise(resolve=>release=()=>resolve(prepared(input)));throw new Error('Public cancellation IPC unavailable');});
  h.scope.recordDiagnostic=(...value)=>diagnostics.push(value);
  const controller=new AbortController(),work=h.scope.platform('a','submit',telegramInput(controller.signal));await Promise.resolve();controller.abort();release();
  const result=await work;await Promise.resolve();assert.equal(result.submitted,false);assert.equal(result.state,'not-submitted');assert.equal(result.uncertain,undefined);
  assert.deepEqual(h.requests.map(value=>value.action),['prepare','cancel']);assert.equal(h.scope.nativeSubmits.pending('a'),false);assert.equal(diagnostics.length,1);
});

test('TG预检后换页或返回伪造准备回执均未提交，明确取消临时slot',async t=>{
  for(const changed of ['navigation','owner','operation','unconfirmed'])await t.test(changed,async()=>{
    const h=telegramHarness(input=>{
      if(input.action==='cancel')return{submitted:false};
      assert.equal(input.action,'prepare');if(changed==='navigation')h.record.navigationRevision++;
      return{...prepared(input),...(changed==='owner'?{ownerId:'999'}:changed==='operation'?{operationId:'other-operation'}:changed==='unconfirmed'?{prepared:false,submitted:true}:{})};
    });
    const result=await h.scope.platform('a','submit',telegramInput());assert.equal(result.submitted,false);assert.equal(result.uncertain,undefined);assert.deepEqual(h.requests.map(value=>value.action),changed==='navigation'?['prepare']:['prepare','cancel']);
  });
});

test('TG native提交期间取消不提前释放guard，原生晚结果只能未明',async()=>{
  let finish;const h=telegramHarness(input=>input.action==='prepare'?prepared(input):input.action==='commit'?new Promise(resolve=>finish=resolve):{submitted:false,uncertain:true});
  const controller=new AbortController(),work=h.scope.platform('a','submit',telegramInput(controller.signal));while(!finish)await Promise.resolve();controller.abort();
  assert.equal(h.scope.nativeSubmits.pending('a'),true);h.record.navigationRevision++;
  finish({submitted:true,state:'submitted'});const result=await work;assert.equal(result.uncertain,true);assert.equal(result.code,'page-changed');assert.equal(h.scope.nativeSubmits.pending('a'),false);
  assert.equal(h.requests.filter(value=>value.action==='commit').length,1);
});

test('已取消TG请求无页面调用；预检异常不伪称原生提交成功',async()=>{
  const h=telegramHarness(()=>{throw new Error('Public prepare failure');}),controller=new AbortController();controller.abort();
  assert.equal((await h.scope.platform('a','submit',telegramInput(controller.signal))).submitted,false);assert.equal(h.requests.length,0);
  const result=await h.scope.platform('a','submit',telegramInput());assert.equal(result.submitted,false);assert.equal(result.code,'native-preparation-failed');assert.equal(h.requests.some(value=>value.action==='commit'),false);
});

test('TG native期间取消不撤销已提交事实；清理IPC丢失仍保留同页面晚ack供调度核对',async()=>{
  let finish;const h=telegramHarness(input=>{if(input.action==='prepare')return prepared(input);if(input.action==='commit')return new Promise(resolve=>finish=resolve);throw new Error('Public lost cancellation IPC');});
  const controller=new AbortController(),work=h.scope.platform('a','submit',telegramInput(controller.signal));while(!finish)await Promise.resolve();controller.abort();
  assert.equal(h.scope.nativeSubmits.pending('a'),true);finish({ready:true,submitted:true,state:'submitted'});const result=await work;
  assert.equal(result.uncertain,undefined);assert.equal(result.submitted,true);assert.equal(result.state,'submitted');assert.equal(h.requests.filter(value=>value.action==='commit').length,1);assert.equal(h.scope.nativeSubmits.pending('a'),false);
});

test('TG最后提交门拒绝已取消的任务阶段，预检成功仍不调用native commit',async()=>{
  let decisions=0;const h=telegramHarness(input=>input.action==='prepare'?prepared(input):{submitted:false});
  const result=await h.scope.platform('a','submit',{...telegramInput(),beforeCommit:()=>{decisions++;return false;}});
  assert.equal(decisions,1);assert.equal(result.submitted,false);assert.equal(result.code,'cancelled-before-submit');
  assert.deepEqual(h.requests.map(value=>value.action),['prepare','cancel']);assert.equal(h.scope.nativeSubmits.pending('a'),false);
});

test('异步最后提交门落盘期间不提交；期间换页或开启禁中文仍阻止native',async()=>{
  for(const change of ['none','page','chinese']){
    let release,entered=false;const gate=new Promise(resolve=>release=resolve),h=telegramHarness(input=>input.action==='prepare'?prepared(input):{ready:true,submitted:true});
    const work=h.scope.platform('a','submit',{...telegramInput(),text:'公开中文',beforeCommit:()=>{entered=true;return gate;}});
    while(!entered)await Promise.resolve();assert.equal(h.requests.some(value=>value.action==='commit'),false);
    if(change==='page')h.record.navigationRevision++;if(change==='chinese')h.account.translation.prohibitChinese=true;release(true);const result=await work;
    assert.equal(h.requests.filter(value=>value.action==='commit').length,change==='none'?1:0);assert.equal(result.submitted,change==='none');if(change==='chinese')assert.equal(result.code,'chinese-prohibited');
  }
});

test('禁中文任务按实际目标有效策略拦截，不依赖outgoing或当前前台会话',async()=>{
  for(const [platform,uid,peer]of [['whatsapp','456@c.us','456@c.us'],['telegram-k','menu_456','456'],['telegram-k','menu_-456','-456'],['telegram-z','menu_-10012345678901234567','-10012345678901234567']]){
    const h=telegramHarness(input=>input.action==='prepare'?prepared(input):{ready:true,submitted:true});h.account.platform=platform;h.policies.set(peer,{prohibitChinese:true,outgoing:false,to:'en',outgoingTo:'ja'});h.policies.set('some-foreground-peer',{prohibitChinese:false});
    const result=await h.scope.platform('a','submit',{...telegramInput(),uid,text:'公开中文任务',ownerId:platform==='whatsapp'?'123@c.us':'123'});assert.equal(result.submitted,false,platform);assert.equal(result.state,'not-submitted');assert.equal(result.code,'chinese-prohibited');assert.equal(result.uncertain,undefined);assert.equal(h.requests.length,0);assert.deepEqual(h.policyReads.at(-1),{id:'a',peer});
  }
  const allowed=telegramHarness(input=>input.action==='prepare'?prepared(input):{ready:true,submitted:true});allowed.account.translation.prohibitChinese=true;allowed.policies.set('456',{prohibitChinese:false,outgoing:false});const result=await allowed.scope.platform('a','submit',{...telegramInput(),text:'允许的中文例外'});assert.equal(result.submitted,true);assert.equal(allowed.requests.filter(value=>value.action==='commit').length,1);
});

test('禁中文策略在异步预检后和最后commit门再次检查，明确未提交且清理准备slot',async()=>{
  for(const point of ['prepare','beforeCommit']){
    let committed=0,decisions=0;const h=telegramHarness(input=>{if(input.action==='prepare'){if(point==='prepare')h.account.translation.prohibitChinese=true;return prepared(input);}if(input.action==='commit')committed++;return{ready:true,submitted:true};});
    const result=await h.scope.platform('a','submit',{...telegramInput(),text:'公开中文任务',beforeCommit:()=>{decisions++;if(point==='beforeCommit')h.account.translation.prohibitChinese=true;return true;}});assert.equal(result.code,'chinese-prohibited',point);assert.equal(result.state,'not-submitted');assert.equal(result.submitted,false);assert.equal(result.uncertain,undefined);assert.equal(committed,0);assert.ok(h.requests.some(value=>value.action==='cancel'));assert.equal(decisions,point==='prepare'?0:1);assert.equal(h.scope.nativeSubmits.pending('a'),false);
  }
});

function mediaTaskHarness({count=1,onMedia=()=>{}}={}){
  const media=Array.from({length:count},(_,index)=>({id:'public-ref-'+index,assetId:'public-asset-'+index,type:'image/png',name:'public.png',size:1,sha256:'a'.repeat(64)})),progress=[];
  const h=telegramHarness(input=>input.action==='prepare'?prepared(input):{ready:true},async input=>{await onMedia(input,h);const indexes=input.action==='commit-album'?Array.from({length:input.index%10+1},(_,offset)=>input.index-input.index%10+offset):[input.index];return ['commit-item','commit-album'].includes(input.action)?{ready:true,submitted:true,state:'submitted',mediaSubmitted:indexes.length,receipts:indexes.map(index=>({index,assetId:media[index].assetId,messageId:'public-message-'+index,status:'submitted',...(indexes.length>1?{groupedId:'700'}:{})}))}:{ready:true,...(input.action==='finish'?{itemPrepared:true}:{})};});
  h.scope.executeTaskMedia=executeTaskMedia;h.scope.requireTaskMedia=()=>({submissionChunks:async function*(){for(let index=0;index<media.length;index++){yield{kind:'start',index};yield{kind:'chunk',index,chunk:Buffer.from([0])};yield{kind:'finish',index};}}});
  return Object.assign(h,{media,progress,input:()=>({...telegramInput(),platform:h.account.platform,text:'公开图片附言',mediaList:media,recordMediaProgress:value=>{progress.push(value);return true;},beforeCommit:()=>true})});
}

test('媒体附言命中禁中文时首项未提交，不误记uncertain或调用原生发送',async()=>{
  const h=mediaTaskHarness({onMedia:(input,scope)=>{if(input.action==='finish')scope.account.translation.prohibitChinese=true;}}),result=await h.scope.platform('a','submit',h.input());assert.equal(result.code,'chinese-prohibited');assert.equal(result.state,'not-submitted');assert.equal(result.submitted,false);assert.equal(result.uncertain,undefined);assert.equal(h.requests.some(value=>value.action==='commit-item'),false);assert.deepEqual(h.progress,[]);
});

test('首相册已ACK后开启禁中文，保留已发凭证，尾部明确未发而非结果未明',async()=>{
  const h=mediaTaskHarness({count:11,onMedia:(input,scope)=>{if(input.action==='commit-album'&&input.index===9)scope.account.translation.prohibitChinese=true;}}),result=await h.scope.platform('a','submit',h.input());assert.equal(result.code,'chinese-prohibited');assert.equal(result.submitted,false);assert.equal(result.uncertain,false);assert.equal(result.mediaSubmitted,10);assert.equal(result.receipts[0].status,'submitted');assert.equal(result.receipts[0].messageId,'public-message-0');assert.equal(h.requests.filter(value=>value.action==='commit-album').length,1);assert.equal(h.progress.at(-1).status,'submitted');assert.equal(h.scope.nativeSubmits.pending('a'),false);
});
test('相册最后一条意图落盘期间开启禁中文，主进程最后commit-album门阻断整组',async()=>{
 const h=mediaTaskHarness({count:2}),request=h.input();request.recordMediaProgress=value=>{h.progress.push(value);if(value.index===1&&value.status==='uncertain')h.account.translation.prohibitChinese=true;return true;};
 const result=await h.scope.platform('a','submit',request);assert.equal(result.code,'chinese-prohibited');assert.equal(result.state,'not-submitted');assert.equal(result.uncertain,undefined);assert.equal(h.requests.some(value=>value.action==='commit-album'),false);assert.equal(result.mediaSubmitted,0);assert.equal(h.scope.nativeSubmits.pending('a'),false);
});

test('旧自动翻译己方消息存储不再改变有效自发消息策略，也不改写历史设置',()=>{
  const begin=source.indexOf('getSettings:()=>{const s=store.state.settings;return {readOnlyInspection'),end=source.indexOf(',getVoiceSettings:',begin);assert.ok(begin>=0&&end>begin);
  const settings={pauseTransFromSelf:false,historyTranslation:false,confirmSend:true},scope={store:{state:{settings}},readOnlyInspection:false,metadataInspection:false,startupLocale:'zh-CN'};
  const actual=vm.runInNewContext('('+source.slice(begin+'getSettings:'.length,end)+')()',scope);assert.equal(actual.pauseTransFromSelf,true);assert.equal(settings.pauseTransFromSelf,false);
});

test('Telegram A 使用独立runner并保留长字符串目标、当前会话及提交锁',async()=>{
  let release;const h=telegramHarness(input=>input.action==='prepare'?prepared(input):input.action==='commit'?new Promise(resolve=>release=resolve):{submitted:false});h.account.platform='telegram-z';
  const uid='menu_-10012345678901234567',work=h.scope.platform('a','submit',{...telegramInput(),uid});
  while(!release)await Promise.resolve();assert.equal(h.scope.nativeSubmits.pending('a',uid),true);assert.equal(h.requests[0].uid,uid);assert.equal(h.requests[0].platform,'telegram-z');
  release({ready:true,submitted:true,state:'submitted',ownerId:'123',targetUid:uid,messageId:'public-local'});assert.equal((await work).submitted,true);assert.equal(h.scope.nativeSubmits.pending('a',uid),false);
});

test('Telegram A 本地文字提交先落盘，drain前不释放同群锁；失败也等待原生清理',async t=>{
  for(const persist of ['success','throw','wrong-target'])await t.test(persist,async()=>{
    let drain;const events=[],h=telegramHarness(input=>input.action==='prepare'?prepared(input):input.action==='commit'?{ready:true,submitted:true,ownerId:'123',targetUid:persist==='wrong-target'?'menu_-999':'menu_-456',messageId:'public-local'}:input.action==='drain'?new Promise(resolve=>{events.push('drain');drain=resolve;}):{submitted:false});h.account.platform='telegram-z';
    const work=h.scope.platform('a','submit',{...telegramInput(),uid:'menu_-456',recordTextSubmission:async receipt=>{events.push('persist');assert.equal(receipt.messageId,'public-local');if(persist==='throw')throw Error('Public durable write failure');return true;}});
    const observed=work.then(value=>({value}),error=>({error}));while(!drain)await Promise.resolve();
    assert.deepEqual(events,persist==='wrong-target'?['drain']:['persist','drain']);assert.equal(h.scope.nativeSubmits.pending('a','menu_-456'),true);drain({ready:true,drained:true});const result=await observed;
    if(persist==='success')assert.equal(result.value.submitted,true);else assert.ok(result.error);assert.equal(h.scope.nativeSubmits.pending('a','menu_-456'),false);
  });
});
