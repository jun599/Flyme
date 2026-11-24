'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {ChatBridge}=require('../src/chat-bridge.cjs');
const tick=()=>new Promise(setImmediate);

test('实际guest拦截分类四平台含汉字才首步翻译，含汉字URL不因TG旧形状规则漏过，双输入保持',()=>{
  const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8'),begin=source.indexOf('const nativeStagedPlatform='),end=source.indexOf('\nfunction prepare(',begin),native={},aux={};
  const policy=source.slice(source.indexOf('function incomingGroupEnabled('),source.indexOf('function incomingAllowed('));
  const context={adapterName:'whatsapp',context:{conversationType:'private'},config:{translation:{outgoing:true,prohibitChinese:false,to:'en'}},inspectionOnly:()=>false,readDraft:element=>element.text,auxiliaryInput:aux,pending:null,activeCommit:null};vm.createContext(context);vm.runInContext(policy+source.slice(begin,end)+'\nglobalThis.intercept=shouldIntercept;',context);
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){context.adapterName=platform;for(const text of ['English public','12345','😀','https://example.com']){native.text=text;assert.equal(context.intercept(native),false);}for(const text of ['公开中文','https://example.com/中文']){native.text=text;assert.equal(context.intercept(native),true);}}
  aux.text='Public auxiliary English';assert.equal(context.intercept(aux),true);native.text='Prepared English';context.pending={};assert.equal(context.intercept(native),true);context.pending=null;context.activeCommit={};assert.equal(context.intercept(native),true);context.activeCommit=null;context.adapterName='demo';assert.equal(context.intercept(native),true);
});
function setup(t,{doubleInput=true,platform='whatsapp',confirmSend=false,translate=async()=>({text:'translated public text'})}={}){
  const ipcMain=new EventEmitter(),handlers=new Map(),sent=[],host=[];ipcMain.handle=(name,handler)=>handlers.set(name,handler);
  const frame={url:'https://web.whatsapp.com/'},wc={mainFrame:frame,isDestroyed:()=>false,send:(channel,payload)=>{sent.push({channel,payload});if(channel==='free:chat:command'&&payload.action==='cancel')queueMicrotask(()=>ack(payload));},insertText:async()=>{}};
  const account={id:'public-account',name:'Public',platform,translation:{incoming:false,outgoing:true,to:'zh',outgoingTo:'en',prohibitChinese:true}},context={conversationId:'public-peer',conversationKey:'public-key',conversationType:'private',reason:''},record={id:account.id,pageToken:'public-page-token',chatRevision:1,view:{webContents:wc},context},event={sender:wc,senderFrame:frame};
  let selected=account.id;const bridge=new ChatBridge({ipcMain,views:new Map([[account.id,record]]),getAccount:()=>account,getService:()=>({provider:'google'}),getSelectedId:()=>selected,getSettings:()=>({doubleInput,confirmSend}),translate,send:payload=>host.push(payload),report(){}});
  const ack=(command,ok=true,error)=>ipcMain.emit('free:chat:command-result',event,{commandId:command.commandId,ok,error});
  const command=kind=>sent.filter(v=>v.channel==='free:chat:command'&&v.payload.action===kind).at(-1)?.payload;
  const prepare=(overrides={})=>bridge.prepare(record,{pageToken:record.pageToken,inputMode:'auxiliary',draftId:'public-draft',text:'公开测试文字',...context,...overrides});
  const commit=payload=>handlers.get('free:chat:commit-staged')(event,{pageToken:record.pageToken,draftId:'public-draft',conversationKey:context.conversationKey,...payload});
  t.after(()=>bridge.close());return{bridge,record,account,handlers,event,sent,host,ack,command,prepare,commit,select:id=>{selected=id;}};
}
test('双输入首次仅翻译和stage，即使全局关闭确认；第二次提交仅一次并绑定页面对象',async t=>{
  const h=setup(t),preparing=h.prepare();await tick();const stage=h.command('stage');assert.ok(stage);assert.equal(h.command('send'),undefined);assert.equal(h.host[0].inputMode,'auxiliary');assert.equal(h.host[0].automatic,false);h.ack(stage);await preparing;
  await assert.rejects(Promise.resolve().then(()=>h.commit({pageToken:'stale'})),/页面或对象/);
  const committing=h.commit();await tick();const send=h.command('send');assert.ok(send);assert.equal(send.text,'translated public text');h.ack(send);assert.deepEqual(await committing,{ok:true});
  await assert.rejects(Promise.resolve().then(()=>h.commit()),/尚未就绪|已失效/);assert.equal(h.sent.filter(v=>v.payload?.action==='send').length,1);
});
test('stage不能绕过原生insertText的固定命令文本和当前页校验',async t=>{
  const h=setup(t),p=h.prepare();await tick();const stage=h.command('stage'),invoke=h.handlers.get('free:chat:insert-text');
  await assert.rejects(invoke(h.event,{commandId:stage.commandId,pageToken:h.record.pageToken,conversationKey:'public-key',text:'unapproved'}),/文本与已批准/);
  assert.deepEqual(await invoke(h.event,{commandId:stage.commandId,pageToken:h.record.pageToken,conversationKey:'public-key',text:stage.text}),{ok:true});h.ack(stage);await p;
});
test('双输入第二步仍校验汉字规则，禁止把第一次填草稿算发送',async t=>{
  const h=setup(t,{translate:async()=>({text:'仍是中文'})}),p=h.prepare();await tick();h.ack(h.command('stage'));await p;
  await assert.rejects(h.commit(),/含汉字/);assert.equal(h.command('send'),undefined);assert.equal(h.bridge.pending.size,1);
});
test('翻译失败向当前guest发可重试状态，错误不带服务商响应或自动发原文',async t=>{
  const h=setup(t,{translate:async()=>{throw Error('fixed public failure');}});await h.prepare();assert.equal(h.command('send'),undefined);assert.equal(h.command('stage'),undefined);const status=h.sent.find(v=>v.channel==='free:chat:staged-status');assert.equal(status.payload.draftId,'public-draft');assert.equal(status.payload.state,'error');assert.doesNotMatch(status.payload.error,/fixed public failure/);
});
test('未开启双输入拒绝辅助模式，GoogleChat按原强制双输入且不修改用户设置',async t=>{
  const h=setup(t,{doubleInput:false});await assert.rejects(h.prepare(),/双输入模式未开启/);
  const g=setup(t,{doubleInput:false,platform:'google-chat'});g.bridge.configure(g.record);assert.equal(g.sent.find(v=>v.channel==='free:chat:config').payload.settings.doubleInput,true);const p=g.prepare();await tick();g.ack(g.command('stage'));await p;assert.equal(g.command('send'),undefined);
});

test('四个平台原生中文首步只stage，confirmSend开关均不自动发送，第二步发送可信编辑译文一次',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])for(const confirmSend of [false,true]){
    let calls=0;const h=setup(t,{platform,confirmSend,doubleInput:false,translate:async()=>{calls++;return{text:'Prepared English'};}}),preparing=h.prepare({inputMode:'native'});await tick();
    const stage=h.command('stage');assert.ok(stage);assert.equal(h.command('send'),undefined);assert.equal(h.host[0].stagedNative,true);assert.equal(h.host[0].automatic,false);assert.equal(h.host.some(event=>event.stage==='ready'),false);await assert.rejects(Promise.resolve().then(()=>h.commit({text:'Too early'})),/尚未就绪/);
    h.ack(stage);await preparing;assert.equal(h.host.at(-1).stage,'ready');await assert.rejects(h.bridge.confirm({requestId:h.host[0].requestId,action:'original'}),/不能跳过翻译/);assert.equal(h.command('send'),undefined);
    const committing=h.commit({text:'User edited English'});await tick();const send=h.command('send');assert.equal(send.text,'User edited English');h.ack(send);assert.deepEqual(await committing,{ok:true});assert.equal(calls,1);await assert.rejects(Promise.resolve().then(()=>h.commit({text:'User edited English'})),/尚未就绪|已失效/);assert.equal(h.sent.filter(value=>value.payload.action==='send').length,1);
  }
});

test('原生非汉字或旧pageToken不创建翻译请求；辅助输入仍可翻译英文且不接受修改text的commit',async t=>{
  let calls=0;const h=setup(t,{doubleInput:true,translate:async()=>{calls++;return{text:'Prepared English'};}});
  for(const text of ['Hello world','12345','https://example.com','😀'])await assert.rejects(h.prepare({inputMode:'native',text}),/直接由网页发送/);
  await assert.rejects(h.prepare({inputMode:'native',pageToken:'old-public-page'}),/页面已变化/);assert.equal(calls,0);assert.equal(h.bridge.pending.size,0);
  h.account.translation.to='en';const p=h.prepare({text:'Public auxiliary English'});await tick();h.ack(h.command('stage'));await p;await assert.rejects(Promise.resolve().then(()=>h.commit({text:'Not the auxiliary staged translation'})),/辅助原文变化/);assert.equal(h.command('send'),undefined);assert.equal(calls,1);
});

test('原生中文慢请求被新原文/目标/账号失效后，晚到译文不得stage或发送',async t=>{
  for(const reason of ['draft','context','account']){
    let finish;const h=setup(t,{doubleInput:false,translate:()=>new Promise(resolve=>{finish=resolve;})}),p=h.prepare({inputMode:'native'});await tick();
    if(reason==='context'){h.record.context={...h.record.context,conversationKey:'changed-key'};h.bridge.invalidate(h.account.id,'对象已变化');}else if(reason==='account'){h.select('other-public-account');h.bridge.invalidate(h.account.id,'账号已变化');}else h.bridge.invalidate(h.account.id,'原文已变化');
    finish({text:'Late English'});await p;await tick();assert.equal(h.command('stage'),undefined);assert.equal(h.command('send'),undefined);assert.equal(h.bridge.pending.size,0);
  }
});

test('原生第二步汉字保护和发送失败保留同一pending，不自动发原文或重复调API',async t=>{
  let calls=0;const h=setup(t,{doubleInput:false,translate:async()=>{calls++;return{text:'Prepared English'};}}),p=h.prepare({inputMode:'native'});await tick();h.ack(h.command('stage'));await p;
  await assert.rejects(h.commit({text:'仍含中文'}),/汉字/);assert.equal(h.command('send'),undefined);assert.equal(h.bridge.pending.size,1);
  const sending=h.commit({text:'User edited English'});await tick();h.ack(h.command('send'),false,'Public native submit failed');await assert.rejects(sending,/native submit failed/);assert.equal(h.bridge.pending.size,1);assert.equal(calls,1);assert.equal(h.sent.filter(value=>value.payload.action==='send').length,1);
});

test('stage失败由命令结果通知时保留具体错误，旧错误确认不可发送且下一次准备可恢复',async t=>{
  for(const inputMode of ['native','auxiliary']){
    let calls=0;
    const h=setup(t,{translate:async()=>{calls++;return{text:'Public translated draft'};}});
    const first=h.prepare({inputMode});await tick();
    const failedStage=h.command('stage'),oldRequestId=h.host[0].requestId;
    assert.ok(failedStage);
    // The guest already cleared this failed draft locally and remembers its
    // completion. It reports the real command error instead of invalidating
    // first, which previously removed the host's pending command too early.
    h.ack(failedStage,false,'网页输入框未接受译文');await first;
    assert.equal(h.host.at(-1).stage,'error');
    assert.equal(h.host.at(-1).error,'网页输入框未接受译文');
    assert.equal(h.bridge.pending.get(oldRequestId).stage,'error');
    assert.equal(h.sent.filter(value=>value.channel==='free:chat:staged-status').length,1);
    await assert.rejects(Promise.resolve().then(()=>h.commit()),/尚未就绪|已失效/);
    assert.equal(h.command('send'),undefined);

    const retry=h.prepare({inputMode,draftId:'public-retry-draft',text:'公开重试文字'});await tick();
    const retryStage=h.command('stage');
    assert.notEqual(retryStage.commandId,failedStage.commandId);
    assert.equal(retryStage.draftId,'public-retry-draft');
    assert.equal(h.command('cancel').draftId,'public-draft');
    assert.equal(h.bridge.pending.has(oldRequestId),false);
    assert.equal(h.bridge.pending.size,1);
    assert.equal(h.host.some(value=>value.stage==='cancel-failed'),false);
    // An obsolete failure must not change the new pending stage or its result.
    h.ack(failedStage,false,'Old result must be ignored');
    h.ack(retryStage);await retry;
    assert.equal(h.host.at(-1).stage,'ready');
    assert.equal(h.host.at(-1).original,'公开重试文字');
    assert.equal([...h.bridge.pending.values()][0].stage,'ready');
    assert.equal(h.command('send'),undefined);assert.equal(calls,2);
  }
});

test('服务失败和本地缓存写失败保持现有先缓存后stage契约，明确报错且显式重试可恢复',async t=>{
  for(const failureAt of ['service','cache']){
    let fail=true,calls=0,cacheWrites=0;
    const failure=failureAt==='service'?'公开测试网络失败':'本地译文缓存保存失败：PUBLIC_TEST_WRITE';
    const h=setup(t,{doubleInput:false,translate:async()=>{
      calls++;if(fail&&failureAt==='service')throw Error(failure);
      return{text:'Public translated draft'};
    }});
    const originalCacheFor=h.bridge.cacheFor.bind(h.bridge);
    h.bridge.cacheFor=(...args)=>{
      const cache=originalCacheFor(...args);
      return {setAsync:async(...values)=>{
        cacheWrites++;if(fail&&failureAt==='cache')throw Error(failure);
        return cache.setAsync(...values);
      }};
    };
    await h.prepare({inputMode:'native'});
    assert.equal(h.host.at(-1).stage,'error');assert.equal(h.host.at(-1).error,failure);
    assert.equal(h.command('stage'),undefined);assert.equal(h.command('send'),undefined);
    assert.equal(cacheWrites,failureAt==='service'?0:1);
    assert.equal(h.sent.filter(value=>value.channel==='free:chat:staged-status').length,1);
    await assert.rejects(Promise.resolve().then(()=>h.commit()),/尚未就绪|已失效/);
    fail=false;
    const retry=h.prepare({inputMode:'native',draftId:'public-retry-draft'});await tick();
    assert.equal(h.command('stage').draftId,'public-retry-draft');
    h.ack(h.command('stage'));await retry;
    assert.equal(h.host.at(-1).stage,'ready');assert.equal(h.command('send'),undefined);
    assert.equal(calls,2);assert.equal(h.bridge.pending.size,1);
  }
});
