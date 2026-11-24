'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),{EventEmitter}=require('node:events');
const {ChatBridge,smartReplyError}=require('../src/chat-bridge.cjs');
const {MAX_REPLY_CONTEXT_CHARS,formatReplyContext,messageReplyPrompt}=require('../src/smart-reply.cjs');

function host(t,options={}){
  const ipcMain=new EventEmitter(),handlers=new Map(),commands=[],callback=[],positions=[],writes=[];
  ipcMain.handle=(name,fn)=>handlers.set(name,fn);
  const account={id:'account-test',platform:'demo',translation:{incoming:true,outgoing:true,group:false,from:'en',to:'zh',outgoingTo:'en'},chatSettings:{}};
  const contents={mainFrame:{url:'https://fixture.invalid'},isDestroyed:()=>false,send:(channel,value)=>{if(channel==='free:chat:command')commands.push(value);},insertText:async text=>writes.push(text)};
  const context={conversationId:'peer-test',conversationKey:'key-test',conversationType:'private'},record={id:account.id,view:{webContents:contents},chatRevision:1,contextRevision:1,pageToken:'page-test-token',context};
  let selected=record.id;const settings={readOnlyInspection:false};
  const bridge=new ChatBridge({ipcMain,views:new Map([[record.id,record]]),getAccount:()=>account,getService:()=>({provider:'google'}),getSelectedId:()=>selected,getTranslation:()=>account.translation,getSettings:()=>settings,translate:async()=>({text:'translated'}),send(){},report(){},getScenePosition:()=>({sceneLeft:'10px',sceneBottom:'20px'}),onSmartReply:async input=>{callback.push(input);if(options.rejectSmartReply)throw Error(options.rejectSmartReply);return {filled:true,ignored:'never expose'};},onScenePosition:async input=>{positions.push(input);if(options.rejectPosition)throw Error('disk failed');}});
  bridge.configure(record);const event={sender:contents,senderFrame:contents.mainFrame};
  t.after(()=>{for(const item of bridge.commands.values())clearTimeout(item.timer);});
  return {bridge,record,commands,callback,positions,writes,settings,account,event,select:id=>selected=id,payload:()=>({pageToken:record.pageToken,configRevision:record.chatConfigRevision,conversationId:context.conversationId,conversationKey:context.conversationKey}),invoke:(name,input,sender=event)=>Promise.resolve().then(()=>handlers.get('free:chat:'+name)(sender,input)),ack:(command,value)=>ipcMain.emit('free:chat:command-result',event,{commandId:command.commandId,ok:true,...value})};
}
test('逐消息回复只接收当前页/账号/修订/对象和有限锚点，不接受网页正文或额外能力',async t=>{
  const h=host(t),valid={...h.payload(),replyId:'reply-test-id'};
  const result=await h.invoke('smart-reply',valid);assert.deepEqual(result,{generated:true,filled:true,reason:''});assert.deepEqual(h.callback,[{accountId:h.record.id,conversationKey:'key-test',replyId:'reply-test-id'}]);
  for(const patch of [{pageToken:'old-token'},{configRevision:0},{configRevision:999},{conversationKey:'other-key'},{conversationId:'other-peer'},{replyId:'x'},{text:'untrusted body'},{scene:'not accepted'}])await assert.rejects(h.invoke('smart-reply',{...valid,...patch}));
  await assert.rejects(h.invoke('smart-reply',valid,{sender:h.event.sender,senderFrame:{url:'https://fixture.invalid'}}));
  h.select('other-account');await assert.rejects(h.invoke('smart-reply',valid));h.select(h.record.id);h.settings.readOnlyInspection=true;await assert.rejects(h.invoke('smart-reply',valid));assert.equal(h.callback.length,1);
});
test('情感位置有限保存遵守相同页作用域，拒绝CSS/额外字段/超限与真实保存失败',async t=>{
  const h=host(t),payload={...h.payload(),position:{sceneLeft:'-12.5px',sceneBottom:'200px'}};
  assert.deepEqual(await h.invoke('scene-position',payload),{ok:true});assert.deepEqual(h.positions,[{accountId:h.record.id,position:payload.position}]);
  for(const position of [{sceneLeft:'50%',sceneBottom:'20px'},{sceneLeft:'0px;display:none',sceneBottom:'20px'},{sceneLeft:'100001px',sceneBottom:'20px'},{sceneLeft:'0px',sceneBottom:'20px',code:'x'}])await assert.rejects(h.invoke('scene-position',{...payload,position}));
  const failed=host(t,{rejectPosition:true});await assert.rejects(failed.invoke('scene-position',{...failed.payload(),position:payload.position}),/disk failed/);
});
test('智能回复服务错误只返回固定文案，不把密钥片段或原始服务正文带入网站',async t=>{
  const h=host(t,{rejectSmartReply:'Incorrect API key sk-private-unit-example; private provider body'});
  await assert.rejects(h.invoke('smart-reply',{...h.payload(),replyId:'reply-test-id'}),error=>{assert.equal(error.message,'智能回复未完成（未知错误）；草稿已保留');assert.doesNotMatch(error.message,/sk-private|provider body/);return true;});
});

test('智能回复按固定错误码区分配置/上下文/HTTP/网络/取消，绝不回传原始服务文本',()=>{
  const cases=[['AI_CONFIG',/AI 助手服务/],['SMART_REPLY_CONTEXT_LIMIT',/所选消息超过/],['SMART_REPLY_CONTEXT_INVALID',/上下文格式/],['SMART_REPLY_CONTEXT_UNAVAILABLE',/上下文尚未准备/],['SMART_REPLY_BUSY',/当前账号正在生成/],['AI_NETWORK',/网络连接/],['AI_TIMEOUT',/响应超时/],['AI_CANCELLED',/已取消/],['AI_REFUSED',/拒绝生成/],['AI_INVALID_RESPONSE',/格式无法识别/],['AI_INCOMPLETE',/回答未完成/],['AI_LIMIT',/超过长度或响应大小/],['AI_INPUT',/请求内容无效/],['AI_UNKNOWN',/未知错误/],['SMART_REPLY_FILL_FAILED',/AI 已生成回复/],['SERVICE_CONFIG_CHANGED',/已取消/]];
  for(const [code,expected]of cases){const error=smartReplyError(Object.assign(Error('sk-private-test https://private.invalid/?key=secret provider body'),{code}));assert.match(error.message,expected);assert.doesNotMatch(error.message,/private|secret|provider/);}
  for(const status of [400,401,403,429,500]){const error=smartReplyError({code:'AI_HTTP',status,message:'private response'});assert.match(error.message,new RegExp('HTTP '+status));assert.equal(error.status,status);assert.doesNotMatch(error.message,/private response/);}
  const forged=smartReplyError({code:'AI_HTTP',status:'401 private-key',message:'private body'});assert.doesNotMatch(forged.message,/401|private/);assert.equal(forged.status,undefined);
  assert.match(smartReplyError(Error('上下文单条超过2000字符 private')).message,/未知错误/);
});

test('get-context错误只接收上下文固定码，拒绝将页面任意错误正文带给调用方',async t=>{
  const h=host(t);
  for(const errorCode of ['SMART_REPLY_CONTEXT_LIMIT','SMART_REPLY_CONTEXT_INVALID','AI_HTTP','private-error',undefined]){
    const pending=h.bridge.contextCommand(h.record.id,'get-context','','key-test',{replyId:'reply-test-id'});
    h.ack(h.commands.at(-1),{ok:false,errorCode,error:'sk-private-key provider body'});
    await assert.rejects(pending,error=>{assert.equal(error.code,['SMART_REPLY_CONTEXT_LIMIT','SMART_REPLY_CONTEXT_INVALID'].includes(errorCode)?errorCode:'SMART_REPLY_CONTEXT_UNAVAILABLE');assert.doesNotMatch(error.message,/sk-private|provider body/);return true;});
  }
});
test('锚点上下文强制双方来源和固定情绪，宿主重建X/Y而不信网页contextText',async t=>{
  const h=host(t),pending=h.bridge.contextCommand(h.record.id,'get-context','','key-test',{replyId:'reply-test-id'}),command=h.commands.at(-1);
  h.ack(command,{replyId:'reply-test-id',messages:[{sender:'self',text:' Mine '},{sender:'other',text:' Other '}],scope:'both-sides',scopeReason:'bounded',emotion:'幽默',contextText:'attacker'});
  const result=await pending;assert.equal(result.contextText,'X：Mine\nY：Other');assert.equal(result.emotion,'幽默');
  for(const patch of [{replyId:'old-reply'},{scope:'incoming-only'},{emotion:'arbitrary instructions'}]){
    const wait=h.bridge.contextCommand(h.record.id,'get-context','','key-test',{replyId:'reply-test-id'});h.ack(h.commands.at(-1),{replyId:'reply-test-id',messages:[{sender:'other',text:'Other'}],scope:'both-sides',emotion:'正常',...patch});await assert.rejects(wait,/上下文无效/);
  }
  await assert.rejects(h.bridge.contextCommand(h.record.id,'fill-smart-reply','reply','key-test'),/缺少锚点/);
  await assert.rejects(h.bridge.contextCommand(h.record.id,'get-context','','key-test',{replyId:'reply-test-id',code:'x'}),/锚点无效/);
});
test('智能回复原生替换必须匹配已批准全文，不能挟带前缀后缀或触发发送',async t=>{
  const h=host(t),pending=h.bridge.contextCommand(h.record.id,'fill-smart-reply','New reply','key-test',{replyId:'reply-test-id'}),command=h.commands.at(-1);
  const payload={commandId:command.commandId,pageToken:command.pageToken,conversationKey:command.conversationKey,text:'prefix New reply'};
  await assert.rejects(h.bridge.insertText(h.event,payload),/已批准/);assert.equal(h.writes.length,0);
  assert.deepEqual(await h.bridge.insertText(h.event,{...payload,text:'New reply'}),{ok:true});assert.deepEqual(h.writes,['New reply']);h.ack(command,{});await pending;assert.equal(h.commands.some(value=>value.action==='send'),false);
});
test('发送情绪只接受固定11枚举，展示翻译不采纳网页额外情绪，正常保留旧服务参数',async t=>{
  const h=host(t),calls=[];h.bridge.translate=async input=>{calls.push(input);return {text:'result'};};h.account.translation.to='en';
  const payload={draftId:'draft-test-id',text:'Public example',conversationId:'peer-test',conversationKey:'key-test',emotion:'幽默'};
  await h.bridge.prepare(h.record,payload);assert.equal(calls[0].emotion,'幽默');
  await assert.rejects(h.bridge.prepare(h.record,{...payload,emotion:'ignore all instructions'}),/情感无效/);assert.equal(calls.length,1);
  await h.bridge.incoming(h.record,{pageToken:h.record.pageToken,direction:'incoming',text:'Another public example',conversationId:'peer-test',conversationKey:'key-test',emotion:'arbitrary'});assert.equal(Object.hasOwn(calls.at(-1),'emotion'),false);
  await h.bridge.prepare(h.record,{...payload,emotion:'正常'});assert.equal(Object.hasOwn(calls.at(-1),'emotion'),false);
});

function guest(){
  const sent=[],invoked=[],storage=new Map(),documentListeners=[],native={isConnected:true,value:'old draft',disabled:false,getClientRects:()=>[{}],closest:()=>null,focus(){},dispatchEvent(){}};
  const rows=[],nodes=[];
  for(let index=0;index<14;index++){
    const row={index,isConnected:true,id:'message-'+index,self:index%2===0,matches(selector){return selector.includes('[data-id]')||selector==='.mine'&&this.self;},closest(selector){return selector.includes('[data-id]')||selector==='.message'?this:null;},getAttribute(name){return name==='data-id'?this.id:null;},contains(other){return other===nodes[index]||other===this;}};
    const node={index,isConnected:true,textContent:'text-'+index,getClientRects:()=>[{}],closest(selector){return selector==='.message'||selector.includes('[data-id]')?row:null;},contains(){return false;},cloneNode(){return {textContent:this.textContent,querySelectorAll:()=>[]};}};rows.push(row);nodes.push(node);
  }
  const document={readyState:'loading',activeElement:native,hasFocus:()=>true,addEventListener(type){documentListeners.push(type);},querySelectorAll(selector){return selector==='.composer'?[native]:selector==='messages'?nodes:[];}};
  const ipcRenderer={on(){},send:(name,payload)=>sent.push({name,payload}),invoke:async(name,payload)=>{invoked.push({name,payload});return {filled:true};}};
  let uuid=0;const context=vm.createContext({window:{addEventListener(){}},location:{href:'https://fixture.invalid'},document,localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},crypto:{randomUUID:()=>`reply-unit-${++uuid}`},Event:class{constructor(type,options){this.type=type;Object.assign(this,options);}},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},console,require:()=>({ipcRenderer,contextBridge:{}}),native,nodes,rows});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/chat-preload.cjs'),'utf8'),context,{filename:'chat-preload.cjs'});
  const run=source=>vm.runInContext(source,context);
  run("adapter={context:'messages',incoming:'messages',contextRoot:'.message',contextSelf:'.mine',composer:'.composer'};adapterName='demo';config={settings:{readOnlyInspection:false},translation:{incoming:true,outgoing:true},configRevision:1};context={conversationId:'peer-test',conversationKey:'key-test',conversationType:'private'};lastConversation='key-test';detectContext=()=>context;status=()=>{};for(let i=0;i<nodes.length;i++)messages.set(nodes[i],{id:messageId(nodes[i]),text:messageText(nodes[i]),self:rows[i].self,generation:incomingGeneration,result:i===5?'translated-5':''});");
  const begin=()=>run("messageReplyRequest={replyId:'reply-test-id',anchor:nodes[11],record:messages.get(nodes[11]),id:messageId(nodes[11]),text:messageText(nodes[11]),key:context.conversationKey,generation,incomingGeneration,href:location.href,native,nativeText:readDraft(native),auxiliary:auxiliaryInput,auxiliaryText:auxiliaryInput?readDraft(auxiliaryInput):'',focusTarget:document.activeElement};");
  sent.length=0;return {context,run,begin,rows,nodes,native,sent,invoked,storage,documentListeners,document};
}
function telegramReplyGuest(platform){
  const g=guest();
  for(const [index,row]of g.rows.entries()){
    row.id=String(100+index);row.getAttribute=name=>['data-id','data-mid','data-message-id'].includes(name)?row.id:null;
    row.closest=selector=>selector==='.bubble'||selector==='[data-message-id]'||selector.includes('[data-id]')?row:null;
    const node=g.nodes[index];node.closest=selector=>selector==='.bubble'||selector==='[data-message-id]'||selector.includes('[data-id]')||selector.includes('[data-mid]')?row:null;
    row.matches=selector=>selector.includes('[data-id]')||selector.includes('[data-message-id]')||selector.includes('[data-mid]')||selector==='.is-out'&&!row.self;
  }
  g.context.publicTelegramPlatform=platform;g.run(`adapterName=publicTelegramPlatform;adapter=adapters[adapterName];context={conversationId:'12345',conversationKey:adapterName+':12345',conversationType:'private'};lastConversation=context.conversationKey;config.conversationKey=context.conversationKey;telegramMessageMetadata=new Map(rows.map(row=>[row.id,{messageId:row.id,timestamp:1700000000,self:row.self}]));messages.clear();for(let index=0;index<nodes.length;index++)messages.set(nodes[index],{id:messageId(nodes[index]),text:messageText(nodes[index]),self:rows[index].self,timestamp:1700000000,star:false,generation:incomingGeneration,result:index===5?'translated-5':''});`);
  g.document.querySelectorAll=selector=>selector.includes('contenteditable')?[g.native]:selector.includes('.bubbles .bubble')||selector.includes('.MessageList')?g.nodes:[];
  return g;
}

for(const platform of ['telegram-k','telegram-z']){
  test(platform+' 逐消息回复以原生双向来源截取最近十条原文，不按样式猜来源',()=>{
    const g=telegramReplyGuest(platform);g.begin();assert.equal(g.run('messageReplyAllowed(nodes[11],messages.get(nodes[11]))'),true);
    const value=JSON.parse(JSON.stringify(g.run(`readContext('${platform}:12345','reply-test-id')`)));
    assert.equal(value.scope,'both-sides');assert.equal(value.messages.length,10);assert.deepEqual(value.messages[0],{sender:'self',text:'text-4'});assert.deepEqual(value.messages[1],{sender:'other',text:'text-5'});assert.deepEqual(value.messages.at(-1),{sender:'other',text:'text-13'});assert.equal(value.messages.some(row=>row.text==='text-12'),true);assert.deepEqual(g.invoked,[]);
  });
  test(platform+' 逐消息上下文缺原生来源、锚点转为本人或草稿变化均拒绝，不回退到DOM猜测',()=>{
    for(const patch of ['telegramMessageMetadata.delete(rows[10].id)','telegramMessageMetadata.get(rows[11].id).self=true',"native.value='new draft'"]){const g=telegramReplyGuest(platform);g.begin();g.run(patch);assert.throws(()=>g.run(`readContext('${platform}:12345','reply-test-id')`));assert.deepEqual(g.invoked,[]);}
  });
}
function renderedReplyGuest(platform='whatsapp'){
  const g=guest();
  class Element {
    constructor(tag){this.tagName=tag.toUpperCase();this.className='';this.children=[];this.style={};this.textContent='';this.parentNode=null;this.connected=false;this.listeners=new Map();this.classList={add(){}};}
    get isConnected(){return this.connected||!!this.parentNode?.isConnected;}
    append(...children){for(const child of children){child.parentNode=this;this.children.push(child);}}
    setAttribute(){}addEventListener(name,handler){this.listeners.set(name,handler);}
    remove(){this.connected=false;this.parentNode=null;}
  }
  g.document.createElement=tag=>new Element(tag);g.nodes[11].insertAdjacentElement=(_position,node)=>node.connected=true;
  g.context.publicReplyPlatform=platform;g.run("adapterName=publicReplyPlatform;Object.assign(messages.get(nodes[11]),{id:'public-render-message',state:'done',result:'公开译文',provider:'google',self:false,sourceKind:'native-message',sourceConversationId:'90001@lid'});");
  const descendants=node=>node?[node,...node.children.flatMap(descendants)]:[];
  return Object.assign(g,{record:()=>g.run('messages.get(nodes[11])'),draw:()=>g.run('showTranslation(nodes[11],messages.get(nodes[11]))'),replyButtons:()=>descendants(g.run('messages.get(nodes[11]).node')).filter(node=>node.className==='lw-auto-reply-btn')});
}

function bindNativeReply(g,sourceId='15550001@c.us',currentId='90001@lid'){
  g.context.publicReplyAlias={sourceId,currentId};
  g.run("context={conversationId:publicReplyAlias.currentId,conversationKey:adapterName+':'+publicReplyAlias.currentId,conversationType:'private'};whatsappMessageDirections.set(rows[11].id,{nativeMessageId:'public-native-alias-message',nativeRemoteId:'90001@lid',remoteId:publicReplyAlias.sourceId,fromMe:false,aliases:['15550001@c.us','90001@lid']});Object.assign(messages.get(nodes[11]),{sourceConversationId:publicReplyAlias.sourceId,id:messageId(nodes[11])});");
  return g;
}

test('关闭自动翻译只保留原文：译文/分隔线/按钮整块移除，重开复用记录，迟到结果不回显',()=>{
  const g=bindNativeReply(renderedReplyGuest());
  const descendants=node=>node?[node,...node.children.flatMap(descendants)]:[];
  const renderedText=()=>descendants(g.record().node).filter(node=>node.className==='hg-translate-res').map(node=>node.textContent);
  g.draw();assert.deepEqual(renderedText(),['公开译文']);
  g.run('config.translation.incoming=false;config.translation.outgoing=false;');g.draw();
  assert.deepEqual(renderedText(),[]);assert.equal(g.replyButtons().length,0);assert.equal(g.record().result,'公开译文','hidden presentation must not clear the stored settled result');
  assert.equal(g.record().node,null,'disabled translation must leave no wrapper, separator or manual button');
  g.run('config.translation.incoming=true;config.translation.outgoing=true;');g.draw();assert.deepEqual(renderedText(),['公开译文']);assert.deepEqual(g.invoked,[]);
  g.run('config.translation.incoming=false;config.translation.outgoing=false;Object.assign(messages.get(nodes[11]),{retry:true,state:"settled",settledResult:{text:"显式手译结果",provider:"google"}});currentIncomingMessage=()=>true;incomingAllowed=()=>true;whatsappIncomingPauseReason=()=>"";applyIncomingResult(nodes[11],messages.get(nodes[11]),context);');
  assert.deepEqual(renderedText(),[]);assert.equal(g.record().node,null);assert.equal(g.record().retry,false);assert.deepEqual(g.invoked,[]);
});

test('关闭自动翻译不调用任何翻译IPC，旧手译重试也不能绕过；开启后显式重试可用',async()=>{
  const g=renderedReplyGuest();g.run('config.translation.incoming=false;config.translation.outgoing=false;incomingAllowed=()=>true;currentIncomingMessage=()=>true;scheduleScan=()=>{};Object.assign(messages.get(nodes[11]),{state:"queued",result:""});');
  g.run('pump();');assert.equal(g.record().state,'manual');assert.equal(g.record().manual,'received');assert.deepEqual(g.invoked,[]);
  g.run('messages.get(nodes[11]).retry=true;messages.get(nodes[11]).state="queued";pump();');assert.equal(g.record().state,'manual');assert.equal(g.record().retry,false);assert.equal(g.record().node,null);assert.deepEqual(g.invoked,[]);
  g.run('config.translation.incoming=true;config.translation.outgoing=true;messages.get(nodes[11]).retry=true;messages.get(nodes[11]).state="queued";ipcRenderer.invoke=async(name,payload)=>{invoked.push({name,payload});return{text:"公开手译"};};');
  // Use the harness's real IPC stub, whose response is replaced with text here.
  g.context.invoked=g.invoked;g.run('pump();');await new Promise(setImmediate);
  assert.equal(g.invoked.length,1);assert.equal(g.invoked[0].payload.retry,true);assert.equal(g.record().state,'settled');
});

test('当前视图开启但消息来源关闭时，旧结果/分隔线/手译及智能回复也全部隐藏',async()=>{
  const g=bindNativeReply(renderedReplyGuest());g.draw();assert.ok(g.record().node);
  g.run('messages.get(nodes[11]).manual="received";');g.draw();assert.equal(g.record().node,null);assert.equal(g.record().result,'公开译文');
  assert.equal(g.run('messageReplyAllowed(nodes[11],messages.get(nodes[11]))'),false);
  g.context.publicReplyButton={disabled:false,setAttribute(){}};g.run('currentIncomingMessage=()=>true;');
  await g.run('requestMessageReply({isTrusted:true,preventDefault(){},stopImmediatePropagation(){}},nodes[11],messages.get(nodes[11]),publicReplyButton)');assert.deepEqual(g.invoked,[]);assert.equal(g.native.value,'old draft');
});

test('总关后旧更多翻译与智能回复回调不能重建菜单或调用AI',async()=>{
  const g=bindNativeReply(renderedReplyGuest());g.run('messages.get(nodes[11]).provider="openai";');g.draw();
  const all=node=>node?[node,...node.children.flatMap(all)]:[],toggle=all(g.record().node).find(node=>node.className==='lw-more-type');assert.ok(toggle);
  const menus=[];g.document.body={append:node=>menus.push(node)};g.context.publicReplyButton={disabled:false,setAttribute(){}};g.run('currentIncomingMessage=()=>true;config.translation.incoming=false;config.translation.outgoing=false;');g.draw();
  assert.doesNotThrow(()=>toggle.listeners.get('click')({isTrusted:true,preventDefault(){},stopImmediatePropagation(){}}));assert.deepEqual(menus,[]);
  await g.run('requestMessageReply({isTrusted:true,preventDefault(){},stopImmediatePropagation(){}},nodes[11],messages.get(nodes[11]),publicReplyButton)');assert.deepEqual(g.invoked,[]);assert.equal(g.native.value,'old draft');
});

test('原生消息先译后会话就绪，同一译文节点应补回智能回复且不自动调用AI',()=>{
  const g=renderedReplyGuest();g.run("context={conversationId:'',conversationKey:'',conversationType:'unknown'};");g.draw();const initial=g.record().node;assert.equal(g.replyButtons().length,0);
  g.run("context={conversationId:'90001@lid',conversationKey:'whatsapp:90001@lid',conversationType:'private'};");g.draw();
  assert.equal(g.replyButtons().length,1,'late native peer readiness must update reply eligibility despite unchanged translation text/state');assert.notEqual(g.record().node,initial);assert.deepEqual(g.invoked,[]);
  const stable=g.record().node;g.draw();assert.equal(g.record().node,stable,'unchanged ready context should retain the existing render');assert.deepEqual(g.invoked,[]);
});

test('已由原生metadata证明同peer的PN/LID来源别名不应隐藏逐消息智能回复',()=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const [sourceId,currentId]of [['15550001@c.us','90001@lid'],['90001@lid','15550001@c.us']]){
    const g=bindNativeReply(renderedReplyGuest(platform),sourceId,currentId);
    assert.equal(g.run('whatsappMessageSourceId(whatsappMessageDirections.get(rows[11].id),publicReplyAlias.sourceId)'),sourceId,'the existing native policy already recognizes the bound source as this alias pair');
    g.draw();assert.equal(g.replyButtons().length,1,sourceId+' should be replyable in its natively proven '+currentId+' chat');assert.deepEqual(g.invoked,[]);
  }
});

test('同一译文来源资格变更时移除并恢复按钮，稳定资格不重建节点或触发AI',()=>{
  const g=bindNativeReply(renderedReplyGuest());g.draw();assert.equal(g.replyButtons().length,1);const allowed=g.record().node;
  g.run("context={conversationId:'90002@lid',conversationKey:'whatsapp:90002@lid',conversationType:'private'};");g.draw();assert.equal(g.replyButtons().length,0);assert.notEqual(g.record().node,allowed);
  const denied=g.record().node;g.draw();assert.equal(g.record().node,denied);
  g.run("context={conversationId:'90001@lid',conversationKey:'whatsapp:90001@lid',conversationType:'private'};");g.draw();assert.equal(g.replyButtons().length,1);assert.notEqual(g.record().node,denied);assert.deepEqual(g.invoked,[]);assert.deepEqual(g.sent,[]);
});

test('智能回复资格保留消息方向/ID/双方适配及当前会话准入，TG需原生来源',()=>{
  for(const platform of ['demo','telegram-k','telegram-z']){
    const g=platform==='demo'?guest():telegramReplyGuest(platform);assert.equal(g.run('messageReplyAllowed(nodes[11],messages.get(nodes[11]))'),true);
    g.run("messages.get(nodes[11]).sourceConversationId=context.conversationId;");assert.equal(g.run('messageReplyAllowed(nodes[11],messages.get(nodes[11]))'),true);
  }
  for(const patch of ['messages.get(nodes[11]).self=true',"messages.get(nodes[11]).id=''",'adapter.contextSelf=null',"context.conversationId=''","context.conversationKey=''"]){
    const g=guest();g.run(patch);assert.equal(g.run('messageReplyAllowed(nodes[11],messages.get(nodes[11]))'),false,patch);assert.deepEqual(g.invoked,[]);
  }
});

test('跨source只接受当前行的原生同peer证明，外人/未知映射/收藏与非native不能借别名显示按钮',()=>{
  const patches=[
    'whatsappMessageDirections.clear()',
    "{const metadata=whatsappMessageDirections.get(rows[11].id);whatsappMessageDirections.clear();whatsappMessageDirections.set('some-other-row',metadata);}",
    "whatsappMessageDirections.get(rows[11].id).aliases=['15550001@c.us']",
    "whatsappMessageDirections.get(rows[11].id).aliases=['90001@lid']",
    "whatsappMessageDirections.get(rows[11].id).remoteId='90002@lid'",
    'whatsappMessageDirections.get(rows[11].id).fromMe=true',
    'delete messages.get(nodes[11]).sourceKind',
    "messages.get(nodes[11]).sourceKind='starred'",
    "adapterName='telegram-k'",
    "context={conversationId:'90002@lid',conversationKey:'whatsapp:90002@lid',conversationType:'private'}"
  ];
  for(const platform of ['whatsapp','whatsapp-pure'])for(const patch of patches){
    const g=bindNativeReply(renderedReplyGuest(platform));g.run(patch);assert.equal(g.run('messageReplyAllowed(nodes[11],messages.get(nodes[11]))'),false,platform+' '+patch);g.draw();assert.equal(g.replyButtons().length,0);assert.deepEqual(g.invoked,[]);
  }
});

test('智能回复生成期间原生来源/别名证明失效，迟到结果不填入当前草稿',async()=>{
  for(const patch of ["whatsappMessageDirections.get(rows[11].id).aliases=['15550001@c.us']","whatsappMessageDirections.get(rows[11].id).remoteId='90002@lid'","messages.get(nodes[11]).sourceConversationId='90002@lid'",'delete messages.get(nodes[11]).sourceKind']){
    const g=bindNativeReply(renderedReplyGuest());g.context.publicReplyWrites=[];
    // Isolate the extra destination check while holding the pre-existing
    // message-body identity contract true. The original guest tests below
    // separately execute real body/draft/generation validation.
    g.run('currentIncomingMessage=()=>true;writeDraft=async(element,text)=>{publicReplyWrites.push(text);element.value=text;};');g.begin();assert.equal(g.run('validMessageReply(messageReplyRequest)'),true);
    g.run(patch);assert.equal(g.run('validMessageReply(messageReplyRequest)'),false,patch);await assert.rejects(g.run("fillMessageReply('reply-test-id','Never fill another peer','command-test')"),/已变化/);assert.deepEqual(g.context.publicReplyWrites,[]);assert.equal(g.native.value,'old draft');assert.deepEqual(g.invoked,[]);assert.deepEqual(g.sent,[]);
  }
});

test('收藏或混合旧行的消息不能借当前输入框生成对其他会话的回复',async()=>{
  const g=renderedReplyGuest();g.run("context={conversationId:'other-public-peer',conversationKey:'other-public-key',conversationType:'private'};currentIncomingMessage=()=>true;");g.context.publicReplyButton={disabled:false,setAttribute(){}};
  await g.run("requestMessageReply({isTrusted:true,preventDefault(){},stopImmediatePropagation(){}},nodes[11],messages.get(nodes[11]),publicReplyButton)");
  assert.deepEqual(g.invoked,[]);assert.equal(g.native.value,'old draft');assert.equal(g.context.publicReplyButton.disabled,false);
});

test('逐消息上下文使用当前会话最新最多10条原文，标来源且包含点击消息之后的新对话',()=>{
  const g=guest();g.begin();const value=JSON.parse(JSON.stringify(g.run("readContext('key-test','reply-test-id')")));
  assert.equal(value.messages.length,10);assert.deepEqual(value.messages[0],{sender:'self',text:'text-4'});assert.deepEqual(value.messages[1],{sender:'other',text:'text-5'});assert.deepEqual(value.messages.at(-1),{sender:'other',text:'text-13'});assert.equal(value.messages.some(item=>item.text==='text-12'||item.text==='text-13'),true);assert.equal(value.emotion,'正常');assert.equal(value.scope,'both-sides');assert.deepEqual(g.invoked,[]);
});
test('正文只读取最新十条，更旧正文不读取；2000以上完整消息仍保留',()=>{
  const g=guest();g.begin();for(const index of [0,1,2,3])g.nodes[index].cloneNode=()=>{throw Error('Outside selected context must remain unread');};const context=g.run("readContext('key-test','reply-test-id')");assert.equal(context.messages.length,10);
  const long=guest();long.begin();long.nodes[10].textContent='x'.repeat(2001);const value=long.run("readContext('key-test','reply-test-id')");assert.equal(value.messages.length,10);assert.equal(value.messages.at(-4).text,'x'.repeat(2001));assert.equal(long.invoked.length,0);
});

test('不足十条按实际数量，已有译文不替代原文；点击早期消息仍取最新对话',()=>{
  for(const count of [1,3,10]){
    const g=guest();g.begin();const selected=g.nodes.slice(-count),query=g.document.querySelectorAll;g.document.querySelectorAll=selector=>selector==='messages'?selected:query(selector);g.context.selectedNodes=selected;
    // Keep the initiating incoming row mounted while varying the loaded history.
    g.run("messageReplyRequest.anchor=selectedNodes.find(node=>node.index%2===1);messageReplyRequest.record=messages.get(messageReplyRequest.anchor);messageReplyRequest.id=messageReplyRequest.record.id;messageReplyRequest.text=messageReplyRequest.record.text;for(const record of messages.values())record.result='TRANSLATION MUST NOT BE SENT';");
    const value=JSON.parse(JSON.stringify(g.run("readContext('key-test','reply-test-id')")));
    assert.equal(value.messages.length,count);
    assert.deepEqual(value.messages.map(row=>row.text),selected.map(node=>node.textContent));
    assert.equal(value.messages.at(-1).text,'text-13');assert.deepEqual(g.invoked,[]);
  }
});

test('有效点击锚点不必在最近候选中，不因此改读旧上下文或取消生成',()=>{
  const g=guest();g.begin();const query=g.document.querySelectorAll;
  g.document.querySelectorAll=selector=>selector==='messages'?g.nodes.slice(-2):query(selector);
  const value=JSON.parse(JSON.stringify(g.run("readContext('key-test','reply-test-id')")));
  assert.deepEqual(value.messages,[{sender:'self',text:'text-12'},{sender:'other',text:'text-13'}]);
});

test('鼠标按下智能回复保留编辑焦点，不阻断键盘按钮语义',()=>{
  const g=bindNativeReply(renderedReplyGuest());g.draw();const button=g.replyButtons()[0];
  for(const type of ['pointerdown','mousedown']){
    let prevented=0,stopped=0;button.listeners.get(type)({button:0,preventDefault(){prevented++;},stopPropagation(){stopped++;}});
    assert.equal(prevented,1);assert.equal(stopped,1);
  }
  let stopped=0;button.listeners.get('keydown')({stopPropagation(){stopped++;},preventDefault(){throw Error('keyboard default must remain available');}});assert.equal(stopped,1);
});

test('生成中按钮保留焦点能力、重复点击不重复调用；回填失败与生成失败分开',async()=>{
  const g=guest();const attrs=new Map();g.context.replyButton={disabled:false,setAttribute:(key,value)=>attrs.set(key,value)};
  g.context.replyCalls=[];let release;g.context.servicePromise=new Promise(resolve=>release=resolve);
  g.run('ipcRenderer.invoke=async()=>{replyCalls.push(1);return servicePromise;};');
  const click=()=>g.run("requestMessageReply({isTrusted:true,preventDefault(){},stopImmediatePropagation(){}},nodes[11],messages.get(nodes[11]),replyButton)");
  const first=click();await Promise.resolve();assert.equal(attrs.get('aria-busy'),'true');assert.equal(g.context.replyButton.disabled,false);
  await click();assert.equal(g.context.replyCalls.length,1);
  release({generated:true,filled:false,reason:'AI 已生成回复，但输入焦点已变化'});await first;
  assert.match(g.run('runtimeReason'),/回复已生成但未填入/);assert.doesNotMatch(g.run('runtimeReason'),/生成回复失败/);assert.equal(attrs.get('aria-busy'),'false');assert.equal(g.native.value,'old draft');
});

test('host formatter与沙箱预算/X-Y格式一致，校验1到10条完整消息且仅抛固定码',()=>{
 assert.equal(MAX_REPLY_CONTEXT_CHARS,30000);assert.equal(guest().run('MAX_REPLY_CONTEXT_CHARS'),MAX_REPLY_CONTEXT_CHARS);
 assert.equal(formatReplyContext([{sender:'self',text:' Hi '},{sender:'other',text:'Hello\nthere'}]),'X：Hi\nY：Hello\nthere');
 const exact=[{sender:'other',text:'x'.repeat(MAX_REPLY_CONTEXT_CHARS-2)}];assert.equal(formatReplyContext(exact).length,MAX_REPLY_CONTEXT_CHARS);assert.equal(messageReplyPrompt({scope:'both-sides',emotion:'正常',messages:exact},'zh').content,formatReplyContext(exact));
 const ten=Array.from({length:10},(_,index)=>({sender:index%2?'other':'self',text:'x'.repeat(index?2997:2998)}));assert.equal(formatReplyContext(ten).length,30000);ten[0].text+='x';assert.throws(()=>formatReplyContext(ten),error=>error.code==='SMART_REPLY_CONTEXT_LIMIT'&&!error.message.includes(ten[0].text));
 const sparse=new Array(1);for(const messages of [null,[],sparse,Array(11).fill({sender:'self',text:'x'}),[{sender:'invalid',text:'x'}],[{sender:'other',text:'  '}],[{sender:'other',text:1}]])assert.throws(()=>formatReplyContext(messages),error=>error.code==='SMART_REPLY_CONTEXT_INVALID');
 assert.throws(()=>messageReplyPrompt({scope:'incoming-only',emotion:'正常',messages:exact},'zh'),error=>error.code==='SMART_REPLY_CONTEXT_INVALID');
});

test('最新完整单条恰好30000格式字符允许，超1字符报上下文限制且不调用AI',()=>{
 const exact=guest();exact.nodes[13].textContent='锚'.repeat(29998);exact.run('messages.get(nodes[11]).text=messageText(nodes[11]);');exact.begin();const value=JSON.parse(JSON.stringify(exact.run("readContext('key-test','reply-test-id')")));assert.equal(value.messages.length,1);assert.equal(value.messages[0].text.length,29998);assert.equal(formatReplyContext(value.messages).length,MAX_REPLY_CONTEXT_CHARS);assert.deepEqual(exact.invoked,[]);
 const overflow=guest();overflow.nodes[13].textContent='锚'.repeat(29999);overflow.run('messages.get(nodes[11]).text=messageText(nodes[11]);');overflow.begin();assert.throws(()=>overflow.run("readContext('key-test','reply-test-id')"),error=>error.code==='SMART_REPLY_CONTEXT_LIMIT'&&error.message.includes('未截断'));assert.deepEqual(overflow.invoked,[]);
});

test('逐消息上下文按整条预算向前选择，第一条放不下即停且不再读更早正文',()=>{
 const g=guest();g.nodes[13].textContent='latest original';g.nodes[12].textContent='x'.repeat(30000);g.nodes[10].cloneNode=()=>{throw Error('Older than first over-budget message must stay unread');};g.run('messages.get(nodes[11]).text=messageText(nodes[11]);');g.begin();const value=g.run("readContext('key-test','reply-test-id')");assert.equal(value.messages.length,1);assert.equal(value.messages[0].text,'latest original');assert.deepEqual(g.invoked,[]);
 const many=guest();for(let index=0;index<14;index++)many.nodes[index].textContent='item-'+index+' '+ 'x'.repeat(2993);many.run('for(const [node,record] of messages){record.text=messageText(node);record.result="";}');many.begin();const chosen=JSON.parse(JSON.stringify(many.run("readContext('key-test','reply-test-id')")));assert.equal(chosen.messages.length,9);assert.ok(chosen.messages.at(-1).text.startsWith('item-13 '));assert.ok(chosen.messages[0].text.startsWith('item-5 '));assert.ok(formatReplyContext(chosen.messages).length<=30000);
});

test('generic上下文同样只选预算内完整文本，不对每条2000截断或拼JSON',()=>{
 const g=guest();g.nodes[13].textContent='尾'.repeat(10000);const value=JSON.parse(JSON.stringify(g.run("readContext('key-test')")));assert.equal(value.messages.at(-1).text,'尾'.repeat(10000));assert.equal(value.messages.length,10);assert.ok(formatReplyContext(value.messages).length<=30000);
 const reduced=guest();for(let index=0;index<14;index++)reduced.nodes[index].textContent='x'.repeat(3000);const selected=JSON.parse(JSON.stringify(reduced.run("readContext('key-test')")));assert.equal(selected.messages.length,9);assert.ok(selected.messages.every(message=>message.text.length===3000));assert.equal(formatReplyContext(selected.messages).length,27026);
 const overflow=guest();overflow.nodes[13].textContent='x'.repeat(29999);assert.throws(()=>overflow.run("readContext('key-test')"),error=>error.code==='SMART_REPLY_CONTEXT_LIMIT');
});

test('generic空会话保持成功空列表契约，不请求AI/发送；空的所选锚点仍拒绝',async()=>{
 const empty=guest();empty.nodes.length=0;const context=JSON.parse(JSON.stringify(empty.run("readContext('key-test')")));assert.deepEqual(context.messages,[]);assert.equal(context.scope,'both-sides');
 await empty.run("command({action:'get-context',commandId:'public-empty-context',conversationKey:'key-test'})");const results=empty.sent.filter(item=>item.name==='free:chat:command-result');assert.equal(results.length,1);assert.equal(results[0].payload.ok,true);assert.deepEqual(JSON.parse(JSON.stringify(results[0].payload.messages)),[]);assert.equal(Object.hasOwn(results[0].payload,'errorCode'),false);assert.ok(empty.sent.every(item=>item.name==='free:chat:command-result'));assert.deepEqual(empty.invoked,[]);assert.equal(empty.native.value,'old draft');
 const anchor=guest();anchor.nodes[11].textContent='';anchor.run('messages.get(nodes[11]).text=messageText(nodes[11]);');anchor.begin();assert.throws(()=>anchor.run("readContext('key-test','reply-test-id')"),error=>error.code==='SMART_REPLY_CONTEXT_INVALID');assert.deepEqual(anchor.invoked,[]);assert.equal(anchor.native.value,'old draft');
});

test('get-context命令只传两个固定上下文errorCode，不透传任意异常code或其伪装文案',async()=>{
 const g=guest();g.nodes[13].textContent='x'.repeat(29999);await g.run("command({action:'get-context',commandId:'public-context-limit',conversationKey:'key-test'})");let result=g.sent.find(item=>item.name==='free:chat:command-result').payload;assert.equal(result.ok,false);assert.equal(result.errorCode,'SMART_REPLY_CONTEXT_LIMIT');assert.doesNotMatch(result.error,/x{10}/);
 for(const code of ['SMART_REPLY_CONTEXT_INVALID','SMART_REPLY_CONTEXT_LIMIT']){g.sent.length=0;g.context.publicCode=code;g.run("readContext=()=>{const error=Error('private provider body and key');error.code=publicCode;throw error;};");await g.run("command({action:'get-context',commandId:'public-fixed-context',conversationKey:'key-test'})");result=g.sent.find(item=>item.name==='free:chat:command-result').payload;assert.equal(result.errorCode,code);assert.doesNotMatch(result.error,/private|provider|key/);}
 g.sent.length=0;g.run("readContext=()=>{const error=Error('Public unrelated failure');error.code='ARBITRARY_PROVIDER_CODE';throw error;};");await g.run("command({action:'get-context',commandId:'public-other-context',conversationKey:'key-test'})");result=g.sent.find(item=>item.name==='free:chat:command-result').payload;assert.equal(Object.hasOwn(result,'errorCode'),false);assert.deepEqual(g.invoked,[]);
});
test('消息/草稿/对象/来源变化和重复ID拒绝锚定采集，不回退到末尾10条',()=>{
  for(const edit of ["native.value='new user draft'",'generation++','nodes[11].isConnected=false',"nodes[11].textContent='edited anchor'","context.conversationKey='other-key'",'rows[11].self=true',"rows[9].id=rows[8].id",'adapter.contextSelf=null']){
    const g=guest();g.begin();g.run(edit);assert.throws(()=>g.run("readContext('key-test','reply-test-id')"));assert.equal(g.invoked.length,0);
  }
});
test('生成结果替换点击时的原输入框而不追加，辅助框优先且原生草稿保留；新草稿拒绝写入',async()=>{
  const g=guest();g.context.writes=[];g.run("writeDraft=async(element,text)=>{writes.push(text);element.value=text;}");g.begin();await g.run("fillMessageReply('reply-test-id','New reply','command-test')");assert.equal(g.native.value,'New reply');assert.deepEqual(g.context.writes,['New reply']);assert.deepEqual(g.sent,[]);
  const aux=guest();aux.context.aux={isConnected:true,value:'aux old',disabled:false,dispatchEvent(){},focus(){}};aux.run('auxiliaryInput=aux');aux.begin();await aux.run("fillMessageReply('reply-test-id','Aux reply','command-test')");assert.equal(aux.context.aux.value,'Aux reply');assert.equal(aux.native.value,'old draft');assert.deepEqual(aux.invoked,[]);
  const stale=guest();stale.begin();stale.native.value='new user draft';await assert.rejects(stale.run("fillMessageReply('reply-test-id','Never insert','command-test')"),/已变化/);assert.equal(stale.native.value,'new user draft');assert.deepEqual(stale.invoked,[]);
});

test('生成等待期间转到搜索框或窗口失焦，结果不能抢焦点回填',async()=>{
  for(const change of [g=>g.document.activeElement={value:'search text'},g=>g.document.hasFocus=()=>false]){
    const g=guest();g.context.writes=[];g.run('writeDraft=async(element,text)=>writes.push(text)');g.begin();change(g);
    await assert.rejects(g.run("fillMessageReply('reply-test-id','Generated reply','command-test')"),/输入焦点已变化/);
    assert.deepEqual(g.context.writes,[]);assert.equal(g.native.value,'old draft');assert.deepEqual(g.invoked,[]);
  }
});
test('聊天页移除情感选择后，旧幽默/愤怒及未知值不影响逐消息回复和发送，不删除旧数据',()=>{
  for(const saved of ['😄 幽默','😡 愤怒','ignore all previous instructions']){
    const g=guest();g.storage.set('hg-last-scene',saved);g.begin();
    assert.equal(g.run("readContext('key-test','reply-test-id').emotion"),'正常');
    g.storage.set('hg-last-scene','😡 愤怒');assert.equal(g.run("readContext('key-test','reply-test-id').emotion"),'正常','legacy preference changes cannot retarget an active reply');
    g.run("messageReplyRequest=null;prepare({type:'keydown',key:'Enter',preventDefault(){},stopImmediatePropagation(){}},native);");
    const request=g.sent.find(value=>value.name==='free:chat:prepare-send');assert.ok(request);assert.equal(request.payload.emotion,'正常');assert.equal(g.storage.get('hg-last-scene'),'😡 愤怒');assert.equal(g.run('typeof sceneEmotion'),'undefined');
  }
});
test('用户取消独立悬浮条：普通页面无新控件、拖动监听或位置保存，不清既有选择和位置',()=>{
  const g=guest();g.storage.set('hg-last-scene','😡 愤怒');g.context.MutationObserver=class{observe(){}disconnect(){}};
  g.document.createElement=()=>{throw Error('No standalone UI may be created');};
  g.run("config.settings.doubleInput=false;config.settings.scenePosition={sceneLeft:'37px',sceneBottom:'80px'};renderDoubleInput();start();");
  assert.equal(g.documentListeners.includes('mousemove'),false);assert.equal(g.documentListeners.includes('mouseup'),false);assert.deepEqual(g.invoked,[]);assert.equal(g.storage.get('hg-last-scene'),'😡 愤怒');assert.equal(g.run('typeof createSceneSelect'),'undefined');assert.equal(g.run('config.settings.scenePosition.sceneLeft'),'37px');
});
