'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.resolve(__dirname,'../src/chat-preload.cjs'),'utf8');
const settle=()=>new Promise(setImmediate);
function guest(platform='whatsapp'){
  const rows=[],requests=[],shown=[],sent=[],pending=[];
  const matchesBody=selector=>selector.includes('selectable-text')||platform==='telegram-k'&&selector.includes('.message')||platform==='telegram-z'&&selector.includes('.text-content');
  function body(text='',children=[]){
    const value={text,children,parent:null,row:null,connected:true,excluded:false,
      get isConnected(){return this.connected&&(!this.row||this.row.connected);},get parentElement(){return this.parent||this.row;},
      contains(node){return this.children.some(child=>child===node||child.contains(node));},
      closest(selector){if(selector==='.message-in, .message-out, [data-id]')return this.contextRow||this.row;if(/\[data-(?:id|mid|message-id)\]/.test(selector))return this.row;if(selector==='.message-in, .message-out')return this.legacy||this.row;if(selector.includes('data-free-translation')||selector.includes('.reply'))return this.excluded?this:null;return null;},
      getClientRects(){return this.isConnected?[{}]:[];},compareDocumentPosition(){return 4;},
      cloneNode(){const copy={textContent:this.text+this.children.filter(x=>!x.excluded).map(x=>x.text).join(''),querySelectorAll:()=>[]};return copy;}};
    for(const child of children)child.parent=value;return value;
  }
  const main={};
  function add(parts,{id=platform.startsWith('telegram-')?String(100+rows.length):'message-'+rows.length,self=false,old=false}={}){
    const row={id,self,old,timestamp:Math.floor(Date.now()/1000)-(old?172800:0),connected:true,parts,
      get isConnected(){return this.connected;},getClientRects(){return this.connected?[{}]:[];},
      closest(selector){return selector==='#main'?main:/\[data-(?:id|mid|message-id)\]/.test(selector)?this:null;},
      getAttribute(key){return ['data-id','data-mid','data-message-id'].includes(key)?this.id:null;},
      querySelectorAll(selector){return matchesBody(selector)?this.parts.filter(part=>part.isConnected):[];},
      contains(node){return this.parts.includes(node)||this.parts.some(part=>part.contains(node));},
      matches(selector){return selector.includes('[data-id]')||selector.includes(self?'.message-out':'.message-in');},
      classList:{contains:name=>name===(self?'message-out':'message-in')}};
    for(const part of parts){part.row=row;for(const child of part.children)child.row=row;}rows.push(row);sync();return row;
  }
  const native={isConnected:true,value:'public unchanged draft',getClientRects:()=>[{}],closest:()=>null};
  const document={readyState:'loading',addEventListener(){},querySelectorAll:selector=>selector.includes('contenteditable')?[native]:['.bubbles .bubble[data-mid]','.MessageList [data-message-id]'].includes(selector)?rows.filter(row=>row.connected):matchesBody(selector)?rows.filter(row=>!selector.includes('.bubble:not(.is-out)')||!row.self).flatMap(row=>row.parts).filter(part=>part.isConnected):[]};
  const context=vm.createContext({document,window:{addEventListener(){}},location:{href:'https://web.whatsapp.com/',origin:'https://web.whatsapp.com'},crypto:{randomUUID:()=> 'content-unit-page'},Node:{DOCUMENT_POSITION_FOLLOWING:4},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},console,native,fixtureRows:rows,
    unitShow:(element,record)=>{if(record.node?.isConnected&&record.fixtureRendered?.result===record.result&&record.fixtureRendered?.state===record.state)return;record.fixtureRendered={result:record.result,state:record.state};shown.push({element,text:record.text,result:record.result,state:record.state});record.node={isConnected:true,remove(){this.isConnected=false;}};},
    require(name){assert.equal(name,'electron');return{ipcRenderer:{on(){},send:(channel,payload)=>sent.push({channel,payload}),invoke:(channel,payload)=>{assert.equal(channel,'free:chat:translate');if(platform.startsWith('telegram-')&&payload.isOld&&!payload.retry&&!run('config.settings.historyTranslation'))return Promise.resolve({manual:'old',text:''});requests.push(payload);return new Promise((resolve,reject)=>pending.push({resolve,reject}));}},contextBridge:{}};}});
  const run=code=>vm.runInContext(code,context);
  context.window[Symbol.for('free.rebuild.whatsapp.dom-arrival.v1')]=payload=>{sent.push({channel:'fixture:arrival',payload});return true;};run(source);run('unitRefreshContext=refreshContext;unitStatus=status;');run(`config={platform:'${platform}',translation:{incoming:true,outgoing:true,group:false,to:'zh',outgoingTo:'en'},settings:{historyTranslation:false,readOnlyInspection:false},serviceReady:true,configRevision:1};adapterName='${platform}';adapter=adapters[adapterName];context={conversationId:'90001@lid',conversationKey:'${platform}:90001@lid',conversationType:'private'};lastConversation=context.conversationKey;config.conversationKey=context.conversationKey;baselineNeeded=false;whatsappSnapshot={state:'matched'};whatsappIncomingBaseline={eligible:new Set()};publishWhatsAppUnread=()=>{};refreshContext=()=>context;refreshTelegramMessages=()=>{};renderDoubleInput=()=>{};checkPending=()=>{};status=()=>{};synchronizeWhatsAppBaseline=()=>{};whatsappIncomingPauseReason=()=>'';detectContext=()=>context;showTranslation=unitShow;`);
  if(platform.startsWith('telegram-'))run("if(typeof telegramIncomingFrontier!=='undefined')telegramIncomingFrontier=99;telegramBaselineSecond=Math.floor(Date.now()/1000)-1;");
  function sync(){if(!context)return;context.meta=rows.map(row=>({id:row.id,timestamp:row.timestamp,star:false,fromMe:row.self,remoteId:'90001@lid'}));run('whatsappMessageDirections=new Map(meta.map(value=>[value.id,value]));telegramMessageMetadata=new Map(meta.filter(value=>/^[1-9]\\d*$/.test(value.id)).map(value=>[value.id,{messageId:value.id,timestamp:value.timestamp,self:value.fromMe}]));');}
  const records=()=>run('[...messages.values()]');
  return {body,add,rows,requests,pending,shown,sent,native,run,context,sync,scan:()=>run('scan()'),records,resolve:async(index,result)=>{pending[index].resolve(result);await settle();},reject:async(index,error=Error('public fixture rejection'))=>{pending[index].reject(error);await settle();}};
}

for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){
  test(platform+' 账号群频道关闭时不请求且移除既有译文和失败按钮，私聊仍可处理',()=>{
    const g=guest(platform),native=platform.startsWith('whatsapp');
    g.run("config.accountGroupTranslation=false;config.translation.group=true;");
    for(const kind of ['group','channel']){
      g.run(`context.conversationType='${kind}';policyRecord={text:'Public disabled group message',state:'queued',generation:incomingGeneration,...${native?`{sourceKind:'native-message',sourceConversationId:'12345${kind==='group'?'@g.us':'@newsletter'}',sourceConversationKey:'${platform}:12345${kind==='group'?'@g.us':'@newsletter'}',sourceConversationType:'${kind}'}`:'{}'}};messages.set(native,policyRecord);pump();`);
      assert.equal(g.requests.length,0,'disabled group does not cross the translation IPC');
      assert.equal(g.run('incomingDisplayEnabled(policyRecord)'),false,'old done/failed/manual results must be hidden too');
      g.run("messages.clear();");
    }
    g.run("context.conversationType='private';policyRecord={state:'queued',text:'Public enabled private message',generation:incomingGeneration};messages.set(native,policyRecord);pump();");
    assert.equal(g.requests.length,1,'group switch does not suppress private chat');
  });
}
test('WA其他来源的私聊和群策略分别判断，不借当前群页开关误判跨来源消息',()=>{
  const g=guest();g.run("config.accountGroupTranslation=true;config.translation.group=false;context.conversationType='group';context.conversationKey='whatsapp:current@g.us';context.conversationId='current@g.us';");
  g.run("privateSource={sourceKind:'native-message',sourceConversationId:'90002@lid',sourceConversationKey:'whatsapp:90002@lid',sourceConversationType:'private'};otherGroup={sourceKind:'native-message',sourceConversationId:'other@g.us',sourceConversationKey:'whatsapp:other@g.us',sourceConversationType:'group'};currentGroup={sourceKind:'native-message',sourceConversationId:'current@g.us',sourceConversationKey:context.conversationKey,sourceConversationType:'group'};");
  assert.equal(g.run('incomingAllowed(privateSource)'),true);
  assert.equal(g.run('incomingAllowed(otherGroup)'),true,'other source override remains a host decision while account group master is enabled');
  assert.equal(g.run('incomingAllowed(currentGroup)'),false);
  g.run('config.accountGroupTranslation=false;');
  assert.equal(g.run('incomingAllowed(otherGroup)'),false);
  assert.equal(g.run('incomingAllowed(privateSource)'),true);
});

test('来信失败只显示固定分类与HTTP状态，不展示服务原文、地址或凭据',()=>{
  const g=guest();
  const cases=[['Google 网页翻译返回 HTTP 429，public-private-value','HTTP 429'],['Google 网页翻译返回 HTTP 403','HTTP 403'],['Google 网页翻译返回 HTTP 503','HTTP 503'],['The operation was aborted due to timeout','超时'],['无法连接 Google 网页翻译','无法连接'],['翻译等待队列已满','队列已满'],['Google 网页翻译没有返回译文','有效译文'],['public-private-value https://private.invalid?token=hidden','翻译请求未完成']];
  for(const [message,expected]of cases){g.context.publicFailure=Error(message);const reason=g.run('incomingFailureReason(publicFailure)');assert.ok(reason.includes(expected),reason);assert.doesNotMatch(reason,/public-private|private.invalid|hidden/);}
  g.context.publicFailure=Error('EACCES: public-private-cache-file');assert.match(g.run('incomingFailureReason(publicFailure)'),/本地读写失败（EACCES）/);assert.doesNotMatch(g.run('incomingFailureReason(publicFailure)'),/public-private/);
});

for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])test(platform+' Google失败原因随原操作保留，显式重试成功后清除，不自动重发',async()=>{
  const g=guest(platform);g.add([g.body('Public translation failure classification')]);g.scan();await g.reject(0,Error('Google 网页翻译返回 HTTP 429，public-private-response'));
  for(let i=0;i<4;i++)g.scan();const record=g.records()[0];assert.equal(record.state,'failed');assert.match(record.failureReason,/HTTP 429/);assert.doesNotMatch(record.failureReason,/public-private-response/);assert.equal(g.requests.length,1);
  record.retry=true;record.state='queued';g.run('pump()');assert.equal(record.failureReason,'');assert.equal(g.requests.length,2);assert.equal(g.requests[1].retry,true);await g.resolve(1,{text:'Public recovered translation'});g.scan();assert.equal(record.state,'done');assert.equal(record.failureReason,'');assert.equal(g.requests.length,2);
});


test('WA已识别原生消息独立处理时状态不误报全部自动翻译暂停，TG未知仍保持暂停',()=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k']){
    const g=guest(platform);g.run("context={conversationId:'',conversationKey:'',conversationType:'unknown',reason:'尚未识别稳定会话标识，自动翻译已暂停'};whatsappMessageDirections=new Map([['public-row',{nativeMessageId:'PUBLIC-MESSAGE'}]]);publishPageState=()=>{};statusTimer=null;setTimeout=callback=>{unitStatusCallback=callback;return 1;};unitStatus();unitStatusCallback();");
    const status=g.sent.filter(value=>value.channel==='free:chat:status').at(-1).payload;
    if(platform==='telegram-k')assert.match(status.reason,/自动翻译已暂停/);
    else{assert.equal(status.reason,'发送前翻译待确认，已识别消息按各自配置处理');assert.equal(status.conversationType,'unknown');}
  }
});
for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){
  for(const completion of ['resolve','reject'])test(platform+' 暂时拆下的消息回包后须等待完整扫描恢复，不能遗留loading或即时循环',async()=>{
    const g=guest(platform),row=g.add([g.body('Public reply body')]);g.scan();assert.equal(g.requests.length,1);
    row.connected=false;if(completion==='resolve')await g.resolve(0,{text:'Detached result must stay local'});else await g.reject(0);
    assert.equal(g.shown.length,0);assert.equal(g.run('activeTranslations'),0);assert.equal(g.records()[0].state,completion==='reject'?'failed':'settled');
    for(let i=0;i<5;i++)g.run('pump()');assert.equal(g.requests.length,1,'settlement must not immediately retry detached content');
    row.connected=true;g.scan();if(completion==='reject'){assert.equal(g.requests.length,1);assert.equal(g.shown.at(-1).state,'failed');return;}
    assert.equal(g.requests.length,1);for(let i=0;i<5;i++)g.scan();assert.equal(g.requests.length,1);
    assert.equal(g.records()[0].state,'done');assert.equal(g.shown.at(-1).result,'Detached result must stay local');
  });
  test(platform+' 消息卸载时不展示迟到结果，换会话清理且不重试旧消息',async()=>{
    const g=guest(platform),row=g.add([g.body('Public removed reply')]);g.scan();row.connected=false;await g.resolve(0,{text:'Removed result must not show'});
    for(let i=0;i<5;i++)g.scan();assert.equal(g.requests.length,1);assert.equal(g.records().length,platform.startsWith('telegram-')?1:0);assert.equal(g.shown.length,0);if(platform.startsWith('telegram-'))assert.equal(g.records()[0].state,'settled','a detached native Telegram result is held for this page generation until remount or scope invalidation');
    const h=guest(platform);h.add([h.body('Public other pending reply')]);h.scan();h.run("incomingGeneration++;clearMessages();context={conversationKey:'other-peer',conversationType:'private'};");
    await h.resolve(0,{text:'Old peer result must not show'});assert.equal(h.records().length,0);assert.equal(h.shown.length,0);assert.equal(h.run('activeTranslations'),0);
  });
  test(platform+' 当前合法消息的服务失败保留手动重试，不自动循环请求',async()=>{
    const g=guest(platform);g.add([g.body('Public failed reply')]);g.scan();await g.reject(0);for(let i=0;i<5;i++)g.scan();
    assert.equal(g.requests.length,1);assert.equal(g.records()[0].state,'failed');assert.equal(g.shown.at(-1).state,'failed');
  });
}
for(const platform of ['whatsapp','whatsapp-pure'])test(platform+' 原生来源短暂缺失后恢复完整正文，未知来源期间不请求不展示',async()=>{
  const g=guest(platform),row=g.add([g.body('Public quoted reply body')]);g.scan();g.run('whatsappMessageDirections=new Map();');
  await g.resolve(0,{text:'Unknown source result must not show'});assert.equal(g.records()[0].state,'settled');assert.equal(g.shown.length,0);
  g.run('pump()');assert.equal(g.requests.length,1);g.sync();g.scan();assert.equal(g.requests.length,1);assert.equal(g.shown.at(-1).result,'Unknown source result must not show');
  const next=g.add([g.body('Public permanently foreign body')]);g.scan();g.run("for(const value of whatsappMessageDirections.values())if(value.id==='message-1')value.remoteId='90002@lid';");
  await g.resolve(1,{text:'Foreign source must not show'});for(let i=0;i<5;i++)g.scan();assert.equal(g.requests.length,2);assert.ok(g.shown.every(x=>x.result!=='Foreign source must not show'));assert.ok(g.records().every(x=>x.bodyRow!==next));
});
test('暂态正文不匹配在下一次扫描前恢复时，完整身份复核后复用成功结果',async()=>{
  const g=guest(),part=g.body('Public original reply');g.add([part]);g.scan();part.text='Public temporary body';await g.resolve(0,{text:'Temporary mismatch result must not show'});
  part.text='Public original reply';g.scan();assert.equal(g.requests.length,1);assert.equal(g.shown.at(-1).result,'Temporary mismatch result must not show');
});

for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])for(const actionSwitchType of [undefined,'gpt','google'])test(platform+' 显式手重试 '+(actionSwitchType||'default')+' 的成功结果拆挂后直接展示，不重复请求',async()=>{
  const g=guest(platform),row=g.add([g.body('Public retried message')]);g.scan();await g.reject(0);
  const record=g.records()[0];record.retry=true;record.actionSwitchType=actionSwitchType;record.state='queued';g.run('pump()');
  assert.equal(g.requests.length,2);assert.equal(g.requests[1].retry,true);assert.equal(g.requests[1].actionSwitchType,actionSwitchType);
  row.connected=false;await g.resolve(1,{text:'Public explicitly retried result',provider:actionSwitchType==='google'?'google':'openai'});
  assert.equal(g.shown.some(x=>x.result==='Public explicitly retried result'),false);
  row.connected=true;for(let i=0;i<5;i++)g.scan();assert.equal(g.requests.length,2);assert.equal(g.shown.at(-1).result,'Public explicitly retried result');assert.equal(record.retry,false);assert.equal(record.actionSwitchType,undefined);
});
for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])test(platform+' 拆挂时无效响应仍手重试，合法manual状态可恢复而不请求服务',async()=>{
  for(const result of [{text:''},{manual:'old',text:''}]){
    const g=guest(platform),row=g.add([g.body('Public response validation')]);g.scan();row.connected=false;await g.resolve(0,result);row.connected=true;g.scan();g.scan();
    assert.equal(g.requests.length,1);assert.equal(g.records()[0].state,result.manual?'manual':'failed');
  }
});
for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])for(const history of [false,true])for(const freshRow of [false,true])for(const settleBeforeScan of [false,true])test(platform+` 显式重译跨扫描 ${history?'自动历史':'手动历史'} ${freshRow?'新物理行':'原节点'} ${settleBeforeScan?'成功后':'在途时'}断开不丢结果不再调用服务`,async()=>{
  const g=guest(platform),text='Public explicit retry through full scan',old=g.add([g.body(text)]);g.run(`config.settings.historyTranslation=${history};`);g.scan();await g.reject(0);
  const record=g.records()[0];record.retry=true;record.actionSwitchType='google';record.state='queued';g.run('pump()');old.connected=false;
  if(settleBeforeScan)await g.resolve(1,{text:'Public selected override result',provider:'google'});g.scan();g.scan();
  const restored=freshRow?g.add([g.body(text)],{id:old.id}):old;restored.connected=true;restored.timestamp=old.timestamp;g.sync();g.scan();
  if(!settleBeforeScan)await g.resolve(1,{text:'Public selected override result',provider:'google'});for(let i=0;i<3;i++)g.scan();
  assert.equal(g.requests.length,2);assert.equal(g.shown.at(-1).result,'Public selected override result');assert.equal(g.records().length,1);assert.equal(g.records()[0].state,'done');
});
for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])test(platform+' 重译在途跨扫描的永久正文变更与旧回包不串用，真实失败仍手动',async()=>{
  const g=guest(platform),old=g.add([g.body('Public old logical body')]);g.run('config.settings.historyTranslation=true;');g.scan();await g.reject(0);
  const record=g.records()[0];record.retry=true;record.actionSwitchType='google';record.state='queued';g.run('pump()');old.connected=false;g.scan();
  const changed=g.add([g.body('Public permanently changed body')],{id:old.id});changed.timestamp=old.timestamp;g.sync();g.scan();assert.equal(g.requests.length,3);
  await g.resolve(1,{text:'STALE EXPLICIT RESULT'});await g.resolve(2,{text:'Public changed-body result'});g.scan();assert.ok(g.shown.every(x=>x.result!=='STALE EXPLICIT RESULT'));assert.equal(g.shown.at(-1).result,'Public changed-body result');
  const h=guest(platform),gone=h.add([h.body('Public failed retry')]);h.scan();await h.reject(0);const retry=h.records()[0];retry.retry=true;retry.state='queued';h.run('pump()');gone.connected=false;h.scan();await h.reject(1);gone.connected=true;h.scan();assert.equal(h.requests.length,2);assert.equal(h.shown.at(-1).state,'failed');
});
for(const platform of ['whatsapp','whatsapp-pure'])for(const changedField of ['self','timestamp','star','source','image'])test(platform+' 新物理行重挂时 '+changedField+' 变更不能复用旧的成功重译',async()=>{
  const g=guest(platform),old=g.add([g.body('Public identity-bound retry')]);g.run('config.settings.historyTranslation=true;messageImageSignature=element=>element.row.imageSignature||"";');g.scan();await g.reject(0);
  const record=g.records()[0];record.retry=true;record.state='queued';g.run('pump()');old.connected=false;await g.resolve(1,{text:'STALE IDENTITY RESULT'});g.scan();
  const next=g.add([g.body('Public identity-bound retry')],{id:old.id,self:changedField==='self'});next.timestamp=old.timestamp+(changedField==='timestamp'?1:0);next.imageSignature=changedField==='image'?'public-changed-image':'';g.sync();
  if(changedField==='star')g.run("whatsappMessageDirections.get('message-0').star=true;");if(changedField==='source')g.run("whatsappMessageDirections.get('message-0').remoteId='90002@lid';");
  g.scan();assert.ok(g.shown.every(x=>x.result!=='STALE IDENTITY RESULT'));assert.ok(g.records().every(x=>!x.settledResult));
});
test('手动重译300项容量到限只拒绝新操作，不淘汰在途或已成功未展示结果',()=>{
  const g=guest();g.run("for(let i=0;i<300;i++)messages.set({publicIndex:i},{id:'public-'+i,retry:true,state:i%2?'loading':'settled',settledResult:i%2?undefined:{text:'Public completed result'}});");
  assert.equal(g.run('incomingRetryCapacity({retry:false})'),false);assert.match(g.run('runtimeReason'),/300/);assert.equal(g.records().length,300);assert.equal(g.requests.length,0);
  assert.equal(g.run('incomingRetryCapacity([...messages.values()][0])'),true);assert.equal(g.records()[0].settledResult.text,'Public completed result');
  g.run('messages.delete(messages.keys().next().value);');assert.equal(g.run('incomingRetryCapacity({retry:false})'),true);assert.equal(g.records().length,299);
});

// This DOM/body fixture deliberately has no native event source. TG arrival
// positives/dedup live in telegram-context-preload + telegram-arrivals-bridge
// and production sandbox integration telegram-unread.cjs; DOM cannot notify.
for(const platform of ['telegram-k','telegram-z']){
  test(platform+' 尾锚点卸载、删除、空列表恢复后的首条稳定新ID翻译一次，DOM不重复发提醒',()=>{
    for(const emptyScan of [false,true]){
      const g=guest(platform),tail=g.add([g.body('Public baseline tail')],{old:true,id:'100'});g.run('captureBaseline()');tail.connected=false;if(emptyScan)g.scan();
      g.add([g.body('Public first new after lost tail')],{id:'101'});g.scan();g.scan();
      assert.equal(g.requests.length,1);assert.equal(g.requests[0].text,'Public first new after lost tail');assert.equal(g.sent.filter(x=>x.channel==='free:chat:new-message').length,0,'TG reminders must use the independent native arrival source');
    }
  });
  test(platform+' 旧history重挂和删除末条不降低ID前沿，不冒充新来信',async()=>{
    const g=guest(platform),tail=g.add([g.body('Public baseline tail')],{old:true,id:'200'});g.run('captureBaseline()');tail.connected=false;g.scan();
    g.add([g.body('Public unseen older history')],{old:true,id:'150'});g.add([g.body('Public remounted tail')],{old:true,id:'200'});g.scan();
    assert.equal(g.requests.length,0);assert.equal(g.sent.filter(x=>x.channel===(platform.startsWith('telegram-')?'free:chat:new-message':'fixture:arrival')).length,0);
    for(const row of g.rows)row.connected=false;g.scan();g.add([g.body('Public lower history after empty')],{old:true,id:'175'});g.scan();assert.equal(g.requests.length,0);
    await settle();g.add([g.body('Public genuine next message')],{id:'201'});g.scan();assert.equal(g.requests.length,1);assert.equal(g.sent.filter(x=>x.channel==='free:chat:new-message').length,0);
  });
  test(platform+' 无已知基线或非服务端消息ID时只建基线，不能认作新来信',()=>{
    const g=guest(platform);g.run("if(typeof telegramIncomingFrontier!=='undefined')telegramIncomingFrontier=null;");
    g.add([g.body('Public unknown initial history')],{old:true,id:'500'});g.scan();assert.equal(g.requests.length,0);assert.equal(g.sent.filter(x=>x.channel===(platform.startsWith('telegram-')?'free:chat:new-message':'fixture:arrival')).length,0);
    for(const id of ['pending-id','501.0001','-1'])g.add([g.body('Public unknown non-server message')],{id});g.scan();assert.equal(g.requests.length,0);assert.equal(g.sent.filter(x=>x.channel===(platform.startsWith('telegram-')?'free:chat:new-message':'fixture:arrival')).length,0);
    g.add([g.body('Public first reliable post-baseline message')],{id:'501'});g.scan();assert.equal(g.requests.length,1);assert.equal(g.sent.filter(x=>x.channel==='free:chat:new-message').length,0);
  });
  test(platform+' 己方ID纳入基线，隐藏的其他页面ID不能污染当前前沿',async()=>{
    const g=guest(platform);g.add([g.body('Public baseline incoming')],{old:true,id:'100'});g.add([g.body('Public later own')],{old:true,id:'110',self:true});
    const hidden=g.add([g.body('Public hidden foreign page')],{id:'900'});hidden.connected=false;g.run('captureBaseline()');
    g.add([g.body('Public older incoming after own')],{old:true,id:'105'});g.scan();assert.equal(g.requests.length,0);
    await settle();g.add([g.body('Public genuinely newest incoming')],{id:'111'});g.scan();assert.equal(g.requests.length,1);assert.equal(g.requests[0].text,'Public genuinely newest incoming');
  });
  test(platform+' 首次加载只记历史，切会话按新peer重建较小ID基线',()=>{
    const g=guest(platform),first=g.add([g.body('Public initial history')],{old:true,id:'500'});g.run('baselineNeeded=true;');g.scan();assert.equal(g.requests.length,0);
    first.connected=false;g.add([g.body('Public next peer initial history')],{old:true,id:'50'});
    g.run(`unitNextContext={conversationId:'90002@lid',conversationKey:'${platform}:90002@lid',conversationType:'private'};detectContext=()=>unitNextContext;config.conversationKey=unitNextContext.conversationKey;unitRefreshContext();`);
    g.scan();assert.equal(g.requests.length,0);assert.equal(g.run('telegramIncomingFrontier'),50);
    g.add([g.body('Public next peer first incoming')],{id:'51'});g.scan();assert.equal(g.requests.length,1);assert.equal(g.sent.filter(x=>x.channel==='free:chat:new-message').length,0);
  });
}
for(const platform of ['whatsapp','whatsapp-pure']){
  test(platform+' 空与数字候选不能占用整条消息，多个正文段保留顺序和重复',async()=>{
    const g=guest(platform),a=g.body(''),n=g.body('123'),b=g.body('Public first paragraph'),repeat=g.body('Public first paragraph'),last=g.body('Public last paragraph');g.add([a,n,b,repeat,last]);g.scan();
    assert.equal(g.requests.length,1);assert.equal(g.requests[0].text,'123\nPublic first paragraph\nPublic first paragraph\nPublic last paragraph');
    await g.resolve(0,{text:'完整译文'});g.scan();assert.equal(g.shown.at(-1).element,last);assert.equal(g.shown.at(-1).result,'完整译文');g.scan();assert.equal(g.requests.length,1);
  });
}
test('单段普通文字与图片附言不变，纯数字/URL/空消息继续跳过',()=>{
  const g=guest();g.add([g.body('Public ordinary text')]);g.add([g.body('Public image caption')]);g.add([g.body('123')]);g.add([g.body('https://public.invalid/')]);g.add([g.body('')]);g.scan();assert.deepEqual(g.requests.map(x=>x.text),['Public ordinary text','Public image caption']);
});
for(const platform of ['whatsapp','whatsapp-pure'])test(platform+' 不翻译的数字/URL/空body仍记忆，DOM不再生成来信通知',()=>{
  const g=guest(platform),quote=g.body('PRIVATE QUOTE MUST STAY LOCAL');quote.excluded=true;
  g.add([g.body('123')]);g.add([g.body('https://public.invalid/')]);g.add([quote,g.body('')]);
  g.run("for(const row of fixtureRows){whatsappIncomingBaseline.eligible.add(row.id);const meta=whatsappMessageDirections.get(row.id);Object.assign(meta,{nativeMessageId:row.id,nativeMessageKey:'false_90001@lid_'+row.id,nativeRemoteId:'90001@lid',nativeType:'chat'});}");g.scan();
  const notices=g.sent.filter(item=>item.channel==='fixture:arrival');assert.equal(notices.length,0);assert.equal(g.requests.length,0);
  g.scan();assert.equal(g.sent.filter(item=>item.channel==='fixture:arrival').length,0);assert.equal(g.run('observedMessageIds.size'),3);
});
test('同ID物理副本优先有效完整正文而非首个空/skip行，只翻译一次',()=>{
  const g=guest();g.add([g.body('123')],{id:'duplicate-content'});g.add([g.body('Public full caption')],{id:'duplicate-content'});g.run("whatsappIncomingBaseline.eligible.add('duplicate-content');Object.assign(whatsappMessageDirections.get('duplicate-content'),{nativeMessageId:'duplicate-content',nativeMessageKey:'false_90001@lid_duplicate-content',nativeRemoteId:'90001@lid',nativeType:'chat'});");g.scan();assert.equal(g.requests.length,1);assert.equal(g.requests[0].text,'Public full caption');const notices=g.sent.filter(item=>item.channel==='fixture:arrival');assert.equal(notices.length,0);
});
test('超过展示翻译长度的新正文不上传翻译或生成来信预览',()=>{
  const g=guest(),text='Public caption '+('x'.repeat(12001));g.add([g.body(text)]);g.run("whatsappIncomingBaseline.eligible.add('message-0');Object.assign(whatsappMessageDirections.get('message-0'),{nativeMessageId:'message-0',nativeMessageKey:'false_90001@lid_message-0',nativeRemoteId:'90001@lid',nativeType:'chat'});");g.scan();assert.equal(g.requests.length,0);const notices=g.sent.filter(item=>item.channel==='fixture:arrival');assert.equal(notices.length,0);
});
test('多层重叠选择器只包含外层清洗结果，引用/元数据根节点不进入正文',()=>{
  const g=guest(),inner=g.body('Public nested text'),outer=g.body('',[inner]),quote=g.body('PRIVATE QUOTE MUST STAY LOCAL'),meta=g.body('PRIVATE META MUST STAY LOCAL'),last=g.body('Public sibling');quote.excluded=meta.excluded=true;g.add([quote,meta,outer,inner,last]);g.scan();assert.equal(g.requests.length,1);assert.equal(g.requests[0].text,'Public nested text\nPublic sibling');
});
for(const platform of ['whatsapp','whatsapp-pure'])test(platform+' 附言根自身匹配且含嵌套候选时，完整与增量扫描均保留根直接正文',async()=>{
  const g=guest(platform),child=g.body('Public nested caption'),root=g.add([child]),query=g.context.document.querySelectorAll;
  root.nodeType=1;root.compareDocumentPosition=()=>4;child.compareDocumentPosition=other=>other===root?2:4;
  root.cloneNode=()=>({textContent:'Public direct caption '+child.text,querySelectorAll:()=>[]});
  g.context.document.querySelectorAll=selector=>selector.includes('selectable-text')?[root,child]:query(selector);
  g.scan();assert.equal(g.requests.length,1);assert.equal(g.requests[0].text,'Public direct caption Public nested caption');
  await g.resolve(0,{text:'Public complete root translation'});g.scan();assert.equal(g.shown.at(-1).element,root);
  child.text='Public changed nested caption';g.context.publicCaptionRoot=root;
  g.run('fullMessageScan=false;dirtyMessageScopes.clear();scheduleMessageScan([publicCaptionRoot]);scan(true)');
  assert.equal(g.requests.length,2);assert.equal(g.requests[1].text,'Public direct caption Public changed nested caption');
  await g.resolve(1,{text:'Public complete changed root translation'});g.scan();assert.equal(g.shown.at(-1).element,root);assert.equal(g.records().length,1);
});
for(const changed of ['edit','remove','insert'])test('异步翻译期间中段'+changed+'、末锚点存活时丢弃旧结果',async()=>{
  const g=guest(),first=g.body('Public first'),middle=g.body('Public middle'),last=g.body('Public last'),row=g.add([first,middle,last]);g.scan();assert.equal(g.requests.length,1);
  if(changed==='edit')middle.text='Changed public middle';else if(changed==='remove')row.parts.splice(1,1);else{const part=g.body('Inserted public middle');part.row=row;row.parts.splice(1,0,part);}
  await g.resolve(0,{text:'MUST NOT SHOW'});assert.equal(g.shown.some(x=>x.result==='MUST NOT SHOW'),false);g.scan();assert.equal(g.requests.length,2);assert.notEqual(g.requests[1].text,g.requests[0].text);
});
test('完成后删末段会移除旧译文与记录，在新末端请求完整剩余正文',async()=>{
  const g=guest(),first=g.body('Public first'),last=g.body('Public last'),row=g.add([first,last]);g.scan();await g.resolve(0,{text:'Former complete result'});g.scan();const old=g.records()[0],node=old.node;row.parts.pop();last.connected=false;g.scan();assert.equal(node.isConnected,false);assert.equal(g.records().length,1);assert.equal(g.requests[1].text,'Public first');assert.equal(g.records()[0].bodyRow,row);
});
test('只增加/删除空占位节点不改变已完成正文或重复请求',async()=>{
  const g=guest(),caption=g.body('Public stable caption'),row=g.add([caption]);g.scan();await g.resolve(0,{text:'Stable result'});const empty=g.body('');empty.row=row;row.parts.unshift(empty);g.scan();row.parts.pop();row.parts.push(caption);g.scan();assert.equal(g.requests.length,1);assert.equal(g.records().length,1);assert.equal(g.records()[0].result,'Stable result');
});
test('同ID不同物理消息行不拼接，去重赢家变化会清理不再选择的记录',async()=>{
  const g=guest(),first=g.body('First physical row body'),second=g.body('Second physical row body'),a=g.add([first],{id:'duplicate-id'});g.add([second],{id:'duplicate-id'});g.scan();assert.equal(g.requests.length,1);assert.equal(g.requests[0].text,first.text);await g.resolve(0,{text:'First result'});g.scan();const old=g.records()[0],node=old.node;a.connected=false;g.scan();assert.equal(node.isConnected,false);assert.equal(g.requests[1].text,second.text);assert.equal(g.records().length,1);
});
test('历史/己方/星标元数据与手动结果仍交给既有翻译策略',async()=>{
  const g=guest(),first=g.body('Public old first'),last=g.body('Public old last');g.add([first,last],{self:true,old:true});g.scan();const p=g.requests[0];assert.equal(p.direction,'self');assert.equal(p.isOld,true);assert.equal(p.star,false);assert.equal(p.retry,false);await g.resolve(0,{manual:'old',text:''});g.scan();assert.equal(g.records()[0].state,'manual');assert.equal(g.records()[0].manual,'old');assert.equal(g.shown.at(-1).element,last);g.scan();assert.equal(g.requests.length,1);
});
test('两个AI入口均按消息组合完整原文，不重复前半段或混入译文',async()=>{
  const g=guest(),first=g.body('Public context first'),last=g.body('Public context last');g.add([first,last]);first.contextRow={matches:()=>false,contains:node=>node===first};last.contextRow={matches:()=>false,contains:node=>node===last};g.scan();await g.resolve(0,{text:'Whole translated message'});g.scan();
  let value=JSON.parse(g.run("JSON.stringify(readContext(context.conversationKey))"));assert.equal(value.messages.length,1);assert.equal(value.messages[0].text,'Public context first\nPublic context last');
  g.run("const pair=[...messages][0];messageReplyRequest={replyId:'content-reply',anchor:pair[0],record:pair[1],id:pair[1].id,text:pair[1].text,key:context.conversationKey,generation,incomingGeneration,href:location.href,native,nativeText:readDraft(native),auxiliary:null,auxiliaryText:''};");
  value=JSON.parse(g.run("JSON.stringify(readContext(context.conversationKey,'content-reply'))"));assert.equal(value.messages.length,1);assert.equal(value.messages[0].text,'Public context first\nPublic context last');
  first.text='Changed context first';assert.equal(g.run('validMessageReply(messageReplyRequest)'),false);
});

for(const platform of ['whatsapp','whatsapp-pure'])test(platform+' AI两个入口不读取header/footer或其他无消息行可选文字，真实未知来源仍受保护',async()=>{
  const g=guest(platform),anchor=g.body('Public original message');g.add([anchor]);g.scan();await g.resolve(0,{text:'Public translation excluded from AI'});g.scan();
  g.run("const pair=[...messages][0];messageReplyRequest={replyId:'message-boundary-reply',anchor:pair[0],record:pair[1],id:pair[1].id,text:pair[1].text,key:context.conversationKey,generation,incomingGeneration,href:location.href,native,nativeText:readDraft(native),auxiliary:null,auxiliaryText:''};");
  const read=replyId=>{g.context.testReplyId=replyId;return JSON.parse(g.run('JSON.stringify(readContext(context.conversationKey,testReplyId))'));};
  assert.equal(read('message-boundary-reply').messages.length,1,'页头尚未加载时正常读取');
  const labels=['header contact name','footer selectable draft','unrelated selectable UI'].map(label=>{
    const node=g.body('Public '+label);node.cloneNode=()=>{throw Error('Non-message '+label+' must never be read');};return node;
  });
  const query=g.context.document.querySelectorAll,selector=g.run('adapter.context');
  g.context.document.querySelectorAll=value=>value===selector?[...query(value),...labels]:query(value);
  assert.ok(labels.every(node=>node.isConnected&&node.getClientRects().length&&!node.closest('[data-id], .message-in, .message-out')));
  g.native.value='Public reply already filled by the previous generation';
  g.run('messageReplyRequest.nativeText=readDraft(native);');
  for(const replyId of ['', 'message-boundary-reply'])assert.deepEqual(read(replyId).messages,[{sender:'other',text:'Public original message'}],'新页头/其他UI就绪及已有生成草稿不改变原文上下文');
  const unknown=g.body('Unknown message must not upload'),row=g.add([unknown]);unknown.cloneNode=()=>{throw Error('Unknown message body must not be read');};g.context.unknownMessageId=row.id;
  g.run('whatsappMessageDirections.delete(unknownMessageId);');
  assert.throws(()=>read('message-boundary-reply'),/上下文存在未确认来源的消息/);
  assert.deepEqual(read('').messages,[{sender:'other',text:'Public original message'}],'工具栏沿用跳过未知来源的既有契约，不能读入其正文');
});

for(const platform of ['whatsapp','whatsapp-pure'])test(platform+' AI上下文排除其他会话原生/收藏行，只承认该行自身的PN/LID别名',async()=>{
  for(const source of ['native','starred','incomplete-alias','matching-alias']){
    const g=guest(platform),anchor=g.body('Current conversation original'),extra=g.body('Other original');g.add([anchor]);g.add([extra]);g.scan();
    await g.resolve(0,{text:'Translated anchor must not upload'});await g.resolve(1,{text:'Translated extra must not upload'});g.scan();
    g.run("const pair=[...messages][0];messageReplyRequest={replyId:'source-reply',anchor:pair[0],record:pair[1],id:pair[1].id,text:pair[1].text,key:context.conversationKey,generation,incomingGeneration,href:location.href,native,nativeText:readDraft(native),auxiliary:null,auxiliaryText:''};");
    g.context.sourceKind=source;
    g.run("const id=fixtureRows[1].id,foreign={remoteId:'15550002@c.us',nativeMessageId:'public-native-extra',fromMe:false,aliases:sourceKind==='matching-alias'?['15550002@c.us','90001@lid']:['15550002@c.us']};if(sourceKind==='starred'){whatsappMessageDirections.delete(id);whatsappStarredDirections.set(id,foreign);}else whatsappMessageDirections.set(id,foreign);");
    if(source!=='matching-alias')extra.cloneNode=()=>{throw Error('Another conversation body must not be read');};
    for(const replyId of ['', 'source-reply']){
      g.context.testReplyId=replyId;const value=JSON.parse(g.run('JSON.stringify(readContext(context.conversationKey,testReplyId))'));
      assert.deepEqual(value.messages.map(row=>row.text),source==='matching-alias'?['Current conversation original','Other original']:['Current conversation original']);
    }
  }
});
test('源节点移入同ID另一物理行或对象变化，迟到结果与旧手译均失效',async()=>{
  const g=guest(),first=g.body('Public first'),last=g.body('Public last'),a=g.add([first,last],{id:'same-id'}),b=g.add([],{id:'same-id'});g.scan();const old=g.records()[0];a.parts=[];b.parts=[first,last];first.row=last.row=b;g.context.anchor=last;g.context.old=old;assert.equal(g.run('currentIncomingMessage(anchor,old)'),false);await g.resolve(0,{text:'Do not display moved source'});assert.equal(g.shown.some(x=>x.result==='Do not display moved source'),false);
});
test('同物理行前段出现原生/legacy方向冲突，末段仍可靠时不展示迟到整体结果',async()=>{
  const g=guest(),first=g.body('Public first'),last=g.body('Public last');g.add([first,last]);g.scan();const record=g.records()[0];first.legacy={classList:{contains:name=>name==='message-out'}};g.context.anchor=last;g.context.record=record;assert.equal(g.run('currentIncomingMessage(anchor,record)'),false);await g.resolve(0,{text:'Do not show conflicted body'});assert.equal(g.shown.some(x=>x.result==='Do not show conflicted body'),false);
});
test('锚定AI组合正文逐段验证来源，不能只用末段方向放行未知前段',()=>{
  const g=guest(),first=g.body('Public first'),last=g.body('Public last');g.add([first,last]);first.legacy={classList:{contains:name=>name==='message-out'}};g.context.anchor=last;assert.throws(()=>g.run('readReplyContext({anchor,text:"Public original"},fixtureRows[0].parts,context.conversationKey)'),/未确认来源/);assert.equal(g.requests.length,0);
});
for(const platform of ['whatsapp','whatsapp-pure'])test(platform+' 初始前段来源冲突整条不读正文/不排队，恢复后完整正文只请求一次',async()=>{
  const g=guest(platform),first=g.body('Public first'),last=g.body('Public last');g.add([first,last]);first.legacy={classList:{contains:name=>name==='message-out'}};
  const originals=[first.cloneNode,last.cloneNode];let reads=0;first.cloneNode=function(){reads++;return originals[0].call(this);};last.cloneNode=function(){reads++;return originals[1].call(this);};
  g.scan();assert.equal(g.requests.length,0);assert.equal(g.records().length,0);assert.equal(reads,0);first.legacy=null;g.scan();assert.equal(g.requests.length,1);assert.equal(g.requests[0].text,'Public first\nPublic last');await g.resolve(0,{text:'Restored complete result'});g.scan();assert.equal(g.requests.length,1);assert.equal(g.records()[0].result,'Restored complete result');
});
test('普通AI排除来源冲突整行且不读其正文，不阻断其他可靠行；恢复后包含完整正文',()=>{
  const g=guest(),first=g.body('Public first'),last=g.body('Public last');g.add([first,last]);g.add([g.body('Public reliable neighbour')]);first.legacy={classList:{contains:name=>name==='message-out'}};let reads=0;for(const part of [first,last]){const original=part.cloneNode;part.cloneNode=function(){reads++;return original.call(this);};}
  let value=JSON.parse(g.run('JSON.stringify(readContext(context.conversationKey))'));assert.equal(value.messages.length,1);assert.equal(value.messages[0].text,'Public reliable neighbour');assert.equal(reads,0);assert.equal(g.requests.length,0);first.legacy=null;value=JSON.parse(g.run('JSON.stringify(readContext(context.conversationKey))'));assert.equal(value.messages.length,2);assert.equal(value.messages[0].text,'Public first\nPublic last');assert.equal(value.messages[1].text,'Public reliable neighbour');
});
test('300候选发现边界不能截断同一物理消息，展示/回包/两种AI读取相同完整305段',async()=>{
  const g=guest(),parts=Array.from({length:305},(_,i)=>g.body('p'+i)),text=parts.map(part=>part.text).join('\n');g.add(parts);g.scan();assert.equal(g.requests.length,1);assert.equal(g.requests[0].text,text);await g.resolve(0,{text:'Whole 305-part translation'});g.scan();assert.equal(g.records()[0].state,'done');assert.equal(g.shown.at(-1).result,'Whole 305-part translation');
  const plain=JSON.parse(g.run('JSON.stringify(readContext(context.conversationKey))'));assert.equal(plain.messages.length,1);assert.equal(plain.messages[0].text,text);
  g.run("const pair=[...messages][0];messageReplyRequest={replyId:'boundary-reply',anchor:pair[0],record:pair[1],id:pair[1].id,text:pair[1].text,key:context.conversationKey,generation,incomingGeneration,href:location.href,native,nativeText:readDraft(native),auxiliary:null,auxiliaryText:''};");
  const anchored=JSON.parse(g.run("JSON.stringify(readContext(context.conversationKey,'boundary-reply'))"));assert.equal(anchored.messages.length,1);assert.equal(anchored.messages[0].text,text);g.scan();assert.equal(g.requests.length,1);
});

for(const platform of ['telegram-k','telegram-z'])test(platform+' 空基线首条今日消息翻译独立于历史开关，DOM不捏造native提醒',async()=>{
  for(const age of ['later','same-second','yesterday','unknown']){
    const g=guest(platform);g.run('telegramIncomingFrontier=null;captureBaseline();');
    const baseline=g.run('telegramBaselineSecond'),row=g.add([g.body('Public first '+age)],{id:'501'});
    row.timestamp=age==='unknown'?null:age==='yesterday'?Math.floor(new Date().setHours(0,0,0,0)/1000)-1:baseline+(age==='later'?1:0);g.sync();g.scan();
    assert.equal(g.requests.length,['later','same-second'].includes(age)?1:0,age);
    assert.equal(g.sent.filter(value=>value.channel==='free:chat:new-message').length,0,age+' DOM must not duplicate native arrival notifications');
    if(g.requests.length){await g.resolve(0,{text:'Public translated first'});assert.equal(g.shown.length,0,'settlement queues the render scan');g.scan();assert.equal(g.shown.at(-1).result,'Public translated first');}
    else if(age==='yesterday'){await settle();g.scan();assert.equal(g.records()[0].state,'manual');assert.equal(g.records()[0].manual,'old');}
    else assert.equal(g.records()[0].historyUnknown,true);
    assert.equal(row.parts[0].text,'Public first '+age,'original native text is preserved');
  }
});
test('同一结算批只用本轮fresh native快照，事件外消息校验仍fresh',async()=>{
  const g=guest();g.add([g.body('Public batch first')]);g.add([g.body('Public batch second')]);g.scan();assert.equal(g.requests.length,2);
  await g.resolve(0,{text:'Public batch A'});await g.resolve(1,{text:'Public batch B'});assert.equal(g.shown.length,0);
  g.run('unitNativeReads=0;detectContext=()=>{unitNativeReads++;return context;};refreshContext=()=>detectContext();');g.scan();
  assert.equal(g.run('unitNativeReads'),1);assert.deepEqual(g.shown.map(value=>value.result),['Public batch A','Public batch B']);
  g.context.anchor=g.rows[0].parts[0];g.context.record=g.records()[0];assert.equal(g.run('currentIncomingMessage(anchor,record)'),true);assert.equal(g.run('unitNativeReads'),2);
});

for(const platform of ['telegram-k','telegram-z'])test(platform+' 300独立行完整与单行dirty扫描不做两两contains',()=>{
  const g=guest(platform);let contains=0;
  for(let index=0;index<300;index++){const part=g.body('Public scan '+index),original=part.contains;part.contains=function(node){if(node?.row)contains++;return original.call(this,node);};g.add([part]);}
  g.scan();assert.equal(g.records().length,300);assert.equal(contains,0,'independent rows need ancestor membership checks, not 300 × 299 contains calls');
  contains=0;g.run('fullMessageScan=false;dirtyMessageScopes.add(fixtureRows[150]);scan(true);');
  assert.ok(contains<=600,'one dirty scope may compare each row, but must not restart 300 × 299 candidate comparisons');assert.equal(g.records().length,300);
});

test('候选祖先筛选与原contains保持等价，保序且不跨越shadow边界',()=>{
  const g=guest('telegram-z'),root={parentElement:null},a={parentElement:root},b={parentElement:a},c={parentElement:b},sibling={parentElement:root},shadowChild={parentElement:null},removedRoot={parentElement:null,isConnected:false},removedChild={parentElement:removedRoot,isConnected:false};
  const contains=(outer,node)=>{for(let current=node;current;current=current.parentElement)if(current===outer)return true;return false;};
  const cases=[[a,b,c,sibling],[c,b,sibling,a],[b,c,sibling],[root,a,b,c,sibling],[a,a,b,shadowChild],[removedChild,removedRoot,sibling],[]];
  for(const elements of cases){g.context.publicCandidates=elements;const expected=elements.filter(element=>!elements.some(other=>other!==element&&contains(other,element)));assert.deepEqual([...g.run('outermostMessageElements(publicCandidates)')],expected);}
});

for(const platform of ['whatsapp','whatsapp-pure'])test(platform+' 已结算dirty行在同一scan只读取一次完整正文',async()=>{
  const g=guest(platform),parts=[g.body('Public counted first'),g.body('Public counted second')];for(const part of parts)g.add([part]);g.scan();
  await g.resolve(0,{text:'Public counted result A'});await g.resolve(1,{text:'Public counted result B'});
  let copies=0,rowQueries=0;for(const part of parts){const clone=part.cloneNode;part.cloneNode=function(){copies++;return clone.call(this);};const query=part.row.querySelectorAll;part.row.querySelectorAll=function(selector){if(selector.includes('selectable-text'))rowQueries++;return query.call(this,selector);};}
  g.scan();assert.equal(copies,2,'the two fresh row bodies must not be cloned again while applying their results');assert.equal(rowQueries,2);assert.deepEqual(g.shown.map(value=>value.result),['Public counted result A','Public counted result B']);
});

for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])for(const changed of ['body','image'])test(platform+' clean结算行仍实时核对'+changed+'，不使用早先扫描值',async()=>{
  const g=guest(platform),part=g.body('Public clean settlement');g.add([part]);g.context.publicImagePart=part;
  g.run("messageImageSignature=element=>element===publicImagePart?(element.publicImageSignature||''):'';");part.publicImageSignature='public-image-before';g.scan();await g.resolve(0,{text:'STALE CLEAN RESULT'});
  if(changed==='body')part.text='Public body changed without a mutation callback';else part.publicImageSignature='public-image-after';
  g.run('fullMessageScan=false;dirtyMessageScopes.clear();scan(true);');assert.equal(g.shown.some(value=>value.result==='STALE CLEAN RESULT'),false);assert.equal(g.requests.length,1);
});

for(const platform of ['whatsapp','whatsapp-pure'])for(const changed of ['body','source','image'])test(platform+' dirty结算不把'+changed+'改变后的旧结果落地',async()=>{
  const g=nativeFailureGuest(platform),{body,row}=g.addNative('Public guarded settlement');g.context.publicImagePart=body;
  g.run("messageImageSignature=element=>element===publicImagePart?(element.publicImageSignature||''):'';");body.publicImageSignature='public-image-before';g.scan();await g.resolve(0,{text:'STALE DIRTY RESULT'});
  if(changed==='body')body.text='Public changed body';else if(changed==='source'){row.nativePeer='90002@lid';g.metadata();}else body.publicImageSignature='public-image-after';
  g.scan();assert.equal(g.shown.some(value=>value.result==='STALE DIRTY RESULT'),false);assert.ok(g.records().every(record=>record.result!=='STALE DIRTY RESULT'));
});

test('事件外结果校验不接受旧context参数绕过当前会话读取',async()=>{
  const g=guest('telegram-z'),part=g.body('Public old conversation');g.add([part]);g.scan();await g.resolve(0,{text:'STALE CONTEXT RESULT'});
  g.context.anchor=part;g.context.record=g.records()[0];g.run("oldSnapshot=context;nativeContextReads=0;detectContext=()=>{nativeContextReads++;return {...context,conversationKey:'telegram-z:other-peer'};};applyIncomingResult(anchor,record,oldSnapshot);");
  assert.equal(g.run('nativeContextReads'),1);assert.equal(g.shown.some(value=>value.result==='STALE CONTEXT RESULT'),false);assert.equal(g.records()[0].state,'settled');
});

function nativeFailureGuest(platform='whatsapp'){
  const g=guest(platform);
  const metadata=()=>{
    g.sync();g.context.failureNativeRows=g.rows.map(row=>({rowId:row.id,id:row.nativeId||row.id,peer:row.nativePeer||'90001@lid',timestamp:row.timestamp,self:row.self}));
    g.run("whatsappMessageDirections=new Map(failureNativeRows.map(value=>[value.rowId,{nativeMessageId:value.id,nativeMessageKey:String(value.self)+'_'+value.peer+'_'+value.id,nativeRemoteId:value.peer,nativeType:'chat',remoteId:value.peer,type:value.peer.endsWith('@g.us')?'group':'private',timestamp:value.timestamp,star:false,fromMe:value.self}]));");
  };
  const lose=()=>g.run('whatsappMessageDirections.clear()');
  const add=(text='Public failed native message',id='public-native-failure')=>{const body=g.body(text),row=g.add([body],{id});metadata();return{body,row};};
  const fail=async()=>{g.scan();assert.equal(g.requests.length,1);assert.equal(g.requests[0].sourceKind,'native-message');await g.reject(0);g.scan();assert.equal(g.records()[0].state,'failed');return g.records()[0];};
  return{...g,metadata,lose,addNative:add,fail};
}

for(const platform of ['whatsapp','whatsapp-pure'])for(const phase of ['queued','loading','settled','failed'])test(platform+' 空dirty增量扫描遇到原生来源暂失仍保留'+phase+'操作，恢复不自动重试',async()=>{
  const g=nativeFailureGuest(platform);g.addNative();
  if(phase==='queued')g.run('activeTranslations=2');
  g.scan();
  if(phase==='settled')await g.resolve(0,{text:'Public held incremental result'});
  if(phase==='failed'){await g.reject(0);g.scan();}
  const original=g.records()[0],before=g.requests.length;
  assert.equal(original.state,phase);assert.equal(original.sourceKind,'native-message');
  g.lose();
  for(let cycle=0;cycle<2;cycle++){
    g.run('fullMessageScan=false;dirtyMessageScopes.clear();scan(true)');
    assert.equal(g.requests.length,before,'Missing metadata cannot recreate or automatically retry a native message');
    assert.equal(g.records()[0],original);assert.equal(original.disposed,undefined);assert.equal(original.state,phase);assert.equal(original.node?.isConnected===true,false);
  }
  g.metadata();if(phase==='queued')g.run('activeTranslations=0');
  g.run('fullMessageScan=false;dirtyMessageScopes.clear();scan(true)');
  assert.equal(g.records()[0],original);assert.equal(g.requests.length,phase==='queued'?1:before);
  if(phase==='failed'){assert.equal(original.state,'failed');assert.equal(original.node.isConnected,true);}
  else if(phase==='settled'){assert.equal(original.state,'done');assert.equal(g.shown.at(-1).result,'Public held incremental result');}
  else{
    assert.equal(original.state,'loading');await g.resolve(0,{text:'Public resumed incremental result'});
    g.run('fullMessageScan=false;dirtyMessageScopes.clear();scan(true)');
    assert.equal(original.state,'done');assert.equal(g.shown.at(-1).result,'Public resumed incremental result');assert.equal(g.requests.length,1);
  }
});

test('容量条目进入重试失败状态后不再显示过期容量说明',()=>{
  const g=guest(),createNode=tag=>({tag,children:[],style:{},attributes:{},classList:{add(){}},append(...children){this.children.push(...children);},setAttribute(name,value){this.attributes[name]=value;},addEventListener(){}});
  g.context.document.createElement=createNode;
  g.run(source.slice(source.indexOf('function showTranslation('),source.indexOf('\nfunction applyIncomingResult(')));
  g.run('styleTranslation=()=>{};');
  const text=node=>[node.textContent||'',...node.children.map(text)].join(' ');
  for(const state of ['manual','failed']){
    let rendered;g.context.capacityElement={insertAdjacentElement(_position,node){rendered=node;}};
    g.context.capacityRecord={state,manual:'capacity'};g.run('showTranslation(capacityElement,capacityRecord)');
    if(state==='manual')assert.match(text(rendered),/已达300条/);
    else{assert.doesNotMatch(text(rendered),/已达300条/);assert.match(text(rendered),/翻译失败，点击重试/);}
  }
});

for(const platform of ['whatsapp','whatsapp-pure']){
  test(platform+' 自动失败跨5轮原生来源缺失完整扫描仍保持失败，恢复不重复调用',async()=>{
    const g=nativeFailureGuest(platform),{body}=g.addNative();const failed=await g.fail(),id=failed.id;
    for(let cycle=0;cycle<5;cycle++){
      g.lose();g.scan();assert.equal(g.requests.length,1,'unknown native metadata cannot restart a failed request');assert.equal(g.records().filter(record=>record.node?.isConnected).length,0,'unknown source must not display the retained failure');
      g.metadata();g.scan();assert.equal(g.requests.length,1,'restoring the same native failure must require an explicit retry');assert.equal(g.records().length,1);assert.equal(g.records()[0].id,id);assert.equal(g.records()[0].state,'failed');assert.equal(g.shown.at(-1).state,'failed');assert.equal(g.shown.at(-1).element,body);assert.equal(g.run('activeTranslations'),0);
    }
    assert.equal(body.text,'Public failed native message');for(let i=0;i<5;i++)g.scan();assert.equal(g.requests.length,1);
  });
  for(const remount of ['same-node','new-node'])test(platform+' 自动失败物理节点拆挂 '+remount+' 同nativeID恢复失败而不自动重发',async()=>{
    const g=nativeFailureGuest(platform),first=g.addNative();await g.fail();const timestamp=first.row.timestamp;first.row.connected=false;g.scan();
    let restored=first.body;
    if(remount==='same-node')first.row.connected=true;
    else{const next=g.addNative(first.body.text,first.row.id);next.row.timestamp=timestamp;restored=next.body;}
    g.metadata();g.scan();assert.equal(g.requests.length,1,'physical remount does not authorize another translation');assert.equal(g.records().length,1);assert.equal(g.records()[0].state,'failed');assert.equal(g.shown.at(-1).element,restored);assert.equal(g.shown.at(-1).state,'failed');
  });
  for(const change of ['body','time','source','direction'])test(platform+' 自动失败恢复时 '+change+' 已变化不能误用旧失败状态',async()=>{
    const g=nativeFailureGuest(platform),{body,row}=g.addNative();await g.fail();g.lose();g.scan();
    if(change==='body')body.text='Public changed native message';
    if(change==='time')row.timestamp++;
    if(change==='source')row.nativePeer='90002@lid';
    if(change==='direction')row.self=true;
    g.metadata();g.scan();assert.equal(g.requests.length,2,'a different message identity/policy starts its own operation');assert.equal(g.records().length,1);assert.equal(g.records()[0].state,'loading');assert.equal(g.requests[1].text,body.text);assert.equal(g.requests[1].timestamp,row.timestamp);assert.equal(g.requests[1].sourceConversationId,row.nativePeer||'90001@lid');assert.equal(g.requests[1].direction,row.self?'self':'incoming');
    await g.resolve(1,{text:'Public new-identity result'});g.scan();assert.equal(g.records()[0].state,'done');assert.equal(g.shown.at(-1).result,'Public new-identity result');
  });
  test(platform+' 切新peer并复用同DOM ID不能把旧peer失败状态恢复到新消息',async()=>{
    const g=nativeFailureGuest(platform),first=g.addNative();await g.fail();first.row.connected=false;g.scan();
    const next=g.addNative(first.body.text,first.row.id);next.row.timestamp=first.row.timestamp;next.row.nativePeer='90002@lid';g.metadata();
    g.context.failureNextContext={conversationId:'90002@lid',conversationKey:platform+':90002@lid',conversationType:'private',reason:''};g.run('detectContext=()=>failureNextContext;refreshContext=unitRefreshContext;config.conversationKey=failureNextContext.conversationKey;');
    g.scan();assert.equal(g.requests.length,2);assert.equal(g.requests[1].sourceConversationId,'90002@lid');const current=g.records().filter(record=>record.sourceConversationId==='90002@lid');assert.equal(current.length,1);assert.equal(current[0].state,'loading');assert.equal(g.records().some(record=>record.sourceConversationId==='90001@lid'&&record.node?.isConnected),false,'an old peer failure cannot be shown in the new peer');
  });
  for(const completion of ['success','failure'])test(platform+' 保留的自动失败仍允许显式手动重试并正确处理 '+completion,async()=>{
    const g=nativeFailureGuest(platform);g.addNative();await g.fail();g.lose();g.scan();g.metadata();g.scan();assert.equal(g.requests.length,1);
    g.run("for(const record of messages.values()){record.retry=true;record.actionSwitchType='google';record.state='queued';}pump();");assert.equal(g.requests.length,2);assert.equal(g.requests[1].retry,true);assert.equal(g.requests[1].actionSwitchType,'google');
    if(completion==='success'){await g.resolve(1,{text:'Public explicit retry result',provider:'google'});g.scan();assert.equal(g.records()[0].state,'done');assert.equal(g.shown.at(-1).result,'Public explicit retry result');}
    else{await g.reject(1);g.scan();assert.equal(g.records()[0].state,'failed');g.lose();g.scan();g.metadata();g.scan();assert.equal(g.requests.length,2);assert.equal(g.records()[0].state,'failed');g.run("for(const record of messages.values())record.state='queued';pump();");assert.equal(g.requests.length,3);assert.equal(g.requests[2].retry,true);await g.resolve(2,{text:'Public second explicit retry result'});g.scan();assert.equal(g.records()[0].state,'done');}
  });
  test(platform+' 翻译代次清空使旧自动失败不能恢复到新翻译策略',async()=>{
    const g=nativeFailureGuest(platform);g.addNative();await g.fail();g.lose();g.scan();g.run("incomingGeneration++;clearMessages();config.translation.to='es';");g.metadata();g.scan();assert.equal(g.requests.length,2);assert.equal(g.records()[0].state,'loading');await g.resolve(1,{text:'Public current-policy result'});g.scan();assert.equal(g.shown.at(-1).result,'Public current-policy result');
  });
  for(const completion of ['resolve','reject'])for(const remount of ['same-node','new-node'])test(platform+' 原生loading先卸载扫描再'+completion+'，'+remount+' 同ID只恢复原操作',async()=>{
    const g=nativeFailureGuest(platform),first=g.addNative();g.scan();assert.equal(g.requests.length,1);first.row.connected=false;g.scan();assert.equal(g.requests.length,1);
    if(completion==='resolve')await g.resolve(0,{text:'Public held automatic result'});else await g.reject(0);
    let restored=first.body;
    if(remount==='same-node')first.row.connected=true;
    else{const next=g.addNative(first.body.text,first.row.id);next.row.timestamp=first.row.timestamp;restored=next.body;}
    g.metadata();g.scan();assert.equal(g.requests.length,1,'the pre-unmount promise remains the one operation');assert.equal(g.records().length,1);assert.equal(g.records()[0].state,completion==='resolve'?'done':'failed');assert.equal(g.shown.at(-1).element,restored);if(completion==='resolve')assert.equal(g.shown.at(-1).result,'Public held automatic result');else assert.equal(g.shown.at(-1).state,'failed');
  });
  for(const phase of ['loading','settled','failed'])test(platform+' 同物理消息完整正文不变，仅换末尾leaf锚点时保留 '+phase+' 原操作',async()=>{
    const g=nativeFailureGuest(platform),first=g.addNative();g.scan();
    if(phase==='settled')await g.resolve(0,{text:'Public moved-anchor result'});
    if(phase==='failed'){await g.reject(0);g.scan();}
    first.body.text='';const replacement=g.body('Public failed native message');replacement.row=first.row;first.row.parts.push(replacement);g.metadata();g.scan();assert.equal(first.body.isConnected,true,'the empty former leaf stays mounted in the same physical row');assert.equal(g.requests.length,1,'a display anchor change is not a different message');
    if(phase==='loading'){await g.resolve(0,{text:'Public moved-anchor result'});g.scan();}
    assert.equal(g.records().length,1);assert.equal(g.records()[0].state,phase==='failed'?'failed':'done');assert.equal(g.shown.at(-1).element,replacement);if(phase!=='failed')assert.equal(g.shown.at(-1).result,'Public moved-anchor result');
  });
  test(platform+' 自动失败恢复必须核对既有图片签名边界，签名变化不能恢复旧失败',async()=>{
    // WA has no added media-identity reader in this change. Exercise the existing
    // imageSignature boundary directly, without claiming a new WA media adapter.
    const g=nativeFailureGuest(platform),{body}=g.addNative();g.context.failureImageElement=body;g.run("messageImageSignature=element=>element===failureImageElement?(element.publicImageSignature||''):'';");body.publicImageSignature='public-image-before';await g.fail();g.lose();g.scan();body.publicImageSignature='public-image-after';g.metadata();g.scan();assert.equal(g.requests.length,2);assert.equal(g.records().length,1);assert.equal(g.records()[0].state,'loading');assert.equal(g.records()[0].imageSignature,'public-image-after');await g.resolve(1,{text:'Public changed-image result'});g.scan();assert.equal(g.shown.at(-1).result,'Public changed-image result');
  });
  test(platform+' 自动失败和显式retry共享300原操作预算，到限不淘汰，原失败成功后同scan释放给新消息',async()=>{
    const g=nativeFailureGuest(platform),originals=[];
    for(let i=0;i<300;i++){
      const item=g.addNative('Public capacity operation '+i,'public-capacity-'+i);originals.push(item);g.scan();assert.equal(g.requests.length,i+1);await g.reject(i);g.scan();item.row.connected=false;g.scan();
    }
    const originalIds=new Set(g.records().map(record=>record.id));assert.equal(originalIds.size,300);assert.equal(g.records().filter(record=>record.state==='failed').length,300);
    const blocked=g.addNative('Public capacity manual candidate','public-capacity-301');g.scan();assert.equal(g.requests.length,300,'the 301st candidate does not call a service');const capacity=g.records().find(record=>record.text===blocked.body.text);assert.equal(capacity.state,'manual');assert.equal(capacity.manual,'capacity');assert.equal(capacity.node.isConnected,true);assert.equal(g.records().filter(record=>originalIds.has(record.id)&&record.state==='failed').length,300,'capacity cannot evict failed original operations');g.context.failureCapacityRecord=capacity;assert.equal(g.run('incomingRetryCapacity(failureCapacityRecord)'),false);const capacityReason=g.run('runtimeReason');assert.match(capacityReason,/300/);
    originals[0].row.connected=true;g.metadata();g.scan();const retry=g.records().find(record=>record.text===originals[0].body.text);g.context.failureRetryRecord=retry;assert.equal(g.run('incomingRetryCapacity(failureRetryRecord)'),true,'an already held failure reuses its operation slot');g.run("failureRetryRecord.retry=true;failureRetryRecord.state='queued';pump();");assert.equal(g.requests.length,301);assert.equal(g.requests[300].retry,true);assert.equal(g.requests[300].text,originals[0].body.text);g.scan();assert.equal(g.requests.length,301,'capacity candidate stays manual while the original retry is running');assert.equal(g.records().find(record=>record.text===blocked.body.text).manual,'capacity');
    await g.resolve(300,{text:'Public retry released its original slot'});const incoming=g.addNative('Public newly arrived capacity release','public-capacity-302');g.scan();assert.equal(g.requests.length,302,'settled success releases capacity before a later candidate in this same scan');assert.equal(g.requests[301].text,incoming.body.text);assert.equal(g.requests[301].retry,false);assert.equal(g.records().find(record=>record.text===originals[0].body.text).state,'done');assert.equal(g.records().find(record=>record.text===blocked.body.text).manual,'capacity');assert.equal(g.records().filter(record=>originalIds.has(record.id)).length,300);
    g.run("runtimeReason='Public unrelated guest notice'");await g.resolve(301,{text:'Public final capacity result'});g.scan();assert.equal(g.run('runtimeReason'),'Public unrelated guest notice','freeing capacity cannot clear another feature error/status');g.context.failureOwnedCapacityReason=capacityReason;g.run('runtimeReason=failureOwnedCapacityReason');g.scan();assert.equal(g.run('runtimeReason'),'','an owned capacity notice clears when slots are available');assert.equal(g.requests.length,302);
  });
}

for(const platform of ['telegram-k','telegram-z']){
  for(const state of ['failed','loading'])for(const freshRow of [false,true])test(platform+' 自动'+state+'拆挂保留同一操作，不因'+(freshRow?'新':'原')+'物理行重复请求',async()=>{
    const g=guest(platform),text='Public automatic Telegram operation',row=g.add([g.body(text)]);g.scan();
    if(state==='failed')await g.reject(0);
    row.connected=false;g.scan();g.scan();
    const restored=freshRow?g.add([g.body(text)],{id:row.id}):row;restored.connected=true;restored.timestamp=row.timestamp;g.sync();g.scan();
    assert.equal(g.requests.length,1,'a virtual list remount cannot authorize a second automatic service request');
    assert.equal(g.records().length,1);assert.equal(g.records()[0].state,state);
    if(state==='loading'){await g.resolve(0,{text:'Public retained Telegram result'});g.scan();assert.equal(g.records()[0].state,'done');assert.equal(g.shown.at(-1).result,'Public retained Telegram result');}
    else{g.run("for(const record of messages.values()){record.retry=true;record.state='queued';}pump();");assert.equal(g.requests.length,2);assert.equal(g.requests[1].retry,true);}
  });
  test(platform+' 本人消息依原生metadata识别并展示翻译，不受is-out样式排除',async()=>{
    const g=guest(platform),part=g.body('Public own Telegram message'),closest=part.closest;part.closest=function(selector){if(selector==='.is-out, .own, .message-out')return this.row;return closest.call(this,selector);};
    g.add([part],{self:true});g.scan();assert.equal(g.requests.length,1);assert.equal(g.requests[0].direction,'self');
    await g.resolve(0,{text:'Public translated own Telegram message'});g.scan();assert.equal(g.shown.at(-1).result,'Public translated own Telegram message');
  });
  for(const state of ['failed','loading'])test(platform+' 原生消息metadata暂缺后恢复，不把'+state+'旧操作变成自动重试',async()=>{
    const g=guest(platform),row=g.add([g.body('Public metadata recovery')]);g.scan();if(state==='failed')await g.reject(0);
    row.connected=false;g.scan();const restored=g.add([g.body('Public metadata recovery')],{id:row.id});restored.timestamp=row.timestamp;
    g.run('telegramMessageMetadata.clear();');g.scan();g.sync();g.scan();assert.equal(g.requests.length,1);assert.equal(g.records().length,1);assert.equal(g.records()[0].state,state);
  });
  test(platform+' 失败保留达到300上限时不因扫描窗口而驱逐旧操作自动重试',()=>{
    const g=guest(platform);for(let index=0;index<300;index++)g.add([g.body('Public held Telegram '+index)]);
    g.run("for(const row of fixtureRows)for(const element of row.parts)messages.set(element,{id:messageId(element),text:messageText(element),...messagePolicy(element,false),state:'failed',generation:incomingGeneration});");
    g.add([g.body('Public capacity candidate')]);g.scan();assert.equal(g.requests.length,0);assert.equal(g.records().filter(record=>record.state==='failed').length,300);assert.equal(g.records().at(-1).manual,'capacity');
  });
}
