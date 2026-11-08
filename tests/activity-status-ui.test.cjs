'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');
function section(a,b){const first=source.indexOf(a),last=source.indexOf(b,first);assert.ok(first>=0&&last>first);return source.slice(first,last);}
function harness(platform='whatsapp'){
  const nodes=new Map(),node=s=>{if(!nodes.has(s))nodes.set(s,{textContent:'',hidden:true,dataset:{}});return nodes.get(s);};
  const account={id:'public',platform,isOff:false,translation:{incoming:true}},scope={selectedAccount:()=>account,currentView:{waActivity:{state:'unavailable',reason:'dedup-capacity-reached',messagesReady:false,connection:{state:'connected'}},chatStatus:{supported:true,canRead:true,canCompose:true,translatedCount:0}},state:{runtime:{readOnlyInspection:false},settings:{translation:{provider:'google'}}},blockedChatAction:null,$:node,scheduleView(){},effectiveTranslation:()=>({provider:'google',group:true}),conversation:()=>({kind:'private'})};
  vm.runInNewContext(section('function messageActivityNotice(','function renderSelectedAccount(')+section('function renderChatStatus(','function renderTranslationProviderFields('),scope);
  return{scope,account,node,render(){scope.renderChatActionNotice();scope.renderChatStatus();}};
}
test('Socket仍connected时两种WA均明确提示提醒检测暂停，保持聊天输入能力独立',()=>{
  for(const platform of ['whatsapp','whatsapp-pure']){const h=harness(platform);h.render();assert.equal(h.node('#chat-action-notice').hidden,false);assert.match(h.node('#chat-action-notice').textContent,/安全上限.*刷新窗口/);assert.match(h.node('#chat-status-summary').textContent,/暂停/);assert.equal(h.node('#chat-status').dataset.activityState,'unavailable');assert.equal(h.node('#chat-status').dataset.canCompose,'true');}
});
test('没有聊天上下文仍显示失败；新文档ready才清提示，不将暂停改写为无消息',()=>{
  const h=harness();h.scope.currentView.chatStatus=null;h.render();assert.match(h.node('#chat-status').textContent,/暂停/);
  h.scope.currentView.waActivity={state:'ready',reason:'',messagesReady:true};h.render();assert.equal(h.node('#chat-action-notice').hidden,true);assert.equal(h.node('#chat-status-summary').textContent,'待检测');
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
