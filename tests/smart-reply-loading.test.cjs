'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../src/chat-preload.cjs'),'utf8');

// Public, in-memory DOM geometry. Actual browser focus/painting is covered by
// the separate isolated Electron driver, not claimed by this fixture.
function guest(){
  const events=[],sent=[],requests=[],observers=[],mutationObservers=[],listeners=new Map(),timers=[];
  class Element {
    constructor(tag='div',rect={left:100,top:500,width:400,height:80}){this.nodeType=1;this.tagName=tag.toUpperCase();this.rect=rect;this.attributes=new Map();this.style={};this.children=[];this.parentElement=null;this.connected=false;this.hidden=false;this.value='';this.textContent='';}
    get isConnected(){return this.connected||!!this.parentElement?.isConnected;}
    append(...children){for(const child of children){child.parentElement=this;this.children.push(child);}}
    remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);this.parentElement=null;this.connected=false;}
    setAttribute(name,value){this.attributes.set(name,String(value));}
    getAttribute(name){return this.attributes.get(name)??null;}
    closest(selector){if(selector.split(',').some(part=>{const match=part.trim().match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);return match&&(match[1]==='hidden'?this.hidden:this.attributes.has(match[1])&&(match[2]===undefined||this.attributes.get(match[1])===match[2]));}))return this;return this.parentElement?.closest(selector)||null;}
    getBoundingClientRect(){return {...this.rect,right:this.rect.left+this.rect.width,bottom:this.rect.top+this.rect.height};}
    getClientRects(){return this.isConnected&&!this.hidden?[this.getBoundingClientRect()]:[];}
    focus(){events.push('focus');document.activeElement=this;}
    dispatchEvent(event){events.push(event.type);}
  }
  const body=new Element('body');body.connected=true;
  const native=new Element('textarea');native.value='Public original draft';body.append(native);
  const anchor=new Element();body.append(anchor);
  const button=new Element('button');body.append(button);
  const document={readyState:'loading',body,documentElement:body,activeElement:native,hasFocus:()=>true,addEventListener(){},removeEventListener(){},querySelectorAll:selector=>selector==='.composer'?[native]:[],createElement:tag=>new Element(tag,{left:0,top:0,width:150,height:30})};
  const window={innerWidth:900,innerHeight:700,addEventListener(type,handler){const set=listeners.get(type)||new Set();set.add(handler);listeners.set(type,set);},removeEventListener(type,handler){listeners.get(type)?.delete(handler);}};
  class ResizeObserver {constructor(callback){this.callback=callback;this.targets=[];this.disconnected=false;observers.push(this);}observe(target){this.targets.push(target);}disconnect(){this.disconnected=true;}}
  class MutationObserver {constructor(callback){this.callback=callback;mutationObservers.push(this);}observe(){}disconnect(){this.disconnected=true;}}
  const ipcRenderer={on(){},send:(channel,payload)=>sent.push({channel,payload}),invoke:(_channel,payload)=>new Promise((resolve,reject)=>requests.push({payload,resolve,reject}))};
  let uuid=0;
  const context=vm.createContext({window,document,location:{href:'https://public-fixture.invalid/'},native,anchor,button,console,ResizeObserver,MutationObserver,crypto:{randomUUID:()=>`public-reply-${++uuid}`},localStorage:{getItem:()=>null,setItem(){}},require:()=>({ipcRenderer,contextBridge:{}}),setTimeout:()=>1,clearTimeout(){},setInterval:(_callback,ms)=>{timers.push(ms);return timers.length;},clearInterval(){}});
  vm.runInContext(source,context,{filename:'chat-preload.cjs'});
  const run=code=>vm.runInContext(code,context);
  run(`adapter={composer:'.composer',contextSelf:'.mine'};adapterName='demo';config={settings:{},translation:{incoming:true,outgoing:true,group:true},configRevision:1};context={conversationId:'public-peer',conversationKey:'demo:public-peer',conversationType:'private'};lastConversation=context.conversationKey;
    status=()=>{};detectContext=()=>globalThis.nextContext||context;captureBaseline=()=>{};incomingDisplayEnabled=()=>true;currentIncomingMessage=()=>true;discardIncomingMessage=element=>messages.delete(element);scheduleScan=()=>{};
    globalThis.record={id:'public-message',text:'Public incoming text',self:false,generation:incomingGeneration};messages.set(anchor,record);`);
  const begin=()=>run(`requestMessageReply({isTrusted:true,preventDefault(){},stopImmediatePropagation(){}},anchor,record,button)`);
  const loading=()=>body.children.filter(node=>node.attributes.has('data-free-composer-status'));
  const emit=(type,event={})=>{for(const callback of listeners.get(type)||[])callback({type,...event});};
  const makeAuxiliary=()=>{const auxiliary=new Element('textarea',{left:120,top:350,width:400,height:80});auxiliary.value='Public auxiliary draft';body.append(auxiliary);context.publicAuxiliary=auxiliary;run('auxiliaryInput=publicAuxiliary');return auxiliary;};
  return {run,context,document,window,native,anchor,button,body,events,sent,requests,observers,mutationObservers,listeners,timers,begin,loading,emit,makeAuxiliary,Element};
}
function assertClean(g){assert.equal(g.loading().length,0);assert.equal(g.run('composerStatus'),null);assert.equal(g.listeners.get('resize')?.size||0,0);assert.equal(g.listeners.get('scroll')?.size||0,0);assert.ok(g.observers.every(observer=>observer.disconnected));}

test('生成提示独立于原草稿且不聚焦、不发输入事件，成功后释放节点和观察器',async()=>{
  const g=guest(),active=g.document.activeElement,pending=g.begin();
  assert.equal(g.requests.length,1);assert.equal(g.loading().length,1);
  const node=g.loading()[0];assert.equal(node.textContent,'正在生成回复…');assert.equal(node.getAttribute('role'),'status');assert.equal(node.getAttribute('aria-live'),'polite');assert.equal(node.getAttribute('tabindex'),null);
  assert.match(node.style.cssText,/position:fixed/);assert.match(node.style.cssText,/pointer-events:none/);
  assert.ok(Number.parseFloat(node.style.top)+node.rect.height<g.native.rect.top);
  assert.equal(g.native.value,'Public original draft');assert.equal(g.document.activeElement,active);assert.deepEqual(g.events,[]);assert.deepEqual(g.timers,[]);
  assert.equal(g.button.getAttribute('aria-busy'),'true');g.requests[0].resolve({filled:true});await pending;
  assertClean(g);assert.equal(g.native.value,'Public original draft');assert.equal(g.document.activeElement,active);assert.deepEqual(g.events,[]);
});

test('辅助输入模式提示锚定辅助框，不修改两个草稿或焦点',async()=>{
  const g=guest(),auxiliary=g.makeAuxiliary(),pending=g.begin();
  assert.deepEqual(g.observers[0].targets,[auxiliary]);assert.ok(Number.parseFloat(g.loading()[0].style.top)+30<auxiliary.rect.top);
  assert.equal(auxiliary.value,'Public auxiliary draft');assert.equal(g.native.value,'Public original draft');assert.equal(g.document.activeElement,g.native);
  g.requests[0].resolve({generated:true,filled:false});await pending;assertClean(g);assert.deepEqual(g.events,[]);
});

test('失败清除提示并保留原草稿，busy 期间重复点击不新增状态或 API',async()=>{
  const g=guest(),pending=g.begin(),node=g.loading()[0];await g.begin();
  assert.equal(g.requests.length,1);assert.deepEqual(g.loading(),[node]);assert.equal(g.observers.length,1);
  g.requests[0].reject(Error('Public service failure'));await pending;
  assertClean(g);assert.equal(g.native.value,'Public original draft');assert.match(g.run('runtimeReason'),/Public service failure/);assert.deepEqual(g.events,[]);
});

test('滚动/窗口缩放/输入框尺寸变化只移动提示，空间不足不覆盖原草稿',async()=>{
  const g=guest(),pending=g.begin(),node=g.loading()[0];
  g.native.rect.top=400;g.emit('scroll');assert.equal(node.style.top,'364px');
  g.native.rect.top=5;g.emit('resize');assert.equal(node.style.top,'91px');assert.equal(node.hidden,false);
  g.window.innerHeight=100;g.observers[0].callback();assert.equal(node.hidden,true);
  g.window.innerHeight=700;g.native.rect.top=450;g.observers[0].callback();assert.equal(node.hidden,false);assert.equal(node.style.top,'414px');
  g.run('renderComposerStatus()');assert.deepEqual(g.loading(),[node]);assert.equal(g.observers.length,1);assert.equal(g.listeners.get('scroll').size,1);assert.deepEqual(g.events,[]);
  g.requests[0].resolve({filled:true});await pending;assertClean(g);
});

for(const platform of ['demo','whatsapp'])test(platform+' 切会话立即移除提示，迟到结果不能恢复它',async()=>{
  const g=guest();g.context.publicPlatform=platform;g.run('adapterName=publicPlatform');
  const pending=g.begin();assert.equal(g.loading().length,1);
  g.run("nextContext={conversationId:'public-next',conversationKey:'demo:public-next',conversationType:'private'};refreshContext()");
  assertClean(g);assert.equal(g.run('messageReplyRequest'),null);
  g.requests[0].resolve({filled:true});await pending;assertClean(g);assert.equal(g.native.value,'Public original draft');
});

test('页面离开清理请求提示和事件监听，迟到结果保持清理状态',async()=>{
  const g=guest();g.run('start()');const intervalCount=g.timers.length,pending=g.begin();assert.equal(g.timers.length,intervalCount);
  g.emit('pagehide');assertClean(g);assert.equal(g.run('stopped'),true);
  g.requests[0].resolve({filled:true});await pending;assertClean(g);assert.deepEqual(g.events,[]);
});

test('旧请求结束不能清掉新会话请求的提示',async()=>{
  const g=guest(),old=g.begin();g.run('clearMessages();messages.set(anchor,record)');const current=g.begin(),node=g.loading()[0];
  assert.equal(g.requests.length,2);g.requests[0].resolve({filled:true});await old;
  assert.deepEqual(g.loading(),[node]);assert.equal(g.run('messageReplyRequest.replyId'),g.requests[1].payload.replyId);
  g.requests[1].resolve({filled:true});await current;assertClean(g);
});

test('提示添加/移除/属性和文本变化属于内部 UI，邻接原生消息变化仍会扫描',async()=>{
  const g=guest(),pending=g.begin(),node=g.loading()[0];g.context.statusNode=node;
  const records=[{type:'childList',target:g.body,addedNodes:[node],removedNodes:[]},{type:'childList',target:g.body,addedNodes:[],removedNodes:[node]},{type:'attributes',target:node,attributeName:'hidden'},{type:'characterData',target:{nodeType:3,parentElement:node}}];
  for(const record of records){g.context.mutation=record;assert.equal(g.run('mutationNeedsScan(mutation)'),false);}
  g.context.mutation={type:'childList',target:g.body,addedNodes:[node,g.anchor],removedNodes:[]};assert.equal(g.run('mutationNeedsScan(mutation)'),true);
  g.requests[0].resolve({filled:true});await pending;assertClean(g);
});

for(const mode of ['native','auxiliary'])test(mode+' 翻译各阶段在输入框旁显示，不写入草稿、不改变焦点，结束即清理',()=>{
  const g=guest(),source=mode==='auxiliary'?g.makeAuxiliary():g.native;
  g.context.publicSource=source;
  g.run(`pending={element:native,sourceElement:publicSource,inputMode:'${mode}',stagedNative:${mode==='native'},phase:'translating'};renderComposerStatus()`);
  const node=g.loading()[0];assert.equal(node.textContent,'正在翻译，原文已保留…');
  assert.equal(g.run('composerStatusTarget'),source);
  for(const [phase,text]of [['staging','翻译完成，正在填入输入框…'],['staged','译文已填入，再按 Enter 发送'],['committing','正在提交，请勿重复发送…']]){
    g.context.nextPhase=phase;g.run('pending.phase=nextPhase;renderComposerStatus()');assert.deepEqual(g.loading(),[node]);assert.equal(node.textContent,text);
  }
  assert.equal(g.native.value,'Public original draft');assert.equal(g.document.activeElement,g.native);assert.deepEqual(g.events,[]);
  g.run('pending=null;renderComposerStatus()');assertClean(g);
});

test('非两步发送保留原确认界面，不新增输入框旁状态',()=>{
  const g=guest();g.run("pending={element:native,sourceElement:native,inputMode:'native',stagedNative:false,phase:'translating'};renderComposerStatus()");assertClean(g);
});

test('实际stage回填失败只报告命令错误，旧取消不触碰后续新草稿',async()=>{
  const g=guest();g.run(`
    globalThis.original={draftId:'public-stage',element:native,sourceElement:native,stagedNative:true,inputMode:'native',phase:'translating',snapshot:native.value,sourceSnapshot:native.value,generation,href:location.href,composerRevision,conversationKey:context.conversationKey};
    pending=original;validPending=()=>true;writeDraft=async()=>{throw Error('网页输入框未接受译文')};
  `);
  await g.run("command({commandId:'public-stage-command',draftId:'public-stage',action:'stage',text:'Public translated draft',conversationKey:context.conversationKey,pageToken})");
  const errors=g.sent.filter(item=>item.channel==='free:chat:command-result');assert.equal(errors.length,1);assert.equal(errors[0].payload.ok,false);assert.match(errors[0].payload.error,/网页输入框未接受译文/);
  assert.equal(g.sent.some(item=>item.channel==='free:chat:draft-invalidated'),false,'internal failure cannot cancel away its own error result');
  assert.equal(g.run('pending'),null);assert.equal(g.run('activeCommit'),null);assert.equal(g.native.value,'Public original draft');
  assert.equal(g.run("completedCommits.get('public-stage').cancelled"),true);
  g.run("native.value='Public newer draft';pending={...original,draftId:'public-new',snapshot:native.value,sourceSnapshot:native.value};globalThis.nextPending=pending");
  await g.run("command({commandId:'public-old-cleanup',draftId:'public-stage',action:'cancel',conversationKey:context.conversationKey,pageToken})");
  assert.equal(g.run('pending===nextPending'),true);assert.equal(g.native.value,'Public newer draft');assert.equal(g.sent.at(-1).payload.ok,true);assert.equal(g.sent.at(-1).payload.cancelled,true);
});

function stagedMutationGuest(phase='staged'){
  const g=guest();g.context.publicPhase=phase;
  g.run(`pending={draftId:'public-ready',element:native,sourceElement:native,stagedNative:true,inputMode:'native',phase:publicPhase,snapshot:native.value,sourceSnapshot:native.value,generation,href:location.href,composerRevision,conversationKey:context.conversationKey};start()`);
  const mutate=()=>g.mutationObservers.at(-1).callback([{type:'characterData',target:{nodeType:3,parentElement:g.native}}]);
  const input=trusted=>g.emit('input',{isTrusted:trusted,composedPath:()=>[g.native,g.body]});
  return {g,mutate,input};
}

test('就绪译文的DOM变化先于可信input时仍可编辑，后续真实输入更新草稿快照',()=>{
  const {g,mutate,input}=stagedMutationGuest();
  g.native.value='Public edited prepared translation';mutate();
  assert.equal(g.run('pending.phase'),'staged');
  assert.equal(g.sent.some(item=>item.channel==='free:chat:draft-invalidated'),false);
  input(true);g.run('checkPending()');
  assert.equal(g.run('pending.snapshot'),g.native.value);assert.equal(g.run('pending.sourceSnapshot'),g.native.value);
  assert.equal(g.run('validPending(pending)'),true);
});

test('程序改写草稿、会话变化仍失效，不能借延后的DOM检查绕过同步发送校验',()=>{
  for(const change of ['script','context']){
    const {g,mutate,input}=stagedMutationGuest();g.native.value='Public changed draft';mutate();
    if(change==='context')g.run("nextContext={conversationId:'public-next',conversationKey:'demo:public-next',conversationType:'private'}");
    input(change==='context');
    assert.equal(g.run('pending'),null);assert.equal(g.sent.filter(item=>item.channel==='free:chat:draft-invalidated').length,1);
    assert.equal(g.native.value,'Public changed draft');
  }
  const {g,mutate}=stagedMutationGuest();g.native.value='Public script-only edit';mutate();
  assert.equal(g.run('validPending(pending)'),false,'Every send validates the changed draft immediately');
  g.run('checkPending()');assert.equal(g.run('pending'),null);
});

test('等待服务和原生回填期间的草稿变化仍即时失效',()=>{
  for(const phase of ['translating','staging','committing']){
    const {g,mutate}=stagedMutationGuest(phase);g.native.value='Public newer draft';mutate();
    assert.equal(g.run('pending'),null);assert.equal(g.native.value,'Public newer draft');
    assert.equal(g.sent.filter(item=>item.channel==='free:chat:draft-invalidated').length,1);
  }
});
