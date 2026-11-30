'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const tick=()=>new Promise(setImmediate);
function production(name){
  const start=source.search(new RegExp('^(?:async )?function '+name+'\\(','m'));assert.ok(start>=0,name);
  const rest=source.slice(start),end=rest.slice(1).search(/\n(?:async )?function /);
  return end<0?rest:rest.slice(0,end+1);
}
function harness({invoke=async()=>({ok:true}),panel=false,aiLoaded=true}={}){
  const nodes=new Map(),calls=[],updates=[],toasts=[],effects=[];
  function node(id){if(!nodes.has(id)){const classes=new Set(id==='page-workspace'?['active']:[]);nodes.set(id,{id,hidden:id.startsWith('page-')&&id!=='page-workspace',open:false,value:'public untouched draft',dataset:{},classList:{toggle(name,enabled){if(enabled)classes.add(name);else classes.delete(name);},remove(...names){names.forEach(name=>classes.delete(name));},contains:name=>classes.has(name)},getBoundingClientRect:()=>({x:20,y:150,width:800,height:500}),close(){this.open=false;},showModal(){this.open=true;},removeAttribute(){},focus(){effects.push('focus:'+id);},scrollIntoView(){effects.push('scroll:'+id);}});}return nodes.get(id);}
  const pages=['home','workspace','replies','settings','about','ai'],buttons=pages.map(page=>Object.assign(node('nav-'+page),{dataset:{page}}));
  const scope={window:{free:{invoke:async(action,input)=>{calls.push({action,input});return invoke(action,input);}}},document:{hidden:false},console,updates,toasts,effects,pageNames:Object.fromEntries(pages.map(page=>[page,page])),t:value=>value,errorMessage:error=>error.message||String(error),toast:(...args)=>toasts.push(args),escapeHTML:value=>String(value),ui:parts=>parts[0],closeContextMenu:()=>effects.push('close-menu'),renderSidebarApps(){},renderAccounts:()=>effects.push('accounts'),scheduleView(){},resetPlatformFilters:()=>effects.push('reset-filters'),loadAIHistory:async()=>effects.push('load-ai'),conversation:()=>({key:'public-key'}),requireCurrentAccount(){},closeModal:()=>node('modal').close(),getPlatform:id=>({name:id}),
    $:selector=>node(selector.replace(/^[#.]/,'')),$$:selector=>selector==='.page'?pages.map(page=>node('page-'+page)):selector==='[data-page]'?buttons:[]};
  vm.createContext(scope);
  vm.runInContext(`let currentPage='workspace',pageSerial=0,chatRequest=null,modalSerial=0,modalActive=false,accountGroupPrompt=null,contextMenu=null,activePlatformFamily='all',aiLoaded=${aiLoaded};let state={accounts:[{id:'public-account',platform:'demo',name:'Public fixture'}],selectedId:'public-account',settings:{helperStyle:'${panel?'panel':'page'}'}};function updateState(next){state=next;updates.push(next);}\n`+
    ['invoke','mutate','run','selectedAccount','usesNativeWindow','isAIPanel','workspaceVisible','viewPayload','syncView','setPage','showModal','finishModal','cancelPendingChat','showWorkspace','fillDraft','openWorkspaceTools','confirmCloseWindow','confirmCloseAllWindows'].map(production).join('\n')+
    `\nthis.inspect=()=>({currentPage,pageSerial,chatRequest,modalSerial,modalActive,activePlatformFamily,visible:viewPayload().visible,state,pages:Object.fromEntries(${JSON.stringify(pages)}.map(page=>[page,{hidden:$('#page-'+page).hidden,active:$('#page-'+page).classList.contains('active')}]))});this.pending=()=>{chatRequest={requestId:'public-request',accountId:'public-account'};$('#modal').open=true;modalActive=true;};this.replaceModal=()=>{$('#modal').open=true;modalActive=true;modalSerial++;};`,scope);
  const sidebar=source.split('\n').find(line=>line.includes("$('#sidebar-apps').onclick = run("));
  const navigation=source.split('\n').find(line=>line.includes("$$('[data-page]').forEach(button => { button.onclick = run("));
  assert.ok(sidebar&&navigation);vm.runInContext(sidebar+'\n'+navigation,scope);
  return{scope,calls,updates,toasts,effects,node,buttons,inspect:()=>scope.inspect(),clickPage:page=>buttons.find(button=>button.dataset.page===page).onclick({}),clickPlatform:platform=>node('sidebar-apps').onclick({target:{closest:()=>({dataset:{platformFamily:platform}})}})};
}
function visible(h,page){const state=h.inspect();assert.equal(state.currentPage,page);for(const[name,value]of Object.entries(state.pages)){assert.equal(value.hidden,name!==page);assert.equal(value.active,name===page);}}

test('群发弹窗的隐藏请求不等待旧账号准备，旧回执结束不关闭或盖住弹窗',async()=>{
  const gate=deferred(),h=harness({invoke:(action,input)=>action==='showView'&&input.visible?gate.promise:Promise.resolve({ok:true})});
  const old=h.scope.syncView();await tick();
  const opening=h.scope.showModal('群发','公开加载提示');await tick();
  assert.deepEqual(h.calls.filter(call=>call.action==='showView').map(call=>call.input.visible),[true,false]);
  assert.equal(await opening,true);assert.equal(h.node('modal').open,true);assert.equal(h.inspect().visible,false);
  gate.resolve({ok:true});await old;assert.equal(h.node('modal').open,true);assert.equal(h.inspect().modalActive,true);
});

test('旧账号准备期间可关闭并重新打开弹窗，下一次显隐不被过期请求排队',async()=>{
  const gate=deferred();let held=false;const h=harness({invoke:(action,input)=>{if(action==='showView'&&input.visible&&!held){held=true;return gate.promise;}return Promise.resolve({ok:true});}});
  const old=h.scope.syncView();await tick();await h.scope.showModal('群发','公开提示');
  h.scope.finishModal();await h.scope.syncView();await h.scope.showModal('另一次群发','新公开提示');
  assert.equal(h.node('modal').open,true);assert.equal(h.inspect().modalActive,true);
  assert.deepEqual(h.calls.filter(call=>call.action==='showView').map(call=>call.input.visible),[true,false,true,false]);
  gate.resolve({ok:true});await old;assert.equal(h.node('modal').open,true);assert.equal(h.node('modal-content').innerHTML,'新公开提示');
});

for(const page of ['settings','about','ai'])test('真实侧栏绑定：平台选择慢回执不能覆盖后选'+page,async()=>{
  const gate=deferred(),h=harness({invoke:action=>action==='selectPlatform'?gate.promise:Promise.resolve({ok:true})});
  const first=h.clickPlatform('demo');assert.equal(h.calls[0].action,'selectPlatform');
  await h.clickPage(page);visible(h,page);
  gate.resolve({accounts:[{id:'public-account',platform:'demo'}],selectedId:'public-account',settings:{helperStyle:'page'}});await first;
  visible(h,page);assert.equal(h.updates.length,0);assert.deepEqual(h.toasts,[]);
});
test('后一次同页意图也取代等待中的平台导航，平台间乱序回执保留最新筛选',async()=>{
  const gates=[deferred(),deferred()],h=harness({invoke:(action,input)=>action==='selectPlatform'?gates[input.platform==='demo'?0:1].promise:Promise.resolve({ok:true})});
  const first=h.clickPlatform('demo'),second=h.clickPlatform('custom');gates[1].resolve({ok:true});await second;visible(h,'workspace');
  gates[0].resolve({ok:true});await first;visible(h,'workspace');assert.equal(h.inspect().activePlatformFamily,'custom');
  const thirdGate=deferred(),same=harness({invoke:action=>action==='selectPlatform'?thirdGate.promise:Promise.resolve({ok:true})});const third=same.clickPlatform('demo');await same.scope.setPage('workspace');thirdGate.resolve({ok:true});await third;assert.equal(same.inspect().pageSerial,2);visible(same,'workspace');
});
test('侧栏切换被原生窗口拒绝时保留已提交的平台、账号和筛选词',async()=>{
  const hide=deferred();
  const signal={accounts:[{id:'signal-1',platform:'signal'}],settings:{},currentPlatform:'signal',selectedId:'signal-1'};
  const h=harness({invoke:async(action,{platform})=>{
    if(action==='selectPlatform')return platform==='signal'?signal:hide.promise;
    return {ok:true};
  }});
  await h.clickPlatform('signal');
  h.node('account-search').value='current filter';
  const attempt=h.clickPlatform('whatsapp');
  for(const phase of ['pending','rejected']){
    if(phase==='rejected'){hide.reject(Error('Signal window did not hide'));await attempt;}
    assert.equal(h.inspect().activePlatformFamily,'signal',phase);
    assert.equal(h.inspect().state.selectedId,'signal-1',phase);
    assert.equal(h.node('account-search').value,'current filter',phase);
  }
  assert.match(h.toasts[0][0],/did not hide/);
});
test('旧平台切换迟到报错时不会回滚后来已打开的平台与账号',async()=>{
  const old=deferred();
  const latest={accounts:[{id:'wa-1',platform:'whatsapp'}],settings:{},currentPlatform:'whatsapp',selectedId:'wa-1'};
  const h=harness({invoke:async(action,{platform})=>{
    if(action==='selectPlatform')return platform==='signal'?old.promise:latest;
    return {ok:true};
  }});
  const attempt=h.clickPlatform('signal');
  await h.clickPlatform('whatsapp');
  old.reject(Error('late failure'));await attempt;
  assert.equal(h.inspect().activePlatformFamily,'whatsapp');assert.equal(h.inspect().state.selectedId,'wa-1');
  assert.match(h.toasts[0][0],/late failure/);
});
test('两平台都已在主进程执行时，较早的状态回执不能回退较新的账号和当前平台',async()=>{
  const gate=deferred(),accounts=[{id:'public-demo',platform:'demo'},{id:'public-custom',platform:'custom-app'}];let mainState;
  const snapshot=platform=>({accounts,settings:{helperStyle:'page'},currentPlatform:platform,selectedId:platform==='demo'?'public-demo':'public-custom'});
  const h=harness({invoke:(action,input)=>{if(action!=='selectPlatform')return Promise.resolve({ok:true});mainState=snapshot(input.platform);return input.platform==='demo'?gate.promise:Promise.resolve(mainState);}});
  const older=h.clickPlatform('demo');await h.clickPlatform('custom-app');assert.equal(h.inspect().state.selectedId,mainState.selectedId);gate.resolve(snapshot('demo'));await older;
  visible(h,'workspace');assert.equal(h.inspect().activePlatformFamily,'custom-app');assert.equal(mainState.selectedId,'public-custom');assert.equal(h.inspect().state.selectedId,mainState.selectedId);assert.equal(h.inspect().state.currentPlatform,mainState.currentPlatform);
});
test('过期导航mutate仍返回实际业务结果，普通业务mutate继续应用其状态',async()=>{
  const gate=deferred(),result={accounts:[{id:'public-result',platform:'demo'}],settings:{},selectedId:'public-result'},h=harness({invoke:action=>action==='ownedMutation'?gate.promise:Promise.resolve(result)});
  vm.runInContext("this.ownedMutation=()=>mutate('ownedMutation',{},++pageSerial);",h.scope);const old=h.scope.ownedMutation();await h.clickPage('about');gate.resolve(result);assert.equal(await old,result);visible(h,'about');assert.equal(h.updates.length,0);assert.equal(await h.scope.mutate('ordinaryMutation',{}),result);assert.equal(h.updates.length,1);
});
test('真实账号列表选择和重新打开也取代较早选择的状态回执',async()=>{
  for(const [selector,field,action]of [['[data-select-account]','selectAccount','selectAccount'],['[data-resume-account]','resumeAccount','resumeAccount']]){
    const gate=deferred(),accounts=[{id:'public-first',platform:'demo'},{id:'public-latest',platform:'demo'}],snapshot=id=>({accounts,settings:{},selectedId:id,currentPlatform:'demo'});
    const h=harness({invoke:(name,input)=>name===action?(input.id==='public-first'?gate.promise:Promise.resolve(snapshot(input.id))):Promise.resolve({ok:true})});
    const begin=source.indexOf("  $('#account-list').onclick = run(async event => {"),end=source.indexOf("  $('#account-list').onkeydown",begin);assert.ok(begin>0&&end>begin);h.scope.selectedDragAccounts=new Set();vm.runInContext(source.slice(begin,end),h.scope);
    const click=id=>h.node('account-list').onclick({target:{closest:query=>query===selector?{dataset:{[field]:id}}:null}});
    const first=click('public-first');await click('public-latest');gate.resolve(snapshot('public-first'));await first;assert.equal(h.inspect().state.selectedId,'public-latest');assert.equal(h.updates.length,1);
  }
});
test('取消回执延迟或失败均不覆盖新页面，不重复取消、不清空草稿或关闭后来的弹窗',async()=>{
  for(const fail of [false,true]){
    const gate=deferred(),h=harness({invoke:action=>action==='confirmChatSend'?gate.promise:Promise.resolve({ok:true})});h.scope.pending();
    const old=h.clickPage('settings');assert.equal(h.inspect().chatRequest,null);assert.equal(h.node('modal').open,false);
    await h.clickPage('about');h.scope.replaceModal();const serial=h.inspect().modalSerial;
    if(fail)gate.reject(Error('public cancellation failure'));else gate.resolve({ok:true});await old;
    visible(h,'about');assert.equal(h.node('modal').open,true);assert.equal(h.inspect().modalSerial,serial);assert.equal(h.node('message').value,'public untouched draft');
    assert.deepEqual(h.calls.filter(call=>call.action==='confirmChatSend').map(call=>call.input.action),['cancel']);
    assert.equal(h.toasts.length,fail?1:0);if(fail)assert.match(h.toasts[0][0],/public cancellation failure/);
  }
});

test('切换普通页面立即完成，不等待旧草稿的网页取消回执',async()=>{
  const gate=deferred(),h=harness({invoke:action=>action==='confirmChatSend'?gate.promise:Promise.resolve({ok:true})});h.scope.pending();
  let finished=false;const navigation=h.clickPage('settings').then(()=>{finished=true;});
  try{
    await tick();assert.equal(finished,true,'settings navigation must finish while cancellation is pending');
    visible(h,'settings');assert.equal(h.inspect().chatRequest,null);assert.equal(h.node('modal').open,false);
    assert.deepEqual(h.calls.filter(call=>call.action==='confirmChatSend').map(call=>call.input.action),['cancel']);
    assert.equal(h.node('message').value,'public untouched draft');
  }finally{gate.resolve({ok:true});await navigation;}
});

test('打开普通弹窗立即完成，取消旧确认失败也不关闭新弹窗',async()=>{
  const gate=deferred(),h=harness({invoke:action=>action==='confirmChatSend'?gate.promise:Promise.resolve({ok:true})});h.scope.pending();
  let finished=false;const opening=h.scope.showModal('Public new dialog','Public new content').then(result=>{finished=result;});
  try{
    await tick();assert.equal(finished,true,'new dialog must open while cancellation is pending');
    assert.equal(h.inspect().chatRequest,null);assert.equal(h.node('modal').open,true);assert.equal(h.node('modal-content').innerHTML,'Public new content');
    const serial=h.inspect().modalSerial;gate.reject(Error('PUBLIC_CANCEL_NOT_CONFIRMED'));await tick();
    assert.equal(h.inspect().modalSerial,serial);assert.equal(h.node('modal').open,true);assert.equal(h.node('modal-content').innerHTML,'Public new content');
    assert.match(h.toasts[0][0],/PUBLIC_CANCEL_NOT_CONFIRMED/);assert.equal(h.node('message').value,'public untouched draft');
  }finally{gate.resolve({ok:true});await opening;}
});

test('已取消确认的迟到译文与取消事件不重新打开确认或关闭新弹窗',async()=>{
  const gate=deferred(),h=harness({invoke:action=>action==='confirmChatSend'?gate.promise:Promise.resolve({ok:true})});h.scope.pending();
  h.scope.renderChatDialog=()=>h.effects.push('render-old-chat');vm.runInContext(production('handleChatEvent'),h.scope);
  const cancellation=h.scope.cancelPendingChat();await h.scope.showModal('Public new dialog','Public new content');const serial=h.inspect().modalSerial;
  for(const stage of ['ready','error','cancelled','cancel-failed'])await h.scope.handleChatEvent({stage,requestId:'public-request',accountId:'public-account',text:'Public late translation',error:'PUBLIC_LATE_CANCEL_FAILURE'});
  assert.equal(h.inspect().chatRequest,null);assert.equal(h.inspect().modalSerial,serial);assert.equal(h.node('modal').open,true);assert.equal(h.node('modal-content').innerHTML,'Public new content');assert.equal(h.effects.includes('render-old-chat'),false);
  assert.equal(h.toasts.length,1);assert.match(h.toasts[0][0],/PUBLIC_LATE_CANCEL_FAILURE/);
  gate.resolve({ok:true});await cancellation;
});

test('取消与已开始的提交竞态保留真实结果，旧提交完成不抢回或关闭新弹窗',async()=>{
  for(const fail of [false,true]){
    const cancel=deferred(),submit=deferred(),h=harness({invoke:(action,input)=>action==='confirmChatSend'?(input.action==='cancel'?cancel.promise:submit.promise):Promise.resolve({ok:true})});h.scope.pending();
    h.scope.modalError=()=>{throw Error('old submit must not write into new modal');};vm.runInContext(production('submitChatSend'),h.scope);
    const sending=h.scope.submitChatSend('send');assert.equal(h.inspect().chatRequest.busy,true);
    const cancelling=h.scope.cancelPendingChat();await h.scope.showModal('Public new dialog','Public new content');const serial=h.inspect().modalSerial;
    if(fail)submit.reject(Error('PUBLIC_SUBMISSION_NOT_CONFIRMED'));else submit.resolve({ok:true});await sending;
    cancel.reject(Error('PUBLIC_CANCEL_NOT_CONFIRMED'));await cancelling;
    assert.equal(h.inspect().chatRequest,null);assert.equal(h.inspect().modalSerial,serial);assert.equal(h.node('modal').open,true);assert.equal(h.node('modal-content').innerHTML,'Public new content');assert.equal(h.node('message').value,'public untouched draft');
    assert.deepEqual(h.calls.filter(call=>call.action==='confirmChatSend').map(call=>call.input.action),['send','cancel']);
    assert.match(h.toasts[0][0],fail?/PUBLIC_SUBMISSION_NOT_CONFIRMED/:/已提交到网页/);assert.match(h.toasts[1][0],/PUBLIC_CANCEL_NOT_CONFIRMED/);
  }
});
test('旧页面等待隐藏网页时被新导航取代；立即提交最新可见性且实际IPC失败仍报错',async()=>{
  for(const fail of [false,true]){
    const gate=deferred();let shows=0;const h=harness({invoke:action=>action==='showView'&&++shows===1?gate.promise:Promise.resolve({ok:true})});
    const old=h.clickPage('settings');await tick();assert.equal(h.calls[0].input.visible,false);
    await h.clickPage('workspace');visible(h,'workspace');const latest=h.scope.syncView();
    if(fail)gate.reject(Error('public hide failure'));else gate.resolve({ok:true});await Promise.all([old,latest]);
    visible(h,'workspace');assert.equal(h.calls.filter(call=>call.action==='showView').at(-1).input.visible,true);
    assert.equal(h.toasts.length,fail?1:0);if(fail)assert.match(h.toasts[0][0],/public hide failure/);
  }
});
test('已被取代的平台选择失败继续由真实run显示，不静默吞错',async()=>{
  const gate=deferred(),h=harness({invoke:action=>action==='selectPlatform'?gate.promise:Promise.resolve({ok:true})});const old=h.clickPlatform('demo');await h.clickPage('about');gate.reject(Error('public selection failure'));await old;visible(h,'about');assert.match(h.toasts[0][0],/public selection failure/);
});
test('填入草稿的慢回执保留业务结果但不能把新设置页拉回工作区',async()=>{
  const gate=deferred(),h=harness({invoke:action=>action==='fillChatDraft'?gate.promise:Promise.resolve({ok:true})});const old=h.scope.fillDraft('public fixture');await h.clickPage('settings');gate.resolve({ok:true});await old;visible(h,'settings');assert.equal(h.calls.filter(call=>call.action==='fillChatDraft').length,1);assert.match(h.toasts[0][0],/已插入当前草稿/);
});
test('账号菜单在选择IPC之前保留导航意图，较晚的新页面不被进入账号续体覆盖',async()=>{
  const gate=deferred(),h=harness({invoke:action=>action==='selectAccount'?gate.promise:Promise.resolve({ok:true})});
  const binding=source.split('\n').find(line=>line.includes("bind('menu-open',"));assert.ok(binding);
  h.scope.account={isOff:false,platform:'demo'};h.scope.id='public-account';h.scope.bind=(key,action)=>h.scope.menuOpen=action;vm.runInContext(binding,h.scope);
  const old=h.scope.menuOpen();await h.clickPage('about');gate.resolve({ok:true});await old;visible(h,'about');assert.equal(h.calls.filter(call=>call.action==='selectPlatform').length,0);
});
test('工具设置导航被取代后不再滚动或聚焦隐藏页面',async()=>{
  const gate=deferred(),h=harness({invoke:action=>action==='showView'?gate.promise:Promise.resolve({ok:true})});const old=h.scope.openWorkspaceTools('public-account',true);await tick();await h.scope.setPage('workspace');gate.resolve({ok:true});await old;visible(h,'workspace');assert.equal(h.effects.some(value=>value.startsWith('scroll:')||value.startsWith('focus:')),false);
});
test('关闭最后账号的慢操作完成后仍保留较新的页面',async()=>{
  const gate=deferred(),h=harness({invoke:action=>action==='deleteAccount'?gate.promise:Promise.resolve({ok:true})});let confirm;
  h.scope.confirmAction=async(title,message,onConfirm)=>{confirm=onConfirm;};await h.scope.confirmCloseWindow('public-account');const old=confirm({closeIfCurrent:()=>true});await h.clickPage('about');gate.resolve({accounts:[],selectedId:null,settings:{}});await old;visible(h,'about');assert.equal(h.updates.length,0);
});
test('批量关闭的慢回执继续验证目标清单，不能覆盖较新的页面',async()=>{
  const gate=deferred(),h=harness({invoke:action=>action==='accountAction'?gate.promise:action==='getState'?Promise.resolve({accounts:[{id:'public-account',platform:'demo',name:'Public fixture'}],runtime:{openAccountIds:['public-account']}}):Promise.resolve({ok:true})});let confirm;
  h.scope.confirmAction=async(title,message,onConfirm)=>{confirm=onConfirm;};h.scope.t=value=>value;
  vm.runInContext('let menuSerial=0;',h.scope);await h.scope.confirmCloseAllWindows('demo');const old=confirm({closeIfCurrent:()=>true});await h.clickPage('about');gate.resolve({accounts:[],selectedId:null,settings:{},closedWindowIds:['public-account'],skippedWindowIds:[]});await old;visible(h,'about');assert.match(h.toasts[0][0],/已关闭 1 个窗口/);
});
test('账号保存从提交时保留页面意图；保存完成不能抢回页面或关闭后来弹窗',async()=>{
  const gate=deferred(),h=harness({invoke:action=>action==='saveAccount'?gate.promise:Promise.resolve({ok:true})});
  const capture=source.match(/form\.onsubmit = event => \{ event\.preventDefault\(\); submitModal\(form,async \(\) => \{\s*(const serial = \+\+pageSerial, owner = modalSerial;)/);assert.ok(capture);
  const start=source.indexOf('    async function save() {'),end=source.indexOf('\n    }',start);assert.ok(start>0&&end>start);
  Object.assign(h.scope,{account:null,platform:{id:'demo'},custom:false,payload:{translation:{fontSize:16,fontColor:'#112233'}}});
  vm.runInContext('{'+capture[1]+source.slice(start,end+6)+';this.saveAccount=save;}',h.scope);
  const old=h.scope.saveAccount();await h.clickPage('about');h.scope.replaceModal();const serial=h.inspect().modalSerial;
  gate.resolve({accounts:[{id:'public-account',platform:'demo'},{id:'public-new-account',platform:'demo'}],selectedId:'public-account',settings:{}});await old;
  visible(h,'about');assert.equal(h.node('modal').open,true);assert.equal(h.inspect().modalSerial,serial);assert.equal(h.calls.filter(call=>call.action==='selectPlatform').length,0);assert.equal(h.calls.filter(call=>call.action==='selectAccount').length,0);assert.equal(h.calls.filter(call=>call.action==='saveAccount').length,1);assert.equal(h.calls.filter(call=>call.action==='saveSharedStyle').length,1);assert.equal(h.updates.length,0);assert.match(h.toasts[0][0],/账号已添加/);
});
test('AI历史慢加载不使已离开的页面重新获得所有权；停靠AI保留工作区可见语义',async()=>{
  const gate=deferred(),h=harness({aiLoaded:false});h.scope.loadAIHistory=()=>gate.promise;const old=h.scope.setPage('ai');await h.clickPage('about');gate.resolve();assert.equal(await old,false);visible(h,'about');
  const dock=harness({panel:true});assert.equal(await dock.scope.setPage('ai'),true);assert.equal(dock.inspect().currentPage,'ai');assert.equal(dock.inspect().pages.ai.hidden,false);assert.equal(dock.inspect().pages.workspace.hidden,false);assert.equal(dock.inspect().visible,true);
});
