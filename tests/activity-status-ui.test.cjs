'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');
function section(a,b){const first=source.indexOf(a),last=source.indexOf(b,first);assert.ok(first>=0&&last>first);return source.slice(first,last);}
function harness(platform='whatsapp'){
  const nodes=new Map(),node=s=>{if(!nodes.has(s))nodes.set(s,{textContent:'',hidden:true,dataset:{}});return nodes.get(s);};
  Object.defineProperty(node('#chat-action-notice'),'textContent',{get:()=>node('#chat-action-notice-text').textContent+(node('#telegram-arrival-recheck').hidden?'':node('#telegram-arrival-recheck').textContent)});
  const account={id:'public',platform,isOff:false,translation:{incoming:true}},scope={selectedAccount:()=>account,currentView:{conversationId:'public-peer',conversationKey:'public-conversation',waActivity:{state:'unavailable',reason:'dedup-capacity-reached',messagesReady:false,connection:{state:'connected'}},chatStatus:{supported:true,canRead:true,canCompose:true,translatedCount:0}},state:{selectedId:'public',runtime:{readOnlyInspection:false},settings:{translation:{provider:'google'}}},blockedChatAction:null,$:node,scheduleView(){},effectiveTranslation:()=>({provider:'google',group:true}),conversation:()=>({kind:'private'}),workspaceVisible:()=>true,toast(){}};
  vm.runInNewContext(section('function messageActivityNotice(','function renderSelectedAccount(')+section('function renderChatStatus(','function renderTelegramLocalization(')+section('async function handleChatEvent(','function setTranslationPanel('),scope);
  return{scope,account,node,render(){scope.renderChatActionNotice();scope.renderChatStatus();},event:event=>scope.handleChatEvent(event)};
}
test('WA连接和未读独立，退役来信账本的旧失败不再阻塞聊天状态',()=>{
  for(const platform of ['whatsapp','whatsapp-pure']){const h=harness(platform);h.render();assert.equal(h.node('#chat-action-notice').hidden,true);assert.doesNotMatch(h.node('#chat-status-summary').textContent,/暂停/);assert.equal(h.node('#chat-status').dataset.canCompose,'true');}
});

test('普通发送晚到错误仅显示当前账号及会话，正文和其他错误不参与恢复',async()=>{
  const h=harness(),scope={stage:'blocked',accountId:'public',conversationId:'public-peer',conversationKey:'public-conversation',code:'conversation-conflict',error:'Public identity conflict'};
  for(const extra of [{accountId:'other'},{conversationId:'other'},{conversationKey:'other'}]){await h.event({...scope,...extra});assert.equal(h.scope.blockedChatAction,null);}
  await h.event(scope);assert.equal(h.scope.blockedChatAction.conversationId,scope.conversationId);assert.equal(h.node('#chat-action-notice').hidden,false);
});

test('同页面同会话恢复可靠身份只清身份错误，不因未读更新或其他对象误清',async()=>{
  const identityCodes=['unidentified-conversation','conversation-conflict','conversation-unavailable','context-loading'];
  for(const code of identityCodes){
    const h=harness();Object.assign(h.scope.currentView,{viewId:101,navigationRevision:7,conversationType:'unknown',reason:'Public unconfirmed'});
    await h.event({stage:'blocked',accountId:'public',conversationId:'public-peer',conversationKey:'public-conversation',code,error:'Public identity failure'});
    const blocked=h.scope.blockedChatAction,good={accountId:'public',viewId:101,navigationRevision:7,conversationId:'public-peer',conversationKey:'public-conversation',conversationType:'private',reason:''};
    for(const view of [{accountId:'public',nativeUnread:{count:1}}, {...good,accountId:'other'}, {...good,viewId:102}, {...good,navigationRevision:8}, {...good,conversationId:'other'}, {...good,conversationKey:'other'}, {...good,conversationType:'unknown'}, {...good,reason:'Public conflict'}]){
      h.scope.recoverChatIdentityNotice(view);assert.equal(h.scope.blockedChatAction,blocked);
    }
    h.scope.recoverChatIdentityNotice(good);assert.equal(h.scope.blockedChatAction,null);assert.equal(h.node('#chat-action-notice').hidden,true);
  }
  for(const code of ['chinese-prohibited','translation-unavailable','caption-native-uncertain']){
    const h=harness();Object.assign(h.scope.currentView,{viewId:101,navigationRevision:7});
    const scope={accountId:'public',conversationId:'public-peer',conversationKey:'public-conversation'};
    await h.event({...scope,stage:'blocked',code,error:'Public nonidentity failure'});const blocked=h.scope.blockedChatAction;
    h.scope.recoverChatIdentityNotice({...scope,viewId:101,navigationRevision:7,conversationType:'private',reason:''});assert.equal(h.scope.blockedChatAction,blocked);
  }
});

test('没有聊天上下文显示待检测，不将旧通知账本状态当作聊天错误',()=>{
  const h=harness();h.scope.currentView.chatStatus=null;h.render();assert.match(h.node('#chat-status').textContent,/检测聊天页面/);
  h.scope.currentView.waActivity={state:'ready',reason:''};h.render();assert.equal(h.node('#chat-action-notice').hidden,true);assert.equal(h.node('#chat-status-summary').textContent,'待检测');
});

test('TG原生提醒故障精确可见且可重新检测，不把未检查的收发翻译保证为健康',()=>{
  for(const platform of ['telegram-k','telegram-z'])for(const locale of ['zh-CN','en-US']){
    const h=harness(platform);h.scope.state.settings.locale=locale;
    for(const reason of ['event-contract-unavailable','native-metadata-unavailable','native-unread-unavailable','origin-unconfirmed','reader-unavailable','module-not-declared','module-load-failed','context-contract-unavailable']){
      h.scope.currentView.telegramActivity={state:reason==='native-metadata-unavailable'?'waiting':'unavailable',reason};h.render();
      assert.equal(h.node('#chat-action-notice').hidden,false);assert.match(h.node('#chat-action-notice').textContent,locale==='en-US'?/unread synchronization is unavailable.*separate status indicators/:/未读同步暂不可用.*各自状态为准/);assert.doesNotMatch(h.node('#chat-action-notice').textContent,/remain available|仍可使用/);
      assert.equal(h.node('#telegram-arrival-recheck').hidden,false);assert.equal(h.node('#telegram-arrival-recheck').textContent,locale==='en-US'?'Check again':'重新检测');
      if(reason==='module-load-failed')assert.match(h.node('#chat-action-notice').textContent,locale==='en-US'?/cannot be retried in this document/:/本页内重试无法恢复/);
      if(reason==='module-not-declared')assert.match(h.node('#chat-action-notice').textContent,locale==='en-US'?/page version needs adapter support/:/需要适配当前网页版本/);
      assert.equal(h.node('#chat-status').dataset.canCompose,'true');
    }
    for(const reason of ['sync-pending','module-loading','reader-loading','native-initializing','login-required','inspection-paused','constructor']){h.scope.currentView.telegramActivity={state:'waiting',reason};h.render();assert.equal(h.node('#chat-action-notice').hidden,true);assert.equal(h.node('#telegram-arrival-recheck').hidden,true);}
    h.scope.currentView.telegramActivity={state:'ready',reason:''};h.render();assert.equal(h.node('#chat-action-notice').hidden,true);assert.equal(h.node('#chat-status').dataset.activityState,'ready');
    h.scope.currentView.telegramActivity={state:'unavailable',reason:'event-contract-unavailable'};h.account.isOff=true;h.render();assert.equal(h.node('#chat-action-notice').hidden,true);
  }
});

test('TG重新检测先确认草稿风险，仅刷新开始点击时仍被选中的账号；取消/切换/关闭/只读不刷新',async()=>{
  for(const outcome of ['confirm','cancel','switched','closed','read-only','modal-replaced']){
    const h=harness('telegram-z'),calls=[];let prompt;
    h.scope.currentView.telegramActivity={state:'unavailable',reason:'module-load-failed'};
    h.scope.confirmAction=async(title,message,callback,options)=>{prompt={title,message,callback,options};};h.scope.invoke=async(...args)=>calls.push(args);
    await h.scope.recheckTelegramActivity();assert.match(prompt.message,/清除.*草稿.*先保存/);assert.equal(calls.length,0,'button cannot refresh before explicit confirmation');
    if(outcome==='cancel')continue;
    if(outcome==='switched')h.scope.selectedAccount=()=>({...h.account,id:'another-account'});
    if(outcome==='closed')h.account.isOff=true;
    if(outcome==='read-only')h.scope.state.runtime.readOnlyInspection=true;
    let closed=0;await prompt.callback({isCurrent:()=>outcome!=='modal-replaced',closeIfCurrent:()=>{closed++;}});
    assert.equal(calls.length,outcome==='confirm'?1:0);assert.equal(closed,1);
    if(outcome==='confirm')assert.equal(JSON.stringify(calls),JSON.stringify([['navigate',{accountId:'public',command:'reload',requireOpen:true}]]));
  }
  for(const platform of ['whatsapp','telegram-k']){const h=harness(platform);h.scope.confirmAction=()=>{throw Error('No prompt for healthy/unsupported account');};await h.scope.recheckTelegramActivity();h.render();assert.equal(h.node('#telegram-arrival-recheck').hidden,true);}
});
test('保留发送错误与只读优先级，关闭账号、其他平台或未知原因不显示伪造恢复指引',()=>{
  const h=harness();h.scope.blockedChatAction={accountId:h.account.id,error:'Public send failure'};h.render();assert.match(h.node('#chat-action-notice').textContent,/^Public send failure$/);
  h.scope.state.runtime.readOnlyInspection=true;h.render();assert.match(h.node('#chat-action-notice').textContent,/只读/);
  h.scope.state.runtime.readOnlyInspection=false;h.scope.blockedChatAction=null;h.account.isOff=true;h.render();assert.equal(h.node('#chat-action-notice').hidden,true);
  h.account.isOff=false;h.scope.currentView.waActivity.reason='constructor';h.render();assert.equal(h.node('#chat-action-notice').hidden,true);
  const other=harness('telegram-k');other.render();assert.equal(other.node('#chat-action-notice').hidden,true);
});
test('退役的WA来信存储错误在中英文界面均无提示，不改变发送能力',()=>{
  for(const locale of ['zh-CN','en-US'])for(const reason of ['dedup-storage-unavailable','event-counter-overflow']){
    const h=harness();h.scope.state.settings.locale=locale;h.scope.currentView.waActivity.reason=reason;h.render();
    assert.equal(h.node('#chat-action-notice').hidden,true);assert.equal(h.node('#chat-status').dataset.canCompose,'true');
  }
});

test('附言执行恢复仅清同账号同会话同阶段错误，保留其他发送错误',async()=>{
  const h=harness();h.scope.currentView.waActivity={state:'ready'};const scope={accountId:'public',conversationId:'public-peer',conversationKey:'public-conversation',code:'caption-adapter-stage'};
  await h.event({...scope,stage:'blocked',error:'Public caption stage failure'});const blocked=h.scope.blockedChatAction;
  for(const extra of [{accountId:'other'},{conversationKey:'other'},{conversationId:'other'},{code:'caption-adapter-configure'}]){await h.event({...scope,...extra,stage:'caption-adapter-ready'});assert.equal(h.scope.blockedChatAction,blocked);}
  await h.event({...scope,stage:'caption-adapter-ready'});assert.equal(h.scope.blockedChatAction,null);
  await h.event({...scope,code:'caption-native-uncertain',stage:'blocked',error:'Native send result unknown'});const uncertain=h.scope.blockedChatAction;
  await h.event({...scope,stage:'caption-adapter-ready'});assert.equal(h.scope.blockedChatAction,uncertain);
});

test('空附言媒体的新尝试清同账号同聊天旧媒体错误，但不宣告送达或清除禁止中文',async()=>{
  const h=harness();h.scope.currentView.waActivity={state:'ready'};
  const scope={accountId:'public',conversationId:'public-peer',conversationKey:'public-conversation'};
  await h.event({...scope,stage:'blocked',code:'caption-prepare-failed',attemptId:'public-first-attempt',error:'Public previous attachment failure'});assert.equal(h.node('#chat-action-notice').hidden,false);
  await h.event({...scope,stage:'caption-attempt',attemptId:'public-second-attempt'});assert.equal(h.node('#chat-action-notice').hidden,true);assert.equal(h.scope.blockedChatAction,null);
  await h.event({...scope,stage:'blocked',code:'chinese-prohibited',error:'Public Han protection'});const blocked=h.scope.blockedChatAction;
  await h.event({...scope,stage:'caption-attempt',attemptId:'public-third-attempt'});assert.equal(h.scope.blockedChatAction,blocked);assert.match(h.node('#chat-action-notice').textContent,/Han protection/);
});
test('其他账号／会话媒体尝试和晚失败不误清、误显示当前聊天横条',async()=>{
  const h=harness();h.scope.currentView.waActivity={state:'ready'};const scope={accountId:'public',conversationId:'public-peer',conversationKey:'public-conversation'};
  await h.event({...scope,stage:'blocked',code:'caption-native-not-submitted',error:'Public current attachment failure'});const blocked=h.scope.blockedChatAction;
  for(const extra of [{accountId:'other-account'},{conversationId:'other-peer'},{conversationKey:'other-conversation'}]){
    await h.event({...scope,...extra,stage:'caption-attempt',attemptId:'public-next-attempt'});assert.equal(h.scope.blockedChatAction,blocked);
    await h.event({...scope,...extra,stage:'blocked',code:'caption-native-uncertain',error:'Public obsolete attachment failure'});assert.equal(h.scope.blockedChatAction,blocked);
  }
  assert.match(h.node('#chat-action-notice').textContent,/current attachment/);assert.doesNotMatch(h.node('#chat-action-notice').textContent,/obsolete/);
});
test('动态禁中文错误在没有聊天对象时仍显示，新动态尝试仅清自己的错误',async()=>{
  const h=harness();h.scope.currentView.waActivity={state:'ready'};h.scope.currentView.conversationId='';h.scope.currentView.conversationKey='';
  await h.event({stage:'status-blocked',accountId:'public',code:'chinese-prohibited',error:'动态附言含汉字，已阻止发布'});assert.match(h.node('#chat-action-notice').textContent,/动态附言/);assert.equal(h.scope.blockedChatAction.scope,'status');
  await h.event({stage:'status-attempt',accountId:'other'});assert.equal(h.node('#chat-action-notice').hidden,false);
  await h.event({stage:'status-attempt',accountId:'public'});assert.equal(h.node('#chat-action-notice').hidden,true);
  await h.event({stage:'blocked',accountId:'public',code:'caption-native-uncertain',conversationId:'',conversationKey:'',error:'普通聊天附件尚未确认'});const previous=h.scope.blockedChatAction;
  await h.event({stage:'status-attempt',accountId:'public'});assert.equal(h.scope.blockedChatAction,previous);assert.match(h.node('#chat-action-notice').textContent,/普通聊天/);
});

test('生产视图回调保留同文档账号级动态错误，聊天变化/新文档/切账号和关闭按各自作用域清理',async()=>{
  const h=harness(),other={...h.account,id:'other-public-account'},noop=()=>{};
  h.scope.microphonePermissions={refresh:noop};h.scope.serviceSettings={fill:noop};
  Object.assign(h.scope,{contextMenu:null,localeInitialized:true,accountUnread:new Map(),activePlatformFamily:'all',translationServiceKey:null,settingsDirty:true,lastSelectedId:'public',renderSnapshots:new Map(),
    renderChanged:key=>['selected-view','selected-state'].includes(key),renderSelectedAccount:()=>h.scope.renderChatActionNotice(),setText:(node,text)=>{node.textContent=text;},cancelPendingChat:async()=>{}});
  for(const key of ['renderSidebarApps','renderAccounts','renderToolLanguages','refreshContextMenu'])h.scope[key]=noop;
  h.scope.state.accounts=[h.account,other];h.scope.state.platforms=[];h.scope.currentView.waActivity={state:'ready'};h.scope.currentView.viewId='public-document-1';h.scope.currentView.navigationRevision=1;
  vm.runInNewContext(section('function selectedAccount()','function usesNativeWindow(')+section('function displayUnreadCount(','function renderSidebarApps('),h.scope);
  let onView;h.scope.window={free:{onView:callback=>{onView=callback;}}};
  vm.runInNewContext(section('    window.free.onView(view => {',"\n    updateState(await invoke('getState'))"),h.scope);
  await h.event({stage:'blocked',accountId:'public',conversationId:'public-peer',conversationKey:'public-conversation',code:'context-loading',error:'公开会话配置待就绪'});
  const identityError=h.scope.blockedChatAction,changed=h.scope.renderChanged;
  h.scope.renderChanged=()=>false;
  onView({accountId:other.id,viewId:'public-document-1',navigationRevision:1,conversationId:'public-peer',conversationKey:'public-conversation',conversationType:'private',reason:''});
  assert.equal(h.scope.blockedChatAction,identityError);
  onView({accountId:'public',viewId:'public-document-1',navigationRevision:1,conversationId:'public-peer',conversationKey:'public-conversation',conversationType:'private',reason:''});
  assert.equal(h.scope.blockedChatAction,null);assert.equal(h.node('#chat-action-notice').hidden,true,'即便界面快照去重，恢复事件也立即清除旧横条');
  h.scope.renderChanged=changed;
  await h.event({stage:'status-blocked',accountId:'public',code:'chinese-prohibited',error:'公开动态被禁止中文拦截'});
  const statusError=h.scope.blockedChatAction;
  onView({accountId:'public',conversationKey:'public-restored-chat'});
  assert.equal(h.scope.blockedChatAction,statusError);assert.equal(h.node('#chat-action-notice').hidden,false);
  onView({accountId:other.id,conversationKey:'foreign-chat'});
  assert.equal(h.scope.blockedChatAction,statusError);assert.equal(h.scope.currentView.conversationKey,'public-restored-chat');
  onView({accountId:'public',viewId:'public-document-1',navigationRevision:1,conversationKey:'public-same-document-chat'});
  assert.equal(h.scope.blockedChatAction,statusError);assert.equal(h.node('#chat-action-notice').hidden,false);
  onView({accountId:'public',viewId:'public-document-2',navigationRevision:2});
  assert.equal(h.scope.blockedChatAction,null);assert.equal(h.node('#chat-action-notice').hidden,true);
  h.scope.blockedChatAction={accountId:'public',code:'caption-native-not-submitted',error:'公开聊天附件错误'};
  onView({accountId:'public',conversationKey:'public-next-chat'});
  assert.equal(h.scope.blockedChatAction,null);assert.equal(h.node('#chat-action-notice').hidden,true);
  await h.event({stage:'status-blocked',accountId:'public',code:'chinese-prohibited',error:'公开动态被禁止中文拦截'});
  h.scope.updateState({...h.scope.state,selectedId:other.id});
  assert.equal(h.scope.blockedChatAction,null);assert.equal(h.node('#chat-action-notice').hidden,true);
  h.scope.updateState({...h.scope.state,selectedId:'public'});
  await h.event({stage:'status-blocked',accountId:'public',code:'chinese-prohibited',error:'公开动态被禁止中文拦截'});
  const closed={...h.account,isOff:true};
  h.scope.updateState({...h.scope.state,accounts:[closed,other]});
  assert.equal(h.scope.blockedChatAction,null);assert.equal(h.node('#chat-action-notice').hidden,true);
  const previous=h.scope.blockedChatAction;
  await h.event({stage:'status-blocked',accountId:'public',code:'chinese-prohibited',error:'已关闭账号的晚到动态错误'});
  assert.equal(h.scope.blockedChatAction,previous);assert.equal(h.node('#chat-action-notice').hidden,true);
  h.scope.updateState({...h.scope.state,accounts:[h.account,other]});
  assert.equal(h.scope.blockedChatAction,null);assert.equal(h.node('#chat-action-notice').hidden,true);
});
