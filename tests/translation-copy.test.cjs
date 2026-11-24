'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');

// Run the authored preload with inert IPC. Clipboard defaults and a competing
// platform handler are modelled here; this suite never reads/writes the OS clipboard.
function fixture(){
  const listeners=new Map(),documentListeners=new Map(),sent=[];let selection=null,clipboard='untouched',platformCalls=0;
  const tokenMatches=(node,part)=>{
    if(part.startsWith('.'))return node.className.split(/\s+/).includes(part.slice(1));
    if(part.startsWith('[')){const [,name,value]=part.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/)||[];return name&&Object.hasOwn(node.attributes,name)&&(value===undefined||node.attributes[name]===value);}
    return node.tagName===part.toUpperCase();
  };
  const matches=(node,selector)=>selector.split(',').some(part=>{
    const tokens=part.trim().split(/\s+/);let current=node;if(!tokenMatches(current,tokens.pop()))return false;
    for(const token of tokens.reverse()){do{current=current.parentElement;}while(current&&!tokenMatches(current,token));if(!current)return false;}return true;
  });
  function element(tag='div'){
    const node={nodeType:1,tagName:tag.toUpperCase(),localName:tag.toLowerCase(),className:'',attributes:{},style:{},childNodes:[],listeners:new Map(),parentNode:null,_text:'',
      get parentElement(){return this.parentNode?.nodeType===1?this.parentNode:null;},get children(){return this.childNodes.filter(child=>child.nodeType===1);},
      get isConnected(){return this===body||!!this.parentNode?.isConnected;},get textContent(){return this._text+this.childNodes.map(child=>child.textContent).join('');},
      set textContent(value){this._text='';this.childNodes=[];if(value)this.append(text(value));},
      append(...children){for(const child of children){child.parentNode=this;this.childNodes.push(child);}},
      insertAdjacentElement(_position,other){this.parentNode.append(other);},
      setAttribute(name,value){this.attributes[name]=value;},getAttribute(name){return this.attributes[name]??null;},hasAttribute(name){return Object.hasOwn(this.attributes,name);},
      addEventListener(type,handler,options){const list=this.listeners.get(type)||[];list.push({handler,capture:options===true||options?.capture===true});this.listeners.set(type,list);},
      contains(other){for(let item=other;item;item=item.parentNode)if(item===this)return true;return false;},
      matches(selector){return matches(this,selector);},closest(selector){for(let item=this;item;item=item.parentElement)if(matches(item,selector))return item;return null;},
      getClientRects(){return[{}];},remove(){if(this.parentNode)this.parentNode.childNodes=this.parentNode.childNodes.filter(value=>value!==this);this.parentNode=null;},
      querySelectorAll(selector){const found=[];for(const child of this.children){if(child.matches(selector))found.push(child);found.push(...child.querySelectorAll(selector));}return found;},
      getRootNode(){return document;},classList:{add(){}}};return node;
  }
  function text(value){return{nodeType:3,textContent:value,parentNode:null,get parentElement(){return this.parentNode;},get isConnected(){return!!this.parentNode?.isConnected;}};}
  const body=element('body'),document={body,activeElement:body,readyState:'loading',createElement:element,querySelectorAll:()=>[],
    addEventListener(type,handler,options){const list=documentListeners.get(type)||[];list.push({handler,capture:options===true||options?.capture===true});documentListeners.set(type,list);},
    getSelection:()=>selection};
  const window={getSelection:()=>selection,addEventListener(type,handler,options){const list=listeners.get(type)||[];list.push({handler,capture:options===true||options?.capture===true});listeners.set(type,list);}};
  const context=vm.createContext({document,window,location:{href:'https://copy-fixture.invalid/'},crypto:{randomUUID:()=> 'translation-copy-unit'},
    setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},console,
    require(name){assert.equal(name,'electron');return{ipcRenderer:{on(){},send(channel,payload){sent.push({channel,payload});},invoke(){throw Error('Copy must not invoke a translation or host clipboard capability');}},contextBridge:{}};}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/chat-preload.cjs'),'utf8'),context,{filename:'chat-preload.cjs'});
  vm.runInContext("config={settings:{},translation:{incoming:true,outgoing:true,fontSize:16,fontColor:'#123456'}};adapterName='whatsapp';adapter=adapters.whatsapp;",context);
  const source=element();source.textContent='Public original body';body.append(source);
  context.copySource=source;context.copyRecord={state:'done',result:'你在做什么呢？\n第二行',provider:'google',self:true};
  vm.runInContext('showTranslation(copySource,copyRecord)',context);
  const wrapper=context.copyRecord.node,translated=wrapper.querySelectorAll('.hg-translate-res')[0],translatedText=translated.childNodes[0];
  const input=element('input'),textarea=element('textarea'),button=wrapper.children.find(child=>child.tagName==='BUTTON');body.append(input,textarea);
  function select({start=translatedText,end=start,startOffset=0,endOffset=start.textContent.length,value=start.textContent.slice(startOffset,endOffset),collapsed=false,count=1}={}){
    const ancestors=node=>{const all=[];for(let item=node;item;item=item.parentNode)all.push(item);return all;};
    const endAncestors=ancestors(end),common=ancestors(start).find(node=>endAncestors.includes(node));
    const range={startContainer:start,endContainer:end,startOffset,endOffset,commonAncestorContainer:common,collapsed};
    selection={rangeCount:count,isCollapsed:collapsed,anchorNode:start,focusNode:end,anchorOffset:startOffset,focusOffset:endOffset,getRangeAt:()=>range,toString:()=>value,containsNode:node=>node.contains(start)&&node.contains(end)};
    return selection;
  }
  function event(type,extra={}){
    const target=extra.target||translated,result={type,target,isTrusted:true,key:'',ctrlKey:false,metaKey:false,altKey:false,shiftKey:false,isComposing:false,defaultPrevented:false,propagationStopped:false,immediateStopped:false,
      composedPath(){const all=[];for(let node=this.target;node;node=node.parentNode)all.push(node);return[...all,document,window];},
      preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.propagationStopped=true;},stopImmediatePropagation(){this.immediateStopped=true;this.propagationStopped=true;},
      clipboardData:{setData(_type,value){clipboard=value;},clearData(){clipboard='';}},...extra};
    const call=entries=>{for(const {handler}of entries||[]){if(result.immediateStopped)break;handler(result);}};
    call((listeners.get(type)||[]).filter(value=>value.capture));
    if(!result.propagationStopped)call((documentListeners.get(type)||[]).filter(value=>value.capture));
    if(!result.propagationStopped){const chain=[];for(let node=target;node;node=node.parentNode)chain.push(node);for(const node of chain){call(node.listeners?.get(type));if(result.propagationStopped)break;}}
    if(!result.propagationStopped){platformCalls++;if(type==='copy'){result.preventDefault();clipboard='native-platform-body';}else result.preventDefault();}
    if(type==='copy'&&!result.defaultPrevented)clipboard=selection?.toString()||'';
    return result;
  }
  function helper(extra={}){context.copyEvent={type:'copy',target:translated,composedPath:()=>[translated,wrapper,body],...extra};return vm.runInContext('selectedTranslationText(copyEvent)',context);}
  const refreshCalls={pump:0};context.refreshCalls=refreshCalls;
  context.copyEditor=input;
  return{element,text,body,document,source,wrapper,translated,translatedText,input,textarea,button,select,event,helper,refreshCalls,record:context.copyRecord,sent,run:code=>vm.runInContext(code,context),
    allowRefresh(){vm.runInContext('currentIncomingMessage=()=>true;incomingAllowed=()=>true;incomingRetryCapacity=()=>true;pump=()=>{refreshCalls.pump++;};',context);},
    clearSelection(){selection=null;},get clipboard(){return clipboard;},get platformCalls(){return platformCalls;}};
}

test('译文中文、换行与部分选区保持原字面，不含刷新按钮或正文',()=>{
  const g=fixture();g.select();assert.equal(g.helper(),'你在做什么呢？\n第二行');
  g.select({startOffset:1,endOffset:5,value:'在做什么'});assert.equal(g.helper(),'在做什么');
  g.select({value:' \n你在做什么呢？\n '});assert.equal(g.helper(),' \n你在做什么呢？\n ');
});

test('只拦住平台覆盖，保留浏览器默认copy并复制所选译文',()=>{
  const g=fixture();g.select({value:'你在做什么呢？\n第二行'});const event=g.event('copy',{target:g.body});
  assert.equal(event.defaultPrevented,false);assert.equal(g.platformCalls,0);assert.equal(g.clipboard,'你在做什么呢？\n第二行');
});

test('Ctrl/Meta+C不区分大小写，仅保护当前译文的默认复制',()=>{
  for(const modifiers of [{ctrlKey:true,key:'c'},{ctrlKey:true,key:'C'},{metaKey:true,key:'c'},{ctrlKey:true,key:'Insert'}]){
    const g=fixture();g.select();const key=g.event('keydown',{target:g.body,...modifiers});assert.equal(key.defaultPrevented,false);assert.equal(g.platformCalls,0);
    g.event('copy',{target:g.body});assert.equal(g.clipboard,'你在做什么呢？\n第二行');
  }
});

test('无选区、折叠与多range、正文/跨译文/刷新按钮混合选区不劫持平台copy',()=>{
  for(const shape of ['empty','collapsed','multiple','source','mixed','button','other-translation']){
    const g=fixture();
    if(shape==='empty')g.clearSelection();
    else if(shape==='collapsed')g.select({collapsed:true,value:''});
    else if(shape==='multiple')g.select({count:2});
    else if(shape==='source')g.select({start:g.source.childNodes[0]});
    else if(shape==='mixed')g.select({start:g.source.childNodes[0],end:g.translatedText,value:'body and translation'});
    else if(shape==='button'){
      // Google's icon-only refresh has no text child. Use its element boundary,
      // an actual range endpoint outside the translation span, rather than an
      // undefined end that would silently default back to the start node.
      const selected=g.select({end:g.button,endOffset:0,value:'translation and button'});
      assert.equal(selected.getRangeAt(0).startContainer,g.translatedText);
      assert.equal(selected.getRangeAt(0).endContainer,g.button);
    }
    else{const other=g.element('span');other.className='hg-translate-res';other.textContent='other';g.wrapper.append(other);g.select({end:other.childNodes[0],value:'two translations'});}
    assert.ok(!g.helper(),shape);g.event('copy',{target:g.body});assert.equal(g.platformCalls,1,shape);assert.equal(g.clipboard,'native-platform-body',shape);
  }
});

test('输入框保留旧DOM译文Selection时仍复制输入框，不能偷换为旧译文',()=>{
  for(const type of ['input','textarea'])for(const [target,focus]of [['control','control'],['body','control'],['control','body']]){
    const g=fixture(),control=g[type];g.select();g.document.activeElement=focus==='control'?control:g.body;
    const eventTarget=target==='control'?control:g.body;assert.ok(!g.helper({target:eventTarget}));
    g.event('keydown',{target:eventTarget,ctrlKey:true,key:'c'});assert.equal(g.platformCalls,1);
    g.event('copy',{target:eventTarget});assert.equal(g.platformCalls,2);assert.equal(g.clipboard,'native-platform-body');
  }
});

test('已移除译文及未归属翻译容器的同名span不获取复制控制权',()=>{
  for(const kind of ['detached','unowned']){
    const g=fixture();let start=g.translatedText;
    if(kind==='detached')g.wrapper.remove();
    else{const span=g.element('span');span.className='hg-translate-res';span.textContent='page content';g.body.append(span);start=span.childNodes[0];}
    g.select({start});assert.ok(!g.helper());g.event('copy',{target:g.body});assert.equal(g.platformCalls,1);assert.equal(g.clipboard,'native-platform-body');
  }
});

test('原生contenteditable残留焦点不会抢走当前完整译文选区',()=>{
  const g=fixture(),composer=g.element('div');composer.isContentEditable=true;composer.setAttribute('contenteditable','true');g.body.append(composer);g.document.activeElement=composer;
  g.select();assert.equal(g.helper({target:g.body}),'你在做什么呢？\n第二行');g.event('copy',{target:g.body});assert.equal(g.platformCalls,0);assert.equal(g.clipboard,'你在做什么呢？\n第二行');
});

test('Ctrl+X/V、无修饰C、Alt组合与非译文目标不改动平台行为',()=>{
  for(const key of [{ctrlKey:true,key:'x'},{ctrlKey:true,key:'v'},{key:'c'},{ctrlKey:true,altKey:true,key:'c'},{ctrlKey:true,shiftKey:true,key:'C'},{metaKey:true,key:'Insert'}]){
    const g=fixture();g.select();g.event('keydown',{target:g.body,...key});assert.equal(g.platformCalls,1);assert.equal(g.clipboard,'untouched');
  }
  for(const type of ['pointerdown','mousedown','click','selectstart','contextmenu'])for(const target of ['source','button','input']){
    if(type==='click'&&target==='button')continue; // The existing manual handler owns this click; checked below.
    const g=fixture();g.event(type,{target:g[target]});assert.equal(g.platformCalls,1,type+' '+target);
  }
});

test('刷新按钮目标不被新增译文隔离抢占，仍执行原有一次手动刷新',()=>{
  const g=fixture();g.select();g.allowRefresh();
  const event=g.event('click',{target:g.button});
  assert.equal(event.defaultPrevented,true,'The pre-existing manual refresh handler must own the button click');
  assert.equal(g.refreshCalls.pump,1);assert.equal(g.record.state,'queued');assert.equal(g.record.retry,true);assert.equal(g.record.result,'');
  assert.equal(g.clipboard,'untouched');assert.equal(g.platformCalls,0,'Manual refresh already stops platform bubbling');
  g.event('click',{target:g.button});assert.equal(g.refreshCalls.pump,1,'A queued refresh still cannot start another request');
});

test('译文选择事件阻止平台取消，保留拖选/原生右键菜单默认行为',()=>{
  for(const type of ['pointerdown','mousedown','click','selectstart','contextmenu']){
    const g=fixture(),event=g.event(type);assert.equal(event.defaultPrevented,false,type);assert.equal(g.platformCalls,0,type);
  }
});

test('点击译文保留待发送确认和平台点击隔离，原生外部操作仍使确认失效',()=>{
  const g=fixture();g.run("pending={draftId:'copy-order-draft',element:copyEditor,sourceElement:copyEditor,phase:'translating'};");
  const event=g.event('click');
  assert.equal(g.run('pending.draftId'),'copy-order-draft','Selecting local translated text must not cancel the untouched draft');
  assert.equal(g.sent.some(value=>value.channel==='free:chat:draft-invalidated'),false);
  assert.equal(event.defaultPrevented,false);assert.equal(g.platformCalls,0);
  g.event('click',{target:g.source});
  assert.equal(g.run('pending'),null,'Native message actions can change reply/attachment state and must still invalidate the old confirmation');
  assert.ok(g.sent.some(value=>value.channel==='free:chat:draft-invalidated'&&value.payload.draftId==='copy-order-draft'&&value.payload.reason==='页面操作使原确认失效'));
});

test('按下译文仍先标记真实用户操作，阻止迟到的原生草稿回填覆盖',()=>{
  const g=fixture();g.run('activeNativeEdit={userInputStarted:false};');
  const event=g.event('pointerdown');
  assert.equal(g.run('activeNativeEdit.userInputStarted'),true,'Selection isolation must not suppress the existing native edit user-takeover guard');
  assert.equal(event.defaultPrevented,false);assert.equal(g.platformCalls,0);
});

test('系统菜单复制绑定发起它的聊天view，不依赖菜单回调提供聚焦WebContents',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../src/main.cjs'),'utf8');
  const start=source.indexOf("contents.on('context-menu',"),end=source.indexOf("\n  for (const event of",start);assert.ok(start>=0&&end>start);
  const record={},copies=[],failures=[],menus=[];let handler,quitting=false,destroyed=false,live=record,exists=true;
  const contents={on(_event,callback){handler=callback;},isDestroyed:()=>destroyed,copy:()=>copies.push('originating-child'),getURL:()=> 'https://web.whatsapp.com/'};
  const scope={contents,record,id:'public-pure',selectionRevision:0,navigationEpoch:0,activationTicket:0,views:{get:()=>live},store:{state:{accounts:{some:()=>exists}}},get quitting(){return quitting;},win:{},Menu:{buildFromTemplate(template){menus.push(template);return{popup(){}};}},reportView:(_record,error)=>failures.push(error),shell:{openExternal(){throw Error('Copy must not navigate');}}};
  vm.runInNewContext(source.slice(start,end),scope);
  handler({}, {selectionText:'公开译文',isEditable:false});
  const copy=menus[0].find(item=>item.id==='guest-copy-selection');assert.ok(copy?.enabled);assert.equal(copy.role,undefined);
  copy.click();assert.deepEqual(copies,['originating-child']);assert.deepEqual(failures,[]);
  for(const invalid of ['quit','replaced','destroyed','removed']){
    quitting=invalid==='quit';live=invalid==='replaced'?{}:record;destroyed=invalid==='destroyed';exists=invalid!=='removed';copy.click();
  }
  assert.deepEqual(copies,['originating-child'],'Closed/replaced accounts must not receive a late copy');
});

function imageMenuFixture(){
  const source=fs.readFileSync(path.join(__dirname,'../src/main.cjs'),'utf8');
  const start=source.indexOf("contents.on('context-menu',"),end=source.indexOf("\n  for (const event of",start);
  const record={},copies=[],menus=[],failures=[];let handler;
  const contents={on(_event,callback){handler=callback;},isDestroyed:()=>false,copy:()=>copies.push('text'),copyImageAt:(x,y)=>copies.push([x,y]),getURL:()=> 'https://web.whatsapp.com/'};
  const scope={contents,record,id:'public-image',selectionRevision:0,navigationEpoch:2,activationTicket:4,currentView:record,views:new Map([['public-image',record]]),store:{state:{accounts:[{id:'public-image'}]}},quitting:false,win:{},Menu:{buildFromTemplate(template){menus.push(template);return{popup(){}};}},reportView:(_record,error)=>failures.push(error),shell:{}};
  vm.runInNewContext(source.slice(start,end),scope);
  return {scope,copies,failures,open:params=>{handler({},params);return menus.at(-1);}};
}

test('大图右键用原始客体坐标复制图片，无文字选区也可用',()=>{
  const h=imageMenuFixture(),menu=h.open({mediaType:'image',hasImageContents:true,x:431,y:216,selectionText:'',isEditable:false});
  const image=menu.find(item=>item.id==='guest-copy-image');assert.equal(image.label,'复制图片');assert.equal(image.enabled,true);
  assert.equal(menu.find(item=>item.id==='guest-copy-selection').enabled,false);image.click();assert.deepEqual(h.copies,[[431,216]]);
});

test('大图菜单保留文字复制，未加载图片禁用，非图片不添加图片操作',()=>{
  const h=imageMenuFixture(),menu=h.open({mediaType:'image',hasImageContents:true,x:30,y:40,selectionText:'public caption'});
  menu.find(item=>item.id==='guest-copy-selection').click();assert.deepEqual(h.copies,['text']);
  assert.equal(h.open({mediaType:'image',hasImageContents:false}).find(item=>item.id==='guest-copy-image').enabled,false);
  for(const mediaType of ['none','video','canvas'])assert.equal(h.open({mediaType}).some(item=>item.id==='guest-copy-image'),false);
});

test('账号切换、导航及移除后旧图片菜单失效',()=>{
  for(const invalidate of [h=>h.scope.navigationEpoch++,h=>h.scope.activationTicket++,h=>h.scope.currentView={},h=>h.scope.views.clear(),h=>h.scope.store.state.accounts=[],h=>h.scope.quitting=true,h=>h.scope.contents.isDestroyed=()=>true]){
    const h=imageMenuFixture(),image=h.open({mediaType:'image',hasImageContents:true,x:1,y:2}).find(item=>item.id==='guest-copy-image');invalidate(h);image.click();assert.deepEqual(h.copies,[]);
  }
});

test('原生图片复制异常明确显示，不调用文字复制或替换为白图',()=>{
  const h=imageMenuFixture(),image=h.open({mediaType:'image',hasImageContents:true,x:1,y:2}).find(item=>item.id==='guest-copy-image');
  h.scope.contents.copyImageAt=()=>{throw Error('public image copy failure');};image.click();assert.deepEqual(h.copies,[]);assert.equal(h.failures[0].error,'public image copy failure');
});
