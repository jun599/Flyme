'use strict';
// Public legacy structures only; no real account, original script or API runs.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8');
function fixture(platform){
  let metadataReading=false,document,submits=0,acceptNative=true;
  const selectors=new Map(),events=new Map(),sent=[],calls=[],shown=[],nativeReaders=[];
  class Element {
    constructor(text='',attrs={}){this.text=text;this.attrs={...attrs};this.isConnected=true;this.disabled=false;this.hidden=false;this.nodes=new Map();this.parents=new Map();this.rules=new Set();}
    get innerText(){assert.equal(metadataReading,false,'metadata must never read text');return this.text;}set innerText(value){this.text=value;}
    get textContent(){assert.equal(metadataReading,false,'metadata must never read text');return this.text;}set textContent(value){this.text=value;}
    getAttribute(key){return this.attrs[key]??null;}setAttribute(key,value){this.attrs[key]=String(value);}
    get attributes(){return Object.entries(this.attrs).map(([name,value])=>({name,value}));}removeAttribute(key){delete this.attrs[key];}
    closest(selector){return this.matches(selector)?this:this.parents.get(selector)||null;}
    matches(selector){return !!(this.rules.has(selector)||this.button&&selector==='button, [role="button"], input[type="submit"]');}
    querySelectorAll(selector){const result=this.nodes.get(selector);return !result?[]:Array.isArray(result)?result:[result];}
    querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
    contains(other){return other===this||[...this.nodes.values()].flat().includes(other);}
    getClientRects(){return this.isConnected&&!this.hidden?[{}]:[];}
    cloneNode(){return {textContent:this.text,querySelectorAll:()=>[]};}
    compareDocumentPosition(){return 4;}
    focus(){document.activeElement=this;}dispatchEvent(){return true;}
  }
  class Textarea extends Element {get value(){assert.equal(metadataReading,false,'metadata must never read draft');return this.text;}set value(value){this.text=value;}select(){this.selected=true;}}
  const body=new Element('Public received message'),row=new Element(),editor=platform==='line-business'?new Textarea('Public source draft'):new Element('Public source draft'),panel=new Element(),selected=new Element('',{'data-observer-list-item-id':'public-peer'}),button=new Element();button.button=true;
  const editors={send:editor,reply:new Element('Public reply draft'),edit:new Element('Public edit draft')},buttons={send:button,reply:new Element(),edit:new Element()};
  for(const [mode,send]of Object.entries(buttons)){send.button=true;send.click=()=>{submits++;editors[mode].text='';};}
  document={readyState:'loading',activeElement:editor,addEventListener(){},querySelectorAll:selector=>selectors.get(selector)||[],createRange:()=>({selectNodeContents(){},cloneRange(){return{...this};}}),createTextNode:text=>({textContent:text})};
  const location=new URL(platform==='line-business'?'https://manager.line.biz/account/public/chat/public-peer':'https://app.zoom.us/wc/team-chat');
  const ipcRenderer={on:(channel,handler)=>events.set(channel,handler),send:(channel,payload)=>sent.push({channel,payload}),invoke:async(channel,payload)=>{
    calls.push({channel,payload});
    if(channel==='free:chat:translate')return {text:'Public translated message',provider:'google'};
    if(channel==='free:chat:insert-text'){if(acceptNative)document.activeElement.text=payload.text;return {ok:true};}
    if(channel==='free:chat:commit-staged')return {ok:true};
    throw Error('Unexpected capability '+channel);
  }};
  const mainWorld=vm.createContext({document,location,URL,console});
  const contextBridge={executeInMainWorld({func,args}){assert.equal(func.name,'readLineZoomMetadataInMainWorld');assert.deepEqual([...args],[platform]);nativeReaders.push(func.name);mainWorld.unitArgs=args;metadataReading=true;try{return vm.runInContext('('+func.toString()+')(...unitArgs)',mainWorld);}finally{metadataReading=false;}}};
  const scope=vm.createContext({document,location,URL,window:{addEventListener(){},getSelection:()=>({removeAllRanges(){},addRange(){}})},crypto:{randomUUID:()=> 'line-zoom-fixture-token'},require:()=>({ipcRenderer,contextBridge}),setTimeout,clearTimeout,setInterval:()=>1,clearInterval(){},HTMLTextAreaElement:Textarea,HTMLInputElement:Textarea,InputEvent:class{},Event:class{},Node:{DOCUMENT_POSITION_FOLLOWING:4},console});
  const run=code=>vm.runInContext(code,scope);vm.runInContext(source,scope);scope.unitPlatform=platform;scope.unitShow=record=>shown.push(record);
  run(`adapterName=unitPlatform;adapter=adapters[adapterName];config={settings:{historyTranslation:true},translation:{incoming:true,outgoing:true,group:true,to:'zh',outgoingTo:'en'},serviceReady:true};status=()=>{};renderDoubleInput=()=>{};scheduleScan=()=>{};showTranslation=(element,record)=>unitShow(record);`);
  const adapter=run('adapter');selectors.set(adapter.incoming,[body]);selectors.set(adapter.readRoot,[panel]);
  let header,unit,host;
  if(platform==='line-business'){
    host=new Element();host.shadowRoot=new Element();host.shadowRoot.nodes.set('textarea',[editor]);selectors.set('#editor',[host]);
    header=new Element();header.__vue__={isUserChat:true};unit=new Element();unit.__vue__={setValue(){throw Error('Metadata must never invoke Vue setter');}};
    selectors.set('#content-secondary .sub-header',[header]);selectors.set('#editable-unit',[unit]);selectors.set(adapter.send,[button]);
    body.parents.set('.chat-body',row);row.rules.add('.chat-secondary:not(.chat-reverse) .chat-body');row.__vue__={messageModel:{timestamp:new Date(2020,0,1,12).getTime()}};
  }else{
    selectors.set('[data-testid="active_panel"]',[panel]);selectors.set('[data-observer-list-item-id][class*="activated"]',[selected]);
    row.attrs['data-message-id']='public-message-1';row.rules.add('[data-message-id]');row.rules.add('[data-id], [data-message-id], [data-mid]');body.parents.set('[data-message-id]',row);row.nodes.set('._textContent_1iev9_34',[body]);
    row.__reactProps$public={children:[{props:{message:{time:new Date(2020,0,1,12).getTime()}}}]};
    for(const [mode,[input,send]]of Object.entries(run('ZOOM_EDITORS'))){panel.nodes.set(`[data-testid="${input}"] [contenteditable]`,mode==='send'?[editors[mode]]:[]);panel.nodes.set(`[data-testid="${send}"]`,[buttons[mode]]);}
  }
  scope.unitEditor=editor;
  return{platform,run,scope,document,selectors,events,sent,calls,shown,nativeReaders,body,row,editor,panel,selected,button,editors,buttons,adapter,header,unit,host,setURL:value=>{scope.location=mainWorld.location=new URL(value);},submits:()=>submits,acceptNative:value=>{acceptNative=value;},flush:()=>new Promise(setImmediate),scan:()=>run('scan()'),prepare:()=>run('prepare({preventDefault(){},stopImmediatePropagation(){}},composer())'),command:async(action,text)=>{scope.unitAction=action;scope.unitText=text;return run(`command({commandId:'line-zoom-command-'+(++sequence),pageToken,draftId:pending?.draftId,conversationKey:context.conversationKey,action:unitAction,text:unitText})`);}};
}

for(const platform of ['line-business','zoom']){
  test(platform+'：实际固定主世界元数据读取、双方正文/历史翻译 IPC，不把DOM新增冒充新来信',async()=>{
    const h=fixture(platform);h.run('refreshContext()');assert.equal(h.run('context.conversationId'),'public-peer');assert.equal(h.run('context.conversationType'),'private');assert.equal(h.run('composer()'),h.editor);
    assert.equal(h.run('adapter.arrivalReliable'),false);h.scan();await h.flush();assert.equal(h.shown.length,0,'translation settlement waits for the queued scan');h.scan();assert.equal(h.calls[0].channel,'free:chat:translate');assert.equal(h.calls[0].payload.direction,'incoming');assert.equal(h.calls[0].payload.isOld,true);assert.equal(h.shown[0].result,'Public translated message');
    if(platform==='line-business'){h.row.rules.clear();h.row.rules.add('.chat-reverse:not(.chat-secondary) .chat-body');}else h.body.rules.add('._highlight_1iev9_55');
    h.body.text='Public outgoing message';h.scan();await h.flush();assert.equal(h.calls.at(-1).payload.direction,'self');assert.ok(h.sent.every(value=>value.channel!=='free:chat:new-message'));assert.ok(h.nativeReaders.length>0);
    if(platform==='line-business'){assert.equal(h.run('messageId(document.querySelectorAll(adapter.incoming)[0])'),'');assert.throws(()=>h.run('readContext(context.conversationKey)'),/稳定消息标识/);}else assert.equal(h.run('messageId(document.querySelectorAll(adapter.incoming)[0])'),'zoom:public-peer:public-message-1');
  });
  test(platform+'：时间缺失/无效明确暂停，不上传正文、不产生假手动翻译入口',async()=>{
    const h=fixture(platform);if(platform==='line-business')h.row.__vue__.messageModel.timestamp='not a date';else h.row.__reactProps$public.children[0].props.message.time='not a date';
    h.scan();await h.flush();assert.equal(h.calls.length,0);assert.equal(h.shown[0].historyUnknown,true);assert.equal(h.shown[0].state,'unavailable');assert.match(h.run('lineZoomCapabilityReason()'),/消息来源或时间未识别/);
  });
  test(platform+'：原生有限编辑、实际发送按钮、命令去重和错误保留原文',async()=>{
    const h=fixture(platform);h.prepare();await h.command('send','Public translated send');assert.equal(h.submits(),1);assert.equal(h.editor.text,'');assert.equal(h.sent.at(-1).payload.ok,true);assert.equal(h.calls.filter(value=>value.channel==='free:chat:insert-text').length,1);
    if(platform==='line-business')assert.equal(h.editor.selected,true,'Shadow textarea must select old text before native insertion');
    h.scope.unitReplay=h.sent.at(-1).payload.commandId;await h.run("command({commandId:unitReplay,pageToken,action:'send',text:'Public translated send'})");assert.equal(h.submits(),1);
    const failed=fixture(platform);failed.acceptNative(false);failed.prepare();await failed.command('send','Rejected translation');assert.equal(failed.submits(),0);assert.equal(failed.editor.text,'Public source draft');assert.equal(failed.sent.at(-1).payload.ok,false);assert.match(failed.sent.at(-1).payload.error,/未接受译文/);
  });
  test(platform+'：对象切换拒绝迟到翻译，错误原点和重复身份不靠显示名兜底',async()=>{
    const h=fixture(platform);h.run('refreshContext()');h.run('ipcRenderer.invoke=()=>new Promise(resolve=>unitRelease=resolve)');h.scan();
    if(platform==='line-business')h.setURL('https://manager.line.biz/account/public/chat/different-peer');else h.selected.attrs['data-observer-list-item-id']='different-peer';
    h.run('refreshContext();unitRelease({text:"Old object translation"})');await h.flush();assert.equal(h.shown.length,0);
    const wrong=fixture(platform);wrong.setURL('https://wrong.invalid/chat/public-peer');assert.equal(wrong.run('detectContext().conversationId'),'');
    const duplicate=fixture(platform);if(platform==='line-business')duplicate.selectors.get('#content-secondary .sub-header').push(duplicate.header);else duplicate.selectors.get('[data-observer-list-item-id][class*="activated"]').push(duplicate.selected);assert.equal(duplicate.run('detectContext().conversationId'),'');
  });
}

test('LINE Business：Shadow DOM/Vue 类型或输入框多匹配时停止，不直接调用站点 setter',()=>{
  const h=fixture('line-business');h.header.__vue__.isUserChat=false;assert.equal(h.run('detectContext().conversationType'),'group');
  h.header.__vue__.isUserChat=undefined;assert.equal(h.run('detectContext().conversationId'),'');h.header.__vue__.isUserChat=true;
  h.unit.__vue__.setValue=undefined;assert.equal(h.run('detectContext().conversationId'),'');h.unit.__vue__.setValue=()=>{};
  h.host.shadowRoot.nodes.get('textarea').push(h.editor);assert.equal(h.run('composer()'),null);
});

test('LINE Business：图片按原caret合同占位并安全恢复，已变图片不复用旧翻译结果',async()=>{
  const h=fixture('line-business'),image={attrs:{src:'https://example.test/public-emoji.png',alt:'Public emoji',onerror:'must not copy'},get attributes(){return Object.entries(this.attrs).map(([name,value])=>({name,value}));},cloneNode(){return {attrs:{...this.attrs},get attributes(){return Object.entries(this.attrs).map(([name,value])=>({name,value}));},removeAttribute(name){delete this.attrs[name];}};}};
  h.body.nodes.set('img',[image]);h.body.cloneNode=()=>{let text='Public emoji message';return {get textContent(){return text;},querySelectorAll:selector=>selector==='img'?[{replaceWith(value){text='Public '+value+' message';}}]:[]};};
  assert.equal(h.run('messageText(document.querySelectorAll(adapter.incoming)[0])'),'Public ^ message');
  const children=[];h.scope.unitTarget={textContent:'',append:value=>children.push(value)};h.run("appendLineTranslation(unitTarget,'Translated ^ message',document.querySelectorAll(adapter.incoming)[0])");
  assert.equal(children[0].textContent,'Translated ');assert.equal(children[1].attrs.src,image.attrs.src);assert.equal(children[1].attrs.alt,'Public emoji');assert.equal(children[1].attrs.onerror,undefined);assert.equal(children[2].textContent,' message');
  h.run('ipcRenderer.invoke=()=>new Promise(resolve=>unitRelease=resolve)');h.scan();image.attrs.src='https://example.test/changed-public-emoji.png';h.run('unitRelease({text:"Old image result"})');await h.flush();assert.equal(h.shown.length,0);
});

test('Zoom：主/引用/编辑三个输入与对应发送按钮逐一绑定，多匹配/未选目标停止',async()=>{
  const h=fixture('zoom'),modes=h.run('ZOOM_EDITORS');
  for(const mode of ['send','reply','edit']){
    for(const [name,[input]]of Object.entries(modes))h.panel.nodes.set(`[data-testid="${input}"] [contenteditable]`,name===mode?[h.editors[name]]:[]);
    h.editors[mode].text='Public '+mode+' source';h.document.activeElement=h.editors[mode];assert.equal(h.run('composer()'),h.editors[mode]);assert.equal(h.run('resolveSend()'),h.buttons[mode]);
    h.prepare();await h.command('send','Public '+mode+' translation');assert.equal(h.sent.at(-1).payload.ok,true);assert.equal(h.editors[mode].text,'');
  }
  assert.equal(h.submits(),3);
  h.panel.nodes.set('[data-testid="chat_box"] [contenteditable]',[h.editor]);h.document.activeElement=null;assert.equal(h.run('composer()'),null,'Two visible modes without one focused target must pause');
  h.document.activeElement=h.editor;assert.equal(h.run('composer()'),h.editor);assert.equal(h.run('resolveSend()'),h.button);
  h.panel.nodes.set('[data-testid="chat_box"] [contenteditable]',[h.editor,h.editor]);assert.equal(h.run('composer()'),null);
});

test('Zoom：T11第一步/第二步沿用原目标；编辑模式集合变化使stage失效而不点错按钮',async()=>{
  const h=fixture('zoom');h.run('refreshContext()');h.scope.unitAux={value:'Public auxiliary source',isConnected:true,focus(){h.document.activeElement=this;}};
  h.run('auxiliaryInput=unitAux;config.settings.doubleInput=true;prepare({preventDefault(){},stopImmediatePropagation(){}},composer(),unitAux)');await h.command('stage','Public staged translation');assert.equal(h.run('pending.phase'),'staged');assert.equal(h.submits(),0);assert.equal(h.run('composer()'),h.editor);
  h.run('commitStaged({preventDefault(){},stopImmediatePropagation(){}})');await h.flush();assert.equal(h.calls.filter(value=>value.channel==='free:chat:commit-staged').length,1);await h.command('send','Public staged translation');assert.equal(h.submits(),1);
  h.editor.text='Another source';h.document.activeElement=h.editor;h.prepare();await h.command('fill','Another translated draft');
  h.editor.text='Mode change source';h.document.activeElement=h.editor;h.prepare();const draft=h.run('pending.draftId');h.panel.nodes.set('[data-testid="reply_chat_box"] [contenteditable]',[h.editors.reply]);h.run('checkPending()');assert.equal(h.run('pending'),null);assert.equal(h.sent.at(-1).payload.draftId,draft);assert.equal(h.submits(),1);
});

test('Zoom：重复消息ID、React元数据歧义暂停；群类型明确且上下文双方来源正确',()=>{
  const h=fixture('zoom');h.selected.attrs['data-observer-list-item-id']='public-conference';h.run('refreshContext()');assert.equal(h.run('context.conversationType'),'group');
  h.body.rules.add('._highlight_1iev9_55');h.run('refreshContext()');const result=h.run('readContext(context.conversationKey)');assert.equal(result.messages[0].sender,'self');
  h.row.__reactProps$second=h.row.__reactProps$public;h.run('refreshContext()');assert.equal(h.run('lineZoomPolicy(document.querySelectorAll(adapter.incoming)[0]).historyUnknown'),true);assert.throws(()=>h.run('readContext(context.conversationKey)'),/来源或时间/);
  delete h.row.__reactProps$second;h.selectors.get(h.adapter.incoming).push(h.body);h.run('refreshContext()');assert.equal(h.run('messageId(document.querySelectorAll(adapter.incoming)[0])'),'');
});
