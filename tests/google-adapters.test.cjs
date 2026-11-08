'use strict';
// Public legacy DOM contracts only. These fixtures do not log in or contact Google.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8');
class Element {
  constructor(text='',attrs={}){this.text=text;this.attrs={...attrs};this.isConnected=true;this.disabled=false;this.nodes=new Map();this.parents=new Map();this.outgoing=false;}
  get innerText(){return this.text;}set innerText(value){this.text=value;}
  get textContent(){return this.text;}set textContent(value){this.text=value;}
  closest(selector){return this.parents.get(selector)||null;}
  querySelector(selector){return this.nodes.get(selector)||null;}
  querySelectorAll(selector){const value=this.nodes.get(selector);return !value?[]:Array.isArray(value)?value:[value];}
  getClientRects(){return this.isConnected?[{}]:[];}
  getAttribute(key){return this.attrs[key]??null;}setAttribute(key,value){this.attrs[key]=String(value);}
  matches(selector){return selector.includes('button')&&this.button===true||selector==='a[href]'&&this.attrs.href!=null||selector==='.outgoing'&&this.outgoing;}
  contains(other){return other===this;}
  compareDocumentPosition(){return 4;}
  cloneNode(){const text=this.text;return {textContent:text,querySelectorAll:()=>[]};}
  focus(){}dispatchEvent(){return true;}
}
class Textarea extends Element {get value(){return this.text;}set value(value){this.text=value;}}
function fixture(platform){
  const events=new Map(),ipcEvents=new Map(),sent=[],calls=[],shown=[],selectorMap=new Map();
  const body=new Element('Public incoming text'),row=new Element(),editor=platform==='google-chat'?new Element('Public source text'):new Textarea('Public source text'),button=new Element();button.button=true;
  let submits=0;button.click=()=>{submits++;editor.text='';};
  const url={ 'google-chat':'https://mail.google.com/chat/u/0/', 'google-voice':'https://voice.google.com/u/0/messages?itemId=t.public-1', 'google-messages':'https://messages.google.com/web/conversations/public-1' }[platform];
  const location=new URL(url),document={readyState:'loading',addEventListener(){},querySelectorAll:selector=>selectorMap.get(selector)||[],createRange:()=>({selectNodeContents(){},cloneRange(){return this;}})};
  const ipcRenderer={on:(channel,fn)=>ipcEvents.set(channel,fn),send:(channel,payload)=>sent.push({channel,payload}),invoke:async(channel,payload)=>{calls.push({channel,payload});if(channel==='free:chat:translate')return {text:'Public translated text',provider:'google'};if(channel==='free:chat:insert-text'){editor.text=payload.text;return {ok:true};}throw Error('Unexpected capability '+channel);}};
  const scope=vm.createContext({URL,URLSearchParams,location,document,window:{addEventListener:(type,fn)=>events.set(type,[...(events.get(type)||[]),fn]),getSelection:()=>({removeAllRanges(){},addRange(){}})},crypto:{randomUUID:()=> 'google-fixture-page-token'},require:()=>({ipcRenderer,contextBridge:{}}),setTimeout,clearTimeout,setInterval:()=>1,clearInterval(){},Node:{DOCUMENT_POSITION_FOLLOWING:4},HTMLTextAreaElement:Textarea,HTMLInputElement:Textarea,InputEvent:class{constructor(type,value){this.type=type;Object.assign(this,value);}},Event:class{constructor(type,value){this.type=type;Object.assign(this,value);}},console});
  const run=code=>vm.runInContext(code,scope);vm.runInContext(source,scope);scope.fixturePlatform=platform;
  run(`adapterName=fixturePlatform;adapter=adapters[adapterName];config={settings:{readOnlyInspection:false,historyTranslation:true},translation:{incoming:true,outgoing:true,group:true,to:'en',outgoingTo:'es'},serviceReady:true};status=()=>{};renderDoubleInput=()=>{};scheduleScan=()=>{};showTranslation=(element,record)=>unitShow(record);`);scope.unitShow=record=>shown.push(record);
  const adapter=run('adapter');selectorMap.set(adapter.composer,[editor]);selectorMap.set(adapter.send,[button]);selectorMap.set(adapter.incoming,[body]);selectorMap.set(adapter.readRoot,[row]);
  let identityRoot,timeRoot;
  if(platform==='google-chat'){
    identityRoot=new Element('',{'data-hovercard-id':'public@example.test'});selectorMap.set('header [data-hovercard-id], [data-menu-corner] [data-hovercard-id], c-wiz[data-group-id] [data-hovercard-id]',[identityRoot]);
    row.nodes.set('[data-member-id][data-is-message]>img',new Element());body.parents.set('c-wiz[data-creator-id], [data-id][data-user-id]',row);
    timeRoot=new Element();const stamp=new Element('',{'data-absolute-timestamp':String(new Date(2020,0,1,12).getTime())});timeRoot.nodes.set('[data-absolute-timestamp]',stamp);body.parents.set('[jscontroller][jsdata]',timeRoot);timeRoot.stamp=stamp;
  }else if(platform==='google-voice'){
    row.nodes.set('.incoming',new Element());body.parents.set('gv-text-message-item',row);timeRoot=new Element('Wednesday, January 1 2020, 12:00 PM.');row.nodes.set('.container>.cdk-visually-hidden',timeRoot);
  }else{
    identityRoot=new Element('',{href:url});selectorMap.set('[routerlinkactive="selected"][aria-selected="true"]',[identityRoot]);body.parents.set('.text-msg-container',row);timeRoot=new Element('',{'aria-label':'Public message 2020年1月1日 12:00'});body.parents.set('mws-text-message-part',timeRoot);
  }
  return{platform,scope,run,sent,calls,shown,selectorMap,body,row,editor,button,adapter,identityRoot,timeRoot,submits:()=>submits,scan:()=>run('scan()'),flush:()=>new Promise(setImmediate),command:async(action,text)=>{scope.unitAction=action;scope.unitText=text;return run(`command({commandId:'google-command-'+(++sequence),pageToken,draftId:pending.draftId,conversationKey:context.conversationKey,action:unitAction,text:unitText})`);}};
}

for(const platform of ['google-chat','google-voice','google-messages']){
  test(platform+'：旧合同确认对象/双方/历史，扫描实际走有限翻译IPC且不制造新来信',async()=>{
    const h=fixture(platform);h.run('refreshContext()');assert.ok(h.run('context.conversationKey').startsWith(platform+':'));assert.equal(h.run('context.conversationType'),'private');assert.equal(h.run('adapter.arrivalReliable'),false);assert.equal(h.run('adapter.stableMessageIds'),false);assert.equal(h.run('googleDirection(document.querySelectorAll(adapter.incoming)[0])'),'other');
    assert.equal(h.run('googleHistory(document.querySelectorAll(adapter.incoming)[0]).isOld'),true);h.scan();await h.flush();assert.equal(h.shown.length,0,'translation settlement waits for the queued scan');h.scan();assert.equal(h.calls.filter(c=>c.channel==='free:chat:translate').length,1);assert.equal(h.calls[0].payload.direction,'incoming');assert.equal(h.calls[0].payload.isOld,true);assert.equal(h.shown[0].result,'Public translated text');assert.equal(h.run('messageId(document.querySelectorAll(adapter.incoming)[0])'),'');
    if(platform==='google-chat')h.row.nodes.delete('[data-member-id][data-is-message]>img');else if(platform==='google-voice'){h.row.nodes.delete('.incoming');h.row.nodes.set('.outgoing',new Element());}else h.row.outgoing=true;
    assert.equal(h.run('googleDirection(document.querySelectorAll(adapter.incoming)[0])'),'self');h.body.text='Public outgoing text';h.scan();await h.flush();assert.equal(h.calls.at(-1).payload.direction,'self');assert.ok(h.sent.every(e=>e.channel!=='free:chat:new-message'));assert.throws(()=>h.run('readContext(context.conversationKey)'),/稳定消息标识/);
  });
  test(platform+'：未知历史不上传、不伪造可点击翻译；稳定对象变化拒绝旧结果',async()=>{
    const h=fixture(platform);if(platform==='google-chat')h.timeRoot.stamp.attrs['data-absolute-timestamp']='invalid';else if(platform==='google-voice')h.timeRoot.text='unknown local date';else h.timeRoot.attrs['aria-label']='unknown local date';h.scan();await h.flush();assert.equal(h.calls.length,0);assert.equal(h.shown[0].historyUnknown,true);assert.equal(h.shown[0].state,'unavailable');assert.match(h.run('googleCapabilityReason()'),/消息时间未识别/);
    const late=fixture(platform);late.run('refreshContext()');late.run(`unitTranslateResolve=null;ipcRenderer.invoke=()=>new Promise(resolve=>unitTranslateResolve=resolve)`);late.scan();late.run(`context={...context,conversationKey:'changed-object'};incomingGeneration++;messages.clear()`);late.run(`unitTranslateResolve({text:'stale translation'})`);await late.flush();assert.equal(late.shown.length,0);
  });
  test(platform+'：原生草稿受限写入和真实发送控件路径，重复命令不再触发',async()=>{
    const h=fixture(platform);h.run('refreshContext()');h.scope.unitEditor=h.editor;h.run(`prepare({preventDefault(){},stopImmediatePropagation(){}},unitEditor)`);assert.equal(h.sent.at(-1).payload.inputMode,'native');await h.command('send','Public translated send');assert.equal(h.submits(),1);assert.equal(h.editor.text,'');assert.equal(h.sent.at(-1).payload.ok,true);
    h.scope.unitReplay=h.sent.at(-1).payload.commandId;await h.run("command({commandId:unitReplay,pageToken,action:'send',text:'Public translated send'})");assert.equal(h.submits(),1);
    assert.equal(h.run('pending'),null);assert.ok(h.calls.every(c=>c.channel==='free:chat:insert-text'));
  });
}
test('Google身份严格拒绝错原点、冲突hovercard、缺失/重复itemId及错选中对象，不靠显示名称兜底',()=>{
  const chat=fixture('google-chat');chat.selectorMap.get('header [data-hovercard-id], [data-menu-corner] [data-hovercard-id], c-wiz[data-group-id] [data-hovercard-id]').push(new Element('',{'data-hovercard-id':'other@example.test'}));assert.equal(chat.run('googleIdentity().id'),'');
  const voice=fixture('google-voice');voice.scope.location=new URL('https://voice.google.com/?itemId=one&itemId=two');assert.equal(voice.run('googleIdentity().id'),'');voice.scope.location=new URL('https://attacker.invalid/?itemId=one');assert.equal(voice.run('googleIdentity().id'),'');
  const messages=fixture('google-messages');messages.identityRoot.attrs.href='https://messages.google.com/web/conversations/different';assert.equal(messages.run('googleIdentity().id'),'');
  for(const platform of ['google-chat','google-voice','google-messages']){const h=fixture(platform);h.selectorMap.get(h.adapter.composer).push(new Element());assert.equal(h.run('composer()'),null);assert.equal(h.run('detectContext().conversationId'),'');}
});
