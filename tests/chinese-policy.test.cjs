'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {Store}=require('../src/core.cjs');
const FlymeTranslationPolicy=require('../src/renderer/translation-policy.js');
const renderer=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');
const preload=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8');

test('共享翻译规则覆盖总开关、聊天覆盖、群频道、历史、缓存与独立禁中文的组合',()=>{
  const {resolveTranslation,translationAccess,incomingAction,prohibitsChinese}=FlymeTranslationPolicy;
  for(const master of [false,true])for(const chat of [undefined,false,true])for(const group of [false,true])for(const kind of ['private','group','channel']){
    const account={incoming:master,outgoing:master,group,prohibitChinese:true,to:'zh'};
    const override=chat===undefined?{}:{incoming:chat,outgoing:chat,group:true,prohibitChinese:false,to:'fr'};
    const before=JSON.stringify({account,override});
    const effective=resolveTranslation(account,override,{fontSize:20});
    const access=translationAccess(effective,kind),enabled=master&&chat!==false&&(kind==='private'||group);
    assert.equal(access.incoming,enabled);assert.equal(access.outgoing,enabled);
    assert.equal(prohibitsChinese(effective,'public 中文'),true,'ban is independent of translation');
    for(const retry of [false,true])for(const cached of [false,true])for(const history of [false,true]){
      const action=incomingAction({access,retry,cached,self:false,starred:false,pauseSelf:true,age:{old:true,unknown:false},history});
      assert.equal(action,!enabled?'hidden':retry?'translate':cached?'cached':history?'translate':'manual-history');
    }
    assert.equal(JSON.stringify({account,override}),before,'resolving rules never rewrites saved preferences');
  }
});

test('四个平台统一两步确认；识别未知或今日历史不能挤占新来信优先级',()=>{
  const {messageAge,incomingPriority,sendMode}=FlymeTranslationPolicy;
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){
    for(const confirm of [false,true]){
      assert.deepEqual(sendMode(platform,'native',confirm),{auxiliary:false,stagedNative:true,automatic:false});
      assert.deepEqual(sendMode(platform,'auxiliary',confirm),{auxiliary:true,stagedNative:false,automatic:false});
    }
    const recent=messageAge(platform,{star:false,timestamp:1001},1000000),old=messageAge(platform,{star:false,timestamp:999},1000000),unknown=messageAge(platform,{},1000000);
    assert.equal(incomingPriority(false,recent,true),'new');
    assert.equal(incomingPriority(false,recent,false),'history','today history is not a newly observed arrival');
    assert.equal(incomingPriority(false,old,true),'history');assert.equal(incomingPriority(false,unknown,true),'history');
    assert.equal(incomingPriority(true,old,false),'manual');
  }
});

function declaration(source,start,end){
  const begin=source.indexOf(start),finish=source.indexOf(end,begin);
  assert.ok(begin>=0&&finish>begin,'production declaration must be present: '+start);
  return source.slice(begin,finish);
}

test('账号禁止中文是总开关，聊天只能加严；计算、切换和重启不改写旧聊天偏好',t=>{
  const root=path.resolve(__dirname,'../output/tests/chinese-policy');fs.mkdirSync(root,{recursive:true});
  const directory=fs.mkdtempSync(path.join(root,'public-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const file=path.join(directory,'state.json');let store=new Store(file);
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){
    store.saveAccount({platform,name:'Public Chinese policy '+platform,translation:{incoming:false,outgoing:false,prohibitChinese:false}});
    const id=store.state.selectedId;
    for(const [peer,translation]of [['public-inherit',{to:'fr'}],['public-off',{prohibitChinese:false,outgoingTo:'ja'}],['public-on',{prohibitChinese:true,provider:'google'}]])store.saveConversationTranslation({accountId:id,conversationId:peer,kind:'private',translation});
    const saved=structuredClone(store.state.accounts.find(account=>account.id===id).chatSettings);
    for(const accountBan of [true,false]){
      store.saveAccount({id,translation:{prohibitChinese:accountBan}});
      const bytes=fs.readFileSync(file,'utf8');
      for(const peer of ['public-inherit','public-off','public-on','public-other','']){
        const effective=store.effectiveTranslation(id,peer);
        assert.equal(effective.prohibitChinese,accountBan||peer==='public-on',JSON.stringify({platform,accountBan,peer}));
        assert.equal(effective.incoming,false);assert.equal(effective.outgoing,false);
      }
      assert.equal(fs.readFileSync(file,'utf8'),bytes,'effective policy is a read, not a migration');
      store=new Store(file);
      assert.equal(store.effectiveTranslation(id,'public-off').prohibitChinese,accountBan);
      assert.equal(store.effectiveTranslation(id,'public-on').prohibitChinese,true);
      assert.deepEqual(store.state.accounts.find(account=>account.id===id).chatSettings,saved,'old false overrides and unrelated preferences must remain stored');
    }
  }
});

function quickbar({accountBan,chatBan,scope='conversation'}={}){
  const account={id:'public-account',platform:'telegram-k',name:'Public policy',translation:{incoming:false,outgoing:false,prohibitChinese:accountBan,to:'zh',outgoingTo:'en'},chatSettings:{'public-peer':{kind:'private',translation:{prohibitChinese:chatBan}}}};
  const nodes=new Map(),node=selector=>{if(!nodes.has(selector))nodes.set(selector,{dataset:{},value:'',setAttribute(){}});return nodes.get(selector);};
  node('#translation-scope').value=scope;
  const context=vm.createContext({state:{accounts:[account],platforms:[{id:'telegram-k'}],selectedId:account.id,sharedStyles:{},settings:{translation:{provider:'google'}}},document:{body:{classList:{toggle(){}}}},currentView:{conversationId:'public-peer',conversationKey:'telegram-k:public-peer',conversationType:'private'},quickbarExpanded:true,$:node,$$:()=>[],selectedAccount:()=>account,conversation:()=>({id:'public-peer',key:'telegram-k:public-peer',kind:'private'}),renderChatActionNotice(){},renderTelegramLocalization(){},renderSmartReply(){},renderQuickField(){},renderChatStatus(){},refreshContextMenu(){},languageOptions:()=>'',providerOptions:()=>'',fontSizeOptions:()=>'',safeColor:()=> '#18a058'});
  context.FlymeTranslationPolicy=FlymeTranslationPolicy;
  vm.runInContext(declaration(renderer,'function getPlatform(','\nfunction languageLabel(')+declaration(renderer,'function effectiveTranslation()','\nfunction providerOptions(')+declaration(renderer,'function renderAutoTranslationToggle(','\nfunction renderReplies()'),context);
  return {account,nodes,context,render:()=>vm.runInContext('renderSelectedAccount()',context),effective:()=>vm.runInContext('effectiveTranslation()',context)};
}

test('聊天范围显示账号强制禁中文的有效状态，禁用关闭并明确原因；账号范围仍可编辑',()=>{
  const ui=quickbar({accountBan:true,chatBan:false});ui.render();
  assert.equal(ui.effective().prohibitChinese,true);
  assert.equal(ui.nodes.get('#quick-prohibit-chinese').checked,true);
  assert.equal(ui.nodes.get('#quick-prohibit-chinese').disabled,true);
  assert.match(ui.nodes.get('#quick-prohibit-chinese').title,/账号.*强制|账号.*总开关/);
  assert.match(ui.nodes.get('#quick-language').textContent,/禁止.*汉字.*账号|账号.*禁止.*汉字/);
  assert.equal(ui.account.chatSettings['public-peer'].translation.prohibitChinese,false);
  ui.nodes.get('#translation-scope').value='account';ui.render();
  assert.equal(ui.nodes.get('#quick-prohibit-chinese').disabled,false);
  ui.account.translation.prohibitChinese=false;ui.nodes.get('#translation-scope').value='conversation';ui.render();
  assert.equal(ui.nodes.get('#quick-prohibit-chinese').checked,false);assert.equal(ui.nodes.get('#quick-prohibit-chinese').disabled,false);
  ui.account.chatSettings['public-peer'].translation.prohibitChinese=true;ui.render();
  assert.equal(ui.nodes.get('#quick-prohibit-chinese').checked,true);assert.equal(ui.nodes.get('#quick-prohibit-chinese').disabled,false);
});

test('聊天范围遵守账号群频道总闸并显示当前群关闭，保留原聊天偏好',()=>{
  const ui=quickbar({});ui.account.translation.incoming=ui.account.translation.outgoing=true;ui.account.translation.group=false;
  ui.account.chatSettings['public-peer'].translation.group=true;
  vm.runInContext("conversation=()=>({id:'public-peer',key:'telegram-k:public-peer',kind:'group'});",ui.context);
  ui.render();assert.equal(ui.effective().group,false);assert.equal(ui.nodes.get('#quick-group').checked,false);assert.equal(ui.nodes.get('#quick-group').disabled,true);
  assert.match(ui.nodes.get('#quick-group').title,/账号.*群|账号默认/);assert.match(ui.nodes.get('#quick-language').textContent,/群组.*关闭|当前会话仅显示原文/);
  assert.equal(ui.account.chatSettings['public-peer'].translation.group,true,'master switch does not erase chat preferences');
  ui.account.translation.group=true;ui.render();assert.equal(ui.effective().group,true);assert.equal(ui.nodes.get('#quick-group').disabled,false);
  ui.nodes.get('#translation-scope').value='account';ui.account.translation.group=false;ui.render();assert.equal(ui.nodes.get('#quick-group').disabled,false,'account master remains editable');
});

test('账号强制禁中文时迟到的聊天关闭操作明确失败，原偏好保留；账号关闭后仍可修改聊天偏好',async()=>{
  const ui=quickbar({accountBan:true,chatBan:true}),writes=[];
  ui.context.quickEditTarget=()=>({key:'public-target',accountId:ui.account.id,scope:ui.nodes.get('#translation-scope').value,conversationId:'public-peer',kind:'private'});
  ui.context.mutate=async(action,payload)=>{writes.push({action,payload});};
  vm.runInContext(declaration(renderer,'async function saveAccountTranslation(','\n\nasync function confirmGroupEnable('),ui.context);
  await assert.rejects(vm.runInContext('saveAccountTranslation({prohibitChinese:false})',ui.context),/账号.*禁止发汉字.*账号默认/);
  assert.equal(writes.length,0);assert.equal(ui.account.chatSettings['public-peer'].translation.prohibitChinese,true);
  assert.equal(ui.nodes.get('#quick-prohibit-chinese').checked,true);
  ui.account.translation.prohibitChinese=false;
  await vm.runInContext('saveAccountTranslation({prohibitChinese:false})',ui.context);
  assert.equal(writes.length,1);assert.equal(writes[0].action,'saveConversationTranslation');assert.equal(writes[0].payload.translation.prohibitChinese,false);
  ui.account.translation.prohibitChinese=true;ui.nodes.get('#translation-scope').value='account';
  await vm.runInContext('saveAccountTranslation({prohibitChinese:false})',ui.context);
  assert.equal(writes[1].action,'saveAccount');assert.equal(writes[1].payload.translation.prohibitChinese,false);
});

function guest({platform='telegram-k',knownNewContext=false}={}){
  const listeners=new Map(),sent=[],form={isConnected:true},button={isConnected:true};
  const native={value:'公开中文草稿',isConnected:true,getClientRects:()=>[{}],closest:selector=>selector==='form'?form:null};
  const window={addEventListener(type,handler){if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(handler);}};
  const ipcRenderer={on(){},send:(channel,payload)=>sent.push({channel,payload}),invoke(){throw Error('No service or native submission is permitted');}};
  const context=vm.createContext({window,document:{readyState:'loading',addEventListener(){},querySelectorAll:()=>[]},location:{href:'https://public.invalid/',hash:''},crypto:{randomUUID:()=> 'public-policy-page-token'},require(name){assert.equal(name,'electron');return {ipcRenderer,contextBridge:{}};},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},unitNative:native,unitButton:button,unitPlatform:platform,unitKnownNewContext:knownNewContext});
  vm.runInContext(preload,context,{filename:'chat-preload.cjs'});
  vm.runInContext(`adapterName=unitPlatform;adapter=adapters[adapterName];
    config={pageToken,configRevision:1,conversationKey:adapterName+':public-old',settings:{},translation:{incoming:false,outgoing:false,prohibitChinese:false}};
    unitNextContext={conversationId:'public-new',conversationKey:adapterName+':public-new',conversationType:'private',reason:''};
    context=unitKnownNewContext?unitNextContext:{...unitNextContext,conversationId:'public-old',conversationKey:adapterName+':public-old'};
    unitDetections=0;detectContext=()=>{unitDetections++;return unitNextContext;};captureBaseline=()=>{};status=()=>{};scheduleScan=()=>{};resolveSend=()=>unitButton;
    document.querySelectorAll=selector=>selector===adapter.composer?[unitNative]:[];`,context);
  sent.length=0;
  return {sent,context,native,run:code=>vm.runInContext(code,context),event(type,extra={}){
    const target=type==='submit'?form:type==='click'?button:native;
    const event={type,isTrusted:true,target,key:'Enter',keyCode:13,shiftKey:false,ctrlKey:false,metaKey:false,altKey:false,isComposing:false,defaultPrevented:false,immediateStopped:false,composedPath:()=>[target],preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){this.immediateStopped=true;},...extra};
    for(const handler of listeners.get(type)||[]){handler(event);if(event.immediateStopped)break;}
    return event;
  }};
}

for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])for(const type of ['keydown','click','submit'])test(platform+' '+type+' 在旧双关配置与新聊天之间阻止中文，等待新对象配置再放行',()=>{
  for(const knownNewContext of [false,true]){
    const g=guest({platform,knownNewContext}),event=g.event(type);
    assert.equal(event.defaultPrevented,true,'stale policy must never permit a native Chinese send; knownNewContext='+knownNewContext);
    assert.equal(g.native.value,'公开中文草稿');
    assert.equal(g.sent.some(item=>item.channel==='free:chat:prepare-send'),false,'no translation request may use the old peer policy');
    assert.ok(g.sent.some(item=>item.channel==='free:chat:blocked-send'&&item.payload.code==='context-loading'),'explain that the current peer configuration is loading');
    g.run('config={...config,configRevision:2,conversationKey:unitNextContext.conversationKey}');
    assert.equal(g.event(type).defaultPrevented,false,'an applied explicit off policy still permits native Chinese sends');
    g.run('config={...config,configRevision:3,translation:{...config.translation,prohibitChinese:true}}');
    assert.equal(g.event(type).defaultPrevented,true,'an applied on policy blocks Chinese without translation');
  }
});

test('普通字符键不刷新聊天原生模型；只在发送手势检查当前策略',()=>{
  const g=guest();
  for(const key of ['a','中','ArrowLeft','Backspace'])g.event('keydown',{key,keyCode:0});
  assert.equal(g.run('unitDetections'),0);
  g.event('keydown');assert.ok(g.run('unitDetections')>0,'a send gesture must refresh the peer before trusting its policy');
});

function protectedGuest(){
  const g=guest({platform:'whatsapp',knownNewContext:true});
  g.run(`config.conversationKey=context.conversationKey;config.translation.prohibitChinese=true;
    unitNativeState={composing:false,enterIsSend:true};unitNativeReads=0;unitMediaReads=0;
    contextBridge.executeInMainWorld=({func})=>{if(func.name==='readWhatsAppMediaPreviewInMainWorld'){unitMediaReads++;return false;}unitNativeReads++;return unitNativeState;};
    unitNative.isContentEditable=true;unitNative.getAttribute=()=>null;`);
  return g;
}

test('WA与原生回车偏好一致；原生已结束输入法时不因残留event标记放过中文',()=>{
  for(const enterIsSend of [true,false])for(const modifiers of [{},{ctrlKey:true},{shiftKey:true},{altKey:true},{metaKey:true}])for(const composing of [false,true]){
    const g=protectedGuest();g.context.unitNativeState={composing,enterIsSend};g.run('unitNativeState=globalThis.unitNativeState');
    const event=g.event('keydown',{...modifiers,isComposing:!composing,keyCode:229});
    const nativeSends=!composing&&(enterIsSend?!modifiers.ctrlKey&&!modifiers.shiftKey&&!modifiers.altKey:Object.values(modifiers).some(Boolean));
    assert.equal(event.defaultPrevented,nativeSends,JSON.stringify({enterIsSend,modifiers,composing}));
    assert.equal(g.sent.some(value=>value.channel==='free:chat:prepare-send'),false);
    assert.equal(g.native.value,'公开中文草稿');
  }
});

test('WA回车状态未就绪时明确阻止受保护中文，实际组合选字不吞，无保护与非中文保持原生',()=>{
  for(const modifiers of [{},{ctrlKey:true},{altKey:true},{shiftKey:true},{metaKey:true}]){
    const g=protectedGuest();g.run('unitNativeState=null');
    const event=g.event('keydown',modifiers);assert.equal(event.defaultPrevented,true);assert.equal(g.sent.at(-1).payload.code,'send-state-unavailable');
    g.event('compositionstart');assert.equal(g.event('keydown',{...modifiers,isComposing:true}).defaultPrevented,false);
    g.event('compositionend');assert.equal(g.event('keydown',{...modifiers,isComposing:true}).defaultPrevented,true);
    g.run('config.translation.prohibitChinese=false');assert.equal(g.event('keydown',modifiers).defaultPrevented,false);
    g.run("config.translation.prohibitChinese=true;unitNative.value='Public draft'");assert.equal(g.event('keydown',modifiers).defaultPrevented,false);
  }
  const g=protectedGuest();g.event('compositionstart');assert.equal(g.event('keydown',{isComposing:true}).defaultPrevented,true,'confirmed native composing=false takes precedence over a delayed local compositionend');
});

test('实际事件editor优先；发送按钮及表单在多editor/无法识别草稿时不旁路',()=>{
  for(const type of ['keydown','click','submit']){
    const g=protectedGuest();g.run(`unitOther={...unitNative,value:''};document.activeElement=null;
      document.querySelectorAll=selector=>selector===adapter.composer?[unitOther,unitNative]:[];`);
    const event=g.event(type);assert.equal(event.defaultPrevented,true,type);assert.equal(g.native.value,'公开中文草稿');assert.equal(g.sent.some(value=>value.channel==='free:chat:prepare-send'),false);
  }
  const g=protectedGuest();g.run(`document.querySelectorAll=()=>[];`);
  assert.equal(g.event('click').defaultPrevented,true);assert.equal(g.sent.at(-1).payload.code,'composer-unavailable');
});

test('WA selector变动仍按footer实际editor和实际发送按钮校验；不把其他位置的按钮当发送',()=>{
  const g=protectedGuest();g.run(`unitFooter={};unitNative.closest=selector=>selector==='#main footer'?unitFooter:null;
    unitButton.matches=()=>true;unitButton.closest=selector=>selector==='#main footer'?unitFooter:null;unitButton.getAttribute=()=> 'Send';unitButton.querySelector=()=>null;
    document.querySelectorAll=selector=>selector==='#main footer [contenteditable], [data-testid="conversation-compose-box-input"]'?[unitNative]:[];resolveSend=()=>null;`);
  assert.equal(g.event('keydown').defaultPrevented,true);
  assert.equal(g.event('click').defaultPrevented,true);
  g.run('unitButton.closest=()=>null');assert.equal(g.event('click').defaultPrevented,false);
});

test('点击第二个已匹配发送按钮也校验；普通字符不会读原生Enter状态',()=>{
  const g=protectedGuest();g.run(`unitFirstButton={isConnected:true,getClientRects:()=>[{}],closest:()=>null};
    document.querySelectorAll=selector=>selector===adapter.composer?[unitNative]:selector===adapter.send?[unitFirstButton,unitButton]:[];
    unitButton.getClientRects=()=>[{}];unitButton.closest=()=>null;resolveSend=()=>unitFirstButton;`);
  assert.equal(g.event('click').defaultPrevented,true);
  const mediaReads=g.run('unitMediaReads');
  for(const key of ['a','中','Backspace','ArrowLeft'])g.event('keydown',{key});assert.equal(g.run('unitNativeReads'),0);assert.equal(g.run('unitMediaReads'),mediaReads,'普通字符也不重复读取媒体状态');
});

test('原生读取器绑定真实Lexical root，包含空值contenteditable，不把其他editor或未知偏好当就绪',()=>{
  const g=protectedGuest(),func=g.run('readWhatsAppSendStateInMainWorld').toString(),root={},other={};
  for(const namespace of [false,true]){
    const model={enterIsSend:false},editor={getRootElement:()=>root,isComposing:()=>false};
    const run=()=>vm.runInNewContext('('+func+')(0)',{document:{querySelectorAll:selector=>{assert.equal(selector,'[contenteditable]');return[root];}},require(name){if(name==='Lexical')return {getNearestEditorFromDOMNode:node=>{assert.equal(node,root);return editor;}};assert.equal(name,'WAWebChatPreferenceCollection');const collection={getDefault:()=>model};return namespace?{default:collection}:collection;}});
    assert.deepEqual(JSON.parse(JSON.stringify(run())),{composing:false,enterIsSend:false});model.enterIsSend=true;assert.equal(run().enterIsSend,true);
    model.enterIsSend=undefined;assert.equal(run(),null);editor.isComposing=()=>true;assert.equal(run().composing,true);
    editor.getRootElement=()=>other;assert.equal(run(),null);
  }
});
