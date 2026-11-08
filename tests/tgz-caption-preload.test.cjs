'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{randomUUID}=require('node:crypto');
const source=fs.readFileSync(require.resolve('../src/caption-preload.cjs'),'utf8');
const contextSource=fs.readFileSync(require.resolve('../src/telegram-context-preload.cjs'),'utf8').split('(function startTelegramContextAdapter')[0];
const pageSource=source.split('(function startManualCaptionAdapter')[0];
const plain=value=>JSON.parse(JSON.stringify(value)),tick=()=>new Promise(setImmediate);

// Contract fixture from the deployed AttachmentModal, MessageInput and Tiptap
// source maps recorded in output/rea-fixes-20261105/tgz-caption/contract.md.
// This exercises native-editor transactions and the preload boundary, not TG
// network delivery. Only the ESM loader and Electron boundary are substituted.
class Node {
  constructor(tagName='DIV'){this.tagName=tagName;this.children=[];this.dataset={};this.isContentEditable=false;this.disabled=false;this.textContent='';}
  append(node){this.children.push(node);node.parentElement=this;}
  get nextElementSibling(){const siblings=this.parentElement?.children;return siblings?.[siblings.indexOf(this)+1];}
  contains(node){return this===node||this.children.some(child=>child.contains(node));}
  closest(selector){if(selector==='.Modal.open')return this.modal?.open?this.modal:null;if(selector==='.CustomSendMenu_items .MenuItem')return this.menuItem||null;return null;}
  querySelector(selector){return this.queries?.[selector]||null;}
  querySelectorAll(){return this.media||[];}
  getClientRects(){return this.visible===false?[]:[{}];}
  getAttribute(name){return this.attributes?.[name]??null;}
  setAttribute(name,value){(this.attributes??={})[name]=value;}
}
async function fixture(t,{kind='private',text='公开图片附言',outgoing=true,prohibitChinese=true,combo='enter',full=false}={}){
  const root=new Node(),drop=new Node(),attachments=new Node(),media=new Node(),image=new Node('IMG'),caption=new Node(),input=new Node(),element=new Node(),wrapper=new Node(),button=new Node('BUTTON'),menuItem=new Node();
  root.open=true;input.modal=root;menuItem.menuItem=menuItem;element.isContentEditable=true;image.attributes={src:'blob:public-fixture-image'};media.media=[image];attachments.append(media);root.append(drop);drop.append(attachments);drop.append(caption);caption.append(input);input.append(element);caption.append(wrapper);wrapper.append(button);wrapper.append(menuItem);
  root.queries={'[data-dropzone]':drop,'#caption-input-text':input};drop.queries={':scope > .custom-scroll':attachments};input.queries={'.ProseMirror[contenteditable="true"]':element};wrapper.queries={button};
  let value=text,global={auth:{state:'authorizationStateReady'},currentUserId:'1001',users:{byId:{'1001':{id:'1001',isSelf:true}}},chats:{byId:{}},sharedState:{settings:{messageSendKeyCombo:combo}}},list={chatId:kind==='private'?'1002':'-2001',type:'thread'};
  global.chats.byId[list.chatId]={id:list.chatId,type:kind==='private'?'chatTypePrivate':kind==='group'?'chatTypeSuperGroup':'chatTypeChannel'};
  const transactions=[],api={Xp:()=>global,Po:()=>list},events=new Map(),listeners=new Map(),requests=[],cancellations=[],imports=[];
  const editor={isDestroyed:false,view:{dom:element},state:{doc:{}},getText(){return value;},commands:{setContent(content,options){transactions.push({content:plain(content),options:plain(options)});value=content.content.map(paragraph=>(paragraph.content||[]).map(part=>part.text).join('')).join('\n');editor.state.doc={};return true;}}};element.editor=editor;
  const window={addEventListener(name,handler){if(!events.has(name))events.set(name,[]);events.get(name).push(handler);},dispatchEvent(){},postMessage(){}};window.top=window;
  const document={body:new Node('BODY'),getElementById:id=>id==='caption-input-text'?input:null,querySelectorAll:selector=>[{getAttribute:()=>selector.startsWith('script')?'/a/assets/index-NeLJdjHU.js':'/a/assets/InputText-uDC29-rO.js'}],createElement:()=>{const node=new Node('P');root.queries['[data-flyme-caption-status]']=node;return node;}};
  const location={origin:'https://web.telegram.org',pathname:'/a/',href:'https://web.telegram.org/a/'};
  const ipcRenderer={on:(name,handler)=>listeners.set(name,handler),send:(channel,payload)=>cancellations.push({channel,payload:plain(payload)}),invoke(channel,payload){return new Promise((resolve,reject)=>requests.push({channel,payload:plain(payload),resolve,reject}));}};
  const context=vm.createContext({window,document,location,URL,crypto:{randomUUID},Event:class{constructor(type){this.type=type;}},publicImport:async url=>{imports.push(url);return api;},require:()=>({ipcRenderer,contextBridge:{executeInMainWorld:({func,args})=>Reflect.apply(func,null,args)}}),process:{isMainFrame:true},setInterval:()=>1,clearInterval(){},setTimeout,clearTimeout});
  vm.runInContext(contextSource.replace('await import(moduleURL)','await publicImport(moduleURL)'),context);context.installTelegramContextReaderInMainWorld();window[Symbol.for('flyme.telegram.context.v1')].read('telegram-z',list.chatId);
  vm.runInContext((full?source:pageSource).replace('await import(location.origin+module)','await publicImport(location.origin+module)'),context);
  const config={platform:'telegram-z',pageToken:'tgz-caption-page',configRevision:1,conversationKey:'telegram-z:'+list.chatId,translation:{outgoing,prohibitChinese},settings:{}};
  const command=(action,extra={})=>plain(context.reconcileTelegramZCaptionInMainWorld({action,platform:config.platform,pageToken:config.pageToken,configRevision:config.configRevision,conversationKey:config.conversationKey,enabled:config.translation.outgoing||config.translation.prohibitChinese,outgoing:config.translation.outgoing,prohibitChinese:config.translation.prohibitChinese,...extra}));
  const configure=()=>full?listeners.get('free:chat:config')(null,plain(config)):command('configure');
  configure();await tick();configure();
  t.after(()=>{if(full)for(const handler of events.get('pagehide')||[])handler();else command('disable');});
  const fire=(type,target,extra={})=>{const event={isTrusted:true,type,target,key:type==='keydown'?'Enter':undefined,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra};for(const handler of events.get(type)||[]){handler(event);if(event.stopped)break;}return event;};
  return {root,drop,attachments,media,image,caption,input,element,wrapper,button,menuItem,editor,transactions,window,document,location,api,imports,events,listeners,requests,cancellations,context,config,command,configure,fire,text:()=>value,edit:next=>{value=next;editor.state.doc={};},global:()=>global,list:()=>list,globalTo:next=>global=next,listTo:next=>list=next};
}

test('TGZ首手势只取附言并经原生Tiptap事务回填；第二手势放行且未包装原生发送',async t=>{
  for(const kind of ['private','group','channel']){
    const h=await fixture(t,{kind}),request=h.command('inspect');assert.equal(request.state,'pending');assert.equal(request.conversationType,kind);assert.equal(h.text(),'公开图片附言');assert.equal(h.transactions.length,0);
    assert.equal(h.command('stage',{requestId:request.requestId,text:'Public image caption\nSecond line'}).state,'staged');
    assert.deepEqual(h.transactions,[{content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Public image caption'}]},{type:'paragraph',content:[{type:'text',text:'Second line'}]}]},options:{emitUpdate:true}}]);
    assert.equal(h.text(),'Public image caption\nSecond line');assert.equal(h.command('inspect').state,'bypass');
    assert.equal(h.editor.commands.setContent.name,'setContent');assert.equal(h.window.sendMessage,undefined);assert.equal(h.window.apiManagerProxy,undefined);
  }
});

test('TGZ关闭自动翻译仍独立禁汉字；英文及无附言保持原生路径',async t=>{
  const h=await fixture(t,{outgoing:false});assert.match(h.command('inspect').error,/关闭翻译不会绕过/);assert.equal(h.transactions.length,0);
  h.edit('Public image caption');assert.equal(h.command('inspect').state,'bypass');h.edit('');assert.equal(h.command('inspect').state,'bypass');
  h.config.translation.prohibitChinese=false;h.configure();h.edit('中文');assert.equal(h.command('inspect').state,'unavailable');
});

test('TGZ禁止中文开启时拒绝含汉字译文，关闭禁止中文后允许确认后的中文目标译文',async t=>{
  const h=await fixture(t),request=h.command('inspect');assert.equal(h.command('stage',{requestId:request.requestId,text:'中文译文'}).state,'blocked');assert.equal(h.text(),'公开图片附言');
  h.config.translation.prohibitChinese=false;h.configure();const next=h.command('inspect');assert.equal(h.command('stage',{requestId:next.requestId,text:'中文目标译文'}).state,'staged');assert.equal(h.command('inspect').state,'bypass');
  h.edit('再次编辑中文');assert.equal(h.command('inspect').state,'pending');
});

test('TGZ请求重复、失效或原生事务未接受均保留原附言，不存在自动发送和重试',async t=>{
  const mutations={
    draft:h=>h.edit('用户已编辑'),
    media:h=>{h.image.attributes.src='blob:changed-public-fixture';},
    mediaOrder:h=>h.attachments.append(new Node()),
    close:h=>{h.root.open=false;},
    list:h=>h.listTo({...h.list()}),
    peer:h=>{h.list().chatId='1003';},
    owner:h=>{h.global().users.byId['1001']={id:'1001',isSelf:true};},
    logout:h=>{h.global().auth.state='authorizationStateWaitCode';},
    type:h=>{h.global().chats.byId[h.list().chatId].type='chatTypeChannel';},
    revision:h=>{h.config.configRevision++;h.configure();},
    page:h=>{h.config.pageToken='new-caption-page';h.configure();},
    input:h=>h.command('invalidate'),
    nativeRejected:h=>{h.editor.commands.setContent=()=>false;},
    nativeError:h=>{h.editor.commands.setContent=()=>{throw Error('native transaction rejected');};}
  };
  for(const [name,change]of Object.entries(mutations)){
    const h=await fixture(t),request=h.command('inspect');assert.match(h.command('inspect').error,/正在翻译/);change(h);
    assert.notEqual(h.command('stage',{requestId:request.requestId,text:'Must not write'}).state,'staged',name);assert.notEqual(h.text(),'Must not write',name);
    assert.equal(h.command('stage',{requestId:request.requestId,text:'Must not retry'}).state,'blocked',name);
  }
});

test('TGZ原生快捷键设置、可信事件及静默/定时发送菜单走同一保护',async t=>{
  const h=await fixture(t,{full:true,combo:'ctrl-enter'});
  assert.equal(h.fire('keydown',h.element).prevented,undefined);assert.equal(h.requests.length,0);
  assert.equal(h.fire('keydown',h.element,{isTrusted:false,ctrlKey:true}).prevented,undefined);assert.equal(h.requests.length,0);
  assert.equal(h.fire('keydown',h.element,{isComposing:true,ctrlKey:true}).prevented,undefined);assert.equal(h.requests.length,0);
  assert.equal(h.fire('keydown',h.menuItem,{key:' '}).prevented,true);assert.equal(h.requests.length,1);assert.equal(h.fire('keydown',h.element).prevented,undefined,'a non-send Enter remains an edit while translation is pending');h.requests[0].resolve({text:'Translated menu caption'});await tick();
  assert.equal(h.fire('click',h.menuItem).prevented,undefined);assert.equal(h.requests.length,1);
  h.edit('新的图片附言');assert.equal(h.fire('keydown',h.document.body,{ctrlKey:true}).prevented,true);assert.equal(h.requests.length,2);h.requests[1].resolve({text:'Translated body Enter caption'});await tick();
  assert.equal(h.fire('keydown',h.element,{ctrlKey:true}).prevented,undefined);
});

test('TGZ译文回填后的旧批准不能因已变英文而绕过对象、附件、doc与配置修订失效',async t=>{
  for(const kind of ['peer','media','doc','revision']){
    const h=await fixture(t),request=h.command('inspect');assert.equal(h.command('stage',{requestId:request.requestId,text:'Staged English caption'}).state,'staged');
    if(kind==='peer'){h.listTo({chatId:'1003',type:'thread'});h.global().chats.byId['1003']={id:'1003',type:'chatTypePrivate'};h.config.conversationKey='telegram-z:1003';h.config.configRevision++;h.configure();}
    if(kind==='media')h.image.attributes.src='blob:replacement-after-stage';
    if(kind==='doc')h.editor.state.doc={};
    if(kind==='revision'){h.config.configRevision++;h.configure();}
    assert.match(h.command('inspect').error,/变化/,kind);assert.equal(h.text(),'Staged English caption');assert.equal(h.command('inspect').state,'bypass','next explicit gesture confirms the current English draft after the invalidation notice');
  }
  const h=await fixture(t),request=h.command('inspect');h.command('stage',{requestId:request.requestId,text:'Staged English caption'});h.edit('User edited English caption');h.command('invalidate');assert.equal(h.command('inspect').state,'bypass','trusted user edit removes the old approval and is handled as a new manual draft');
});

test('TGZ完整preload首次阻止发送并只调用固定caption桥；第二次用户原生调用的Promise不变',async t=>{
  const h=await fixture(t,{full:true});let nativeCalls=0;const nativePromise=Promise.resolve({fixtureNative:true}),nativeSend=()=>{nativeCalls++;return nativePromise;};
  const dispatch=()=>{const event=h.fire('click',h.button);return event.prevented?null:nativeSend();};
  assert.equal(dispatch(),null);assert.equal(nativeCalls,0);assert.equal(h.requests.length,1);assert.deepEqual(h.requests[0].payload,{pageToken:'tgz-caption-page',configRevision:1,requestId:h.requests[0].payload.requestId,conversationId:'1002',conversationKey:'telegram-z:1002',conversationType:'private',text:'公开图片附言'});assert.equal(h.requests[0].channel,'free:chat:caption');
  assert.equal(dispatch(),null);assert.equal(h.requests.length,1);h.requests[0].resolve({text:'Translated public caption'});await tick();assert.equal(nativeCalls,0);assert.equal(h.text(),'Translated public caption');
  assert.equal(dispatch(),nativePromise);assert.equal(nativeCalls,1);assert.equal(h.requests.length,1);assert.equal(h.input.nextElementSibling,h.wrapper,'status must not move the native send-wrapper sibling');
});

test('TGZ编辑/配置/销毁取消有限请求，迟到结果不回填；相同配置重发不丢弃有效结果',async t=>{
  for(const kind of ['edit','config','pagehide','duplicate']){
    const h=await fixture(t,{full:true});h.fire('click',h.button);const request=h.requests[0];
    if(kind==='edit'){h.edit('编辑后原文');h.fire('input',h.element);}
    if(kind==='config'){h.config.configRevision++;h.configure();}
    if(kind==='pagehide')h.fire('pagehide',h.document.body);
    if(kind==='duplicate')h.configure();
    request.resolve({text:'Late public translation'});await tick();
    assert.equal(h.text()==='Late public translation',kind==='duplicate',kind);
    if(kind!=='duplicate')assert.ok(h.cancellations.some(item=>item.channel==='free:chat:caption-cancel'&&item.payload.requestId===request.payload.requestId),kind);
  }
});

test('TGZ接口失败显示失败并保留原文，只有下一次明确发送才可重新请求',async t=>{
  const h=await fixture(t,{full:true});h.fire('click',h.button);h.requests[0].reject(Error('public fixture translator unavailable'));await tick();assert.equal(h.text(),'公开图片附言');assert.match(h.root.querySelector('[data-flyme-caption-status]').textContent,/translator unavailable/);assert.equal(h.requests.length,1);h.fire('click',h.button);assert.equal(h.requests.length,2);h.requests[1].resolve({text:'Retry only after explicit gesture'});await tick();
});

test('TGZ原生编辑器、账号类型或来源不可识别时明确阻止，不用DOM文本或负号猜测',async t=>{
  for(const mutate of [h=>{delete h.element.editor;},h=>{h.editor.view.dom=new Node();},h=>{h.editor.isDestroyed=true;},h=>{delete h.global().currentUserId;},h=>{h.global().users.byId['1001'].isSelf=false;},h=>{h.global().chats.byId[h.list().chatId].type='unverified-type';},h=>{h.location.origin='https://untrusted.invalid';}]){const h=await fixture(t);mutate(h);assert.equal(h.command('inspect').state,'blocked');assert.equal(h.transactions.length,0);}
});
