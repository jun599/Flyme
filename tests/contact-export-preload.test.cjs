'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {EventEmitter}=require('node:events');
const {ContactExportBridge}=require('../src/contact-export-bridge.cjs');
const source=fs.readFileSync(require.resolve('../src/whatsapp-export-preload.cjs'),'utf8');

// Pure Node checks of our new reader and dialog. No Electron, browser fixture,
// website, original application or real account/storage is started or read.
const wid=id=>{const [user,server]=id.split('@');return{user,server,_serialized:id};};
const profile=(name='Alice',phone='+123')=>({formattedName:name,formattedPhone:phone,id:wid('123@c.us')});
const chat=(id='200@lid',title='Alice',contact=profile())=>({id:wid(id),formattedTitle:title,contact,isGroup:false});
const group=(participants,id='300@g.us')=>({id:wid(id),formattedTitle:'群组A',isGroup:true,canSend:true,groupMetadata:{participants:{_models:participants}}});
const plain=value=>JSON.parse(JSON.stringify(value));
const flush=async()=>{for(let index=0;index<8;index++)await Promise.resolve();};
function harness({models=[chat()],mainFrame=true,readyState='complete',nativeFormatters=null,nativeChatGetters=null,transport=null}={}) {
  const events=[],calls=[],alerts=[],loads=[],worldCalls=[],reads=[],writes=[],intervals=new Map(),callbacks=new Map(),windowEvents=new Map(),storage=new Map([['last-wid-md','"100:4@c.us"']]);let nextTimer=0;
  class Element {
    constructor(tag){this.tagName=tag.toUpperCase();this.className='';this.id='';this.children=[];this.parentNode=null;this.style={};this.listeners=new Map();this.dataset={};this.checked=false;this.disabled=false;this.textContent='';}
    get isConnected(){return this.root===true||!!this.parentNode?.isConnected;}
    append(...children){for(const child of children){child.remove();child.parentNode=this;this.children.push(child);}}
    remove(){if(this.parentNode){this.parentNode.children=this.parentNode.children.filter(item=>item!==this);this.parentNode=null;}}
    addEventListener(type,fn,options){const list=this.listeners.get(type)||[];list.push({fn,options});this.listeners.set(type,list);}
    removeEventListener(type,fn){this.listeners.set(type,(this.listeners.get(type)||[]).filter(item=>item.fn!==fn));}
    setAttribute(key,value){this[key]=value;}
    contains(target){return this===target||this.children.some(child=>child.contains(target));}
    getBoundingClientRect(){return{left:parseFloat(this.style.left)||15,top:parseFloat(this.style.top)||218,width:this.className.includes('modal')?632:32,height:32};}
    focus(){document.activeElement=this;}
  }
  const head=new Element('head'),body=new Element('body'),side=new Element('div');head.root=body.root=true;side.id='pane-side';body.append(side);body.style.overflow='';
  const descendants=element=>[element,...element.children.flatMap(descendants)];
  const document={head,body,readyState,activeElement:null,listeners:new Map(),createElement:tag=>new Element(tag),createElementNS:(ns,tag)=>{const value=new Element(tag);value.namespaceURI=ns;return value;},querySelector:selector=>selector==='#pane-side'?side.isConnected?side:null:selector==='#side'?null:descendants(body).find(item=>selector.startsWith('.')?item.className.split(' ').includes(selector.slice(1)):item.id===selector.slice(1))||null,addEventListener:Element.prototype.addEventListener,removeEventListener:Element.prototype.removeEventListener};
  class Storage {getItem(key){reads.push(key);return storage.get(key)??null;}setItem(key,value){writes.push({key,value});storage.set(key,value);}}
  const localStorage=new Storage(),window={innerWidth:1200,innerHeight:900,alert:message=>alerts.push(message),addEventListener:(type,fn)=>windowEvents.set(type,fn),require:name=>{loads.push(name);if(name==='WAWebChatCollection')return{ChatCollection:{_models:models}};if(name==='WAWebChatGetters'){if(nativeChatGetters)return nativeChatGetters;throw new Error('Fixed native group getter unavailable in legacy fixture');}assert.equal(name,'WAWebFrontendContactGetters');if(nativeFormatters)return nativeFormatters;throw new Error('Fixed native formatter module unavailable in legacy fixture');}};window.top=mainFrame?window:{};
  let saveResult={saved:true,rowCount:1};
  const sandbox={window,document,location:{origin:'https://web.whatsapp.com'},process:{isMainFrame:mainFrame},localStorage,Storage,crypto:{randomUUID:()=> 'unit-export-page-token'},setInterval:fn=>{const id=++nextTimer;intervals.set(id,fn);return id;},clearInterval:id=>intervals.delete(id),require:name=>{assert.equal(name,'electron');return{ipcRenderer:{on:(name,fn)=>callbacks.set(name,fn),send:(channel,payload)=>{events.push({channel,payload:plain(payload)});transport?.send(channel,plain(payload));},invoke:async(channel,payload)=>{calls.push({channel,payload:plain(payload)});if(transport)return transport.invoke(channel,plain(payload));if(payload.action==='begin')return{intentId:'unit-export-intent'};if(payload.action==='cancel')return{cancelled:true};if(saveResult instanceof Error)throw saveResult;return saveResult;}},contextBridge:{executeInMainWorld:({func,args=[]})=>{worldCalls.push(func.name);return func(...args);}}};}};
  vm.createContext(sandbox);vm.runInContext(source+'\nglobalThis.api={readExportOwner,readWhatsAppExportData,openExport,saveExport,syncOwner,normalizeQuickChat,openQuickChat,closeQuickChat,markAllRead,hasDialog:()=>!!dialog,hasTalk:()=>!!talk};',sandbox);
  const dispatch=(target,type,values={})=>{const event={isTrusted:true,button:0,clientX:20,clientY:220,key:'',target,preventDefault(){},stopPropagation(){},...values};for(const item of [...(target.listeners.get(type)||[])])item.fn(event);};
  return{api:sandbox.api,document,window,events,calls,alerts,loads,worldCalls,reads,writes,storage,intervals,side,models,dispatch,config:(...args)=>callbacks.get('free:chat:config')({}, {platform:args[0]??'whatsapp',settings:{readOnlyInspection:args.length<2?false:args[1],locale:args.length<3?'zh-CN':args[2]}}),nodes:className=>descendants(body).filter(item=>item.className.split(' ').includes(className)),tick:()=>[...intervals.values()].forEach(fn=>fn()),setSave:value=>{saveResult=value;},pagehide:()=>windowEvents.get('pagehide')?.()};
}

// Connect the actual isolated preload to the actual host protocol. This keeps
// the navigation failure/recovery test on both sides of the IPC boundary.
function connectedHarness({holdOpen,holdBegin}={}) {
  const ipcMain=new EventEmitter(),handlers=new Map(),contents=new EventEmitter(),opens=[],saves=[],tools=[];
  ipcMain.handle=(channel,handler)=>handlers.set(channel,handler);contents.mainFrame={url:'https://web.whatsapp.com/'};contents.isDestroyed=()=>false;
  const record={id:'connected-public-window',view:{webContents:contents}},event={sender:contents,senderFrame:contents.mainFrame};
  let selected=record.id,actualOwner=null,h;
  const bridge=new ContactExportBridge({ipcMain,views:new Map([[record.id,record]]),getAccount:()=>({platform:'whatsapp'}),isReadOnly:()=>false,getSelectedId:()=>selected,
    verifyOwner:()=>actualOwner??h.api.readExportOwner(),saveExport:async input=>{await input.validate();saves.push(input);return{saved:true};},
    openBroadcast:async input=>{opens.push(input);if(holdOpen)await holdOpen;await input.validate();return{requested:true};},
    runTool:async input=>{await input.validate();tools.push(input.command);return input.command==='mark-read-plan'?{ok:true,targets:[]}:{ok:true,requested:true,processed:1};}});
  bridge.register(record);
  h=harness({transport:{send:(channel,payload)=>ipcMain.emit(channel,event,payload),invoke:async(channel,payload)=>{const result=await handlers.get(channel)(event,payload);if(payload.action==='begin'&&holdBegin)await holdBegin;return result;}}});
  const menu=label=>h.nodes('fn-floating-menu-item').find(item=>item.textContent===label);
  return Object.assign(h,{bridge,record,contents,event,opens,saves,tools,menu,
    abortNavigation(){contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});contents.emit('did-fail-load',{},-3,'ERR_ABORTED','https://web.whatsapp.com/public-aborted',true);contents.emit('did-stop-loading');},
    scope:()=>h.events.filter(value=>value.channel==='free:contact-export:context').at(-1)?.payload,
    invokeRaw:(payload,sender=event)=>handlers.get('free:contact-export:invoke')(sender,payload),setActualOwner:value=>actualOwner=value,select:value=>selected=value});
}
const settleBridge=async()=>{for(let i=0;i<40;i++)await Promise.resolve();};

for(const action of ['群发工具','导出联系人','快速对话','全部已读'])test('真实bridge连接：取消导航后'+action+'的新用户动作重建当前scope，无需刷新',async()=>{
  const h=connectedHarness();h.config();const initial=h.scope();h.abortNavigation();h.tick();
  await assert.rejects(h.invokeRaw({...initial,action:'open-broadcast'}),/导出页面/);assert.equal(h.bridge.registrations.get(h.record).pageToken,'');
  if(action==='导出联系人')await h.api.openExport();
  else if(action==='快速对话'){h.api.openQuickChat();h.document.activeElement.value='12345';h.dispatch(h.nodes('talk-dialog-content')[0],'submit');}
  else h.dispatch(h.menu(action),'click');
  await settleBridge();const fresh=h.scope();assert.equal(fresh.ownerId,initial.ownerId);assert.ok(fresh.revision>initial.revision);assert.equal(fresh.pageToken,initial.pageToken);
  const freshEvents=h.events.slice(-2);assert.deepEqual(freshEvents.map(value=>value.channel),['free:contact-export:ready','free:contact-export:context']);
  assert.deepEqual(h.alerts,[]);assert.equal(h.saves.length,0);
  if(action==='群发工具'){assert.equal(h.opens.length,1);assert.deepEqual(h.tools,[]);assert.equal(h.api.hasDialog(),false);}
  if(action==='导出联系人'){assert.equal(h.api.hasDialog(),true);assert.equal(h.bridge.intent.ownerId,'100@c.us');assert.deepEqual(h.tools,[]);}
  if(action==='快速对话'){assert.deepEqual(h.tools,['quick-chat']);assert.equal(h.api.hasTalk(),false);}
  if(action==='全部已读')assert.deepEqual(h.tools,['mark-read-plan']);
});

test('旧导出save/cancel不能重握手或复活旧intent，明确关闭重开才恢复新选择',async()=>{
  const h=connectedHarness();h.config();await h.api.openExport();const original=h.calls.find(value=>value.payload.action==='begin').payload,oldIntent=h.bridge.intent.id;
  h.nodes('label-item')[0].children[0].checked=true;h.abortNavigation();const before=h.events.length;
  await assert.rejects(h.api.saveExport(),/导出页面/);assert.equal(h.events.length,before,'save must not publish a new ready/context');assert.equal(h.saves.length,0);
  h.dispatch(h.nodes('app-custom-modal-cancel-btn')[0],'click');await settleBridge();assert.equal(h.events.length,before,'cancel must not renew or retry the old save');assert.equal(h.api.hasDialog(),false);
  await h.api.openExport();const fresh=h.scope(),nextIntent=h.bridge.intent.id;assert.notEqual(nextIntent,oldIntent);assert.ok(fresh.revision>original.revision);
  await assert.rejects(h.invokeRaw({...fresh,action:'save',intentId:oldIntent,selectedIds:['200@lid'],rows:[{sourceId:'200@lid',formattedName:'Alice',formattedPhone:'+123'}]}),/导出页面/);
  h.nodes('label-item')[0].children[0].checked=true;await h.api.saveExport();assert.equal(h.saves.length,1);assert.equal(h.api.hasDialog(),false);
});

test('工具执行中重复点击或另一入口不重新握手，不取消已经进行的同页操作',async()=>{
  let release;const hold=new Promise(resolve=>release=resolve),h=connectedHarness({holdOpen:hold});h.config();h.dispatch(h.menu('群发工具'),'click');await settleBridge();assert.equal(h.opens.length,1);const before=h.events.length;
  for(const label of ['群发工具','全部已读'])h.dispatch(h.menu(label),'click');h.api.openQuickChat();await h.api.openExport();await settleBridge();assert.equal(h.events.length,before);assert.equal(h.calls.length,1);assert.equal(h.api.hasTalk(),false);assert.equal(h.api.hasDialog(),false);
  release();await settleBridge();assert.deepEqual(h.alerts,[]);assert.equal(h.opens[0].isCurrent(),false,'completed tool capability is not retained');
});

test('导出opening以及已开dialog/talk阻止其他入口重握手，保存和表单提交沿用原scope',async()=>{
  let release;const hold=new Promise(resolve=>release=resolve),h=connectedHarness({holdBegin:hold});h.config();const opening=h.api.openExport();await settleBridge();const before=h.events.length;
  for(const label of ['群发工具','全部已读'])h.dispatch(h.menu(label),'click');h.api.openQuickChat();await h.api.openExport();assert.equal(h.events.length,before);assert.equal(h.calls.length,1);
  release();await opening;for(const label of ['群发工具','全部已读'])h.dispatch(h.menu(label),'click');h.api.openQuickChat();assert.equal(h.events.length,before);assert.equal(h.api.hasDialog(),true);
  h.dispatch(h.nodes('app-custom-modal-cancel-btn')[0],'click');await settleBridge();h.api.openQuickChat();const talkEvents=h.events.length,form=h.nodes('talk-dialog-content')[0];h.document.activeElement.value='12345';
  for(const label of ['群发工具','全部已读'])h.dispatch(h.menu(label),'click');await h.api.openExport();h.api.openQuickChat();assert.equal(h.events.length,talkEvents);
  h.dispatch(form,'submit');await settleBridge();assert.equal(h.events.length,talkEvents,'quick-chat submit must not renew its form scope');assert.deepEqual(h.tools,['quick-chat']);assert.deepEqual(h.alerts,[]);
});

test('新握手仍拒绝后台账号、旧frame以及真实owner不匹配，不自动重试请求',async()=>{
  for(const mutation of ['selected','frame','owner']){
    const h=connectedHarness();h.config();h.abortNavigation();
    if(mutation==='selected')h.select('another-public-window');
    if(mutation==='frame')h.contents.mainFrame={url:'https://web.whatsapp.com/'};
    if(mutation==='owner')h.setActualOwner('101@c.us');
    h.dispatch(h.menu('群发工具'),'click');await settleBridge();assert.equal(h.opens.length,0,mutation);assert.equal(h.calls.length,1,mutation);assert.equal(h.alerts.length,1,mutation);assert.deepEqual(h.tools,[]);assert.equal(h.saves.length,0);
    await settleBridge();assert.equal(h.calls.length,1,'failure must await another explicit user action');
  }
});

test('无配置/检查模式/纯净版/子frame不读取联系人或存储，不注入工具和IPC能力',()=>{
  for(const options of [{},{mainFrame:false}]){const h=harness(options);h.config('whatsapp',true);h.config('whatsapp-pure',false);h.config('whatsapp',undefined);assert.deepEqual(h.worldCalls,[]);assert.deepEqual(h.reads,[]);assert.deepEqual(h.events,[]);assert.equal(h.document.head.children.length,0);assert.equal(h.nodes('fn-draggable-button').length,0);}
  const child=harness({mainFrame:false});child.config();assert.deepEqual(child.worldCalls,[]);
});
test('DOMContentLoaded前改回检查模式，不被旧启动回调重新激活',()=>{
  const h=harness({readyState:'loading'});h.config();h.config('whatsapp',true);h.dispatch(h.document,'DOMContentLoaded');assert.deepEqual(h.worldCalls,[]);assert.deepEqual(h.reads,[]);assert.deepEqual(h.events,[]);
});
test('owner只读轮询不读取联系人，原扳手菜单群发居首且保留工具初始位置',()=>{
  const h=harness();h.config();assert.deepEqual(h.worldCalls,['readExportOwner']);assert.deepEqual(h.loads,[]);
  const toolbar=h.nodes('fn-draggable-button')[0];assert.equal(toolbar.style.left,'15px');assert.equal(toolbar.style.top,'218px');assert.equal(toolbar.children[0].children[0].d.startsWith('M984.185991'),true);
  assert.deepEqual(h.nodes('fn-floating-menu-item').map(item=>item.textContent),['群发工具','导出联系人','快速对话','全部已读']);assert.equal(h.events[0].channel,'free:contact-export:ready');assert.equal(h.events[1].payload.ownerId,'100@c.us');
  h.dispatch(h.nodes('fn-floating-menu-item')[0],'click',{isTrusted:false});assert.deepEqual(h.loads,[]);
});

test('群发菜单只由可信点击/键盘发送有限开窗意图，不读取候选或创建发送任务',async()=>{
  const h=harness();h.config();const item=h.nodes('fn-floating-menu-item')[0];
  h.dispatch(item,'click',{isTrusted:false});h.dispatch(item,'keydown',{key:'Enter',isTrusted:false});await flush();assert.equal(h.calls.length,0);
  h.setSave({ok:true,requested:true});h.dispatch(item,'click');await flush();assert.equal(h.calls.length,1);
  assert.deepEqual(h.calls[0],{channel:'free:contact-export:invoke',payload:{pageToken:'unit-export-page-token',revision:2,ownerId:'100@c.us',action:'open-broadcast'}});
  h.dispatch(item,'keydown',{key:'Enter'});await flush();assert.equal(h.calls.length,2);assert.deepEqual(h.loads,[]);assert.deepEqual(h.alerts,[]);assert.equal(h.api.hasDialog(),false);assert.equal(h.api.hasTalk(),false);
});

test('群发开窗合并并发动作，失败可见且不自动重试；失效工具不再发送IPC',async()=>{
  let resolve;const pending=new Promise(yes=>resolve=yes),h=harness();h.config();const item=h.nodes('fn-floating-menu-item')[0];h.setSave(pending);
  h.dispatch(item,'click');h.dispatch(item,'click');await flush();assert.equal(h.calls.length,1);resolve({ok:false});await flush();assert.match(h.alerts[0],/群发界面打开请求未确认/);assert.equal(h.calls.length,1);
  h.config('whatsapp',true);h.dispatch(item,'click');await flush();assert.equal(h.calls.length,1);assert.equal(h.nodes('fn-floating-menu-item').length,0);
  h.config('whatsapp-pure',false);h.dispatch(item,'click');await flush();assert.equal(h.calls.length,1);assert.equal(h.nodes('fn-floating-menu-item').length,0);
});

test('快速对话表单保留原字段和归一化，可信submit只提交一次，成功仅表示请求已发起',async()=>{
  const h=harness();h.config();h.api.openQuickChat();assert.equal(h.api.hasTalk(),true);assert.equal(h.nodes('talk-dialog-content').length,1);
  const form=h.nodes('talk-dialog-content')[0],input=h.document.activeElement;assert.equal(input.placeholder,'手机号（纯数字）');assert.equal(input.required,true);assert.equal(h.api.normalizeQuickChat('+1 (234) 56-78'),'12345678');assert.equal(h.api.normalizeQuickChat('@a b c'),'@abc');assert.throws(()=>h.api.normalizeQuickChat('no number'),/填写/);
  input.value='+1 (234) 56-78';h.dispatch(form,'submit',{isTrusted:false});await flush();assert.equal(h.calls.length,0);
  h.setSave({ok:true,requested:true,processed:1});h.dispatch(form,'submit');h.dispatch(form,'submit');await flush();assert.equal(h.calls.length,1);assert.equal(h.calls[0].payload.action,'quick-chat');assert.equal(h.calls[0].payload.phone,'12345678');assert.equal(h.api.hasTalk(),false);
});

test('快速对话失败保留输入、不自动重试；关闭或owner变化不执行旧表单',async()=>{
  const h=harness();h.config();h.api.openQuickChat();const form=h.nodes('talk-dialog-content')[0],input=h.document.activeElement;input.value='12345';h.setSave(new Error('固定失败'));h.dispatch(form,'submit');await flush();assert.equal(h.api.hasTalk(),true);assert.equal(input.value,'12345');assert.equal(input.disabled,false);assert.equal(h.calls.length,1);
  h.dispatch(h.nodes('talk-dialog-close')[0],'click');assert.equal(h.api.hasTalk(),false);assert.equal(h.calls.length,1);
  h.api.openQuickChat();const stale=h.nodes('talk-dialog-content')[0];h.storage.set('last-wid-md','"101@c.us"');h.tick();assert.equal(h.api.hasTalk(),false);h.dispatch(stale,'submit');await flush();assert.equal(h.calls.length,1);
});

test('全部已读只可信菜单点击触发有限IPC，失败报告已提交数量且不自动重试',async()=>{
  const h=harness();h.config();const item=h.nodes('fn-floating-menu-item').find(item=>item.textContent==='全部已读');h.dispatch(item,'click',{isTrusted:false});await flush();assert.equal(h.calls.length,0);
  h.setSave({ok:false,processed:2,total:5});h.dispatch(item,'click');await flush();assert.equal(h.calls.length,1);assert.equal(h.calls[0].payload.action,'mark-all-read');assert.match(h.alerts[0],/已提交处理 2 项/);assert.equal(h.calls.length,1);
  h.config('whatsapp',true);h.dispatch(item,'click');await flush();assert.equal(h.calls.length,1);
});
test('固定模块reader保留原候选范围/各列模型顺序，拒绝重复标识',()=>{
  const h=harness({models:[group([{contact:profile()}]),chat('status@broadcast','状态'),chat('400@newsletter','频道'),chat('200@lid','联系人')]});
  const result=h.api.readWhatsAppExportData();assert.equal(result.ok,true);assert.deepEqual(plain(result.candidates).map(({id,kind})=>({id,kind})),[{id:'status@broadcast',kind:'contact'},{id:'400@newsletter',kind:'contact'},{id:'200@lid',kind:'contact'},{id:'300@g.us',kind:'group'}]);assert.deepEqual(h.loads,['WAWebChatCollection']);
  h.models.push(h.models[1]);const failed=h.api.readWhatsAppExportData();assert.equal(failed.ok,false);assert.match(failed.error,/重复/);
});
test('未选候选缺标题沿用原template显示undefined，不阻断选择其他联系人导出',async()=>{
  const absent=chat('201@lid');delete absent.formattedTitle;
  const h=harness({models:[absent,chat()]});h.config();await h.api.openExport();
  const choices=h.nodes('label-item');assert.equal(choices[0].children[1].textContent,'undefined');assert.equal(choices[1].children[1].textContent,'Alice');
  choices[1].children[0].checked=true;await h.api.saveExport();assert.equal(h.api.hasDialog(),false);assert.deepEqual(h.calls.find(call=>call.payload.action==='save').payload.selectedIds,['200@lid']);assert.deepEqual(h.alerts,[]);
});
test('开窗后原生模型重排仍按原DOM选择顺序保存，不误判选择过期',async()=>{
  const h=harness({models:[chat('200@lid','第一项'),chat('201@lid','第二项')]});h.config();await h.api.openExport();
  for(const item of h.nodes('label-item'))item.children[0].checked=true;h.models.reverse();await h.api.saveExport();
  assert.equal(h.api.hasDialog(),false);const request=h.calls.find(call=>call.payload.action==='save').payload;assert.deepEqual(request.selectedIds,['200@lid','201@lid']);assert.deepEqual(request.rows.map(row=>row.sourceId),['200@lid','201@lid']);assert.deepEqual(h.alerts,[]);
});
test('reader仅按必要字段支持own backing/proto getter，participant按spread枚举语义保留未知isGroup',()=>{
  let formattedReads=0;const contact=Object.create({get formattedName(){formattedReads++;return'模型昵称';},get formattedPhone(){return'+999';},unrelated(){throw new Error('不得调用');}});
  const inherited=Object.assign(Object.create({isGroup:true}),{__x_contact:contact}),own={contact,isGroup:true},nonEnumerable={contact};Object.defineProperty(nonEnumerable,'isGroup',{value:true,enumerable:false});
  const backing={__x_contact:contact,__x_isGroup:true};const h=harness({models:[group([inherited,own,nonEnumerable,backing]),{__x_id:wid('200@lid'),__x_formattedTitle:'联系人',__x_contact:contact,__x_isGroup:false}]});
  const result=h.api.readWhatsAppExportData(['200@lid','300@g.us']);assert.equal(result.ok,true);assert.equal(result.rows.length,5);assert.ok(formattedReads>0);assert.equal(result.rows[0].formattedName,'模型昵称');
  assert.equal(Object.hasOwn(result.rows[1],'isGroup'),false);assert.equal(result.rows[2].isGroup,true);assert.equal(Object.hasOwn(result.rows[3],'isGroup'),false);assert.equal(Object.hasOwn(result.rows[4],'isGroup'),false);assert.equal(result.rows[1].cName,'群组A');
});
test('未确认模型/缺失原fallback字段/列表变化明确失败，绝不补网络或捏造空行',()=>{
  const h=harness({models:[chat('200@lid','联系人',{formattedName:'A'})]});assert.equal(h.api.readWhatsAppExportData(['200@lid']).ok,false);assert.deepEqual(h.loads,['WAWebChatCollection','WAWebFrontendContactGetters']);
  const missing=h.api.readWhatsAppExportData(['999@c.us']);assert.equal(missing.ok,false);assert.match(missing.error,/已变化/);
  h.window.require=undefined;assert.equal(h.api.readWhatsAppExportData().ok,false);
});

test('当前网页格式化接口只在旧属性缺失时使用，联系人及spread成员保留原群名条件',()=>{
  const raw={id:wid('123@lid')},calls=[];
  const nativeFormatters={getFormattedName(value){assert.equal(value,raw);calls.push('name');return'当前格式化昵称';},getFormattedPhoneAndType(value){assert.equal(value,raw);calls.push('phone');return{displayName:'+123 456',type:1};}};
  const h=harness({models:[chat('200@lid','联系人',raw),group([{__x_contact:raw}])],nativeFormatters});
  const result=h.api.readWhatsAppExportData(['200@lid','300@g.us']);assert.equal(result.ok,true);assert.equal(result.rows.length,2);assert.deepEqual(calls,['name','phone','name','phone']);
  for(const row of result.rows){assert.equal(row.formattedName,'当前格式化昵称');assert.equal(row.formattedPhone,'+123 456');assert.equal(Object.hasOwn(row,'user'),false);}
  assert.equal(Object.hasOwn(result.rows[1],'isGroup'),false);assert.equal(result.rows[1].cName,'群组A');
  assert.deepEqual(h.loads,['WAWebChatCollection','WAWebFrontendContactGetters']);
  const legacy=harness({nativeFormatters:{getFormattedName(){throw Error('must not run');},getFormattedPhoneAndType(){throw Error('must not run');}}});assert.equal(legacy.api.readWhatsAppExportData(['200@lid']).ok,true);assert.deepEqual(legacy.loads,['WAWebChatCollection']);
});

test('已有空值属性仍走原pushname/id fallback；新接口失败或结构异常不捏造值',()=>{
  const legacy={formattedName:undefined,pushname:'原备用昵称',formattedPhone:undefined,id:wid('123@lid')},nativeFormatters={getFormattedName(){throw Error('must not run');},getFormattedPhoneAndType(){throw Error('must not run');}};
  const old=harness({models:[chat('200@lid','联系人',legacy)],nativeFormatters});const row=old.api.readWhatsAppExportData(['200@lid']);assert.equal(row.ok,true);assert.equal(row.rows[0].pushname,'原备用昵称');assert.equal(row.rows[0].user,'123');assert.deepEqual(old.loads,['WAWebChatCollection']);
  for(const formatters of [{getFormattedName(){throw Error('private contact value must not leak');}},{getFormattedName(){return{};}},{getFormattedName(){return'A';},getFormattedPhoneAndType(){return{get displayName(){throw Error('must not invoke returned accessor');}};}},{getFormattedName(){return'A';},getFormattedPhoneAndType(){return'not-native-shape';}}]){
    const h=harness({models:[chat('200@lid','联系人',{id:wid('123@lid')})],nativeFormatters:formatters});const result=h.api.readWhatsAppExportData(['200@lid']);assert.equal(result.ok,false);assert.equal(result.error.includes('private contact value'),false);
  }
});

test('当前群判定仅替代chat缺失属性，实际展开成员，不将父群标记灌入spread成员',()=>{
  const model=group([{contact:profile('Alice')},{contact:profile('Bob')}]);delete model.isGroup;
  const h=harness({models:[model],nativeChatGetters:{getIsGroup(value){assert.equal(value,model);return true;}}});
  const data=h.api.readWhatsAppExportData(['300@g.us']);assert.equal(data.ok,true);assert.equal(data.rows.length,2);assert.deepEqual(plain(data.rows.map(row=>row.formattedName)),['Alice','Bob']);assert.ok(data.rows.every(row=>!Object.hasOwn(row,'isGroup')));assert.deepEqual(h.loads,['WAWebChatCollection','WAWebChatGetters']);
  const explicitFalse={...model,isGroup:false,contact:profile('Explicit false')},legacy=harness({models:[explicitFalse],nativeChatGetters:{getIsGroup(){throw Error('must not override explicit false');}}});const unchanged=legacy.api.readWhatsAppExportData(['300@g.us']);assert.equal(unchanged.ok,true);assert.equal(unchanged.rows.length,1);assert.equal(unchanged.rows[0].formattedName,'Explicit false');assert.deepEqual(legacy.loads,['WAWebChatCollection']);
  for(const nativeChatGetters of [null,{getIsGroup(){return undefined;}},{getIsGroup(){throw Error('private must not leak');}}]){const bad=harness({models:[model],nativeChatGetters}).api.readWhatsAppExportData(['300@g.us']);assert.equal(bad.ok,false);assert.equal(bad.error.includes('private must not leak'),false);}
});
test('原600px双栏无预选、全选独立且不随单项反向更新，空选提示保留弹窗',async()=>{
  const h=harness({models:[group([{contact:profile()}]),chat()]});h.config();await h.api.openExport();assert.equal(h.nodes('app-custom-modal')[0].style.width,'600px');assert.equal(h.nodes('label-item').length,2);
  const [contacts,groups]=h.nodes('label-item').map(item=>item.children[0]),all=h.nodes('alluser')[0],groupAll=h.nodes('all')[0];assert.equal(contacts.checked,false);assert.equal(groups.checked,false);
  await h.api.saveExport();assert.deepEqual(h.alerts,['请选择导出内容！']);assert.equal(h.api.hasDialog(),true);assert.equal(h.calls.filter(call=>call.payload.action==='save').length,0);
  all.checked=true;h.dispatch(all,'change');assert.equal(contacts.checked,true);assert.equal(groups.checked,false);contacts.checked=false;h.dispatch(contacts,'change');assert.equal(all.checked,true);assert.equal(groupAll.checked,false);
});
test('保存按DOM顺序、成功回执才关闭；保存取消/失败保留选择且能重试',async()=>{
  const h=harness({models:[group([{contact:profile('Bob')}]),chat()]});h.config();await h.api.openExport();for(const item of h.nodes('label-item'))item.children[0].checked=true;
  h.setSave({cancelled:true});await h.api.saveExport();assert.equal(h.api.hasDialog(),true);assert.equal(h.nodes('label-item')[0].children[0].checked,true);
  const request=h.calls.find(call=>call.payload.action==='save').payload;assert.deepEqual(request.selectedIds,['200@lid','300@g.us']);assert.deepEqual(request.rows.map(row=>row.sourceId),['200@lid','300@g.us']);
  h.setSave(new Error('磁盘写入失败'));h.dispatch(h.nodes('app-custom-modal-confirm-btn')[0],'click');await flush();assert.deepEqual(h.alerts,['磁盘写入失败']);assert.equal(h.api.hasDialog(),true);assert.equal(h.nodes('app-custom-modal-confirm-btn')[0].disabled,false);
  h.setSave({saved:true,rowCount:2});await h.api.saveExport();assert.equal(h.api.hasDialog(),false);assert.equal(h.document.body.style.overflow,'');
});
test('取消/Escape只撤销intent；owner/只读/导航变化关闭并失效，不混用备注pageToken',async()=>{
  const h=harness();h.config();await h.api.openExport();h.dispatch(h.document,'keydown',{key:'Escape'});await flush();assert.equal(h.api.hasDialog(),false);assert.equal(h.calls.at(-1).payload.action,'cancel');
  await h.api.openExport();const previousRevision=h.events.at(-1).payload.revision;h.storage.set('last-wid-md','"101@c.us"');h.tick();assert.equal(h.api.hasDialog(),false);assert.equal(h.events.at(-1).payload.ownerId,'101@c.us');assert.equal(h.events.at(-1).payload.revision,previousRevision+1);
  const reads=h.worldCalls.length;h.config('whatsapp',true);h.tick();assert.equal(h.nodes('fn-draggable-button').length,0);assert.equal(h.document.head.children.length,0);assert.equal(h.worldCalls.length,reads);assert.equal(h.intervals.size,0);
  h.config();h.pagehide();h.tick();assert.equal(h.nodes('fn-draggable-button').length,0);assert.equal(h.intervals.size,0);assert.ok(h.calls.every(call=>call.channel==='free:contact-export:invoke'));assert.ok(h.events.every(event=>event.channel.startsWith('free:contact-export:')));
});


test('工具/导出三语仅改固定标签，平台候选名与保存行值不经字典',async()=>{
  const original=Object.fromEntries(JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'fixtures/guest-locale-literals.json'),'utf8')).entriesInOriginalOrder);
  for(const locale of ['zh-CN','en-US','vi']){
    const label=key=>locale==='zh-CN'?key:original[key][locale],h=harness({models:[chat('200@lid','导出联系人',profile('确定','+123')),group([{contact:profile('取消','+456')}],'300@g.us')]});h.config('whatsapp',false,locale);
    assert.deepEqual(h.nodes('fn-floating-menu-item').map(item=>item.textContent),['群发工具','导出联系人','快速对话','全部已读'].map(label));
    await h.api.openExport();assert.equal(h.nodes('app-custom-modal-title')[0].textContent,label('导出'));assert.equal(h.nodes('app-custom-modal')[0]['aria-label'],label('导出'));assert.equal(h.nodes('app-custom-modal-close-btn')[0]['aria-label'],'关闭导出');
    assert.deepEqual(h.nodes('label').map(item=>item.textContent),['联系人列表','群组列表'].map(key=>label(key)+'：'));assert.equal(h.nodes('app-custom-modal-cancel-btn')[0].textContent,label('取消'));assert.equal(h.nodes('app-custom-modal-confirm-btn')[0].textContent,label('确定'));
    assert.equal(h.nodes('label-item')[0].children[1].textContent,'导出联系人');await h.api.saveExport();assert.deepEqual(h.alerts,[label('请选择导出内容！')]);assert.equal(h.api.hasDialog(),true);
    h.dispatch(h.nodes('app-custom-modal-cancel-btn')[0],'click');await flush();assert.equal(h.api.hasDialog(),false);assert.equal(h.calls.filter(call=>call.payload.action==='save').length,0);assert.equal(h.calls.at(-1).payload.action,'cancel');
    await h.api.openExport();const all=h.nodes('alluser')[0];assert.equal(all.parentNode.children[1].textContent,label('全选'));all.checked=true;h.dispatch(all,'change');assert.equal(h.nodes('label-item')[0].children[0].checked,true);assert.equal(h.nodes('label-item')[1].children[0].checked,false);
    h.setSave({cancelled:true});await h.api.saveExport();assert.equal(h.api.hasDialog(),true);assert.equal(h.nodes('label-item')[0].children[0].checked,true);h.setSave({saved:true,rowCount:1});await h.api.saveExport();assert.equal(h.api.hasDialog(),false);
    const saves=h.calls.filter(call=>call.payload.action==='save');assert.deepEqual(saves.map(x=>x.payload.selectedIds),[['200@lid'],['200@lid']]);assert.ok(saves.every(x=>x.payload.rows[0].formattedName==='确定'&&x.payload.rows[0].formattedTitle==='导出联系人'));assert.deepEqual(h.writes,[]);
  }
});

test('无效/纯净版/只读config不占语言锁，之后只锁首次有效普通WA；新控件沿用且新页可取新启动语言',async()=>{
  const original=Object.fromEntries(JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'fixtures/guest-locale-literals.json'),'utf8')).entriesInOriginalOrder);
  const h=harness();h.config('whatsapp',false,undefined);h.config('whatsapp',false,'vi-VN');h.config('whatsapp-pure',false,'vi');h.config('whatsapp',true,'vi');assert.deepEqual(h.worldCalls,[]);assert.deepEqual(h.events,[]);assert.equal(h.nodes('fn-draggable-button').length,0);
  h.config('whatsapp',false,'en-US');assert.equal(h.nodes('fn-floating-menu-item')[0].textContent,original['群发工具']['en-US']);assert.equal(h.nodes('fn-floating-menu-item')[1].textContent,original['导出联系人']['en-US']);h.config('whatsapp',false,'vi');await h.api.openExport();assert.equal(h.nodes('app-custom-modal-title')[0].textContent,original['导出']['en-US']);h.dispatch(h.nodes('app-custom-modal-cancel-btn')[0],'click');await flush();await h.api.openExport();assert.equal(h.nodes('app-custom-modal-confirm-btn')[0].textContent,original['确定']['en-US']);
  h.config('whatsapp-pure',false,'vi');assert.equal(h.api.hasDialog(),false);const readCount=h.worldCalls.length;h.tick();assert.equal(h.worldCalls.length,readCount);assert.equal(h.nodes('fn-draggable-button').length,0);
  const restarted=harness();restarted.config('whatsapp',false,'vi');await restarted.api.openExport();assert.equal(restarted.nodes('app-custom-modal-title')[0].textContent,original['导出'].vi);
});

test('全部准入key恰好作为原生联系人名/候选title时展示与导出payload逐字保留',async()=>{
  const values=[...new Set(['whatsapp-contacts-preload.cjs','whatsapp-export-preload.cjs'].flatMap(file=>Object.keys(JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'../src',file),'utf8').match(/const GUEST_LABELS = (\{[\s\S]*?\n\});/)[1]))))];assert.equal(values.length,47);assert.ok(values.includes('群发工具'));
  for(const locale of ['en-US','vi']){const h=harness({models:values.map((value,index)=>chat((500+index)+'@lid',value,profile(value,'+'+(1500+index))))});h.config('whatsapp',false,locale);await h.api.openExport();assert.deepEqual(h.nodes('label-item').map(item=>item.children[1].textContent),values);const all=h.nodes('alluser')[0];all.checked=true;h.dispatch(all,'change');await h.api.saveExport();assert.equal(h.api.hasDialog(),false);const payload=h.calls.find(call=>call.payload.action==='save').payload;assert.deepEqual(payload.rows.map(row=>row.formattedName),values);assert.deepEqual(payload.rows.map(row=>row.formattedTitle),values);}
});
