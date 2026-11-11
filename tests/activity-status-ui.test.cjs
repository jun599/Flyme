'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');
function section(a,b){const first=source.indexOf(a),last=source.indexOf(b,first);assert.ok(first>=0&&last>first);return source.slice(first,last);}
function harness(platform='whatsapp'){
  const nodes=new Map(),node=s=>{if(!nodes.has(s))nodes.set(s,{textContent:'',hidden:true,dataset:{}});return nodes.get(s);};
  const account={id:'public',platform,isOff:false,translation:{incoming:true}},scope={selectedAccount:()=>account,currentView:{conversationId:'public-peer',conversationKey:'public-conversation',waActivity:{state:'unavailable',reason:'dedup-capacity-reached',messagesReady:false,connection:{state:'connected'}},chatStatus:{supported:true,canRead:true,canCompose:true,translatedCount:0}},state:{selectedId:'public',runtime:{readOnlyInspection:false},settings:{translation:{provider:'google'}}},blockedChatAction:null,$:node,scheduleView(){},effectiveTranslation:()=>({provider:'google',group:true}),conversation:()=>({kind:'private'}),workspaceVisible:()=>true,toast(){}};
  vm.runInNewContext(section('function messageActivityNotice(','function renderSelectedAccount(')+section('function renderChatStatus(','function renderTranslationProviderFields(')+section('async function handleChatEvent(','function setTranslationPanel('),scope);
  return{scope,account,node,render(){scope.renderChatActionNotice();scope.renderChatStatus();},event:event=>scope.handleChatEvent(event)};
}
test('Socket仍connected时两种WA均明确提示提醒检测暂停，保持聊天输入能力独立',()=>{
  for(const platform of ['whatsapp','whatsapp-pure']){const h=harness(platform);h.render();assert.equal(h.node('#chat-action-notice').hidden,false);assert.match(h.node('#chat-action-notice').textContent,/安全上限.*刷新窗口/);assert.match(h.node('#chat-status-summary').textContent,/暂停/);assert.equal(h.node('#chat-status').dataset.activityState,'unavailable');assert.equal(h.node('#chat-status').dataset.canCompose,'true');}
});
test('没有聊天上下文仍显示失败；新文档ready才清提示，不将暂停改写为无消息',()=>{
  const h=harness();h.scope.currentView.chatStatus=null;h.render();assert.match(h.node('#chat-status').textContent,/暂停/);
  h.scope.currentView.waActivity={state:'ready',reason:'',messagesReady:true};h.render();assert.equal(h.node('#chat-action-notice').hidden,true);assert.equal(h.node('#chat-status-summary').textContent,'待检测');
});

test('TG原生提醒接口故障有可见状态，普通初始化等待不误报，恢复后清理且不影响翻译和输入',()=>{
  for(const platform of ['telegram-k','telegram-z'])for(const locale of ['zh-CN','en-US']){
    const h=harness(platform);h.scope.state.settings.locale=locale;
    for(const reason of ['event-contract-unavailable','native-metadata-unavailable','dedup-capacity-reached','pending-capacity-reached','event-counter-overflow','origin-unconfirmed']){
      h.scope.currentView.telegramActivity={state:reason==='native-metadata-unavailable'?'waiting':'unavailable',reason};h.render();
      assert.equal(h.node('#chat-action-notice').hidden,false);assert.match(h.node('#chat-action-notice').textContent,locale==='en-US'?/alerts are paused.*messaging and translation remain available/:/提醒检测已暂停.*消息收发和翻译仍可使用/);
      assert.equal(h.node('#chat-status').dataset.canCompose,'true');
    }
    for(const reason of ['sync-pending','module-loading','login-required','inspection-paused','constructor']){h.scope.currentView.telegramActivity={state:'waiting',reason};h.render();assert.equal(h.node('#chat-action-notice').hidden,true);}
    h.scope.currentView.telegramActivity={state:'ready',reason:''};h.render();assert.equal(h.node('#chat-action-notice').hidden,true);assert.equal(h.node('#chat-status').dataset.activityState,'ready');
    h.scope.currentView.telegramActivity={state:'unavailable',reason:'event-contract-unavailable'};h.account.isOff=true;h.render();assert.equal(h.node('#chat-action-notice').hidden,true);
  }
});
test('保留发送错误与只读优先级，关闭账号、其他平台或未知原因不显示伪造恢复指引',()=>{
  const h=harness();h.scope.blockedChatAction={accountId:h.account.id,error:'Public send failure'};h.render();assert.match(h.node('#chat-action-notice').textContent,/Public send failure.*暂停/);
  h.scope.state.runtime.readOnlyInspection=true;h.render();assert.match(h.node('#chat-action-notice').textContent,/只读/);
  h.scope.state.runtime.readOnlyInspection=false;h.scope.blockedChatAction=null;h.account.isOff=true;h.render();assert.equal(h.node('#chat-action-notice').hidden,true);
  h.account.isOff=false;h.scope.currentView.waActivity.reason='constructor';h.render();assert.equal(h.node('#chat-action-notice').hidden,true);
  const other=harness('telegram-k');other.render();assert.equal(other.node('#chat-action-notice').hidden,true);
});
test('来信存储与计数失败中英文均明确暂停，不将平台输入和翻译误报为停止',()=>{
  for(const locale of ['zh-CN','en-US'])for(const reason of ['dedup-storage-unavailable','event-counter-overflow']){
    const h=harness();h.scope.state.settings.locale=locale;h.scope.currentView.waActivity.reason=reason;h.render();
    assert.equal(h.node('#chat-action-notice').hidden,false);const text=h.node('#chat-action-notice').textContent;
    assert.match(text,locale==='en-US'?/alerts are paused/:/提醒检测已暂停/);assert.match(text,locale==='en-US'?/Platform messaging and translation remain available/:/平台消息收发和翻译仍可使用/);
    assert.equal(h.node('#chat-status').dataset.canCompose,'true');assert.equal(h.node('#chat-status').dataset.activityState,'unavailable');
  }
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
