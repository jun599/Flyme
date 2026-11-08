'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8');

// Native contracts and DOM scope are inert fixtures. No platform code, browser,
// account, clipboard or network is involved; the complete authored preload runs.
function fixture(platform='whatsapp'){
  const listeners=new Map(),sent=[],edits=[],submits=[];
  const window={addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(fn);}};
  const document={readyState:'loading',addEventListener(){},querySelectorAll(){return[];}};
  const h={activeMedia:false,propsMedia:false,ambiguous:false,platform};
  const footer=name=>({name,isConnected:true,querySelectorAll(){return this.buttons.flatMap(button=>[button,button.icon]);}});
  const firstFooter=footer('ordinary-footer'),secondFooter=footer('second-footer');
  const editor=(name,scope)=>({name,scope,nodeType:1,isConnected:true,isContentEditable:true,innerText:'公开原文',getClientRects:()=>[{}],getAttribute:()=>null,closest(selector){return selector==='#main footer'?this.scope:null;},focus(){document.activeElement=this;},getRootNode:()=>document});
  const first=editor('ordinary-editor',firstFooter),second=editor('second-editor',secondFooter);
  const button=(name,scope,target)=>{const value={name,scope,nodeType:1,isConnected:true,disabled:false,getClientRects:()=>[{}],getAttribute:()=>null,matches:selector=>selector.includes('button'),closest(selector){return selector==='#main footer'?this.scope:null;},click(){submits.push({name,text:target.innerText});target.innerText='';}};value.icon={name:name+'-icon',nodeType:1,isConnected:true,getClientRects:()=>[{}],matches:()=>false,closest:()=>value};return value;};
  const firstButton=button('ordinary-send',firstFooter,first),secondButton=button('second-send',secondFooter,second),extraButton=button('ambiguous-send',secondFooter,second);
  firstFooter.buttons=[firstButton];secondFooter.buttons=[secondButton];
  const chat={id:{_serialized:'15550000000@lid'}};
  Object.defineProperty(chat,'attachMediaContents',{get:()=>h.activeMedia?{getModelsArray:()=>[{}]}:null});
  const props={theme:'ATTACH',onSendMedia(){},mediaCollection:{getModelsArray:()=>[{}]},chat};
  Object.defineProperty(second,'__reactFiber$public',{get:()=>h.propsMedia?{memoizedProps:props}:null});
  Object.defineProperty(secondButton,'__reactFiber$public',{get:()=>h.propsMedia?{memoizedProps:props}:null});
  const ipcRenderer={on(){},send:(channel,payload)=>sent.push({channel,payload}),invoke:async(channel,payload)=>{assert.equal(channel,'free:chat:insert-text');edits.push(payload);document.activeElement.innerText=payload.text;return{ok:true};}};
  const nativeRequire=name=>{if(name==='WAWebCollections')return{Chat:{get:()=>chat}};if(name==='Lexical')return{getNearestEditorFromDOMNode:node=>({getRootElement:()=>node,isComposing:()=>false})};if(name==='WAWebChatPreferenceCollection')return{getDefault:()=>({enterIsSend:true})};throw Error('Unexpected native module '+name);};
  const context=vm.createContext({window,document,location:{href:'https://web.whatsapp.com/'},crypto:{randomUUID:()=> 'public-media-scope-page'},setTimeout,clearTimeout,setInterval:()=>1,clearInterval(){},console,require(name){return name==='electron'?{ipcRenderer,contextBridge:{executeInMainWorld:({func,args})=>{context.unitProbeArgs=args;return vm.runInContext('('+func.toString()+')(...unitProbeArgs)',context);}}}:nativeRequire(name);},unitPlatform:platform});
  window.require=nativeRequire;
  vm.runInContext(source,context,{filename:'production-chat-preload.cjs'});
  vm.runInContext(`adapterName=unitPlatform;adapter=adapters[adapterName];context={conversationId:'15550000000@lid',conversationKey:unitPlatform+':15550000000@lid',conversationType:'private',reason:''};config={conversationKey:context.conversationKey,settings:{readOnlyInspection:false},translation:{outgoing:true,prohibitChinese:false}};refreshContext=()=>context;checkPending=()=>{};conversationKey=()=>context.conversationKey;translationPauseReason=()=>'';status=()=>{};renderDoubleInput=()=>{};`,context);
  document.querySelectorAll=selector=>selector==='#main footer [contenteditable="true"]'||selector==='[contenteditable]'?[first,second]:selector===vm.runInContext('adapter.send',context)?[firstButton,firstButton.icon,secondButton,secondButton.icon,...(h.ambiguous?[extraButton]:[])]:selector==='button,[role="button"]'||selector==='button, [role="button"]'?[firstButton,secondButton,...(h.ambiguous?[extraButton]:[])]:[];
  document.activeElement=second;
  document.createRange=()=>({selectNodeContents(){},cloneRange(){return{};}});window.getSelection=()=>({removeAllRanges(){},addRange(){},rangeCount:1,getRangeAt:()=>({compareBoundaryPoints:()=>0})});
  const run=code=>vm.runInContext(code,context);
  const event=(type,target=secondButton)=>{const e={isTrusted:true,type,target,key:'Enter',keyCode:13,shiftKey:false,ctrlKey:false,altKey:false,metaKey:false,isComposing:false,composedPath:()=>[target],preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}};for(const listener of listeners.get(type)||[]){listener(e);if(e.stopped)break;}return e;};
  const command=async(action,text='Public translated caption')=>{context.unitAction=action;context.unitText=text;return run(`command({commandId:'scope-'+unitAction+'-'+sequence,pageToken,draftId:pending?.draftId,conversationKey:context.conversationKey,action:unitAction,text:unitText})`);};
  const stageDirect=()=>{second.innerText='Public translated caption';run(`pending.snapshot='Public translated caption';pending.sourceSnapshot=pending.snapshot;pending.phase='staged';`);};
  return Object.assign(h,{first,second,firstFooter,secondFooter,firstButton,secondButton,extraButton,document,props,sent,edits,submits,run,event,command,stageDirect,result:()=>sent.filter(x=>x.channel==='free:chat:command-result').at(-1)?.payload});
}

test('双WA ATTACH预览的Enter和点击不进入普通文字翻译/两步发送',()=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const type of ['click','keydown']){
    const h=fixture(platform);h.propsMedia=true;
    const e=h.event(type,type==='keydown'?h.second:h.secondButton);
    assert.equal(h.sent.filter(x=>x.channel==='free:chat:prepare-send').length,0,platform+'/'+type);
    assert.equal(e.prevented,undefined,'native media adapter owns the gesture');assert.deepEqual(h.submits,[]);
  }
});

test('双WA 当前账号媒体集合已打开时，普通两步stage和工具回填不改原生草稿',async()=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const action of ['stage','fill-draft']){
    const h=fixture(platform);h.event('click');assert.equal(h.sent.filter(x=>x.channel==='free:chat:prepare-send').length,1);
    h.activeMedia=true;await h.command(action);
    assert.equal(h.result().ok,false,platform+'/'+action);assert.match(h.result().error,/附件|媒体/);assert.equal(h.edits.length,0);assert.deepEqual(h.submits,[]);assert.equal(h.second.innerText,'公开原文');
  }
});

test('双WA 原生译文已stage后打开附件预览，最终正文提交必须拒绝',async()=>{
  for(const platform of ['whatsapp','whatsapp-pure']){
    const h=fixture(platform);h.event('click');h.stageDirect();h.activeMedia=true;await h.command('send');
    assert.equal(h.result().ok,false);assert.equal(h.result().submitted,false);assert.deepEqual(h.submits,[]);assert.equal(h.second.innerText,'Public translated caption');
  }
});

test('双WA 多footer最终发送绑定已确认editor，不选择DOM第一个普通按钮',async()=>{
  for(const platform of ['whatsapp','whatsapp-pure']){
    const h=fixture(platform);h.first.innerText='Public unrelated draft';h.event('click');h.stageDirect();await h.command('send');
    assert.equal(h.result().ok,true);assert.deepEqual(h.submits,[{name:'second-send',text:'Public translated caption'}]);assert.equal(h.first.innerText,'Public unrelated draft');
  }
});

test('双WA 同editor发送scope变化或同scope按钮歧义均拒绝误提交',async()=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const mode of ['changed-scope','ambiguous-buttons']){
    const h=fixture(platform);h.event('click');h.stageDirect();
    if(mode==='changed-scope')h.second.scope=h.firstFooter;else{h.ambiguous=true;h.secondFooter.buttons.push(h.extraButton);}
    await h.command('send');assert.equal(h.result().ok,false,platform+'/'+mode);assert.deepEqual(h.submits,[]);
  }
});
