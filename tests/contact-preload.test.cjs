'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

// Pure Node component/event checks for our own follow-up dialog. No browser,
// website fixture, Electron runtime, original script, account or file store.
function harness() {
  let document,owner='10001@c.us';const callbacks=new Map(),rows=[];
  class Node {
    constructor(tag='div'){this.tagName=tag.toUpperCase();this.className='';this.children=[];this.parentNode=null;this.style={overflow:'',getPropertyValue(name){return this[name]||'';},getPropertyPriority(name){return this.priorities?.[name]||'';},setProperty(name,value,priority=''){this[name]=value;(this.priorities??={})[name]=priority;},removeProperty(name){delete this[name];delete this.priorities?.[name];}};this.listeners=[];this.value='';this.dataset={};this.hidden=false;this.offsetLeft=0;this.offsetTop=0;this.offsetHeight=20;}
    get parentElement(){return this.parentNode;}
    get isConnected(){for(let at=this;at;at=at.parentNode)if(at===document?.body)return true;return false;}
    getClientRects(){return this.isConnected?[this.getBoundingClientRect()]:[];}
    getBoundingClientRect(){return{left:0,top:0,right:200,bottom:20,width:200,height:20};}
    contains(node){for(let at=node;at;at=at.parentNode)if(at===this)return true;return false;}
    matches(selector){return selector.startsWith('.')?this.className.split(' ').includes(selector.slice(1)):selector.startsWith('[')?Object.hasOwn(this.attributes||{},selector.slice(1,-1)):false;}
    closest(selector){for(let at=this;at;at=at.parentNode)if(at.matches(selector))return at;return null;}
    setAttribute(key,value){(this.attributes??={})[key]=value;}
    getAttribute(key){return this.attributes?.[key]??null;}
    querySelector(){return null;}
    before(node){const parent=this.parentNode,index=parent.children.indexOf(this);node.remove();parent.children.splice(index,0,node);node.parentNode=parent;}
    addEventListener(type,callback,capture=false){this.listeners.push({type,callback,capture:!!capture});}
    append(...children){for(const child of children){child.remove();this.children.push(child);child.parentNode=this;}}
    remove(){if(this.parentNode){this.parentNode.children.splice(this.parentNode.children.indexOf(this),1);this.parentNode=null;}}
    focus(){document.activeElement=this;}
  }
  const body=new Node('body');
  const find=(node,className)=>node.className.split(' ').includes(className)?node:node.children.map(child=>find(child,className)).find(Boolean)||null;
  const propsFor=peerId=>{const [user,server]=peerId.split('@');return{chat:{__x_id:{user,server,_serialized:peerId}}};};
  const mainHost=new Node('main-host'),mainParent=new Node('main-parent'),main=new Node('main'),header=new Node('header');header.__reactProps$public=propsFor('20001@lid');main.append(header);mainParent.append(main);mainHost.append(mainParent);body.append(mainHost);
  document={body,activeElement:null,listeners:[],createElement:tag=>new Node(tag),createElementNS:(namespace,tag)=>{const node=new Node(tag);node.namespaceURI=namespace;return node;},addEventListener:Node.prototype.addEventListener,querySelector:selector=>selector==='#main'?main:selector==='#main > header'?header:find(body,selector.slice(1)),querySelectorAll:selector=>selector==='#pane-side [aria-selected]'?rows:selector==='#main > header'?[header]:[],contains(node){for(let at=node;at;at=at.parentNode)if(at===body)return true;return false;}};
  const spies={requests:[],received:[],sent:[],errors:[],sideClosed:0};
  let resolve,reject;const request=new Promise((yes,no)=>{resolve=yes;reject=no;});
  class Storage{getItem(){return JSON.stringify(owner);}}
  const sandbox={document,Storage,localStorage:new Storage(),window:{addEventListener(){}},ResizeObserver:class{observe(){}unobserve(){}},getComputedStyle:node=>({paddingBottom:node.style.getPropertyValue('padding-bottom')||'0px',font:'16px sans-serif'}),crypto:{randomUUID:()=> 'contact-preload-unit-token'},require:name=>{assert.equal(name,'electron');return{ipcRenderer:{on:(channel,fn)=>callbacks.set(channel,fn),send:(channel,payload)=>spies.sent.push({channel,payload})},contextBridge:{executeInMainWorld:({func})=>func()}};},setTimeout,clearTimeout,setInterval,clearInterval,spies,request};
  vm.createContext(sandbox);vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/whatsapp-contacts-preload.cjs'),'utf8'),sandbox);
  vm.runInContext(`active=true; snapshot={ownerId:'10001@c.us',current:{peerId:'20001@lid'}};
    invoke=(...args)=>{spies.requests.push(args);return args[0]==='read-visible'?Promise.resolve({}):request;};
    receive=(...args)=>spies.received.push(args);
    reportError=error=>spies.errors.push(error.message);
    closePanel=()=>{spies.sideClosed++;};`,sandbox);
  function key(type,target,value='Escape') {
    const event={type,key:value,isTrusted:true,target,stopped:false,immediate:false,defaultPrevented:false,stopPropagation(){this.stopped=true;},stopImmediatePropagation(){this.stopped=true;this.immediate=true;},preventDefault(){this.defaultPrevented=true;}};
    const nodes=[];for(let at=target;at;at=at.parentNode)nodes.push(at);nodes.push(document);
    for(const node of [...nodes].reverse()){for(const listener of node.listeners)if(listener.type===type&&listener.capture){listener.callback(event);if(event.immediate)break;}if(event.stopped)return event;}
    for(const node of nodes){for(const listener of node.listeners)if(listener.type===type&&!listener.capture){listener.callback(event);if(event.immediate)break;}if(event.stopped)return event;}return event;
  }
  function dispatch(node,type,isTrusted=true){if(type==='input'&&isTrusted)node.focus();for(const listener of node.listeners)if(listener.type===type)listener.callback({isTrusted,target:node,stopPropagation(){}});}
  const click=(node,isTrusted=true)=>dispatch(node,'click',isTrusted);
  function bind(peerId='20001@lid'){const container=new Node('div'),native=new Node('span');native.textContent='平台用户昵称';native.closest=()=>null;container.__reactProps$public=propsFor(peerId);container.setAttribute('aria-selected',rows.length===0&&peerId==='20001@lid'?'true':'false');container.querySelector=()=>native;container.append(native);body.append(container);rows.push(container);sandbox.fixtureContainer=container;sandbox.fixturePeerId=peerId;vm.runInContext('snapshot=readContactMetadata();signature=JSON.stringify(snapshot);bindName(fixtureContainer,fixturePeerId)',sandbox);return{input:vm.runInContext('bindings.get(fixtureContainer).input',sandbox),native,container,reuse:nextPeer=>{container.__reactProps$public=propsFor(nextPeer);}};}
  return{resume:payload=>callbacks.get('free:contacts:resume')({},payload),document,spies,resolve,reject,key,click,dispatch,bind,owner:value=>{owner=value;},run:code=>vm.runInContext(code,sandbox),presentation:active=>callbacks.get('free:chat:presentation')({}, {active}),config:(locale,platform='whatsapp',readOnlyInspection=false)=>callbacks.get('free:chat:config')({}, {platform,settings:{locale,readOnlyInspection}}),open(record){sandbox.record=record;vm.runInContext('openFollow(record)',sandbox);return{input:document.querySelector('.lw-contact-record-value'),confirm:document.querySelector('.app-custom-modal-confirm-btn')};},hasModal:()=>vm.runInContext('modal!==null',sandbox)};
}
const flush=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();};

test('跟进textarea的Escape停止冒泡，keyup保留编辑器和侧栏',()=>{
  const h=harness(),{input}=h.open();h.key('keydown',input);h.key('keyup',input);assert.equal(h.hasModal(),true);assert.equal(h.spies.sideClosed,0);assert.equal(h.spies.requests.length,0);
});
test('跟进内容外Escape先关闭弹窗，再由keyup关闭侧栏',()=>{
  const h=harness(),{confirm}=h.open();h.key('keydown',confirm);assert.equal(h.hasModal(),false);assert.equal(h.spies.sideClosed,0);h.key('keyup',h.document.body);assert.equal(h.spies.sideClosed,1);
});
test('没有跟进编辑器时侧栏只在Escape keyup阶段关闭',()=>{
  const h=harness();h.key('keydown',h.document.body);assert.equal(h.spies.sideClosed,0);h.key('keyup',h.document.body);assert.equal(h.spies.sideClosed,1);
});
test('空白跟进确定直接关闭，不调用保存也不显示伪成功',()=>{
  const h=harness(),{input,confirm}=h.open();input.value='  \n ';h.click(confirm);assert.equal(h.hasModal(),false);assert.equal(h.spies.requests.length,0);assert.deepEqual(h.spies.received,[]);assert.deepEqual(h.spies.errors,[]);
});
test('非空跟进发起保存后立即关闭，保存成功才更新本地视图',async()=>{
  const h=harness(),{input,confirm}=h.open();input.value='  跟进正文  ';h.click(confirm);assert.equal(h.hasModal(),false);assert.equal(h.spies.requests.length,1);assert.equal(h.spies.requests[0][0],'follow-add');assert.equal(h.spies.requests[0][1].text,'  跟进正文  ');assert.deepEqual(h.spies.received,[]);
  h.resolve({records:[]});await flush();assert.equal(h.spies.received.length,1);assert.deepEqual(h.spies.errors,[]);
});
test('编辑沿用同一提交时机，保存失败明确报错且不更新成功状态',async()=>{
  const h=harness(),{input,confirm}=h.open({id:'record-a',followText:'旧正文'});input.value='修改正文';h.click(confirm);assert.equal(h.hasModal(),false);assert.equal(h.spies.requests[0][0],'follow-edit');assert.equal(h.spies.requests[0][1].id,'record-a');
  h.reject(new Error('本地文件写入失败'));await flush();assert.deepEqual(h.spies.received,[]);assert.deepEqual(h.spies.errors,['本地文件写入失败']);
});
test('网页脚本伪造确定事件不会关闭编辑器或写入',()=>{
  const h=harness(),{input,confirm}=h.open();input.value='不应保存';h.click(confirm,false);assert.equal(h.hasModal(),true);assert.equal(h.spies.requests.length,0);
});


test('备注与跟进的三语固定标签不改输入值、事件payload和未匹配标题',()=>{
  const original=Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/guest-locale-literals.json'),'utf8')).entriesInOriginalOrder);
  for(const locale of ['zh-CN','en-US','vi']){
    const h=harness(),label=key=>locale==='zh-CN'?key:original[key][locale];h.config(locale);
    const {input:remark,native}=h.bind();assert.equal(remark.placeholder,label('添加备注'));assert.equal(remark.attributes['aria-label'],label('添加备注'));assert.equal(native.textContent,'平台用户昵称');
    remark.value='复制';h.dispatch(remark,'change');assert.equal(h.spies.requests[0][0],'save-field');assert.equal(h.spies.requests[0][1].field,'remarks');assert.equal(h.spies.requests[0][1].value,'复制');
    const {input,confirm}=h.open({id:'record-key',followText:'跟进信息，最多200字符'});assert.equal(input.value,'跟进信息，最多200字符');assert.equal(input.placeholder,label('跟进信息，最多200字符'));assert.equal(confirm.textContent,label('确定'));assert.equal(h.document.querySelector('.app-custom-modal-cancel-btn').textContent,label('取消'));assert.equal(h.document.querySelector('.app-custom-modal-title').textContent,label('编辑跟进记录:'));
    h.click(h.document.querySelector('.app-custom-modal-cancel-btn'));assert.equal(h.hasModal(),false);assert.equal(h.spies.requests.length,1,'Cancel does not submit follow-up text');
    const next=h.open();next.input.value='确定';h.click(next.confirm);assert.equal(h.spies.requests[1][0],'follow-add');assert.equal(h.spies.requests[1][1].text,'确定');
  }
});

test('联系人首次有效普通WA配置锁语言；后续配置及新建输入/modal不能切换',()=>{
  const original=Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/guest-locale-literals.json'),'utf8')).entriesInOriginalOrder);
  const h=harness();h.config(undefined);h.config('vi','whatsapp-pure');h.config('vi','whatsapp',true);h.config('en-US');
  // The legacy dialog harness bypasses metadata reads; restore its controlled
  // active owner only after exercising the actual configuration listener.
  h.run("active=true;snapshot={ownerId:'10001@c.us',current:{peerId:'20001@lid'}}");
  const first=h.bind();first.input.value='用户备注：添加备注';h.config('vi');const second=h.bind();assert.equal(first.input.value,'用户备注：添加备注');assert.equal(second.input.placeholder,original['添加备注']['en-US']);
  const {input,confirm}=h.open();input.value='编辑';assert.equal(confirm.textContent,original['确定']['en-US']);h.config('zh-CN');assert.equal(input.value,'编辑');h.click(h.document.querySelector('.app-custom-modal-cancel-btn'));assert.equal(h.open().input.placeholder,original['跟进信息，最多200字符']['en-US']);
  const restarted=harness();restarted.config('vi');assert.equal(restarted.open().confirm.textContent,original['确定'].vi);
});

test('全部准入key逐个作为用户备注时原值提交，不能被通用DOM helper翻译',()=>{
  const values=[...new Set(['whatsapp-contacts-preload.cjs','whatsapp-export-preload.cjs'].flatMap(file=>Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname,'../src',file),'utf8').match(/const GUEST_LABELS = (\{[\s\S]*?\n\});/)[1]))))];assert.equal(values.length,47);
  for(const locale of ['en-US','vi']){const h=harness();h.config(locale);for(const value of values){const {input}=h.bind();input.value=value;h.dispatch(input,'input');h.dispatch(input,'change');assert.equal(input.value,value);assert.equal(h.spies.requests.at(-1)[1].value,value);}assert.deepEqual(h.spies.requests.map(args=>args[1].value),values);}
});

test('中英文联系人表单字段、性别、placeholder及折叠使用固定标签，折叠状态不依赖显示文字',()=>{
  const original=Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/guest-locale-literals.json'),'utf8')).entriesInOriginalOrder);
  const fields=['账号','号码','昵称','备注','性别','国家','邮箱','标签'];
  const placeholders={nickName:'联系人昵称，最多100字符',remarks:'备注，最多200字符',national:'联系人国家，最多20字符',mail:'联系人邮箱，最多100字符',label:'支持搜索和新增，最多100字符'};
  for(const locale of ['zh-CN','en-US']){
    const h=harness(),label=key=>locale==='zh-CN'?key:original[key][locale];h.config(locale);
    h.run("active=true;currentData=null;loadCurrent=()=>{};snapshot={ownerId:'10001@c.us',current:{peerId:'20001@lid',aliases:[]}};renderPanel()");
    const form=h.document.querySelector('.lw-contact-info-form'),fold=h.document.querySelector('.fold');
    assert.deepEqual(form.children.map(row=>row.children[1].textContent),fields.map(label));
    const byType=Object.fromEntries(form.children.map(row=>{const input=row.children[2];return [input.dataset.type||input.children?.[0]?.dataset.type,input.dataset.type?input:input.children[0]];}));
    for(const [field,key]of Object.entries(placeholders))assert.equal(byType[field].placeholder,label(key));
    assert.deepEqual(byType.sex.children.map(node=>node.textContent),['男','女','未知'].map(label));
    assert.equal(fold.textContent,label('收起'));assert.equal(fold.title,label('展开/收起更多表单项'));assert.equal(fold.attributes['aria-expanded'],'true');
    h.click(fold);assert.equal(fold.textContent,label('展开'));assert.equal(fold.attributes['aria-expanded'],'false');assert.ok(form.children.slice(4).every(row=>row.style.display==='none'));
    fold.textContent='externally changed label';h.click(fold);assert.equal(fold.textContent,label('收起'));assert.equal(fold.attributes['aria-expanded'],'true');assert.ok(form.children.slice(4).every(row=>row.style.display==='flex'));
    assert.equal(h.document.querySelector('.add').textContent,'➕'+label('新增'));assert.equal(h.document.querySelector('.add').title,label('添加跟进记录'));
    byType.nickName.value='昵称';h.dispatch(byType.nickName,'change');assert.equal(h.spies.requests.at(-1)[1].value,'昵称');
  }
});

test('中英文跟进新增、编辑和删除确认复用原固定key，记录内容原样保留',()=>{
  const original=Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/guest-locale-literals.json'),'utf8')).entriesInOriginalOrder);
  for(const locale of ['zh-CN','en-US']){
    const h=harness(),label=key=>locale==='zh-CN'?key:original[key][locale];h.config(locale);
    h.open();assert.equal(h.document.querySelector('.app-custom-modal-title').textContent,label('添加跟进信息：'));h.click(h.document.querySelector('.app-custom-modal-cancel-btn'));
    const {input}=h.open({id:'public-record',followText:'标签'});assert.equal(h.document.querySelector('.app-custom-modal-title').textContent,label('编辑跟进记录:'));assert.equal(input.value,'标签');h.click(h.document.querySelector('.app-custom-modal-cancel-btn'));
    h.run("globalThis.innerWidth=1200;globalThis.innerHeight=900;confirmDelete({id:'public-record'}, {pageX:20,pageY:30})");
    assert.equal(h.document.querySelector('.lw-popup-message').textContent,label('确定移除该条记录？'));assert.equal(h.document.querySelector('.lw-popup-btn-confirm').textContent,label('确定'));
    h.click(h.document.querySelector('.lw-popup-btn-cancel'));assert.equal(h.spies.requests.length,0);
  }
});

test('备注旁挂保留React原生标题父子顺序和hidden，昵称遮罩及备注留白可恢复',()=>{
  const h=harness(),{native,container}=h.bind();native.style.setProperty('visibility','visible','important');
  // A fresh binding records the original inline visual styles.
  h.run('removeBinding(bindings.get(fixtureContainer));bindings.delete(fixtureContainer);bindName(fixtureContainer,snapshot.current.peerId)');
  h.run("cache.set('20001@lid',{nickName:'本地昵称',remarks:'公开备注'});syncInline()");
  assert.equal(native.parentNode,container);assert.equal(container.children.indexOf(native),0);assert.equal(native.hidden,false);assert.equal(native.style.getPropertyValue('visibility'),'hidden');assert.equal(container.style.getPropertyValue('padding-bottom'),'14px');
  assert.equal(h.run('bindings.get(fixtureContainer).replacement.textContent'),'本地昵称');assert.equal(h.run('bindings.get(fixtureContainer).input.value'),'公开备注');
  h.run('resetBindings()');assert.equal(container.children.length,1);assert.equal(container.children[0],native);assert.equal(native.hidden,false);assert.equal(native.style.getPropertyValue('visibility'),'visible');assert.equal(native.style.getPropertyPriority('visibility'),'important');assert.equal(container.style.getPropertyValue('padding-bottom'),'');
});

test('清理旁挂不覆盖React后来设置的视觉样式',()=>{
  const h=harness(),{native,container}=h.bind();h.run("cache.set('20001@lid',{nickName:'本地昵称',remarks:'备注'});syncInline()");
  native.style.setProperty('visibility','visible');container.style.setProperty('padding-bottom','9px');h.run('resetBindings()');
  assert.equal(native.style.getPropertyValue('visibility'),'visible');assert.equal(container.style.getPropertyValue('padding-bottom'),'9px');assert.equal(native.parentNode,container);
});

test('自有备注键盘保留文字默认输入，Enter阻止表单默认提交且不到达后注册的原生快捷键',()=>{
  const h=harness(),{input}=h.bind();let nativeKeys=0;h.document.addEventListener('keydown',()=>nativeKeys++,true);
  const letter=h.key('keydown',input,'j'),space=h.key('keydown',input,' '),enter=h.key('keydown',input,'Enter');
  assert.equal(letter.defaultPrevented,false);assert.equal(space.defaultPrevented,false);assert.equal(enter.defaultPrevented,true);assert.equal(nativeKeys,0);assert.equal(h.spies.requests.length,0);
  h.key('keydown',h.document.body,'j');assert.equal(nativeKeys,1,'普通页面键盘不被备注输入隔离');
});

test('备注trusted change保存失败保留输入和已编辑值，并暴露真实错误而非成功',async()=>{
  const h=harness(),{input}=h.bind();input.value='失败后仍可编辑的备注';h.dispatch(input,'input');h.dispatch(input,'change');
  assert.equal(h.spies.requests.length,1);assert.equal(h.spies.requests[0][0],'save-field');assert.equal(h.spies.requests[0][1].value,input.value);h.reject(Error('isolated disk write failure'));await flush();
  assert.equal(input.value,'失败后仍可编辑的备注');assert.equal(h.run("cache.get('20001@lid').remarks"),input.value);assert.deepEqual(h.spies.received,[]);assert.deepEqual(h.spies.errors,['isolated disk write failure']);
});

test('原生行复用为另一peer时input与save各自失效，即使旧peer仍在另一行可见',()=>{
  for(const action of ['input','change']){
    const h=harness();h.bind();const target=h.bind('20002@lid');h.bind('20002@lid');
    h.run("cache.set('20002@lid',{nickName:'旧A昵称',remarks:'旧A备注'});syncInline()");target.input.value='不得写给旧A';target.reuse('30002@lid');h.dispatch(target.input,action);
    assert.equal(h.run('snapshot.current.peerId'),'20001@lid');assert.equal(h.run("snapshot.items.some(item=>item.peerId==='20002@lid')"),true);
    assert.equal(h.run("cache.get('20002@lid').remarks"),'旧A备注');assert.equal(h.spies.requests.some(args=>args[0].startsWith('save-')),false);assert.match(h.spies.errors.at(-1),/旧编辑已失效/);
    assert.equal(target.native.parentNode,target.container);assert.equal(target.container.children[0],target.native);assert.equal(target.input.isConnected,false);
  }
});

test('owner变化及原生标题换父节点均阻止旧备注保存，不重挂原生标题',()=>{
  for(const change of ['owner','native-parent']){
    const h=harness(),target=h.bind();target.input.value='旧作用域输入';
    if(change==='owner')h.owner('10002@c.us');else{h.document.body.append(target.native);target.container.querySelector=()=>null;}
    const nativeParent=target.native.parentNode;h.dispatch(target.input,'change');assert.equal(h.spies.requests.some(args=>args[0].startsWith('save-')),false);assert.match(h.spies.errors.at(-1),/旧编辑已失效/);assert.equal(target.native.parentNode,nativeParent);
  }
});

test('备注保存回包期间原生行复用，拒绝旧回包更新到新peer并明确失效',async()=>{
  const h=harness();h.bind();const target=h.bind('20002@lid');h.bind('20002@lid');target.input.value='A的明确编辑';h.dispatch(target.input,'input');h.dispatch(target.input,'change');
  const saves=h.spies.requests.filter(args=>args[0].startsWith('save-'));assert.equal(saves.length,1);assert.equal(saves[0][0],'save-visible-remarks');assert.equal(saves[0][1].targetPeerId,'20002@lid');
  target.reuse('30002@lid');h.resolve({nickName:'A昵称',remarks:'A保存结果'});await flush();assert.deepEqual(h.spies.received,[]);assert.match(h.spies.errors.at(-1),/旧编辑已失效/);assert.equal(h.run("cache.get('30002@lid')?.remarks"),undefined);assert.equal(target.native.parentNode,target.container);
});

function metadataHarness({rows=[],forwardRows=[],header=null,owner='10001@c.us'}={}) {
  const source=fs.readFileSync(path.join(__dirname,'../src/whatsapp-contacts-preload.cjs'),'utf8'),begin=source.indexOf('function readContactMetadata()'),end=source.indexOf('\nlet active=',begin);
  assert.ok(begin>=0&&end>begin);let stored=owner;class Storage {getItem(){return JSON.stringify(stored);}}
  const context=vm.createContext({Storage,localStorage:new Storage(),document:{querySelectorAll(selector){if(selector==='#pane-side [aria-selected]')return rows;if(selector==='#main > header')return header?[header]:[];if(selector==='[role="dialog"] [role="listitem"], [role="dialog"] [role="row"]')return forwardRows;throw Error('unexpected selector '+selector);}}});vm.runInContext(source.slice(begin,end),context);
  return{read:()=>JSON.parse(JSON.stringify(context.readContactMetadata())),owner:value=>{stored=value;}};
}
function metadataNode(id,{field='chat',selected=false,phone='',props=null,hidden=false,parent=null}={}) {
  const wid=value=>{const [user,server]=value.split('@');return{user,server,_serialized:value};};
  const contact={__x_id:wid(id)};if(phone)contact.__x_phoneNumber=wid(phone);
  const model=field==='contact'?contact:{__x_id:wid(id),__x_contact:contact};
  return{nodeType:1,isConnected:true,parentElement:parent||{closest:()=>null},closest:()=>hidden?{}:null,getClientRects:()=>[{}],getAttribute:name=>name==='aria-selected'?(selected?'true':'false'):null,querySelector:()=>null,contains(node){return node===this||this.descendants?.has(node)||false;},__reactProps$public:props||{[field]:model}};
}

// Public identifiers with the observed 2026-10-30 forwarding Name shape:
// outer listitem has no model; the title crosses several hosts contained by
// that row before contact props at depth 8/9 or a group chatId at depth 6/8.
function metadataName(row,props,{depth=8,repeatAt=depth+1}={}) {
  const title=metadataNode('',{props:{className:'public-name',dir:'auto'}}),hosts=[metadataNode('',{props:{}}),metadataNode('',{props:{}}),metadataNode('',{props:{}})];
  row.descendants=new Set([title,...hosts]);row.querySelector=()=>title;
  let fiber={stateNode:metadataNode('99000@g.us'),memoizedProps:{chat:metadataNode('99000@g.us').__reactProps$public.chat}};
  for(let index=31;index>=0;index--){
    const stateNode=index===0?title:index===2?hosts[0]:index===4?hosts[1]:index===10?hosts[2]:index===31?row:null;
    fiber={stateNode,memoizedProps:index===depth||index===repeatAt?props:{},return:fiber};
    if(index===31)row.__reactFiber$public=fiber;
  }
  title.__reactFiber$public=fiber;return{row,title,hosts};
}

test('真实转发Name组件形状从行内host后的contact与群chatId取得身份，不要求外层row模型',()=>{
  const contact=metadataNode('40001@lid',{field:'contact'}).__reactProps$public.contact,wid={user:'30001',server:'g.us',_serialized:'30001@g.us'};
  const person=metadataName(metadataNode('',{props:{data:[],renderItem:()=>null}}),{contact}),group=metadataName(metadataNode('',{props:{data:[],renderItem:()=>null}}),{chatId:wid},{depth:6,repeatAt:8});
  const snapshot=metadataHarness({forwardRows:[person.row,group.row]}).read();
  assert.deepEqual(snapshot.items.map(item=>item.peerId),['40001@lid','30001@g.us']);assert.ok(snapshot.items.every(item=>item.surface==='forward'));
  assert.equal(snapshot.current,null);assert.equal(Object.hasOwn(person.row.__reactProps$public,'contact'),false);assert.equal(Object.hasOwn(group.row.__reactProps$public,'chat'),false);
});

test('转发Name明确身份优先于旧row路径，chatId仅在有边界的名称组件路径准入',()=>{
  const named=metadataName(metadataNode('60001@g.us'),{chatId:{user:'30001',server:'g.us',_serialized:'30001@g.us'}},{depth:6,repeatAt:8});
  const rowOnly=metadataNode('',{props:{chatId:{user:'70001',server:'g.us',_serialized:'70001@g.us'}}});
  assert.deepEqual(metadataHarness({forwardRows:[named.row,rowOnly]}).read().items.map(item=>item.peerId),['30001@g.us']);
});

test('转发Name身份冲突不回退row或较高组件，未知Name不执行getter',()=>{
  let getterCalls=0;const contact=metadataNode('40001@g.us',{field:'contact'}).__reactProps$public.contact;
  const conflict=metadataName(metadataNode('60001@g.us'),{contact,chatId:{user:'30001',server:'g.us',_serialized:'30001@g.us'}},{depth:6,repeatAt:8});
  const getterProps={};Object.defineProperty(getterProps,'contact',{get(){getterCalls++;throw Error('Name getter must not run');}});
  const getter=metadataName(metadataNode('',{props:{}}),getterProps);
  assert.deepEqual(metadataHarness({forwardRows:[conflict.row,getter.row]}).read().items,[]);assert.equal(getterCalls,0);
});

test('Name-chatId第三种身份不能被合法LID与PN关联掩盖',()=>{
  const lid=metadataNode('40001@lid',{phone:'140001@c.us'}).__reactProps$public.chat,phone=metadataNode('140001@c.us',{field:'contact'}).__reactProps$public.contact;
  const pair=metadataName(metadataNode('',{props:{}}),{chat:lid,contact:phone}),conflict=metadataName(metadataNode('60001@g.us'),{chat:lid,contact:phone,chatId:{user:'30001',server:'g.us',_serialized:'30001@g.us'}});
  const valid=metadataHarness({forwardRows:[pair.row]}).read();assert.equal(valid.items[0].peerId,'40001@lid');assert.deepEqual(valid.items[0].aliases,['40001@lid','140001@c.us']);
  assert.deepEqual(metadataHarness({forwardRows:[conflict.row]}).read().items,[]);
});

test('转发Name路径遇行外host立即停止，不能借用外层当前聊天身份',()=>{
  const named=metadataName(metadataNode('',{props:{}}),{}, {depth:8,repeatAt:9});
  named.title.__reactFiber$public={stateNode:named.title,memoizedProps:{},return:{stateNode:metadataNode('99000@g.us'),memoizedProps:{contact:metadataNode('99000@g.us',{field:'contact'}).__reactProps$public.contact}}};
  assert.deepEqual(metadataHarness({forwardRows:[named.row]}).read().items,[]);
});

test('Name组件只接受完整一致的原生chatId，损坏WID和伪造序列化getter不执行',()=>{
  let calls=0;const getterWid={user:'30001',server:'g.us'};Object.defineProperty(getterWid,'_serialized',{get(){calls++;throw Error('WID getter must not run');}});
  const invalid=[{user:'30001',server:'g.us',_serialized:'40001@g.us'},getterWid].map(chatId=>metadataName(metadataNode('',{props:{}}),{chatId},{depth:6,repeatAt:8}).row);
  assert.deepEqual(metadataHarness({forwardRows:invalid}).read().items,[]);assert.equal(calls,0);
});

test('转发列表通过自身chat/contact JID加入可见备注白名单，不改变当前聊天目标',()=>{
  const current=metadataNode('20001@g.us',{selected:true}),header=metadataNode('20001@g.us');
  const h=metadataHarness({rows:[current],header,forwardRows:[metadataNode('30001@g.us'),metadataNode('40001@lid',{field:'contact',phone:'140001@c.us'})]});
  const snapshot=h.read();assert.equal(snapshot.current.peerId,'20001@g.us');assert.deepEqual(snapshot.items.map(item=>item.peerId),['20001@g.us','30001@g.us','40001@lid']);
  assert.equal(snapshot.items[1].surface,'forward');assert.equal(snapshot.items[2].surface,'forward');assert.deepEqual(snapshot.items[2].aliases,['40001@lid','140001@c.us']);assert.equal(snapshot.items[1].profile,undefined);
});

test('转发目标只按原生身份读取，不按同名标题猜测，也不执行getter',()=>{
  let calls=0;const props={};Object.defineProperty(props,'contact',{get(){calls++;throw Error('must not execute getter');}});
  const unsupported=metadataNode('30001@g.us',{props}),titleOnly={...metadataNode('20001@g.us'),textContent:'同名群',__reactProps$public:{displayName:'同名群'}};
  const h=metadataHarness({rows:[metadataNode('20001@g.us')],forwardRows:[unsupported,titleOnly,metadataNode('40001@g.us',{hidden:true})]});
  assert.deepEqual(h.read().items.map(item=>item.peerId),['20001@g.us']);assert.equal(calls,0);
});

test('转发行自身chat和contact身份冲突时拒绝绑定，不回退到祖先当前聊天',()=>{
  const wid=id=>{const [user,server]=id.split('@');return{user,server,_serialized:id};};
  const conflicting=metadataNode('30001@g.us',{props:{chat:{__x_id:wid('30001@g.us')},contact:{__x_id:wid('40001@g.us')}}});
  conflicting.__reactFiber$public={memoizedProps:{chat:{__x_id:wid('50001@g.us')}}};
  assert.deepEqual(metadataHarness({forwardRows:[conflicting]}).read().items,[]);
});

test('主列表保留chat语义，转发chat LID与contact PN有原生phoneNumber关联时保留合法别名',()=>{
  const current=metadataNode('40001@lid',{phone:'140001@c.us',selected:true}),contact=metadataNode('140001@c.us',{field:'contact'}).__reactProps$public.contact;
  current.__reactProps$public.contact=contact;
  const header=metadataNode('40001@lid',{phone:'140001@c.us'}),forward=metadataNode('40001@lid',{phone:'140001@c.us'});forward.__reactProps$public.contact=contact;
  const snapshot=metadataHarness({rows:[current],header,forwardRows:[forward]}).read();assert.equal(snapshot.current.peerId,'40001@lid');
  assert.deepEqual(snapshot.items.map(item=>item.peerId),['40001@lid','40001@lid']);for(const item of snapshot.items)assert.deepEqual(item.aliases,['40001@lid','140001@c.us']);
  // A separate contact prop never changes the established main-list chat model.
  current.__reactProps$public.contact=metadataNode('50001@c.us',{field:'contact'}).__reactProps$public.contact;
  assert.equal(metadataHarness({rows:[current],header}).read().current.peerId,'40001@lid');
});

test('未知转发行在上层原生host边界前停止，不借用dialog当前chat',()=>{
  const unknown=metadataNode('30001@g.us',{props:{}}),currentChat=metadataNode('20001@g.us').__reactProps$public.chat;
  unknown.__reactFiber$public={stateNode:unknown,memoizedProps:{},return:{stateNode:null,memoizedProps:{},return:{stateNode:{nativeParent:true},memoizedProps:{chat:currentChat}}}};
  assert.deepEqual(metadataHarness({forwardRows:[unknown]}).read().items,[]);
  const within=metadataNode('40001@g.us',{props:{}});within.__reactFiber$public={stateNode:within,memoizedProps:{},return:{stateNode:null,memoizedProps:{contact:metadataNode('40001@g.us',{field:'contact'}).__reactProps$public.contact},return:{stateNode:{nativeParent:true},memoizedProps:{chat:currentChat}}}};
  assert.equal(metadataHarness({forwardRows:[within]}).read().items[0].peerId,'40001@g.us');
});

test('转发嵌套row只收集外层，owner更换与虚拟行复用重新读取原生身份',()=>{
  const outer=metadataNode('30001@g.us'),inner=metadataNode('30001@g.us',{parent:{closest:()=>outer}}),h=metadataHarness({forwardRows:[outer,inner]});
  assert.equal(h.read().items.length,1);assert.equal(h.read().ownerId,'10001@c.us');h.owner('10002@c.us');outer.__reactProps$public=metadataNode('60001@g.us').__reactProps$public;
  const next=h.read();assert.equal(next.ownerId,'10002@c.us');assert.deepEqual(next.items.map(item=>item.peerId),['60001@g.us']);assert.equal(next.items[0].index,0);
});

test('300项可见预算先保留转发条目，主列表填剩余且输出顺序仍为main加forward',()=>{
  const rows=Array.from({length:295},(_,index)=>metadataNode((20000+index)+'@g.us')),forwardRows=Array.from({length:20},(_,index)=>metadataNode((30000+index)+'@g.us'));
  const snapshot=metadataHarness({rows,forwardRows}).read();assert.equal(snapshot.items.length,300);assert.equal(snapshot.items.filter(item=>item.surface==='forward').length,20);assert.equal(snapshot.items.filter(item=>item.surface!=='forward').length,280);assert.equal(snapshot.items[279].index,279);assert.equal(snapshot.items[280].surface,'forward');assert.equal(snapshot.items.at(-1).index,19);
});

test('相同peer主列表已核验的PN别名不会被转发同LID单别名覆盖',()=>{
  const h=harness(),items=[{peerId:'40001@lid',aliases:['40001@lid','140001@c.us']},{surface:'forward',peerId:'40001@lid',aliases:['40001@lid']}];
  const forward=h.run('visibleAliasesFor('+JSON.stringify(items)+')'),reversed=h.run('visibleAliasesFor('+JSON.stringify([...items].reverse())+')');
  assert.deepEqual(JSON.parse(JSON.stringify(forward)),{'40001@lid':['40001@lid','140001@c.us']});assert.deepEqual(JSON.parse(JSON.stringify(reversed)),{'40001@lid':['40001@lid','140001@c.us']});
});

test('相同LID出现冲突PN时不截断挑选，清空本轮能力且相同冲突只报一次，可后续恢复',()=>{
  const h=harness();h.bind();h.run("cache.set('20001@lid',{nickName:'旧昵称',remarks:'旧备注'});spies.contexts=[];ipcRenderer.send=(channel,value)=>spies.contexts.push({channel,value});document.querySelectorAll=()=>[];globalThis.nextContact={ownerId:'10001@c.us',current:null,items:[{index:0,peerId:'20001@lid',aliases:['20001@lid','120001@c.us']},{surface:'forward',index:0,peerId:'20001@lid',aliases:['20001@lid','130001@c.us']}]};contextBridge.executeInMainWorld=()=>nextContact;scan()");
  assert.equal(h.run('bindings.size'),0);assert.equal(h.run('cache.size'),0);assert.equal(h.spies.errors.length,1);assert.match(h.spies.errors[0],/别名冲突/);assert.equal(h.spies.contexts.length,1);assert.deepEqual(JSON.parse(JSON.stringify(h.spies.contexts[0].value.visibleAliases)),{});assert.deepEqual(JSON.parse(JSON.stringify(h.spies.contexts[0].value.visiblePeerIds)),[]);assert.equal(h.run('active'),true);
  h.run('scan()');assert.equal(h.spies.errors.length,1);assert.equal(h.spies.contexts.length,1);
  h.run("nextContact.items[1].aliases=['20001@lid'];scan()");assert.equal(h.spies.contexts.length,2);assert.deepEqual(JSON.parse(JSON.stringify(h.spies.contexts[1].value.visibleAliases)),{'20001@lid':['20001@lid','120001@c.us']});assert.equal(h.run('active'),true);assert.equal(h.spies.errors.length,1);
});

test('联系人观察器忽略消息正文与自有UI变更，保留列表、header和转发picker原生重建',()=>{
  const h=harness();
  h.run(`globalThis.mutationNode=({own=false,contact=false,root=false,header=false,descendant=false,id=''}={})=>({nodeType:1,id,hasAttribute:name=>own&&name===namespace,closest:selector=>selector==='['+namespace+']'?(own?{}:null):(contact?{}:null),matches:selector=>selector==='header'?header:root,querySelector:()=>descendant?{}:null});
    globalThis.childMutation=(target,...nodes)=>({type:'childList',target,addedNodes:nodes,removedNodes:[]});`);
  for(const code of [
    "childMutation(mutationNode({id:'messages'}),mutationNode())",
    "({type:'attributes',target:mutationNode({id:'messages'}),attributeName:'title'})",
    "childMutation(mutationNode({own:true}),mutationNode())",
    "childMutation(mutationNode({contact:true}),mutationNode({own:true}))",
    "({type:'childList',target:{nodeType:3,parentElement:mutationNode({own:true})},addedNodes:[],removedNodes:[]})"
  ])assert.equal(h.run('contactMutation('+code+')'),false,code);
  for(const code of [
    "childMutation(mutationNode({contact:true}),mutationNode())",
    "({type:'attributes',target:mutationNode({contact:true}),attributeName:'title'})",
    "childMutation(mutationNode({contact:true}),mutationNode({own:true}),mutationNode())",
    "childMutation(mutationNode(),mutationNode({root:true}))",
    "({type:'childList',target:mutationNode(),addedNodes:[],removedNodes:[mutationNode({root:true})]})",
    "childMutation(mutationNode(),mutationNode({descendant:true}))",
    "childMutation(mutationNode({id:'main'}),mutationNode({header:true}))"
  ])assert.equal(h.run('contactMutation('+code+')'),true,code);
});

test('消息mutation不排入联系人扫描，原生mutation仍120ms合并且停止状态不排队',()=>{
  const h=harness();h.run(`spies.scheduled=[];spies.scans=0;setTimeout=(fn,ms)=>{spies.scheduled.push({fn,ms});return spies.scheduled.length;};scan=()=>spies.scans++;globalThis.messageRecord={type:'childList',target:{nodeType:1,closest:()=>null},addedNodes:[{nodeType:1,hasAttribute:()=>false,matches:()=>false,querySelector:()=>null}],removedNodes:[]};globalThis.nativeRecord={type:'attributes',target:{nodeType:1,closest:selector=>selector.includes('#pane-side')?{}:null},attributeName:'aria-selected'};for(let i=0;i<100;i++)queueScan([messageRecord]);`);
  assert.equal(h.spies.scheduled.length,0);h.run('queueScan([messageRecord,nativeRecord]);queueScan([nativeRecord])');assert.equal(h.spies.scheduled.length,1);assert.equal(h.spies.scheduled[0].ms,120);h.spies.scheduled[0].fn();assert.equal(h.spies.scans,1);assert.equal(h.run('scanTimer'),null);h.run('active=false;queueScan([nativeRecord])');assert.equal(h.spies.scheduled.length,1);
});


function presentationHarness(){
  const h=harness();
  h.run(`spies.scans=0;spies.layouts=0;spies.intervals=new Map();spies.observers=[];spies.resizeObserved=new Set();
    globalThis.nextInterval=0;setInterval=fn=>{const id=++nextInterval;spies.intervals.set(id,fn);return id;};clearInterval=id=>spies.intervals.delete(id);
    globalThis.MutationObserver=class{constructor(fn){this.fn=fn;this.connected=false;spies.observers.push(this);}observe(){this.connected=true;}disconnect(){this.connected=false;}};
    noteResizeObserver.observe=target=>spies.resizeObserved.add(target);noteResizeObserver.unobserve=target=>spies.resizeObserved.delete(target);
    globalThis.originalMetadataReader=contextBridge.executeInMainWorld;contextBridge.executeInMainWorld=input=>{spies.scans++;return originalMetadataReader(input);};
    globalThis.originalLayout=layoutBinding;layoutBinding=binding=>{spies.layouts++;return originalLayout(binding);};`);
  return h;
}

test('后台停用联系人周期、DOM观察和布局，保留编辑节点草稿，返回前台立即重验同步',async()=>{
  const h=presentationHarness(),target=h.bind();target.input.value='未提交的公开备注';target.input.focus();
  h.run('resumeMaintenance()');assert.equal(h.spies.intervals.size,1);assert.ok(h.spies.observers.at(-1).connected);
  h.presentation(false);const scans=h.spies.scans,layouts=h.spies.layouts;
  assert.equal(h.spies.intervals.size,0);assert.equal(h.spies.observers.at(-1).connected,false);assert.equal(h.spies.resizeObserved.size,0);
  h.run(`cache.set('20001@lid',{nickName:'后台缓存更新',remarks:'已存旧值'});syncInline();queueScan([{type:'attributes',target:{nodeType:1,closest:()=>({})},attributeName:'aria-selected'}]);`);
  await flush();assert.equal(h.spies.scans,scans);assert.equal(h.spies.layouts,layouts);assert.equal(h.run('scanTimer'),null);assert.equal(target.input.isConnected,true);assert.equal(target.input.value,'未提交的公开备注');
  h.presentation(true);assert.ok(h.spies.scans>scans);assert.ok(h.spies.layouts>layouts);assert.equal(h.spies.intervals.size,1);assert.equal(h.spies.observers.at(-1).connected,true);assert.ok(h.spies.resizeObserved.has(target.container));
  assert.equal(h.document.activeElement,target.input);assert.equal(target.input.value,'未提交的公开备注');assert.equal(h.run('bindings.get(fixtureContainer).input'),target.input);
  const count=h.spies.scans;h.presentation(true);assert.equal(h.spies.scans,count);h.presentation(false);
});

test('前台请求的备注回包在后台抵达只更新缓存，恢复后展示而不在后台布局',async()=>{
  const h=presentationHarness(),target=h.bind();h.run('refreshVisible=true;loadCurrent=()=>{};invoke=()=>request;resumeMaintenance()');h.presentation(false);const layouts=h.spies.layouts;
  h.resolve({'20001@lid':{nickName:'公开昵称',remarks:'公开缓存备注'}});await flush();
  assert.equal(h.spies.layouts,layouts);assert.equal(h.run("cache.get('20001@lid').remarks"),'公开缓存备注');
  h.presentation(true);assert.equal(target.input.value,'公开缓存备注');assert.ok(h.spies.layouts>layouts);h.presentation(false);
});

test('后台保存操作仍重读owner与peer，复用行和换号均不能保存到旧目标',()=>{
  for(const change of ['owner','peer']){
    const h=presentationHarness(),target=h.bind();h.presentation(false);const before=h.spies.scans;
    if(change==='owner')h.owner('10002@c.us');else target.reuse('30001@lid');
    target.input.value='不能落入旧目标';h.dispatch(target.input,'change');assert.ok(h.spies.scans>before);assert.equal(h.spies.requests.some(args=>args[0].startsWith('save-')),false);assert.match(h.spies.errors.at(-1),/旧编辑已失效/);
  }
});

test('后台原生行复用后恢复前台重绑正确peer，旧节点不保留为新目标输入',()=>{
  const h=presentationHarness(),target=h.bind('20002@lid');h.presentation(false);target.reuse('30002@lid');h.presentation(true);
  assert.equal(target.input.isConnected,false);assert.equal(h.run('bindings.get(fixtureContainer).peerId'),'30002@lid');assert.notEqual(h.run('bindings.get(fixtureContainer).input'),target.input);h.presentation(false);
});


test('前后台通知先于配置也成立，后台仅初始化身份；关闭后迟到通知不重新启动',()=>{
  const h=presentationHarness();h.run(`active=false;window.top=window;globalThis.location={origin:'https://web.whatsapp.com'};document.head=document.body;document.readyState='complete';`);
  h.presentation(false);h.config('zh-CN');assert.equal(h.run('active'),true);assert.equal(h.spies.intervals.size,0);assert.equal(h.spies.observers.length,0);assert.equal(h.spies.layouts,0);assert.ok(h.spies.scans>0);
  h.presentation(true);assert.equal(h.spies.intervals.size,1);assert.equal(h.spies.observers.at(-1).connected,true);
  h.run('closed=true;stop()');const scans=h.spies.scans;h.presentation(false);h.presentation(true);assert.equal(h.spies.scans,scans);assert.equal(h.spies.intervals.size,0);assert.equal(h.spies.observers.at(-1).connected,false);
});

test('联系人恢复ready在途连续取消仍接受最新challenge，不清编辑框、不重复相同challenge',()=>{
  const h=harness(),{input}=h.bind();input.value='public unfinished note';
  h.run(`resumeSerial=0;crypto.randomUUID=()=> 'contacts-renewed-'+(++resumeSerial);scan=()=>{};`);
  h.resume({pageToken:'contact-preload-unit-token',challenge:'public-first-challenge'});
  h.resume({pageToken:'contact-preload-unit-token',challenge:'public-second-challenge'});
  const ready=h.spies.sent.filter(value=>value.channel==='free:contacts:ready');assert.equal(ready.length,2);assert.notEqual(ready[0].payload.pageToken,ready[1].payload.pageToken);assert.equal(ready[1].payload.resumeChallenge,'public-second-challenge');assert.equal(input.value,'public unfinished note');
  h.resume({pageToken:'contact-preload-unit-token',challenge:'public-second-challenge'});assert.equal(h.spies.sent.filter(value=>value.channel==='free:contacts:ready').length,2);
});
