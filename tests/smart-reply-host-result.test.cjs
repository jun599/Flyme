'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const {ChatBridge,smartReplyError}=require('../src/chat-bridge.cjs');
const {messageReplyPrompt,originalReplyText,formatReplyContext}=require('../src/smart-reply.cjs');
const main=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8'),renderer=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));
function block(source,start,end){const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a,start);return source.slice(a,b);}
function host(){
  const account={id:'public-account',name:'Public account'},record={contextRevision:1,context:{conversationId:'public-peer',conversationKey:'public-key'}},events=[],commands=[],requests=[],diagnostics=[];
  const h={account,record,events,commands,requests,diagnostics,failFill:false,answer:async()=>({text:'Public AI reply',usage:{completionTokens:3},providerDetails:'never expose to guest'})};
  const scope={AbortController,smartReplyError,messageReplyPrompt,originalReplyText,formatReplyContext,views:new Map([[account.id,record]]),store:{state:{selectedId:account.id},effectiveTranslation:()=>({to:'zh',outgoingTo:'en'})},accountById:id=>{assert.equal(id,account.id);return account;},
    chatBridge:{contextPolicy(value,input){assert.equal(value,record);assert.equal(input.conversationKey,'public-key');},contextCommand:async(id,action,text,key,options)=>{commands.push({id,action,text,key,options});if(action==='get-context')return{messages:[{sender:'other',text:'Public source original'},{sender:'self',text:'Public previous reply'}],scope:'both-sides',scopeReason:'Public original scope',emotion:'正常'};if(h.failFill)throw Error('private native fill details');return{ok:true};}},
    withCurrentService:async(kind,fn)=>{assert.equal(kind,'ai');return fn({model:'public-model'});},askAIStream:async(config,messages,options)=>{requests.push({config,messages,options});return h.answer();},decode(){throw Error('No real credentials');},
    recordDiagnostic:(...args)=>diagnostics.push(args),diagnosticErrorCode:failure=>failure.code,win:{isDestroyed:()=>false,webContents:{send:(channel,payload)=>events.push({channel,payload:plain(payload)})}}};
  vm.runInNewContext('const actions={'+block(main,'  generateSmartReply:async input=>{','  clearTranslationCache:')+'};globalThis.generate=actions.generateSmartReply;',scope);
  h.scope=scope;h.run=anchored=>scope.generate({accountId:account.id,conversationKey:'public-key',...(anchored?{replyId:'public-reply-id'}:{})});return h;
}

for(const anchored of [false,true])test('智能回复host '+(anchored?'消息按钮':'工具栏')+'使用我方语言，成功结果只广播到可信桌面并关联原账号会话',async()=>{
  const h=host(),result=await h.run(anchored);assert.equal(result.generated,true);assert.equal(result.filled,true);assert.equal(result.text,'Public AI reply');
  assert.match(h.requests[0].options.system,/reply in zh\./);assert.doesNotMatch(h.requests[0].options.system,/reply in en\./);
  assert.deepEqual(h.commands.map(value=>value.action),['get-context',anchored?'fill-smart-reply':'fill-draft']);assert.ok(h.commands.every(value=>value.id==='public-account'&&value.key==='public-key'));
  assert.equal(h.events.length,1);assert.equal(h.events[0].channel,'free:smart-reply-result');assert.deepEqual(h.events[0].payload,{accountId:'public-account',accountName:'Public account',conversationKey:'public-key',contextScope:'both-sides',scopeReason:'Public original scope',text:'Public AI reply',generated:true,filled:true});assert.equal(h.record.smartReplyController,null);
});

test('AI已成功而回填失败仍返回并广播可用结果，失败原因不包含网页自由错误',async()=>{
  const h=host();h.failFill=true;const result=await h.run(true);assert.equal(result.generated,true);assert.equal(result.filled,false);assert.equal(result.code,'SMART_REPLY_FILL_FAILED');assert.equal(h.events[0].payload.text,'Public AI reply');assert.match(h.events[0].payload.reason,/AI 已生成回复/);assert.doesNotMatch(JSON.stringify(h.events),/private native fill details|providerDetails/);assert.equal(h.record.smartReplyController,null);
});

for(const change of ['account','context','cancel'])test('AI完成时'+change+'已变化，保留原来源结果但不向新会话回填',async()=>{
  const h=host();h.answer=async()=>{if(change==='account')h.scope.store.state.selectedId='other-account';else if(change==='context')h.record.contextRevision++;else h.record.smartReplyController.abort();return{text:'Public old-scope result'};};
  const result=await h.run(true);assert.equal(result.generated,true);assert.equal(result.filled,false);assert.equal(result.code,'SMART_REPLY_CONTEXT_CHANGED');assert.deepEqual(h.commands.map(value=>value.action),['get-context']);assert.equal(h.events[0].payload.accountId,'public-account');assert.equal(h.events[0].payload.conversationKey,'public-key');assert.equal(h.events[0].payload.text,'Public old-scope result');
});

test('生成阶段真正失败不发布假结果，host错误脱敏且不会尝试回填',async()=>{
  const h=host();h.answer=async()=>{throw Object.assign(Error('provider secret text'),{code:'AI_NETWORK'});};await assert.rejects(h.run(true),error=>error.code==='AI_NETWORK'&&!error.message.includes('secret'));assert.deepEqual(h.commands.map(value=>value.action),['get-context']);assert.equal(h.events.length,0);assert.equal(h.record.smartReplyController,null);
});

function bridgeHost(t,result){
  const handlers=new Map(),ipcMain=new EventEmitter();ipcMain.handle=(name,fn)=>handlers.set(name,fn);
  const account={id:'public-account',platform:'demo',translation:{group:false}},contents={mainFrame:{url:'https://public.invalid'},isDestroyed:()=>false,send(){}},record={id:account.id,view:{webContents:contents},pageToken:'public-page-token',chatRevision:1,contextRevision:1,context:{conversationId:'public-peer',conversationKey:'public-key',conversationType:'private'}};
  const bridge=new ChatBridge({ipcMain,views:new Map([[record.id,record]]),getAccount:()=>account,getService:()=>({provider:'google'}),getSelectedId:()=>account.id,getTranslation:()=>account.translation,getSettings:()=>({}),translate:async()=>({text:'unused'}),send(){},report(){},onSmartReply:async()=>result});bridge.configure(record);
  t.after(()=>{for(const item of bridge.commands.values())clearTimeout(item.timer);});
  return()=>handlers.get('free:chat:smart-reply')({sender:contents,senderFrame:contents.mainFrame},{pageToken:record.pageToken,configRevision:record.chatConfigRevision,conversationId:'public-peer',conversationKey:'public-key',replyId:'public-reply-id'});
}

test('guest只接收generated/filled/reason，无正文、来源或provider字段',async t=>{
  const failed=await bridgeHost(t,{text:'Private generated body',providerDetails:'private',accountId:'public-account',generated:true,filled:false,code:'SMART_REPLY_FILL_FAILED'})();assert.deepEqual(failed,{generated:true,filled:false,reason:smartReplyError({code:'SMART_REPLY_FILL_FAILED'}).message});
  const filled=await bridgeHost(t,{filled:true,text:'Private generated body'})();assert.deepEqual(filled,{generated:true,filled:true,reason:''});
  const absent=await bridgeHost(t,{filled:false,code:'SMART_REPLY_FAILED'})();assert.equal(absent.generated,false);assert.equal(Object.hasOwn(absent,'text'),false);
});

test('可信preload暴露窄结果订阅，取消订阅后不再收到正文',()=>{
  const ipcRenderer=new EventEmitter();let exposed;vm.runInNewContext(fs.readFileSync(require.resolve('../src/preload.cjs'),'utf8'),{require:name=>{assert.equal(name,'electron');return{ipcRenderer,webUtils:{},contextBridge:{exposeInMainWorld:(name,value)=>{assert.equal(name,'free');exposed=value;}}};}});
  const results=[],off=exposed.onSmartReplyResult(value=>results.push(value));ipcRenderer.emit('free:smart-reply-result',{sender:'hidden'}, {text:'Public reply'});assert.deepEqual(results,[{text:'Public reply'}]);off();ipcRenderer.emit('free:smart-reply-result',{}, {text:'Ignored'});assert.equal(results.length,1);assert.throws(()=>exposed.onSmartReplyResult(null),/callback/);
});

function uiHost(){
  const nodes=new Map(),toasts=[],modals=[],copies=[];const node=id=>{if(!nodes.has(id))nodes.set(id,{disabled:false,hidden:true,textContent:'',onclick:null});return nodes.get(id);};
  const scope={smartReplyResult:null,smartReplyBusy:false,selectedAccount:()=>({id:'new-selected-account'}),conversation:()=>({id:'new-peer',key:'new-key',kind:'private'}),effectiveTranslation:()=>({group:false}),usesNativeWindow:()=>false,$:node,toast:(...args)=>toasts.push(args),
    ui:(strings,...values)=>strings.reduce((value,part,index)=>value+part+(values[index]??''),''),showModal:async(title,body)=>{modals.push({title,body});return true;},closeModal(){},copy:value=>copies.push(value),run:fn=>fn,errorMessage:error=>error.message,invoke:async()=>{throw Error('No implicit IPC');}};
  vm.runInNewContext(renderer.split('\n').find(line=>line.startsWith('const escapeHTML ='))+'\n'+block(renderer,'function renderSmartReply() {','function renderAIMessages() {'),scope);return{scope,nodes,node,toasts,modals,copies};
}

test('消息按钮结果抵达可信UI仅保留上次结果和提示，主动查看时展示原账号会话并可复制',async()=>{
  const h=uiHost(),result={text:'Public <reply>',filled:false,generated:true,accountId:'old-account',accountName:'Original account',conversationKey:'old-key',reason:'AI已生成但尚未填入',contextScope:'both-sides'};
  h.scope.retainSmartReplyResult(result);assert.equal(h.scope.smartReplyResult.text,result.text);assert.equal(h.node('#smart-reply-last').hidden,false);assert.equal(h.modals.length,0);assert.match(h.toasts[0][0],/已生成.*尚未回填.*已保留/);
  await h.scope.showSmartReplyResult();assert.equal(h.modals.length,1);assert.match(h.modals[0].body,/Original account.*old-key/);assert.match(h.modals[0].body,/仅本次运行保留/);assert.match(h.modals[0].body,/Public &lt;reply&gt;/);assert.doesNotMatch(h.modals[0].body,/new-selected-account|new-key/);h.node('#smart-reply-result-copy').onclick();assert.deepEqual(h.copies,['Public <reply>']);
  h.scope.retainSmartReplyResult({...result,text:'New public reply',filled:true});assert.equal(h.scope.smartReplyResult.text,'New public reply');assert.equal(h.modals.length,1,'新结果不抢焦点打开模态');assert.equal(h.toasts.length,1,'回填成功不再显示右上角提示，未回填提示仍保留');
});

test('工具栏回填失败复用保留入口而不弹窗，后续生成失败不清空已有结果',async()=>{
  const h=uiHost(),result={text:'Preserved reply',filled:false,generated:true,accountId:'old-account',accountName:'Original',conversationKey:'old-key'};h.scope.invoke=async()=>result;
  await h.scope.generateSmartReply();assert.equal(h.scope.smartReplyResult.text,result.text);assert.equal(h.modals.length,0);assert.equal(h.scope.smartReplyBusy,false);
  h.scope.invoke=async()=>{throw Error('Public AI network failure');};await h.scope.generateSmartReply();assert.equal(h.scope.smartReplyResult.text,result.text);assert.match(h.toasts.at(-1)[0],/智能回复未完成/);assert.equal(h.modals.length,0);
});
