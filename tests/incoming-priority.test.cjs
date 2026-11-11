'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.resolve(__dirname,'../src/chat-preload.cjs'),'utf8');
const settle=()=>new Promise(setImmediate);

function guest(platform){
  const elements=[],requests=[],pending=[],handlers=new Map(),shown=[];
  const context=vm.createContext({
    document:{readyState:'loading',addEventListener(){},querySelectorAll:()=>[]},window:{addEventListener(){}},
    location:{href:'https://public.invalid/',origin:'https://public.invalid'},crypto:{randomUUID:()=> 'priority-public-page'},
    Node:{DOCUMENT_POSITION_FOLLOWING:4},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},console,
    fixtureElements:elements,fixtureShow:(element,record)=>{shown.push({id:element.id,state:record.state,result:record.result});},
    require(name){assert.equal(name,'electron');return{contextBridge:{},ipcRenderer:{on:(channel,handler)=>handlers.set(channel,handler),send(){},invoke:(channel,payload)=>{assert.equal(channel,'free:chat:translate');requests.push(payload);return new Promise((resolve,reject)=>pending.push({resolve,reject}));}}};}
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
  function add(text,{arrival=false}={}){
    const element={id:String(100+elements.length),text,timestamp:Math.floor(Date.now()/1000),isConnected:true,contains:()=>false,
      closest:()=>element,getAttribute:name=>['data-id','data-mid','data-message-id'].includes(name)?element.id:null,
      cloneNode(){return{textContent:this.text,querySelectorAll:()=>[]};}};
    elements.push(element);context.fixtureElement=element;
    run('whatsappMessageDirections.set(fixtureElement.id,{nativeMessageId:fixtureElement.id,fromMe:false})');
    if(arrival)run('whatsappIncomingBaseline.eligible.add(fixtureElement.id)');
    else run('remember(fixtureElement)');
    return element;
  }
  return{run,add,elements,requests,pending,shown,scan:()=>run('scan()'),records:()=>run('[...messages.values()]'),
    resolve:async(index)=>{pending[index].resolve({text:'公开译文 '+requests[index].text});await settle();},
    reject:async(index)=>{pending[index].reject(Error('Public temporary HTTP 503'));await settle();},
    configure:(translation,{contextOnly=false}={})=>{context.fixtureTranslation=translation;context.fixtureContextOnly=contextOnly;const payload=run('({...config,translation:{...config.translation,...fixtureTranslation},conversationKey:context.conversationKey,configRevision:config.configRevision+1,contextOnly:fixtureContextOnly})');handlers.get('free:chat:config')({},payload);},
    changeConversation:()=>{for(const element of elements)element.isConnected=false;run("fixtureNextContext={conversationId:'90002@lid',conversationKey:adapterName+':90002@lid',conversationType:'private'};detectContext=()=>fixtureNextContext;fixtureRefreshContext();whatsappIncomingBaseline={eligible:new Set()};baselineNeeded=false;");},
    close:()=>{run('stopped=true;incomingGeneration++;');for(const operation of pending)operation.resolve({text:'公开清理译文'});}
  };
}

for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){
  test(platform+' 新消息优先于同日历史，已开始的两项不抢占，同级历史保持顺序',async t=>{
    const g=guest(platform);t.after(g.close);
    for(let i=0;i<8;i++)g.add('Public today history '+i);
    g.scan();assert.deepEqual(g.requests.map(request=>request.text),['Public today history 0','Public today history 1']);
    const live=g.add('Public newly arrived message',{arrival:true});g.scan();
    assert.equal(g.records().find(record=>record.id===live.id).newArrival,true);
    assert.equal(g.requests.length,2,'arrival must not preempt started requests');assert.equal(g.run('activeTranslations'),2);
    await g.resolve(0);assert.equal(g.requests[2].text,live.text);assert.equal(g.run('activeTranslations'),2);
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
