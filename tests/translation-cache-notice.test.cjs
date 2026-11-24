'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8'),renderer=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');
test('持久缓存失败只报告缓存警告和安全错误码，恢复才清除，不误报服务失败',()=>{
  const start=source.indexOf('function onTranslationCacheState('),end=source.indexOf('function requireTaskMedia(',start),codeStart=source.indexOf('function diagnosticErrorCode('),codeEnd=source.indexOf('\n}',codeStart)+2,events=[];
  let states=0;const scope={translationCacheWarning:'',translationCacheFailureCode:'',translationCacheErrors:new Map(),quitting:false,recordDiagnostic:(...args)=>events.push(args),sendState:()=>states++};
  vm.runInNewContext(source.slice(codeStart,codeEnd)+source.slice(start,end),scope);
  scope.onTranslationCacheState(Object.assign(Error('private-path private-content'),{code:'ENOSPC'}));assert.match(scope.translationCacheWarning,/译文已显示.*ENOSPC/);assert.doesNotMatch(scope.translationCacheWarning,/private-/);assert.equal(events[0][1],'translation-cache-save-failed');assert.equal(states,1);
  scope.onTranslationCacheState(Object.assign(Error('private-detail'),{code:'ENOSPC'}));assert.equal(states,1);assert.equal(events.length,1);
  scope.onTranslationCacheState(null);assert.equal(scope.translationCacheWarning,'');assert.equal(states,2);assert.equal(events[1][1],'translation-cache-save-recovered');assert.equal(events.some(row=>row[1]==='service-failed'),false);assert.equal(JSON.stringify(events).includes('private-'),false);
  scope.quitting=true;scope.onTranslationCacheState(Error('private-failure'));assert.equal(states,2);assert.match(scope.translationCacheWarning,/缓存保存失败/);
});
test('工作区同时保留发送拦截提示和缓存错误，恢复后移除缓存提示',()=>{
  const start=renderer.indexOf('function renderChatActionNotice()'),end=renderer.indexOf('function renderAutoTranslationToggle(',start),text={textContent:''},retry={textContent:'',hidden:true},element={hidden:true};let layouts=0;
  Object.defineProperty(element,'textContent',{get:()=>text.textContent+(retry.hidden?'':retry.textContent)});
  const nodes={'#chat-action-notice':element,'#chat-action-notice-text':text,'#telegram-arrival-recheck':retry};
  const scope={$:selector=>nodes[selector],selectedAccount:()=>({id:'public-account',platform:'whatsapp'}),state:{runtime:{translationCacheWarning:'译文已显示，本地缓存保存失败（ENOSPC）'}},blockedChatAction:{accountId:'public-account',error:'禁止发送汉字'},messageActivityNotice:()=>'',scheduleView:()=>layouts++};
  vm.runInNewContext(renderer.slice(start,end),scope);scope.renderChatActionNotice();assert.equal(element.hidden,false);assert.match(element.textContent,/禁止发送汉字.*缓存保存失败/);assert.equal(layouts,1);
  scope.state.runtime.translationCacheWarning='';scope.renderChatActionNotice();assert.equal(element.textContent,'禁止发送汉字');scope.blockedChatAction=null;scope.renderChatActionNotice();assert.equal(element.hidden,true);
  assert.equal(retry.hidden,true,'普通WA缓存错误不显示Telegram重新检测按钮');
  assert.match(renderer,/state\.runtime\?\.translationCacheWarning\]\)\)renderSelectedAccount\(\)/);assert.match(source,/onCacheState:error=>onTranslationCacheState\(error\)/);
});
