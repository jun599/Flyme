'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');

// Execute the authored preload in Node with inert capabilities, not a browser or
// chat fixture. Any draft/body access or unexpected DOM query fails immediately.
function guest({metadataQueries=false}={}) {
  const listeners=new Map(),ipcListeners=new Map(),sent=[],invoked=[],nativeReaders=[];
  const counts={draftReads:0,bodyReads:0,queries:0,prevented:0,stopped:0};
  const secretDraft={isConnected:true,get value(){counts.draftReads++;return 'Unit test draft';},get innerText(){counts.draftReads++;return 'Unit test draft';},cloneNode(){counts.bodyReads++;throw Error('Body must not be read');}};
  const window={addEventListener(type,handler){const handlers=listeners.get(type)||[];handlers.push(handler);listeners.set(type,handlers);}};
  const ipcRenderer={on(channel,callback){ipcListeners.set(channel,callback);},send(channel,payload){sent.push({channel,payload});},invoke(channel,payload){invoked.push({channel,payload});throw Error('No guest service or edit is allowed');}};
  const context=vm.createContext({window,crypto:{randomUUID:()=> 'node-safety-page-token'},location:{href:'https://unit.invalid/'},document:{readyState:'loading',addEventListener(){},querySelectorAll(selector){counts.queries++;if(metadataQueries&&['#pane-side','[data-testid="qrcode"], [data-ref] canvas'].includes(selector))return [];throw Error('Unexpected DOM query: '+selector);}},require(name){assert.equal(name,'electron');return {ipcRenderer,contextBridge:{executeInMainWorld({func,args}){nativeReaders.push(func.name);assert.equal(func.name,'readWhatsAppUnreadInMainWorld','检查态不得读取聊天身份或消息模型');assert.equal(args[0],true);return {snapshot:{state:'ready',count:2},nextAuditAt:Date.now()+1000};}}};},setTimeout(){return 1;},clearTimeout(){},setInterval(){return 1;},clearInterval(){},console,secretDraft});
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../src/chat-preload.cjs'),'utf8'),context,{filename:'chat-preload.cjs'});
  vm.runInContext("config={settings:{readOnlyInspection:true,doubleInput:true},translation:{outgoing:true,incoming:true}};adapter=adapters.demo;adapterName='demo';auxiliaryInput=secretDraft;suppressedEnter=secretDraft;context={conversationId:'unit-peer',conversationKey:'unit-key',conversationType:'private',reason:''};pending={draftId:'unit-draft',element:secretDraft,sourceElement:secretDraft,generation:0,href:location.href,snapshot:'not collected',sourceSnapshot:'not collected'};",context);
  sent.length=0;
  return {context,counts,sent,invoked,nativeReaders,secretDraft,configure:payload=>ipcListeners.get('free:chat:config')(null,payload),receive:(channel,payload)=>ipcListeners.get(channel)(null,payload),run:source=>vm.runInContext(source,context),event(type,overrides={}){const event={isTrusted:true,key:'Enter',keyCode:13,shiftKey:false,ctrlKey:false,altKey:false,metaKey:false,isComposing:false,target:secretDraft,composedPath:()=>[secretDraft],preventDefault(){counts.prevented++;},stopImmediatePropagation(){counts.stopped++;},...overrides};for(const handler of listeners.get(type)||[])handler(event);return event;}};
}

test('仅会话身份校验保留完整消息元数据快照，当前peer变化仍立即拒绝旧目标',()=>{
  const g=guest();g.run(`config={settings:{readOnlyInspection:false},conversationTypes:{}};adapterName='whatsapp';adapter=adapters.whatsapp;document.querySelectorAll=()=>[];
    publicSnapshot={state:'matched',collection:{state:'ready',ids:[{id:'PUBLIC',fromMe:false}]}};whatsappSnapshot=publicSnapshot;
    publicDirections=new Map([['PUBLIC',{fromMe:false,remoteId:'12345@lid'}]]);whatsappMessageDirections=publicDirections;
    publicStarred=new Map([['STARRED',{fromMe:false,remoteId:'12345@lid'}]]);whatsappStarredDirections=publicStarred;
    publicIdentity={state:'matched',id:'12345@lid',type:'private'};publicIdentityModes=[];
    whatsappModelIdentity=mode=>{publicIdentityModes.push(mode);return publicIdentity;};refreshWhatsAppStarred=()=>{throw Error('An identity boundary must not rescan star bodies');};`);
  assert.equal(g.run('conversationKey()'),'whatsapp:12345@lid');
  g.run("publicIdentity={state:'conflict'};");assert.equal(g.run('conversationKey()'),'');
  g.run("publicIdentity={state:'matched',id:'67890@lid',type:'private'};");assert.equal(g.run('conversationKey()'),'whatsapp:67890@lid');
  assert.equal(g.run('publicIdentityModes.length===3&&publicIdentityModes.every(value=>value===true)'),true);
  assert.equal(g.run('whatsappSnapshot===publicSnapshot&&whatsappMessageDirections===publicDirections&&whatsappStarredDirections===publicStarred'),true);
});

test('后台仅推迟辅助框和生成状态布局，不读取或改动草稿',()=>{
  const g=guest();g.run(`config={settings:{readOnlyInspection:false,doubleInput:true}};adapter=adapters.whatsapp;adapterName='whatsapp';presentationActive=false;document.body={};
    publicLayouts=0;auxiliary={isConnected:true,getBoundingClientRect(){publicLayouts++;throw Error('Hidden layout read');}};
    composerStatus={getBoundingClientRect(){publicLayouts++;throw Error('Hidden status layout read');}};
    pending={phase:'translating',inputMode:'auxiliary',sourceElement:secretDraft,element:secretDraft};
    renderDoubleInput();renderComposerStatus();positionComposerStatus();updateDoubleInputHeight();`);
  assert.equal(g.run('publicLayouts'),0);assert.equal(g.counts.draftReads,0);assert.equal(g.invoked.length,0);
});

test('恢复前台合并待执行扫描，刷新当前身份后恢复布局并保留草稿校验；重复或错误通知不触发维护',()=>{
  const g=guest();g.run(`config={settings:{readOnlyInspection:false}};adapter=null;publicOrder=[];publicCleared=[];
    publishWhatsAppUnread=()=>{};publishTelegramUnread=()=>{};refreshContext=()=>{publicOrder.push('context');return context;};checkPending=()=>publicOrder.push('draft');renderDoubleInput=()=>publicOrder.push('auxiliary');
    updateDoubleInputHeight=()=>publicOrder.push('height');renderComposerStatus=()=>publicOrder.push('status');status=()=>{};
    scheduleScan=()=>{throw Error('Foreground restoration must not queue a second full scan');};clearTimeout=value=>publicCleared.push(value);scanTimer=321;dirtyMessageScopes.add({public:true});`);
  for(const payload of [{active:false,extra:true},{active:'false'},[],null])g.receive('free:chat:presentation',payload);
  assert.equal(g.run('presentationActive'),true);assert.equal(g.run('publicOrder.length'),0);
  g.receive('free:chat:presentation',{active:false});assert.equal(g.run('publicOrder.length'),0);
  g.receive('free:chat:presentation',{active:true});assert.deepEqual(Array.from(g.run('publicOrder')),['context','auxiliary','status','draft','auxiliary','height']);
  assert.deepEqual(Array.from(g.run('publicCleared')),[321]);assert.equal(g.run('scanTimer===null&&dirtyMessageScopes.size===0'),true,'the complete scan consumes the prior dirty scopes');
  g.receive('free:chat:presentation',{active:true});assert.equal(g.run('publicOrder.length'),6);
});

test('恢复前台发现原生草稿已改时取消旧准备，并立即清除辅助框的翻译中提示而不覆盖草稿',()=>{
  const g=guest();g.run(`config={settings:{readOnlyInspection:false,doubleInput:true},translation:{incoming:true,outgoing:true}};adapterName='demo';adapter=adapters.demo;presentationActive=false;
    publicNative={isConnected:true,value:'Public new native draft',closest:()=>null,getClientRects:()=>[{}]};document.querySelectorAll=selector=>selector===adapter.composer?[publicNative]:[];
    auxiliary={isConnected:true};auxiliaryInput={isConnected:true,value:'Public original auxiliary draft',disabled:false};publicHintValues=[];auxiliaryHint={};
    Object.defineProperty(auxiliaryHint,'textContent',{get:()=>publicHintValues.at(-1)||'',set:value=>publicHintValues.push(value)});
    pending={draftId:'public-stale-prepare',generation,href:location.href,element:publicNative,sourceElement:auxiliaryInput,snapshot:'Public previous native draft',sourceSnapshot:auxiliaryInput.value,conversationKey:context.conversationKey,inputMode:'auxiliary',phase:'translating'};
    publishWhatsAppUnread=()=>{};publishTelegramUnread=()=>{};refreshContext=()=>context;mountDoubleInput=()=>{};updateDoubleInputHeight=()=>{};
    publicStatusVisible=true;renderComposerStatus=()=>{if(!pending)publicStatusVisible=false;};status=()=>renderComposerStatus();renderedMessages=()=>[];pump=()=>{};
    baselineNeeded=false;lastMessage=null;messages.clear();`);
  g.receive('free:chat:presentation',{active:true});
  assert.equal(g.run('pending'),null);assert.equal(g.run('publicStatusVisible'),false);
  assert.match(g.run('publicHintValues[0]'),/正在翻译/);assert.match(g.run('auxiliaryHint.textContent'),/第一次回车翻译/);
  assert.equal(g.run('publicNative.value'),'Public new native draft');assert.equal(g.run('auxiliaryInput.value'),'Public original auxiliary draft');
  assert.equal(g.sent.filter(value=>value.channel==='free:chat:draft-invalidated').length,1);assert.equal(g.invoked.length,0);
});

test('后台消息扫描继续识别上下文、检查发送草稿并驱动翻译队列',()=>{
  const g=guest();g.run(`config={settings:{readOnlyInspection:false,doubleInput:false}};adapter=adapters.whatsapp;adapterName='whatsapp';presentationActive=false;
    publicWork=[];publishWhatsAppUnread=()=>publicWork.push('unread');publishTelegramUnread=()=>{};refreshContext=()=>{publicWork.push('context');return context;};
    renderDoubleInput=()=>{};renderComposerStatus=()=>{};checkPending=()=>publicWork.push('draft');modernWhatsApp=()=>false;renderedMessages=()=>[];
    baselineNeeded=false;lastMessage=null;messages.clear();advanceTelegramFrontier=()=>{};pump=()=>publicWork.push('translation');status=()=>{};scan();`);
  assert.deepEqual(Array.from(g.run('publicWork')),['unread','context','draft','translation']);assert.equal(g.counts.draftReads,0);
});

test('页面清译文不依赖过期聊天标识，不读取或修改草稿，拒绝旧pageToken',async()=>{
  const g=guest();g.run(`config={settings:{readOnlyInspection:false}};status=()=>{};
    refreshContext=()=>{throw Error('Must not read current conversation for global cache clear');};
    checkPending=()=>{throw Error('Must not inspect drafts for global cache clear');};
    runtimeReason='Public previous send error';publicClearRemovals=0;messages.set('public-record',{generation:incomingGeneration,requestRevision:1,node:{remove(){publicClearRemovals++;}},renderState:'translated',settledResult:{text:'公开译文'},state:'translated',result:'公开译文'});
    closeTranslationMenu=()=>{};`);
  await g.run("command({commandId:'clear-old-page',action:'clear-translations',pageToken:'old-page-token',conversationKey:'old-key'})");
  assert.equal(g.sent.at(-1).payload.ok,false);assert.equal(g.run('publicClearRemovals'),0);
  await g.run("command({commandId:'clear-current-page',action:'clear-translations',pageToken,conversationKey:'old-key'})");
  assert.equal(g.sent.at(-1).payload.ok,true);assert.equal(g.run('publicClearRemovals'),1);
  assert.equal(g.run("messages.get('public-record').settledResult"),undefined);assert.equal(g.run("messages.get('public-record').state"),'cleared');
  g.run("settleIncomingRequest(messages.get('public-record'),1,{text:'Public late translation'});failIncomingRequest(messages.get('public-record'),1,Error('Public late failure'));");
  assert.equal(g.run("messages.get('public-record').state"),'cleared');assert.equal(g.run("messages.get('public-record').settledResult"),undefined);
  assert.equal(g.counts.draftReads,0);assert.equal(g.invoked.length,0);assert.equal(g.run('pending.draftId'),'unit-draft');
  assert.equal(g.run('runtimeReason'),'Public previous send error');
  const clearedGeneration=g.run('incomingGeneration');g.run("messages.set('new-after-clear',{state:'loading',result:'',node:{remove(){throw Error('Duplicate clear must not clear a new message');}}});");
  await g.run("command({commandId:'clear-current-page',action:'clear-translations',pageToken,conversationKey:'old-key'})");
  assert.equal(g.sent.at(-1).payload.ok,true);assert.equal(g.run('incomingGeneration'),clearedGeneration);assert.equal(g.run("messages.get('new-after-clear').state"),'loading');
});

for(const action of ['show-translations','hide-translations','get-diagnostics'])test(`页面维护 ${action} 不检查或取消草稿，也不清发送错误`,async()=>{
  const g=guest();g.run(`config={settings:{readOnlyInspection:false}};status=()=>{};runtimeReason='Public send failure';
    refreshContext=()=>{throw Error('Page maintenance must not refresh chat context');};checkPending=()=>{throw Error('Page maintenance must not inspect draft');};
    readDiagnostics=()=>({adapter:'unsupported',supported:false});messages.set('public-result',{node:{hidden:false,style:{}}});`);
  g.context.publicAction=action;await g.run("command({commandId:'public-page-maintenance',pageToken,action:publicAction,conversationKey:'old-peer'})");
  assert.equal(g.sent.at(-1).payload.ok,true);assert.equal(g.run('pending.draftId'),'unit-draft');assert.equal(g.run('runtimeReason'),'Public send failure');assert.equal(g.counts.draftReads,0);assert.equal(g.invoked.length,0);
  if(action!=='get-diagnostics'){
    const visible=action==='show-translations';assert.equal(g.run('translationsVisible'),visible);
    const otherAction=visible?'hide-translations':'show-translations';g.context.publicOtherAction=otherAction;
    await g.run("command({commandId:'public-stale-page',pageToken:'old-page',action:publicOtherAction})");
    assert.equal(g.sent.at(-1).payload.ok,false);assert.equal(g.run('translationsVisible'),visible);
    await g.run("command({commandId:'public-later-maintenance',pageToken,action:publicOtherAction})");
    assert.equal(g.run('translationsVisible'),!visible);
    await g.run("command({commandId:'public-page-maintenance',pageToken,action:publicAction})");
    assert.equal(g.sent.at(-1).payload.ok,true);assert.equal(g.run('translationsVisible'),!visible,'Duplicate commands cannot undo a later explicit operation');
    assert.equal(g.run('pending.draftId'),'unit-draft');assert.equal(g.counts.draftReads,0);
  }
});

test('无关控件的点击和中文输入不取消草稿，原生外部动作与源输入仍使确认失效',()=>{
  for(const mode of ['translation','contacts','voice','search','other-ime','source-ime','native-action']){
    const g=guest();g.run(`config={settings:{readOnlyInspection:false}};status=()=>{};resolveSend=()=>null;document.querySelectorAll=()=>[];`);
    const target=mode==='source-ime'?g.secretDraft:{matches:selector=>mode==='search'&&selector.includes('[role="searchbox"]'),closest:selector=>mode==='translation'&&selector.includes('[data-free-translation]')||mode==='contacts'&&selector.includes('[data-free-contacts]')||mode==='voice'&&selector.includes('[data-free-voice-ui]')?{}:null};
    g.event(mode.endsWith('ime')?'compositionstart':'click',{target,composedPath:()=>[target]});
    const invalid=mode==='source-ime'||mode==='native-action';assert.equal(g.run('pending===null'),invalid,mode);assert.equal(g.sent.filter(x=>x.channel==='free:chat:draft-invalidated').length,invalid?1:0,mode);
    assert.equal(g.counts.prevented,0);assert.equal(g.invoked.length,0);
  }
});

function twoStepGuest() {
  const g=guest();g.context.setTimeout=setTimeout;g.context.clearTimeout=clearTimeout;
  g.run(`config={settings:{readOnlyInspection:false,doubleInput:true},translation:{outgoing:true,to:'zh',outgoingTo:'en'}};
    const unitPriorNativeReader=contextBridge.executeInMainWorld;contextBridge.executeInMainWorld=request=>request.func.name==='readTelegramSendStateInMainWorld'?{sendCombo:'enter',expanded:false}:unitPriorNativeReader(request);
    pending=null;activeCommit=null;completedCommits.clear();suppressedEnter=null;
    unitNative={innerText:'existing native draft',isConnected:true,focus(){},getRootNode(){return document;},closest(){return null;},getClientRects(){return[{}];}};
    unitAux={value:'公开原文',isConnected:true,focus(){}};auxiliaryInput=unitAux;
    document.querySelectorAll=selector=>selector===adapter.composer?[unitNative]:[];detectContext=()=>context;refreshContext=()=>context;
    conversationKey=()=>context.conversationKey;renderDoubleInput=()=>{};status=()=>{};scheduleScan=()=>{};
    document.createRange=()=>({selectNodeContents(){},cloneRange(){return{};}});window.getSelection=()=>({removeAllRanges(){},addRange(){},rangeCount:1,getRangeAt(){return{compareBoundaryPoints(){return 0;}};}});
    unitEdits=[];unitCommitCalls=[];unitSubmits=0;
    resolveSend=()=>({click(){unitSubmits++;unitNative.innerText='';}});
    ipcRenderer.invoke=async(channel,payload)=>{
      if(channel==='free:chat:insert-text'){unitEdits.push(payload);unitNative.innerText=payload.text;return{ok:true};}
      if(channel==='free:chat:commit-staged'){unitCommitCalls.push(payload);return await unitCommitResult(payload);}
      throw Error('Unexpected capability');
    };
    unitCommitResult=async()=>({ok:true});`);
  g.sent.length=0;
  g.enter=(extra={})=>g.event('keydown',{target:g.run('unitAux'),composedPath:()=>[g.run('unitAux')],...extra});
  g.stage=async(text='Public translation')=>{g.context.unitStageText=text;await g.run("command({commandId:'stage-unit-'+sequence,pageToken,draftId:pending.draftId,conversationKey:context.conversationKey,action:'stage',text:unitStageText})");};
  return g;
}

test('TGZ Ctrl/Meta+Enter先翻译确认，遵循展开编辑器和ctrl-enter换行偏好',()=>{
  for(const [state,keys,want]of [
    [{sendCombo:'enter',expanded:false},{ctrlKey:true},true],
    [{sendCombo:'ctrl-enter',expanded:false},{metaKey:true},true],
    [{sendCombo:'ctrl-enter',expanded:false},{},false],
    [{sendCombo:'enter',expanded:true},{},false],
    [{sendCombo:'enter',expanded:true},{ctrlKey:true},true],
    [{sendCombo:'enter',expanded:false},{ctrlKey:true,shiftKey:true},false],
    [{sendCombo:'enter',expanded:false},{ctrlKey:true,isComposing:true},false]
  ]){
    const g=twoStepGuest();g.context.unitSendState=state;
    g.run(`adapterName='telegram-z';adapter=adapters[adapterName];auxiliaryInput=null;unitNative.innerText='公开中文草稿';contextBridge.executeInMainWorld=()=>unitSendState;`);
    const native=g.run('unitNative');g.event('keydown',{type:'keydown',target:native,composedPath:()=>[native],...keys});
    assert.equal(g.sent.filter(value=>value.channel==='free:chat:prepare-send').length,want?1:0,JSON.stringify([state,keys]));
    assert.equal(g.counts.prevented,want?1:0);assert.equal(g.run('unitSubmits'),0);
  }
});

function telegramSilentGuest(){
  const g=twoStepGuest();
  g.run(`adapterName='telegram-z';adapter=adapters[adapterName];auxiliaryInput=null;unitNative.innerText='公开静音草稿';
    unitFooter={};unitNative.closest=selector=>selector==='.middle-column-footer'?unitFooter:null;
    unitSilentSubmits=0;unitMenu={isConnected:true,disabled:false,getClientRects:()=>[{}],getAttribute:()=>null,
      closest:selector=>selector==='.middle-column-footer'?unitFooter:selector==='.CustomSendMenu_items .MenuItem'?unitMenu:null,
      querySelector:selector=>selector==='.icon-mute'?{}:null,
      click(){unitSilentSubmits++;unitNative.innerText='';}};
    document.querySelectorAll=selector=>selector===adapter.composer?[unitNative]:selector==='.middle-column-footer .CustomSendMenu_items .MenuItem'?[unitMenu]:[];`);
  g.menu=()=>g.event('click',{type:'click',target:g.run('unitMenu'),composedPath:()=>[g.run('unitMenu')]});return g;
}

test('TGZ静音菜单进入翻译确认，确认只调用原静音动作；菜单消失或会话变化不降级普通发送',async()=>{
  for(const change of ['none','menu','peer']){
    const g=telegramSilentGuest();g.menu();assert.equal(g.sent.filter(value=>value.channel==='free:chat:prepare-send').length,1);
    assert.equal(g.run('unitSilentSubmits'),0);const draft=g.run('pending.draftId');await g.stage();
    if(change==='menu')g.run('unitMenu.isConnected=false');if(change==='peer')g.run("context.conversationKey='different-peer'");
    g.context.unitDraftId=draft;await g.run("command({commandId:'silent-confirm',pageToken,draftId:unitDraftId,action:'send',text:'Public silent translation'})");
    assert.equal(g.run('unitSilentSubmits'),change==='none'?1:0);assert.equal(g.run('unitSubmits'),0);
    if(change!=='none')assert.ok(g.run('unitNative.innerText.length')>0);
  }
});

test('TGZ静音菜单与Ctrl+Enter在仅禁止中文模式也拒绝原文，普通非中文不被截获',()=>{
  for(const gesture of ['menu','keyboard'])for(const text of ['公开中文','Public English']){
    const g=telegramSilentGuest();g.context.unitDraftText=text;g.run(`config.translation.outgoing=false;config.translation.prohibitChinese=true;unitNative.innerText=unitDraftText;contextBridge.executeInMainWorld=()=>({sendCombo:'ctrl-enter',expanded:false});`);
    if(gesture==='menu')g.menu();else {const native=g.run('unitNative');g.event('keydown',{type:'keydown',ctrlKey:true,target:native,composedPath:()=>[native]});}
    assert.equal(g.counts.prevented,text==='公开中文'?1:0);assert.equal(g.sent.filter(value=>value.channel==='free:chat:prepare-send').length,0);
  }
});

test('TGZ确认中的英文译文遇原生设置暂缺仍锁住发送，不泄漏给原站快捷键',async()=>{
  const g=telegramSilentGuest();g.menu();await g.stage();g.run('contextBridge.executeInMainWorld=()=>null');
  const before=g.counts.prevented,native=g.run('unitNative');g.event('keydown',{type:'keydown',ctrlKey:true,target:native,composedPath:()=>[native]});
  assert.equal(g.counts.prevented,before+1);assert.equal(g.run('pending.phase'),'staged');assert.equal(g.run('unitSilentSubmits'),0);
});

test('TGZ发送偏好只读共享native服务，等待就绪并拒绝错误账号/会话，实时读取展开状态与设置',async()=>{
  const g=twoStepGuest();g.run(`location={origin:'https://web.telegram.org',pathname:'/a/'};
    unitOwner={id:'70001',isSelf:true};unitGlobal={currentUserId:'70001',auth:{state:'authorizationStateReady'},users:{byId:{'70001':unitOwner}},sharedState:{settings:{messageSendKeyCombo:'enter'}}};
    unitList={chatId:'10001'};unitExpanded=false;unitNative.hasAttribute=()=>unitExpanded;
    document.querySelectorAll=()=>[unitNative];unitLoads=0;
    window[Symbol.for('flyme.telegram.native.v1')]={load:async()=>{unitLoads++;return{capabilities:{context:true},getGlobal:()=>unitGlobal,getCurrentList:()=>unitList};}};`);
  assert.equal(g.run("readTelegramSendStateInMainWorld('10001')"),null);await new Promise(setImmediate);
  assert.equal(JSON.stringify(g.run("readTelegramSendStateInMainWorld('10001')")),JSON.stringify({sendCombo:'enter',expanded:false}));
  g.run("unitGlobal.sharedState.settings.messageSendKeyCombo='ctrl-enter';unitExpanded=true");
  assert.equal(JSON.stringify(g.run("readTelegramSendStateInMainWorld('10001')")),JSON.stringify({sendCombo:'ctrl-enter',expanded:true}));
  assert.equal(g.run("readTelegramSendStateInMainWorld('10002')"),null);
  g.run('unitOwner.isSelf=false');assert.equal(g.run("readTelegramSendStateInMainWorld('10001')"),null);assert.equal(g.run('unitLoads'),1);
});

test('TGZ只在首次或会话变化预热发送偏好，重复上下文校验不重复查询主世界编辑器',()=>{
  const g=guest();g.run(`config={settings:{readOnlyInspection:false}};adapterName='telegram-z';adapter=adapters[adapterName];pending=null;auxiliaryInput=null;
    unitNextContext=context;detectContext=()=>unitNextContext;clearMessages=()=>{};captureBaseline=()=>{};
    unitWarmCalls=0;contextBridge.executeInMainWorld=()=>{unitWarmCalls++;return null;};`);
  g.run('refreshContext();refreshContext();refreshContext()');assert.equal(g.run('unitWarmCalls'),1);
  g.run("unitNextContext={conversationId:'another-peer',conversationKey:'telegram-z:another-peer',conversationType:'private',reason:''};refreshContext();refreshContext()");assert.equal(g.run('unitWarmCalls'),2);
});

// Native API scheduling double: the production beforeinput handler decides
// whether its pending insert may reach the DOM. It never fakes an allowed edit.
function nativeStageGuest({text='公开原生草稿',translation='Public prepared translation',auxiliary=false}={}) {
  const g=twoStepGuest();g.context.unitText=text;g.context.unitTranslation=translation;g.context.unitAuxiliary=auxiliary;
  g.run(`config.settings.doubleInput=unitAuxiliary;adapterName='telegram-z';adapter=adapters[adapterName];auxiliaryInput=unitAuxiliary?unitAux:null;unitNative.innerText=unitText;
    unitNative.focus=()=>{document.activeElement=unitNative;};unitNative.focus();
    unitAux.focus=()=>{document.activeElement=unitAux;};
    unitNative.contains=node=>node===unitNative;
    unitSelection='caret';Range=class {constructor(){this.startContainer=unitNative;this.startOffset=0;this.endContainer=unitNative;this.endOffset=1;}selectNodeContents(){}cloneRange(){return new Range();}};document.createRange=()=>new Range();
    window.getSelection=()=>({rangeCount:1,removeAllRanges(){},addRange(){unitSelection='full';},getRangeAt(){return {startContainer:unitNative,startOffset:unitSelection==='full'?0:1,endContainer:unitNative,endOffset:1,collapsed:unitSelection!=='full',compareBoundaryPoints(){return unitSelection==='full'?0:1;}};}});`);
  const native=g.run('unitNative');g.native=(type,extra={})=>g.event(type,{type,target:native,composedPath:()=>[native],...extra});
  let release;const held=new Promise(resolve=>{release=resolve;});let first=true;
  g.context.unitNativeInsert=async(channel,payload)=>{
    if(channel!=='free:chat:insert-text')throw Error('Unexpected capability '+channel);
    if(first){first=false;await held;}
    const target=g.context.unitFocusOverride||g.context.document.activeElement||native,event=g.event('beforeinput',{type:'beforeinput',target,composedPath:()=>[target],inputType:'insertText',data:payload.text,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;g.counts.prevented++;}});
    g.run('unitEdits.push({text:'+JSON.stringify(payload.text)+',blocked:'+event.defaultPrevented+'})');
    if(!event.defaultPrevented){if('value'in target)target.value+=payload.text;else{g.context.unitPayload=payload.text;g.run("unitNative.innerText=unitSelection==='full'?unitPayload:unitNative.innerText+unitPayload;unitSelection='caret'");}g.event('input',{type:'input',target,composedPath:()=>[target],inputType:'insertText',data:payload.text});}
    return {ok:true};
  };
  g.run('ipcRenderer.invoke=unitNativeInsert');g.release=release;
  g.start=()=>{if(auxiliary){g.run('unitAux.focus()');g.enter();}else g.native('keydown');g.context.unitDraft=g.run('pending.draftId');return g.stage(translation);};
  g.type=value=>{g.run("unitNative.innerText='';unitSelection='caret'");for(const character of value){g.native('keydown',{key:character});const event=g.native('beforeinput',{inputType:'insertText',data:character,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;g.counts.prevented++;}});assert.equal(event.defaultPrevented,false,'real user default input must remain allowed');g.context.unitCharacter=character;g.run('unitNative.innerText+=unitCharacter');g.native('input',{inputType:'insertText',data:character});}};
  return g;
}

test('原生stage异步等待期间真实用户改稿、取消及同editor换对象都阻止迟到机器beforeinput，不覆盖新稿',async()=>{
  for(const cancel of [false,true])for(const contextChange of [false,true]){
    const g=nativeStageGuest(),staging=g.start();await new Promise(setImmediate);assert.equal(g.run('editing'),1);
    if(contextChange)g.run("context={...context,conversationKey:'new-peer',conversationId:'new-peer'}");
    g.type('Public newer user draft');let cancelling;
    if(cancel)cancelling=g.run("command({commandId:'native-stage-cancel',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'cancel'})");
    g.release();await staging;if(cancelling)await cancelling;
    assert.equal(g.run('unitNative.innerText'),'Public newer user draft');assert.equal(g.run('unitSubmits'),0);assert.equal(g.run('unitEdits[0].blocked'),true);assert.equal(g.run('pending'),null);
  }
});

test('原生stage无改稿正常写回；取消、移动caret、真实pointer或其他焦点都阻止机器写，不改变原稿',async()=>{
  for(const action of ['normal','cancel','caret','pointer','navigation','select-all','focus']){
    const g=nativeStageGuest(),staging=g.start();await new Promise(setImmediate);let cancelling;
    if(action==='cancel')cancelling=g.run("command({commandId:'native-cancel-control',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'cancel'})");
    if(action==='caret')g.run("unitSelection='caret'");
    if(action==='pointer')g.native('pointerdown');
    if(action==='navigation')g.native('keydown',{key:'ArrowLeft'});
    if(action==='select-all')g.native('keydown',{key:'a',ctrlKey:true});
    if(action==='focus'){g.context.unitFocusOverride={value:'Public search draft'};g.context.document.activeElement=g.context.unitFocusOverride;}
    g.release();await staging;if(cancelling)await cancelling;
    assert.equal(g.run('unitNative.innerText'),action==='normal'?'Public prepared translation':'公开原生草稿');assert.equal(g.run('unitSubmits'),0);assert.equal(g.run('unitEdits[0].blocked'),action!=='normal');
    if(action==='focus')assert.equal(g.context.unitFocusOverride.value,'Public search draft');
  }
});

test('用户键入或粘贴恰与机器译文相同也不被阻断，后到机器写仍被取消',async()=>{
  const g=nativeStageGuest({translation:'x'}),staging=g.start();await new Promise(setImmediate);g.type('Public x');
  g.native('paste');const paste=g.native('beforeinput',{inputType:'insertText',data:'x',defaultPrevented:false,preventDefault(){this.defaultPrevented=true;}});assert.equal(paste.defaultPrevented,false);g.run("unitNative.innerText+='x'");g.native('input',{inputType:'insertText',data:'x'});
  g.release();await staging;assert.equal(g.run('unitNative.innerText'),'Public xx');assert.equal(g.run('unitEdits[0].blocked'),true);assert.equal(g.run('unitSubmits'),0);
});

test('原生stage等待中第二个完整Enter仍吞keypress和keyup，不泄漏给原站尾事件发送',async()=>{
  const g=nativeStageGuest(),staging=g.start();await new Promise(setImmediate);
  g.native('keyup');assert.equal(g.run('suppressedEnter'),null);
  const prepares=g.sent.filter(value=>value.channel==='free:chat:prepare-send').length;g.native('keydown');assert.equal(g.run('suppressedEnter===unitNative'),true);
  for(const type of ['keypress','keyup']){const event=g.native(type,{defaultPrevented:false,stopped:false,preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){this.stopped=true;}});assert.equal(event.defaultPrevented,true);assert.equal(event.stopped,true);}
  assert.equal(g.sent.filter(value=>value.channel==='free:chat:prepare-send').length,prepares);assert.equal(g.run('unitSubmits'),0);g.release();await staging;assert.equal(g.run('pending.phase'),'staged');assert.equal(g.run('unitSubmits'),0);
});

test('模拟切账号取消时两个独立guest不串稿，A迟到beforeinput被取消且B草稿与请求均不变',async()=>{
  const g=nativeStageGuest(),other=nativeStageGuest({text:'Public account B unchanged'}),staging=g.start();await new Promise(setImmediate);g.type('Public account A newer draft');
  const cancelling=g.run("command({commandId:'account-switch-cancel',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'cancel'})");g.release();await staging;await cancelling;
  assert.equal(other.run('unitNative.innerText'),'Public account B unchanged');assert.equal(other.run('unitEdits.length'),0);assert.equal(other.sent.length,0);assert.equal(g.run('unitNative.innerText'),'Public account A newer draft');assert.equal(g.run('unitEdits[0].blocked'),true);assert.equal(g.run('unitSubmits'),0);
});

test('双输入stage同一原生写入边界也保护新native稿、辅助源修改与取消；未修改仍保持旧还原合同',async()=>{
  for(const action of ['native-edit','aux-edit','cancel','normal']){
    const g=nativeStageGuest({auxiliary:true,text:'Existing native baseline'}),staging=g.start();await new Promise(setImmediate);let cancelling;
    if(action==='native-edit')g.type('Public newer native draft');
    if(action==='aux-edit'){g.run("unitAux.value='新的辅助原文';unitAux.focus();unitSelection='caret'");const aux=g.run('unitAux');g.event('input',{type:'input',target:aux,composedPath:()=>[aux]});}
    if(action==='cancel')cancelling=g.run("command({commandId:'aux-stage-cancel',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'cancel'})");
    g.release();await staging;if(cancelling)await cancelling;
    assert.equal(g.run('unitNative.innerText'),action==='normal'?'Public prepared translation':action==='native-edit'?'Public newer native draft':'Existing native baseline');assert.equal(g.run('unitAux.value'),action==='aux-edit'?'新的辅助原文':'公开原文');assert.equal(g.run('unitEdits[0].blocked'),action!=='normal');assert.equal(g.run('unitSubmits'),0);
  }
});

test('双输入第一次Enter只准备，stage通过真实受限原生编辑填入译文；第二次可信Enter才请求一次提交',async()=>{
  const g=twoStepGuest();g.enter();assert.equal(g.sent.length,1);assert.equal(g.sent[0].channel,'free:chat:prepare-send');assert.equal(g.sent[0].payload.inputMode,'auxiliary');assert.equal(g.sent[0].payload.pageToken,'node-safety-page-token');
  assert.equal(g.run('unitNative.innerText'),'existing native draft');assert.equal(g.run('unitCommitCalls.length'),0);
  await g.stage();assert.equal(g.run('pending.phase'),'staged');assert.equal(g.run('pending.snapshot'),'Public translation');assert.equal(g.run('pending.originalSnapshot'),'existing native draft');assert.equal(g.run('unitNative.innerText'),'Public translation');assert.equal(g.run('unitAux.value'),'公开原文');assert.equal(g.run('unitSubmits'),0);assert.equal(g.run('unitEdits[0].commandId'),'stage-unit-1');
  g.enter({repeat:true});assert.equal(g.run('unitCommitCalls.length'),0,'Holding the first Enter must not count as a second user action');
  g.run('unitCommitResult=()=>new Promise(resolve=>unitReleaseCommit=resolve)');g.enter();g.enter();assert.equal(g.run('unitCommitCalls.length'),1);assert.equal(g.run('pending.phase'),'committing');
  g.run("unitReleaseCommit({ok:true})");await new Promise(setImmediate);assert.equal(g.run('unitSubmits'),0,'Only the bound host command may click the platform send');
});

test('双输入第二步复用send命令保护并在成功提交后才清辅助原文；重复命令不再提交',async()=>{
  const g=twoStepGuest();g.enter();await g.stage();const id=g.run('pending.draftId');g.context.unitDraft=id;
  await g.run("command({commandId:'send-unit',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'send',text:'Public translation'})");
  assert.equal(g.run('unitSubmits'),1);assert.equal(g.run('unitAux.value'),'');assert.equal(g.run('pending'),null);
  await g.run("command({commandId:'send-unit',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'send',text:'Public translation'})");assert.equal(g.run('unitSubmits'),1);
});

test('双输入第二Enter进入宿主send后pending虽已释放，紧接的快速Enter不重开准备或取消在途提交',async()=>{
  const g=twoStepGuest();g.enter();await g.stage();g.context.unitDraft=g.run('pending.draftId');
  g.run(`unitCommitResult=async()=>{await command({commandId:'fast-aux-send',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'send',text:'Public translation'});return {ok:true};};`);
  g.enter();assert.equal(g.run('pending'),null);assert.ok(g.run('activeCommit'));assert.equal(g.run('unitSubmits'),0);
  const prevented=g.counts.prevented;g.enter();g.enter();assert.ok(g.counts.prevented>=prevented+2);assert.match(g.run('runtimeReason'),/正在提交/);
  assert.equal(g.sent.filter(value=>value.channel==='free:chat:prepare-send').length,1);assert.equal(g.run('unitCommitCalls.length'),1);assert.equal(g.run('unitAux.value'),'公开原文');
  await new Promise(resolve=>setTimeout(resolve,10));assert.equal(g.run('unitSubmits'),1);assert.equal(g.run('unitAux.value'),'');assert.equal(g.run('activeCommit'),null);
});

test('真实writeDraft等待原生回执期间，快速Enter/submit不新建准备；用户新草稿保留并使旧提交在点击前失败',async()=>{
  for(const editDraft of [false,true]){
    const g=twoStepGuest();
    g.run(`unitForm={};unitNative.closest=selector=>selector==='form'?unitForm:null;
      const unitNativeInvoke=ipcRenderer.invoke;ipcRenderer.invoke=async(channel,payload)=>{
        const result=await unitNativeInvoke(channel,payload);
        if(channel==='free:chat:insert-text')await new Promise(resolve=>unitReleaseNativeAck=resolve);
        return result;
      };`);
    const enterNative=()=>g.event('keydown',{target:g.run('unitNative'),composedPath:()=>[g.run('unitNative')]});
    enterNative();g.context.unitDraft=g.run('pending.draftId');
    const submitting=g.run("command({commandId:'native-wait-send',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'send',text:'Public translated native'})");
    await new Promise(setImmediate);assert.equal(g.run('pending'),null);assert.ok(g.run('activeCommit'));assert.equal(g.run('unitNative.innerText'),'Public translated native');assert.equal(g.run('unitSubmits'),0);
    const prevented=g.counts.prevented;enterNative();enterNative();g.event('submit',{target:g.run('unitForm')});assert.ok(g.counts.prevented>=prevented+3);assert.match(g.run('runtimeReason'),/正在提交/);
    if(editDraft){g.run("unitNative.innerText='User newer native draft'");g.event('input',{target:g.run('unitNative')});assert.equal(g.run('runtimeReason'),'');enterNative();assert.equal(g.run('unitNative.innerText'),'User newer native draft');}
    assert.equal(g.sent.filter(value=>value.channel==='free:chat:prepare-send').length,1);assert.equal(g.run('unitEdits.length'),1);
    g.run('unitReleaseNativeAck()');await submitting;
    assert.equal(g.run('unitSubmits'),editDraft?0:1);assert.equal(g.run('unitNative.innerText'),editDraft?'User newer native draft':'');assert.equal(g.sent.at(-1).payload.ok,!editDraft);assert.equal(g.run('activeCommit'),null);
  }
});

test('双输入编辑原文复位并只恢复仍由本次stage持有的原生草稿，新原生输入绝不覆盖',async()=>{
  for(const editNative of [false,true]){
    const g=twoStepGuest();g.enter();await g.stage();g.context.unitDraft=g.run('pending.draftId');g.run("unitAux.value='新的公开原文'");if(editNative)g.run("unitNative.innerText='new native draft'");g.run('checkPending()');assert.equal(g.run('pending'),null);
    await g.run("command({commandId:'cancel-edited',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'cancel'})");assert.equal(g.run('unitNative.innerText'),editNative?'new native draft':'existing native draft');assert.equal(g.run('unitAux.value'),'新的公开原文');assert.equal(g.run('unitSubmits'),0);
    g.enter();assert.equal(g.run('pending.phase'),'translating');assert.equal(g.sent.filter(v=>v.channel==='free:chat:prepare-send').length,2);
  }
});

test('双输入失败回到第一步，旧页/旧草稿错误无效；禁汉字仍在最终发送前拦截',async()=>{
  const g=twoStepGuest();g.enter();const draft=g.run('pending.draftId');for(const payload of [{pageToken:'old-page',draftId:draft},{pageToken:'node-safety-page-token',draftId:'old-draft'}])g.receive('free:chat:staged-status',{...payload,state:'error'});assert.equal(g.run('pending.phase'),'translating');
  g.receive('free:chat:staged-status',{pageToken:'node-safety-page-token',draftId:draft,state:'error'});assert.equal(g.run('pending'),null);assert.equal(g.run('unitAux.value'),'公开原文');assert.equal(g.run('unitNative.innerText'),'existing native draft');g.enter();await g.stage('含汉字译文');g.context.unitDraft=g.run('pending.draftId');g.run('config.translation.prohibitChinese=true');
  await g.run("command({commandId:'blocked-han',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'send',text:'含汉字译文'})");assert.equal(g.run('unitSubmits'),0);assert.equal(g.run('unitAux.value'),'公开原文');assert.equal(g.sent.at(-1).payload.ok,false);assert.match(g.sent.at(-1).payload.error,/汉字/);
});

test('双输入翻译失败后的宿主取消回执不抹掉失败状态；用户编辑、新准备和配置仍清除旧错误',async()=>{
  for(const nextAction of ['input','prepare','config']){
    const g=twoStepGuest();g.enter();const draft=g.run('pending.draftId');g.context.unitDraft=draft;
    g.receive('free:chat:staged-status',{pageToken:'node-safety-page-token',draftId:draft,state:'error'});
    assert.equal(g.run('pending'),null);assert.equal(g.run('runtimeReason'),'翻译未完成，原文已保留，请重试');
    await g.run("command({commandId:'cancel-after-translation-error',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'cancel'})");
    assert.equal(g.sent.at(-1).payload.ok,true);assert.equal(g.sent.at(-1).payload.cancelled,true);assert.equal(g.run('runtimeReason'),'翻译未完成，原文已保留，请重试');
    assert.equal(g.run('unitAux.value'),'公开原文');assert.equal(g.run('unitNative.innerText'),'existing native draft');assert.equal(g.run('unitSubmits'),0);assert.equal(g.run('unitEdits.length'),0);
    if(nextAction==='input')g.event('input');
    else if(nextAction==='prepare')g.enter();
    else g.configure({platform:'demo',settings:{readOnlyInspection:false,doubleInput:true},translation:{outgoing:true,to:'zh',outgoingTo:'en'}});
    assert.equal(g.run('runtimeReason'),'');
    // A duplicated old cleanup acknowledgement cannot resurrect the old error.
    await g.run("command({commandId:'cancel-after-translation-error',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'cancel'})");
    assert.equal(g.run('runtimeReason'),'');assert.equal(g.run('unitSubmits'),0);
  }
});

test('双输入stage在原生写入等待期间被取消或原文修改，等待落定后恢复原草稿且不发送',async()=>{
  for(const cancel of [false,true]){
    const g=twoStepGuest();g.enter();g.context.unitDraft=g.run('pending.draftId');
    g.run(`unitFirstEdit=true;const unitInvoke=ipcRenderer.invoke;ipcRenderer.invoke=async(channel,payload)=>{
      if(channel==='free:chat:insert-text'&&unitFirstEdit){unitFirstEdit=false;await new Promise(resolve=>unitReleaseEdit=resolve);}
      return unitInvoke(channel,payload);
    };`);
    const staging=g.stage();await new Promise(setImmediate);assert.equal(g.run('pending.phase'),'staging');
    let cancellation;if(cancel)cancellation=g.run("command({commandId:'cancel-stage-wait',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'cancel'})");else g.run("unitAux.value='edited during stage'");
    assert.equal(g.run('unitNative.innerText'),'existing native draft');g.run('unitReleaseEdit()');await staging;if(cancellation)await cancellation;
    assert.equal(g.run('unitNative.innerText'),'existing native draft');assert.equal(g.run('unitAux.value'),cancel?'公开原文':'edited during stage');assert.equal(g.run('pending'),null);assert.equal(g.run('unitSubmits'),0);assert.equal(g.run('unitEdits.length'),2);
  }
});

test('双输入第二步等待宿主或已进入send但点击前取消，恢复第一步前原生草稿并保留新辅助输入',async()=>{
  for(const hostCommandStarted of [false,true]){
    const g=twoStepGuest();g.enter();await g.stage();g.context.unitDraft=g.run('pending.draftId');let commit;
    if(hostCommandStarted)commit=g.run("command({commandId:'send-before-click',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'send',text:'Public translation'})");
    else{g.run('unitCommitResult=()=>new Promise(resolve=>unitReleaseCommit=resolve)');g.enter();assert.equal(g.run('pending.phase'),'committing');}
    g.run("unitAux.value='new auxiliary draft';checkPending()");
    await g.run("command({commandId:'cancel-before-click',pageToken,draftId:unitDraft,conversationKey:context.conversationKey,action:'cancel'})");
    if(commit)await commit;else{g.run('unitReleaseCommit({ok:true})');await new Promise(setImmediate);}
    assert.equal(g.run('unitNative.innerText'),'existing native draft');assert.equal(g.run('unitAux.value'),'new auxiliary draft');assert.equal(g.run('unitSubmits'),0);assert.equal(g.run('pending'),null);
  }
});

test('双输入stage的旧对象回执被拒绝，Ctrl+Enter仅插入换行，普通Enter失败后仍可重试',async()=>{
  const g=twoStepGuest();g.context.InputEvent=class{constructor(type,options){this.type=type;Object.assign(this,options);}};
  g.run(`unitAux.selectionStart=unitAux.selectionEnd=4;unitAux.setRangeText=text=>{unitAux.value+=text;};unitAux.dispatchEvent=()=>{};`);g.enter({ctrlKey:true});assert.equal(g.run('unitAux.value'),'公开原文\n');assert.equal(g.sent.length,0);assert.equal(g.run('unitSubmits'),0);
  g.enter();g.context.unitDraft=g.run('pending.draftId');g.run("context={...context,conversationKey:'new-object'}");
  await g.run("command({commandId:'old-stage',pageToken,draftId:unitDraft,conversationKey:'unit-key',action:'stage',text:'Old translation'})");assert.equal(g.run('unitNative.innerText'),'existing native draft');assert.equal(g.sent.at(-1).payload.ok,false);assert.equal(g.run('unitSubmits'),0);
});

test('元数据检查的配置与扫描只同步未读和页面状态，不读取聊天对象、消息正文或草稿',async()=>{
  const g=guest({metadataQueries:true});
  g.run('pending=null;auxiliaryInput=null;suppressedEnter=null;');
  g.configure({platform:'whatsapp',settings:{readOnlyInspection:true,metadataInspection:true,doubleInput:true,historyTranslation:true},translation:{incoming:true,outgoing:true},serviceReady:true,configRevision:1});
  g.run('captureBaseline();scan();publishPageState();');
  assert.deepEqual(g.nativeReaders,['readWhatsAppUnreadInMainWorld']);
  assert.equal(g.sent.find(value=>value.channel==='free:chat:unread')?.payload.count,2);
  assert.equal(g.sent.find(value=>value.channel==='free:chat:page-state')?.payload.pageReady,false);
  assert.equal(g.run('context.conversationId'),'');assert.equal(g.run('context.conversationKey'),'');
  assert.equal(g.run('incomingAllowed()'),false);assert.equal(g.run('messages.size'),0);
  assert.equal(g.counts.bodyReads,0);assert.equal(g.counts.draftReads,0);
  for(const type of ['keydown','keypress','keyup','click','submit','input','compositionstart'])g.event(type);
  assert.throws(()=>g.run('readDraft(secretDraft)'),/不读取草稿/);
  assert.throws(()=>g.run('readContext("unit-key")'),/不读取聊天正文/);
  await assert.rejects(g.run('writeDraft(secretDraft,"Must not write","unit-command")'),/不修改草稿/);
  for(const action of ['get-context','send','fill-draft']){g.context.unitAction=action;await g.run('command({commandId:"metadata-"+unitAction,pageToken,action:unitAction})');}
  assert.ok(g.sent.filter(value=>value.channel==='free:chat:command-result').every(value=>value.payload.ok===false));
  assert.ok(g.sent.every(value=>!['free:chat:prepare-send','free:chat:new-message'].includes(value.channel)));
  assert.equal(g.counts.bodyReads,0);assert.equal(g.counts.draftReads,0);assert.equal(g.counts.prevented,0);assert.equal(g.counts.stopped,0);assert.deepEqual(g.invoked,[]);
});

test('只读状态的全部输入事件不读取草稿、不吞原网页事件、不发准备或编辑IPC',()=>{
  const g=guest();
  for(const type of ['keydown','keypress','keyup','click','submit','input','compositionstart'])g.event(type);
  assert.equal(g.run('shouldIntercept(secretDraft)'),false);
  g.run('prepare({preventDefault(){throw Error("Must not prevent");},stopImmediatePropagation(){throw Error("Must not stop");}},secretDraft)');
  g.run('checkPending()');
  assert.deepEqual(g.counts,{draftReads:0,bodyReads:0,queries:0,prevented:0,stopped:0});assert.deepEqual(g.sent,[]);assert.deepEqual(g.invoked,[]);
});

test('只读检查连直接受控命令、正文读取和草稿写入也拒绝，不绕过事件早退',async()=>{
  const g=guest();
  assert.throws(()=>g.run('readDraft(secretDraft)'),/不读取草稿/);
  assert.throws(()=>g.run('readContext("unit-key")'),/不读取聊天正文/);
  assert.throws(()=>g.run('messageText(secretDraft)'),/不读取聊天正文/);
  await assert.rejects(g.run('writeDraft(secretDraft,"Must not write","unit-command")'),/不修改草稿/);
  for(const action of ['get-context','send','fill','fill-draft','cancel','clear-translations','show-translations','hide-translations']) {
    g.context.unitAction=action;await g.run('command({commandId:"readonly-"+unitAction,pageToken,action:unitAction,conversationKey:"unit-key",text:"Unit command"})');
  }
  assert.equal(g.sent.length,8);for(const value of g.sent){assert.equal(value.channel,'free:chat:command-result');assert.equal(value.payload.ok,false);assert.match(value.payload.error,/只读结构检查/);}
  assert.deepEqual(g.counts,{draftReads:0,bodyReads:0,queries:0,prevented:0,stopped:0});assert.deepEqual(g.invoked,[]);
});

test('配置未到或发送翻译关闭时不读取草稿；正常开启后保留显式发送准备行为',()=>{
  const g=guest();
  g.run('config={}');assert.equal(g.run('!!shouldIntercept(secretDraft)'),false);assert.equal(g.counts.draftReads,0);
  g.run('config={settings:{readOnlyInspection:false},translation:{outgoing:false}}');assert.equal(g.run('!!shouldIntercept(secretDraft)'),false);assert.equal(g.counts.draftReads,0);
  g.run('config.translation.outgoing=true');assert.equal(g.run('shouldIntercept(secretDraft)'),true);assert.equal(g.counts.draftReads,1);
  // Isolate the send-intent function; the existing native commit safety remains
  // exercised by ChatBridge tests. No DOM or live message service is involved.
  g.run('pending=null;refreshContext=()=>context;checkPending=()=>{};conversationKey=()=>context.conversationKey;status=()=>{};');
  g.context.intentEvent={preventDefault(){g.counts.prevented++;},stopImmediatePropagation(){g.counts.stopped++;}};
  g.run('prepare(intentEvent,secretDraft)');assert.equal(g.counts.prevented,1);assert.equal(g.counts.stopped,1);
  assert.equal(g.sent.length,1);assert.equal(g.sent[0].channel,'free:chat:prepare-send');assert.equal(g.sent[0].payload.text,'Unit test draft');assert.equal(g.sent[0].payload.conversationKey,'unit-key');assert.deepEqual(g.invoked,[]);
});

test('独立禁止中文：翻译关闭仍拦四平台Enter、按钮及表单提交，保留草稿且零翻译调用',()=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])for(const action of ['enter','click','submit']){
    const g=twoStepGuest();g.context.unitPlatform=platform;
    g.run(`adapterName=unitPlatform;auxiliaryInput=null;config.translation={outgoing:false,incoming:false,prohibitChinese:true,to:'en',outgoingTo:'ja'};unitNative.innerText='中文 Untranslated draft';unitNative.getAttribute=()=>null;unitForm={};unitNative.closest=selector=>selector==='form'?unitForm:null;unitSendButton={};resolveSend=()=>unitSendButton;contextBridge.executeInMainWorld=()=>({composing:false,enterIsSend:true,sendCombo:'enter',expanded:false});`);
    const native=g.run('unitNative'),button=g.run('unitSendButton');
    if(action==='enter')g.event('keydown',{target:native,composedPath:()=>[native]});
    else if(action==='click')g.event('click',{target:button,composedPath:()=>[button]});
    else g.event('submit',{target:g.run('unitForm'),composedPath:()=>[g.run('unitForm')]});
    assert.ok(g.counts.prevented>0,platform+' '+action);assert.equal(g.run('unitNative.innerText'),'中文 Untranslated draft');assert.equal(g.run('unitSubmits'),0);
    assert.equal(g.sent.filter(value=>value.channel==='free:chat:prepare-send').length,0);assert.deepEqual(g.invoked,[]);assert.equal(g.sent.at(-1)?.payload.code,'chinese-prohibited');
    g.run("unitNative.innerText='English 😀';");assert.equal(g.run('shouldIntercept(unitNative)'),false);
    g.run("unitNative.innerText='中文';config.translation.prohibitChinese=false;");assert.equal(g.run('shouldIntercept(unitNative)'),false);
  }
});

test('切聊天立即释放旧接收翻译槽，旧回调不占用或扣减新聊天的并发',async()=>{
  const g=guest(),flush=()=>new Promise(setImmediate);
  g.run(`config={settings:{},translation:{incoming:true}};pending=null;incomingAllowed=()=>true;status=()=>{};
    whatsappIncomingPauseReason=()=>'';messageId=element=>element.id;
    detectContext=()=>context;lastConversation=context.conversationKey;unitJobs=[];unitRendered=[];
    showTranslation=(element,record)=>unitRendered.push(record.result);recordDiagnostic=()=>{};
    ipcRenderer.invoke=(channel,payload)=>new Promise((resolve,reject)=>unitJobs.push({payload,resolve,reject}));
    unitAdd=(id)=>{const element={id,isConnected:true,cloneNode:()=>({querySelectorAll:()=>[],textContent:id})};messages.set(element,{id,text:id,state:'queued',generation:incomingGeneration});};
    unitAdd('old-1');unitAdd('old-2');pump();`);
  assert.equal(g.run('activeTranslations'),2);assert.equal(g.run('unitJobs.length'),2);
  g.run(`incomingGeneration++;clearMessages();unitAdd('new-1');unitAdd('new-2');unitAdd('new-3');pump();`);
  assert.equal(g.run('unitJobs.length'),4);assert.equal(g.run('activeTranslations'),2);
  g.run(`unitJobs[0].resolve({text:'late-old-1'});unitJobs[1].reject(Error('old cancelled'));`);await flush();
  assert.equal(g.run('unitJobs.length'),4);assert.equal(g.run('activeTranslations'),2);
  assert.equal(g.run('unitRendered.length'),0);
  g.run(`unitJobs[2].resolve({text:'translated-new-1'});`);await flush();
  assert.equal(g.run('unitJobs.length'),5);assert.equal(g.run('activeTranslations'),2);
  g.run(`unitJobs[3].resolve({text:'translated-new-2'});unitJobs[4].resolve({text:'translated-new-3'});`);await flush();
  assert.equal(g.run('activeTranslations'),0);
  assert.equal(g.run('unitRendered.length'),0,'settlement waits for the queued scan; no direct DOM writes');
  g.run('for(const [element,record]of messages)if(record.state==="settled")applyIncomingResult(element,record,context);');
  assert.deepEqual(Array.from(g.run('unitRendered')),['translated-new-1','translated-new-2','translated-new-3']);
});

test('四平台原生非汉字直接走网站原发送路径，辅助框仍走两步且待发状态不旁路',()=>{
  const g=guest();g.run(`config={settings:{readOnlyInspection:false},translation:{outgoing:true,to:'en',outgoingTo:'zh'}};adapterName='telegram-k';auxiliaryInput=null;pending=null;activeCommit=null;refreshContext=()=>context;`);
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){g.context.unitPlatform=platform;g.run('adapterName=unitPlatform');for(const text of ['12345','https://example.com','unit@example.com','Hello there','😀']){g.context.unitText=text;assert.equal(g.run("shouldIntercept({value:unitText})"),false);}}
  g.run("auxiliaryInput={value:'12345'}");assert.equal(g.run('shouldIntercept(auxiliaryInput)'),true);
  g.run("adapterName='telegram-k';pending={draftId:'in-flight'}");assert.equal(g.run("shouldIntercept({value:'12345'})"),true);
  g.run("pending=null;config.conversationKey='old-context';refreshContext=()=>{context={conversationKey:'new-context',conversationType:'private',reason:''};return context;}");assert.equal(g.run("shouldIntercept({value:'12345'})"),false,'non-Han native send does not call or wait for outgoing translation');
});

test('群频道翻译关闭只关闭发送翻译；四平台中文门仍独立作用于Enter、点击和submit',()=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])for(const kind of ['group','channel'])for(const ban of [false,true])for(const action of ['enter','click','submit']){
    const g=twoStepGuest();Object.assign(g.context,{unitPlatform:platform,unitKind:kind,unitBan:ban});
    g.run(`adapterName=unitPlatform;auxiliaryInput=null;config.accountGroupTranslation=false;config.translation.group=true;config.translation.prohibitChinese=unitBan;unitNative.getAttribute=()=>null;unitNative.innerText='公开群中文草稿';context={conversationId:'public-group',conversationKey:'public-group',conversationType:unitKind,reason:''};unitForm={};unitNative.closest=selector=>selector==='form'?unitForm:null;unitSendButton={};resolveSend=()=>unitSendButton;contextBridge.executeInMainWorld=()=>({composing:false,enterIsSend:true,sendCombo:'enter',expanded:false});`);
    const native=g.run('unitNative'),target=action==='click'?g.run('unitSendButton'):action==='submit'?g.run('unitForm'):native;
    g.event(action==='enter'?'keydown':action,{target,composedPath:()=>[target]});
    assert.equal(g.counts.prevented>0,ban,JSON.stringify({platform,kind,ban,action}));
    assert.equal(g.sent.filter(value=>value.channel==='free:chat:prepare-send').length,0);
    assert.equal(g.run('unitNative.innerText'),'公开群中文草稿');
    if(ban)assert.equal(g.sent.at(-1).payload.code,'chinese-prohibited');
  }
});

test('TGK含汉字URL的原生Enter和点击仍被截获；未知对象保持禁止不明翻译',()=>{
  for(const action of ['enter','click']){
    const g=twoStepGuest();g.run(`adapterName='telegram-k';auxiliaryInput=null;config.translation.prohibitChinese=true;unitNative.innerText='https://example.invalid/中文';unitSendButton={};resolveSend=()=>unitSendButton;`);
    assert.equal(g.run('shouldIntercept(unitNative)'),true);
    const native=g.run('unitNative'),button=g.run('unitSendButton');
    if(action==='enter')g.event('keydown',{target:native,composedPath:()=>[native]});else g.event('click',{target:button,composedPath:()=>[button]});
    assert.equal(g.sent.filter(x=>x.channel==='free:chat:prepare-send').length,1);assert.equal(g.run('unitSubmits'),0);assert.equal(g.run('unitNative.innerText'),'https://example.invalid/中文');assert.ok(g.counts.prevented>0);
  }
  for(const kind of ['unknown']){
    const g=twoStepGuest();g.context.unitKind=kind;g.run(`adapterName='telegram-k';auxiliaryInput=null;unitNative.innerText='公开保护中文草稿';context={conversationId:unitKind==='group'?'100@g.us':'',conversationKey:unitKind==='group'?'unit-group':'',conversationType:unitKind,reason:''};`);
    assert.equal(g.run('shouldIntercept(unitNative)'),true);const native=g.run('unitNative');g.event('keydown',{target:native,composedPath:()=>[native]});assert.equal(g.run('unitSubmits'),0);assert.equal(g.sent.filter(value=>value.channel==='free:chat:prepare-send').length,0);assert.equal(g.sent.at(-1).channel,'free:chat:blocked-send');assert.equal(g.sent.at(-1).payload.code,kind==='group'?'group-disabled':'unidentified-conversation');assert.equal(g.run('unitNative.innerText'),'公开保护中文草稿');
  }
});

test('普通fill-draft原生await同样在beforeinput前阻止peer/editor/selection/用户输入变化',async()=>{
  for(const change of ['normal','peer','editor','selection','input']){
    const g=nativeStageGuest({text:'Public original'});g.run('pending=null;unitOriginal=unitNative;');
    const filling=g.run("command({commandId:'ordinary-fill',pageToken,action:'fill-draft',text:' appended',conversationKey:context.conversationKey})");await new Promise(setImmediate);assert.equal(g.run('editing'),1);
    if(change==='peer')g.run("context={...context,conversationKey:'new-peer',conversationId:'new-peer'}");
    if(change==='editor')g.run("unitNative={...unitNative,innerText:'Public replacement editor'}");
    if(change==='selection')g.run("unitSelection='caret'");
    if(change==='input')g.type('Public user draft');
    g.release();await filling;assert.equal(g.run('unitSubmits'),0);assert.equal(g.run('unitEdits[0].blocked'),change!=='normal',change);
    assert.equal(g.run('unitOriginal.innerText'),change==='normal'?'Public original appended':change==='input'?'Public user draft':'Public original',change);
    if(change==='editor')assert.equal(g.run('unitNative.innerText'),'Public replacement editor');
    const result=g.sent.filter(value=>value.channel==='free:chat:command-result').at(-1).payload;assert.equal(result.ok,change==='normal',change);
  }
});

test('仅已核WA Lexical单P单BR是空占位；普通编辑器、空格、多换行、图片和辅助原文保持原样',()=>{
  const g=guest();
  g.run("config.settings.readOnlyInspection=false;adapterName='whatsapp';");
  const br={tagName:'BR'},image={tagName:'IMG'},span={tagName:'SPAN'},text={nodeType:3};
  const paragraph=(children,content='')=>({tagName:'P',childNodes:children,firstElementChild:children.find(node=>node.tagName),textContent:content});
  const empty=paragraph([br]);
  for(const [label,children,raw,lexical,expected]of [
    ['placeholder',[empty],'\n',true,''],
    ['non-Lexical',[empty],'\n',false,'\n'],
    ['spaces',[paragraph([text,br],' ')],' \n',true,' \n'],
    ['two-breaks',[paragraph([br,br])],'\n\n',true,'\n\n'],
    ['two-paragraphs',[empty,empty],'\n\n\n',true,'\n\n\n'],
    ['image',[paragraph([image])],'\n',true,'\n'],
    ['extra-empty-span',[paragraph([span,br])],'\n',true,'\n']
  ]){
    g.context.unitDraftElement={childNodes:children,firstElementChild:children[0],innerText:raw,getAttribute:name=>name==='data-lexical-editor'&&lexical?'true':null};
    assert.equal(g.run('readDraft(unitDraftElement)'),expected,label);
  }
  g.context.unitDraftElement={value:' \n\n'};assert.equal(g.run('readDraft(unitDraftElement)'),' \n\n','auxiliary whitespace is never normalized');
  g.run("adapterName='telegram-z'");g.context.unitDraftElement={childNodes:[empty],firstElementChild:empty,innerText:'\n',getAttribute:()=> 'true'};assert.equal(g.run('readDraft(unitDraftElement)'),'\n','other platform contracts remain unchanged');
});
