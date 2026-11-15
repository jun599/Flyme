'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {EventEmitter}=require('node:events');
const {ChatBridge}=require('../src/chat-bridge.cjs');
const {Store,translate,translationPromptIdentity}=require('../src/core.cjs');

const platforms=['whatsapp','whatsapp-pure','telegram-k','telegram-z'];
const response=text=>new Response(JSON.stringify({candidates:[{content:{role:'model',parts:[{text}]},finishReason:'STOP'}]}),{headers:{'content-type':'application/json'}});

// Real host bridge, policy resolution, queue, cancellation and translation client.
// Only Electron IPC and HTTP transport are replaced; no profile or real account is read.
function host(t,platform='whatsapp',kind='private') {
  const ipcMain=new EventEmitter(),handlers=new Map(),sent=[],requests=[];
  ipcMain.handle=(name,fn)=>handlers.set(name,fn);
  const wa=platform.startsWith('whatsapp');
  const peer=wa?(kind==='group'?'12345-67890@g.us':'12345@c.us'):(kind==='group'?'-12345':'12345');
  const account={id:'public-gemini-account',platform,translation:{provider:'gemini',model:'',incoming:true,outgoing:true,group:false,from:'en',to:'zh',outgoingTo:'en',fontSize:16,fontColor:'#18a058'},chatSettings:{},chatSelectors:{}};
  const service={provider:'gemini',endpoint:'https://generativelanguage.googleapis.com/v1beta',model:'gemini-public-fixture',apiKeyEncrypted:'public-fixture-key',prompt:''};
  const store=Object.create(Store.prototype);
  store.state={accounts:[account],settings:{translation:service},sharedStyles:{}};
  const webContents=new EventEmitter();
  Object.assign(webContents,{mainFrame:{url:wa?'https://web.whatsapp.com/':`https://web.telegram.org/${platform==='telegram-k'?'k':'a'}/`},isDestroyed:()=>false,send:(channel,payload)=>sent.push({channel,payload})});
  const record={id:account.id,view:{webContents},chatRevision:1},event={sender:webContents,senderFrame:webContents.mainFrame};
  let transport=async()=>response('公开 Gemini 译文');
  const fetcher=async(url,options)=>{requests.push({url:String(url),options,body:JSON.parse(options.body)});return transport(url,options);};
  const bridge=new ChatBridge({ipcMain,views:new Map([[account.id,record]]),getAccount:()=>account,getSelectedId:()=>account.id,
    getService:(id,cid)=>store.translationService(id,cid),getTranslation:(id,cid)=>store.effectiveTranslation(id,cid),
    getCacheIdentity:(id,cid)=>translationPromptIdentity(store.translationService(id,cid)),
    translate:(input,_record,subject)=>translate(store.translationService(account.id,subject?.conversationId),input,String,fetcher),
    getSettings:()=>({historyTranslation:false,pauseTransFromSelf:true}),send(){},report(){}});
  const context={conversationId:peer,conversationKey:platform+':'+peer,conversationType:kind};
  const ready=token=>{ipcMain.emit('free:chat:ready',event,{pageToken:token,historyBoundary:new Date().setHours(0,0,0,0)});ipcMain.emit('free:chat:context',event,context);};
  ready('public-gemini-page-one');
  t.after(async()=>{bridge.close();await bridge.closeCaches();});
  const payload=(text,extra={})=>({pageToken:record.pageToken,direction:'incoming',text,timestamp:Math.floor(Date.now()/1000),star:false,newArrival:true,...context,...(wa?{sourceKind:'native-message',sourceConversationId:peer,sourceConversationKey:context.conversationKey,sourceConversationType:kind}:{}),...extra});
  return {bridge,account,service,record,requests,sent,peer,ready,payload,
    transport(fn){transport=fn;},invoke(text,extra){return handlers.get('free:chat:translate')(event,payload(text,extra));},
    context(value){ipcMain.emit('free:chat:context',event,value);}};
}

test('Gemini 聊天服务就绪要求地址与模型，guest 配置不携带地址或密钥',t=>{
  const h=host(t);assert.equal(h.bridge.serviceReady(h.record),true);
  const config=h.sent.findLast(item=>item.channel==='free:chat:config').payload;
  assert.equal(config.serviceProvider,'gemini');assert.equal(config.serviceReady,true);
  assert.doesNotMatch(JSON.stringify(config),/public-fixture-key|apiKeyEncrypted|generativelanguage/);
  h.service.model='';assert.equal(h.bridge.serviceReady(h.record),false);
  h.service.model='gemini-public-fixture';h.service.endpoint='';assert.equal(h.bridge.serviceReady(h.record),false);
});

for(const platform of platforms) {
  test(`${platform} Gemini 新来信和手动刷新贯通真实 core 原生请求`,async t=>{
    const h=host(t,platform),text='Public Gemini incoming body';
    assert.equal((await h.invoke(text)).text,'公开 Gemini 译文');
    assert.equal(h.requests.length,1);
    const {url,options,body}=h.requests[0];
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-public-fixture:generateContent');
    assert.equal(options.method,'POST');assert.equal(new Headers(options.headers).get('x-goog-api-key'),'public-fixture-key');
    assert.equal(new Headers(options.headers).has('authorization'),false);
    assert.equal(body.contents.at(-1).role,'user');assert.equal(body.contents.at(-1).parts.at(-1).text,text);
    assert.match(JSON.stringify(body.systemInstruction),/from en to zh/);
    assert.equal(Object.hasOwn(body,'messages'),false);assert.equal(Object.hasOwn(body,'stream'),false);
    await h.invoke(text);assert.equal(h.requests.length,1,'重复消息不重复上传');
    h.transport(async()=>response('公开手动刷新译文'));
    assert.equal((await h.invoke(text,{retry:true})).text,'公开手动刷新译文');assert.equal(h.requests.length,2);
  });

  test(`${platform} Gemini 群总开关与自动翻译开关不被会话覆盖绕过`,async t=>{
    const h=host(t,platform,'group');h.account.chatSettings[h.peer]={translation:{group:true}};
    assert.equal((await h.invoke('Public account group disabled')).code,-777);assert.equal(h.requests.length,0);
    h.account.translation.group=true;h.account.chatSettings[h.peer].translation.group=false;
    assert.equal((await h.invoke('Public conversation group disabled')).code,-777);assert.equal(h.requests.length,0);
    h.account.chatSettings[h.peer].translation.group=true;
    assert.equal((await h.invoke('Public enabled group message')).text,'公开 Gemini 译文');assert.equal(h.requests.length,1);
    h.account.translation.incoming=false;h.account.chatSettings[h.peer].translation.incoming=true;
    assert.equal((await h.invoke('Public incoming master disabled',{retry:true})).code,-777);assert.equal(h.requests.length,1);
  });

  test(`${platform} Gemini 旧页面请求取消传到原生 HTTP 且晚结果不进入缓存`,async t=>{
    const h=host(t,platform);let complete,started;
    const waiting=new Promise(resolve=>started=resolve);
    h.transport((_url,options)=>new Promise(resolve=>{complete=resolve;started(options.signal);}));
    const old=h.invoke('Public old page body'),rejected=assert.rejects(old,/取消|变化|abort/i);
    const signal=await waiting;h.bridge.beginNavigation(h.record);assert.equal(signal.aborted,true);
    complete(response('旧页面迟到译文'));await rejected;
    assert.equal(h.bridge.cache.size,0);
    h.ready('public-gemini-page-two');h.transport(async()=>response('新页面译文'));
    assert.equal((await h.invoke('Public old page body')).text,'新页面译文');assert.equal(h.requests.length,2);
  });
}

for(const platform of ['telegram-k','telegram-z'])test(`${platform} Gemini 会话切换取消在途译文`,async t=>{
  const h=host(t,platform);let complete,started;
  const waiting=new Promise(resolve=>started=resolve);
  h.transport((_url,options)=>new Promise(resolve=>{complete=resolve;started(options.signal);}));
  const pending=h.invoke('Public old conversation'),rejected=assert.rejects(pending,/取消|变化|abort/i),signal=await waiting;
  h.context({conversationId:'67890',conversationKey:platform+':67890',conversationType:'private'});
  assert.equal(signal.aborted,true);complete(response('旧会话译文'));await rejected;assert.equal(h.bridge.cache.size,0);
});

// Execute the authored preload with an inert DOM/IPC. Adapter identity and queue
// pumping are stubbed, while rendering, click guards and retry state are real.
function guest(provider,locale) {
  function element(tag='div') {
    return {tagName:tag.toUpperCase(),className:'',children:[],style:{},listeners:new Map(),isConnected:true,attributes:{},_text:'',
      get textContent(){return this._text+this.children.map(child=>child.textContent).join('');},set textContent(value){this._text=value;this.children=[];},
      append(...children){this.children.push(...children);},setAttribute(name,value){this.attributes[name]=value;},addEventListener(name,fn){this.listeners.set(name,fn);},
      remove(){this.isConnected=false;},getBoundingClientRect:()=>({bottom:100,right:100}),contains(node){return this===node||this.children.some(child=>child.contains(node));},classList:{add(){}}};
  }
  const document={readyState:'loading',body:element('body'),createElement:element,addEventListener(){},removeEventListener(){}};
  const state=vm.createContext({document,window:{addEventListener(){}},location:{href:'https://public-fixture.invalid/'},crypto:{randomUUID:()=> 'public-gemini-preload'},innerHeight:800,innerWidth:1200,
    setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},console,
    require(name){assert.equal(name,'electron');return {ipcRenderer:{on(){},send(){},invoke(){throw Error('No external service in renderer fixture');}},contextBridge:{}};}});
  const run=code=>vm.runInContext(code,state);
  run(fs.readFileSync(path.join(__dirname,'../src/chat-preload.cjs'),'utf8'));
  state.fixtureProvider=provider;state.fixtureLocale=locale;state.fixtureElement=element();state.fixtureElement.insertAdjacentElement=()=>{};
  run(`config={settings:{},translation:{incoming:true,fontSize:16,fontColor:'#18a058'}};context={conversationType:'private'};adapterName='whatsapp';adapter=adapters.whatsapp;guestButtonLocale=fixtureLocale;
    incomingAllowed=()=>true;currentIncomingMessage=()=>true;incomingRetryCapacity=()=>true;messageReplyAllowed=()=>false;pump=()=>{};
    globalThis.fixtureRecord={state:'done',result:'公开译文',provider:fixtureProvider,self:false};showTranslation(fixtureElement,fixtureRecord);`);
  const click=(node,extra={})=>node.listeners.get('click')({isTrusted:true,clientX:5,clientY:5,preventDefault(){},stopImmediatePropagation(){},...extra});
  return {record:state.fixtureRecord,document,click,run};
}

test('Gemini 与 OpenAI 译文均有刷新/更多菜单，原 gpt/google 动作协议保持',()=>{
  for(const provider of ['gemini','openai'])for(const locale of ['zh-CN','en-US']) {
    const g=guest(provider,locale),refresh=g.record.node.children.find(node=>node.className==='lw-translate-refresh-more');
    assert.ok(refresh);assert.equal(refresh._text,locale==='en-US'?'Refresh':'刷新');
    g.click(refresh,{isTrusted:false});assert.equal(g.record.state,'done');
    g.click(refresh.children.find(node=>node.className==='lw-more-type'));
    const menu=g.document.body.children.at(-1);assert.equal(menu.children[0].textContent,locale==='en-US'?'Retranslate using AI':'使用 AI 重新翻译');
    g.click(menu.children[0]);assert.equal(g.record.actionSwitchType,'gpt');assert.equal(g.record.retry,true);assert.equal(g.record.state,'queued');
    const google=guest(provider,locale),button=google.record.node.children.find(node=>node.className==='lw-translate-refresh-more');
    google.click(button.children.find(node=>node.className==='lw-more-type'));google.click(google.document.body.children.at(-1).children[1]);assert.equal(google.record.actionSwitchType,'google');
    const plain=guest(provider,locale);plain.click(plain.record.node.children.find(node=>node.className==='lw-translate-refresh-more'));
    assert.equal(plain.record.retry,true);assert.equal(plain.record.actionSwitchType,undefined,'普通刷新沿用当前翻译服务');
  }
  assert.ok(guest('google','zh-CN').record.node.children.find(node=>node.className==='hg-translate-refresh'));
});
