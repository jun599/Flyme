'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.resolve(__dirname,'../src/chat-preload.cjs'),'utf8');
const settle=()=>new Promise(setImmediate);

function guest(platform){
  const elements=[],requests=[],pending=[],handlers=new Map(),shown=[],cancelled=[];
  const context=vm.createContext({
    document:{readyState:'loading',addEventListener(){},querySelectorAll:()=>[]},window:{addEventListener(){}},
    location:{href:'https://public.invalid/',origin:'https://public.invalid'},crypto:require('node:crypto'),
    Node:{DOCUMENT_POSITION_FOLLOWING:4},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},console,
    fixtureElements:elements,fixtureShow:(element,record)=>{shown.push({id:element.id,state:record.state,result:record.result});},
    require(name){assert.equal(name,'electron');return{contextBridge:{},ipcRenderer:{on:(channel,handler)=>handlers.set(channel,handler),send(channel,payload){if(channel==='free:chat:cancel-ephemeral')cancelled.push(payload);},invoke:(channel,payload)=>{assert.equal(channel,'free:chat:translate');requests.push(payload);return new Promise((resolve,reject)=>pending.push({resolve,reject}));}}};}
  });
  const run=code=>vm.runInContext(code,context);run(source);run('fixtureRefreshContext=refreshContext');
  context.fixturePlatform=platform;
  run(`adapterName=fixturePlatform;adapter=adapters[adapterName];
    context={conversationId:'90001@lid',conversationKey:adapterName+':90001@lid',conversationType:'private'};lastConversation=context.conversationKey;
    config={platform:adapterName,translation:{incoming:true,outgoing:true,group:false,to:'zh',outgoingTo:'en'},settings:{historyTranslation:true,readOnlyInspection:false},serviceReady:true,configRevision:1,conversationKey:context.conversationKey};
    baselineNeeded=false;telegramBaselineSecond=Math.floor(Date.now()/1000)-1;telegramIncomingFrontier=99;
    whatsappSnapshot={state:'matched'};whatsappIncomingBaseline={eligible:new Set()};
    publishWhatsAppUnread=()=>{};publishTelegramUnread=()=>{};refreshContext=()=>context;detectContext=()=>context;
    renderDoubleInput=()=>{};checkPending=()=>{};status=()=>{};refreshTelegramMessages=()=>{};synchronizeWhatsAppBaseline=()=>{whatsappIncomingBaseline??={eligible:new Set()};baselineNeeded=false;};whatsappIncomingPauseReason=()=>'';
    renderedMessages=()=>fixtureElements.filter(element=>element.isConnected);
    whatsappMessageContent=element=>({element,row:element,text:element.text});
    whatsappMessageContents=elements=>elements.map(element=>({element,row:element,text:element.text}));
    messageId=element=>element.id;
    messagePolicy=element=>({self:false,timestamp:element.timestamp,star:false,isOld:false,historyUnknown:false,...(adapterName.startsWith('whatsapp')?{sourceKind:'native-message',sourceConversationId:context.conversationId,sourceConversationKey:context.conversationKey,sourceConversationType:'private'}:{})});
    showTranslation=fixtureShow;advanceTelegramFrontier=()=>{telegramIncomingFrontier=Math.max(telegramIncomingFrontier,...fixtureElements.map(element=>Number(element.id)));};`);
  function add(text,{arrival=false,id=String(100+elements.length),timestamp=Math.floor(Date.now()/1000)}={}){
    const element={id,text,timestamp,isConnected:true,contains:()=>false,
      closest:selector=>selector.includes('[hidden]')?null:element,getClientRects:()=>[{}],getAttribute:name=>['data-id','data-mid','data-message-id'].includes(name)?element.id:null,
      cloneNode(){return{textContent:this.text,querySelectorAll:()=>[]};}};
    elements.push(element);context.fixtureElement=element;
    run('whatsappMessageDirections.set(fixtureElement.id,{nativeMessageId:fixtureElement.id,fromMe:false,remoteId:context.conversationId,timestamp:fixtureElement.timestamp,star:false})');
    if(arrival)run('whatsappIncomingBaseline.eligible.add(fixtureElement.id)');
    else run('remember(fixtureElement)');
    return element;
  }
  return{run,add,elements,requests,pending,shown,cancelled,scan:()=>run('scan()'),records:()=>run('[...messages.values()]'),
    remount:(element,text=element.text)=>{element.isConnected=false;return add(text,{id:element.id,timestamp:element.timestamp});},
    resolve:async(index)=>{pending[index].resolve({text:'公开译文 '+requests[index].text});await settle();},
    reject:async(index)=>{pending[index].reject(Error('Public temporary HTTP 503'));await settle();},
    configure:(translation,{contextOnly=false}={})=>{context.fixtureTranslation=translation;context.fixtureContextOnly=contextOnly;const payload=run('({...config,translation:{...config.translation,...fixtureTranslation},conversationKey:context.conversationKey,configRevision:config.configRevision+1,contextOnly:fixtureContextOnly})');handlers.get('free:chat:config')({},payload);},
    changeConversation:()=>{for(const element of elements)element.isConnected=false;run("fixtureNextContext={conversationId:'90002@lid',conversationKey:adapterName+':90002@lid',conversationType:'private'};detectContext=()=>fixtureNextContext;fixtureRefreshContext();whatsappIncomingBaseline={eligible:new Set()};baselineNeeded=false;");},
    close:()=>{run('stopped=true;incomingGeneration++;');for(const operation of pending)operation.resolve({text:'公开清理译文'});}
  };
}

for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){
  test(platform+' 群限时消息只随原气泡，旧请求迟到不能恢复，重试离开也取消',async t=>{
    const g=guest(platform);t.after(g.close);
    g.run(`context.conversationType='group';config.translation.group=true;const initialPolicy=messagePolicy;
      messagePolicy=element=>({...initialPolicy(element),sourceConversationType:'group',ephemeral:true});`);
    const first=g.add('Public ephemeral body');
    g.scan();const discarded=g.records()[0];
    assert.equal(g.requests[0].ephemeral,true);
    const next=g.remount(first);g.scan();
    assert.equal(g.cancelled[0].ephemeralRequestId,g.requests[0].ephemeralRequestId);
    assert.notEqual(g.requests[1].ephemeralRequestId,g.requests[0].ephemeralRequestId);
    assert.equal(discarded.text,'');assert.equal(discarded.element,null);
    await g.resolve(0);assert.equal(discarded.settledResult,undefined);
    assert.equal(g.shown.length,0);
    await g.resolve(1);g.scan();assert.equal(g.records()[0].element,next);
    assert.ok(g.records()[0].result);
    g.run("queueIncomingRetry([...messages.values()][0],'google');pump()");
    assert.equal(g.requests[2].ephemeral,true);assert.equal(g.requests[2].retry,true);
    next.isConnected=false;g.scan();await g.resolve(2);
    assert.equal(g.cancelled[1].ephemeralRequestId,g.requests[2].ephemeralRequestId);
    assert.equal(g.records().length,0);
  });
  for(const completion of ['resolve','reject'])test(platform+' 在途操作立即重挂新DOM，结果或失败仍归同一消息且不再次请求 '+completion,async t=>{
    const g=guest(platform);t.after(g.close);
    const original=g.add('Public remount while translating',{arrival:true});g.scan();const operation=g.records()[0];
    assert.equal(g.requests[0].newArrival,true);
    const replacement=g.remount(original);g.scan();
    assert.equal(g.requests.length,1);assert.equal(g.records().length,1);assert.equal(g.records()[0],operation);
    assert.equal(operation.element,replacement,'the request must not keep ownership of the former DOM node');
    assert.equal(operation.state,'loading');assert.equal(operation.newArrival,true);assert.equal(g.run('activeTranslations'),1);
    await g[completion](0);g.scan();
    assert.equal(operation.state,completion==='resolve'?'done':'failed');assert.equal(operation.element,replacement);
    assert.equal(g.requests.length,1);assert.equal(g.run('activeTranslations'),0);
    assert.ok(g.shown.some(record=>record.id===original.id&&record.state===operation.state));
    for(let index=0;index<3;index++)g.scan();assert.equal(g.requests.length,1,'a retained failure needs explicit retry');
  });
  test(platform+' 相同消息ID正文变化作废旧操作，旧请求晚到不能改写替换消息',async t=>{
    const g=guest(platform);t.after(g.close);
    const original=g.add('Public original body');g.scan();const obsolete=g.records()[0];
    const replacement=g.remount(original,'Public edited body');g.scan();const current=g.records()[0];
    assert.equal(g.requests.length,2);assert.equal(obsolete.disposed,true);assert.equal(current.element,replacement);
    await g.resolve(1);g.scan();assert.equal(current.state,'done');const result=current.result;
    await g.resolve(0);g.scan();assert.equal(current.result,result);assert.equal(obsolete.settledResult,undefined);
    assert.equal(g.shown.some(record=>record.result==='公开译文 '+original.text),false);
    assert.equal(g.requests.length,2);assert.equal(g.run('activeTranslations'),0);
  });
  test(platform+' 已失败消息重挂后显式重试保留身份并按请求序号拒绝旧结果',async t=>{
    const g=guest(platform);t.after(g.close);
    const original=g.add('Public explicit retried remount');g.scan();await g.reject(0);g.scan();
    const operation=g.records()[0],revision=operation.requestRevision;
    const replacement=g.remount(original);g.scan();assert.equal(g.records()[0],operation);assert.equal(operation.state,'failed');
    g.run("queueIncomingRetry([...messages.values()][0],'google');pump();");
    assert.equal(g.requests.length,2);assert.equal(g.requests[1].retry,true);assert.equal(g.requests[1].actionSwitchType,'google');
    assert.equal(operation.requestRevision,revision+1);
    g.run(`settleIncomingRequest([...messages.values()][0],${revision},{text:'Public obsolete response'});`);
    assert.equal(operation.state,'loading');assert.equal(operation.settledResult,undefined);
    await g.resolve(1);g.scan();assert.equal(operation.element,replacement);assert.equal(operation.state,'done');
    assert.equal(operation.retry,false);assert.equal(operation.failureReason,'');assert.equal(g.requests.length,2);
  });
  test(platform+' 新消息优先于同日历史，已开始的两项不抢占，同级历史保持顺序',async t=>{
    const g=guest(platform);t.after(g.close);
    for(let i=0;i<8;i++)g.add('Public today history '+i);
    g.scan();assert.deepEqual(g.requests.map(request=>request.text),['Public today history 0','Public today history 1']);
    assert.ok(g.requests.every(request=>request.newArrival===false),'today history must retain history priority across IPC');
    const live=g.add('Public newly arrived message',{arrival:true});g.scan();
    assert.equal(g.records().find(record=>record.id===live.id).newArrival,true);
    assert.equal(g.requests.length,2,'arrival must not preempt started requests');assert.equal(g.run('activeTranslations'),2);
    await g.resolve(0);assert.equal(g.requests[2].text,live.text);assert.equal(g.requests[2].newArrival,true);assert.equal(g.run('activeTranslations'),2);
    g.scan();g.scan();assert.equal(g.requests.length,3,'scans must not duplicate the in-flight arrival');
    await g.resolve(1);assert.equal(g.requests[3].text,'Public today history 2');
    await g.resolve(2);g.scan();assert.equal(g.requests.filter(request=>request.text===live.text).length,1);
    assert.ok(g.shown.some(record=>record.id===live.id&&record.state==='done'));assert.ok(g.run('activeTranslations')<=2);
  });
  test(platform+' 显式失败重试先于新消息和历史，失败本身不自动重试',async t=>{
    const g=guest(platform);t.after(g.close);
    for(let i=0;i<6;i++)g.add('Public retry history '+i);
    g.scan();await g.reject(0);assert.equal(g.requests[2].text,'Public retry history 2');
    g.scan();assert.equal(g.requests.filter(request=>request.text==='Public retry history 0').length,1);
    const live=g.add('Public live waits behind explicit retry',{arrival:true});g.scan();
    const failed=g.records().find(record=>record.text==='Public retry history 0');failed.retry=true;failed.state='queued';g.run('pump()');
    assert.equal(g.requests.length,3,'explicit retry must not replace already started work');
    await g.resolve(1);assert.equal(g.requests[3].text,failed.text);assert.equal(g.requests[3].retry,true);
    await g.resolve(2);assert.equal(g.requests[4].text,live.text);assert.equal(g.requests[4].retry,false);
    await g.resolve(3);g.scan();assert.equal(g.requests.filter(request=>request.text===failed.text).length,2,'one original plus one explicit retry');
  });
  test(platform+' 总开关关闭使旧代际晚回包失效，保留平台原文',async t=>{
    const g=guest(platform);t.after(g.close);
    g.add('Public generation history');g.add('Public generation arrival',{arrival:true});g.scan();assert.equal(g.requests.length,2);
    g.configure({incoming:false,outgoing:false});assert.equal(g.records().length,0);
    await g.resolve(0);await g.resolve(1);assert.equal(g.requests.length,2);assert.equal(g.run('activeTranslations'),0);
    assert.equal(g.shown.some(record=>record.state==='done'),false,'obsolete generation cannot show a translation');
    assert.equal(g.elements.length,2);assert.ok(g.elements.every(element=>element.isConnected));
  });
  test(platform+' 切换会话后的旧回包不显示到新会话，新请求保持正确对象',async t=>{
    const g=guest(platform);t.after(g.close);
    g.add('Public prior conversation history');g.add('Public prior conversation arrival',{arrival:true});g.scan();assert.equal(g.requests.length,2);
    g.changeConversation();g.configure({},{contextOnly:true});
    const live=g.add('Public second conversation arrival',{arrival:true});g.scan();
    await g.resolve(0);await g.resolve(1);g.scan();
    const current=g.requests.findIndex(request=>request.text===live.text);assert.ok(current>=2);
    assert.equal(g.requests[current].conversationId,'90002@lid');assert.equal(g.requests[current].conversationKey,platform+':90002@lid');
    assert.equal(g.shown.some(record=>record.state==='done'),false,'old callbacks must not render in the new conversation');
    await g.resolve(current);g.scan();assert.ok(g.shown.some(record=>record.id===live.id&&record.state==='done'));
    assert.equal(g.requests.filter(request=>request.text===live.text).length,1);
  });
}
