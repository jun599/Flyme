'use strict';
const {ipcRenderer,contextBridge}=require('electron');

// Fixed existing controls only; Free literal duplicates use the last property.
const GUEST_LABELS = {
  "群发工具": {
    "en-US": "Mass tool",
    "vi": "Công cụ gửi lớn"
  },
  "导出联系人": {
    "en-US": "Export Contacts",
    "vi": "Xuất liên hệ"
  },
  "快速对话": {
    "en-US": "Quick chat",
    "vi": "Trò chuyện nhanh"
  },
  "全部已读": {
    "en-US": "All read",
    "vi": "Tất cả đã đọc"
  },
  "导出": {
    "en-US": "Export",
    "vi": "Xuất"
  },
  "联系人列表": {
    "en-US": "Contact List",
    "vi": "Danh sách liên hệ"
  },
  "群组列表": {
    "en-US": "Group List",
    "vi": "Danh sách nhóm"
  },
  "全选": {
    "en-US": "Select All",
    "vi": "Chọn tất cả"
  },
  "取消": {
    "en-US": "Cancel",
    "vi": "Hủy"
  },
  "确定": {
    "en-US": "Confirm",
    "vi": "Xác nhận"
  },
  "请选择导出内容！": {
    "en-US": "Please choose to export content!",
    "vi": "Vui lòng chọn nội dung để xuất!"
  }
};
let guestLabelLocale = null;
const guestLabel = key => Object.hasOwn(GUEST_LABELS,key) ? GUEST_LABELS[key][guestLabelLocale] || key : key;



// Fixed, read-only page-world functions. No Node, IPC or caller-selected module,
// property or method is exposed to WhatsApp. Original Free code is not loaded.
function readExportOwner() {
  try {
    let raw=Storage.prototype.getItem.call(localStorage,'last-wid-md');try{raw=JSON.parse(raw);}catch{}
    const match=typeof raw==='string'&&raw.match(/^(\d{1,64})(?::\d{1,6})?@(c\.us|s\.whatsapp\.net|lid)$/);
    return match?match[1]+'@'+(match[2]==='s.whatsapp.net'?'c.us':match[2]):'';
  }catch{return '';}
}
function readWhatsAppExportData(selectedIds=null) {
  try {
    const allowed=new Set(['ChatCollection','_models','id','user','server','_serialized','canSend','groupMetadata','participants','formattedTitle','name','isGroup','__x_contact','contact','formattedName','pushname','formattedPhone']);
    const descriptor=(value,key)=>{
      if(!value||(typeof value!=='object'&&typeof value!=='function'))return null;
      let at=value;for(let depth=0;at&&depth<8;depth++,at=Object.getPrototypeOf(at)){const item=Object.getOwnPropertyDescriptor(at,key);if(item)return item;}
      return null;
    };
    const valueOf=(value,item)=>item?(Object.hasOwn(item,'value')?item.value:typeof item.get==='function'?Reflect.apply(item.get,value,[]):undefined):undefined;
    const read=(value,key)=>{
      if(!allowed.has(key))throw new Error('导出字段不在固定读取范围内');
      const item=descriptor(value,key);return item?valueOf(value,item):valueOf(value,descriptor(value,'__x_'+key));
    };
    const sourceId=value=>{
      let id=value;
      if(typeof id!=='string'){
        const user=read(value,'user'),server=read(value,'server'),serialized=read(value,'_serialized');
        if(typeof user!=='string'||typeof server!=='string'||serialized!==undefined&&serialized!==user+'@'+server)throw new Error('WhatsApp 聊天标识结构尚未确认');
        id=user+'@'+server;
      }
      if(id.length>256||!/^[^@\u0000-\u0020\u007f]+@[^@\u0000-\u0020\u007f]+$/.test(id))throw new Error('WhatsApp 聊天标识无效');
      return id;
    };
    const text=value=>{if(value!==undefined&&value!==null&&(typeof value!=='string'||value.length>10000))throw new Error('WhatsApp 导出字段类型或长度无法确认');return value;};
    const models=value=>{const list=read(value,'_models');if(!Array.isArray(list))throw new Error('WhatsApp 当前已加载数据结构尚未确认');return list;};
    const loader=Object.getOwnPropertyDescriptor(window,'require')?.value||Object.getOwnPropertyDescriptor(window,'importFn')?.value;
    if(typeof loader!=='function')throw new Error('WhatsApp 聊天模块尚未就绪，请稍后重试');
    const collection=read(Reflect.apply(loader,window,['WAWebChatCollection']),'ChatCollection'),chats=models(collection);
    let contactFormatters;
    const formatted=(contact,key)=>{
      // Older WhatsApp exposed these formatted values as model properties.
      // The current website exports the same named, read-only formatting
      // capability separately. Keep legacy properties/fallbacks authoritative.
      if(descriptor(contact,key)||descriptor(contact,'__x_'+key))return read(contact,key);
      if(contactFormatters===undefined){try{contactFormatters=Reflect.apply(loader,window,['WAWebFrontendContactGetters']);}catch{contactFormatters=null;}}
      const name=key==='formattedName'?'getFormattedName':'getFormattedPhoneAndType',fn=contactFormatters&&Object.getOwnPropertyDescriptor(contactFormatters,name)?.value;
      if(typeof fn!=='function')return undefined;
      let value;try{value=Reflect.apply(fn,contactFormatters,[contact]);}catch{throw new Error('WhatsApp 当前联系人格式化接口读取失败，未生成文件');}
      if(key==='formattedName')return text(value);
      if(value===undefined||value===null)return value;
      if(typeof value!=='object'||Array.isArray(value))throw new Error('WhatsApp 当前号码格式化结构尚未确认');
      const display=Object.getOwnPropertyDescriptor(value,'displayName');
      if(!display||!Object.hasOwn(display,'value'))throw new Error('WhatsApp 当前号码格式化字段尚未确认');
      return text(display.value);
    };
    let chatGetters;
    const chatIsGroup=chat=>{
      if(descriptor(chat,'isGroup')||descriptor(chat,'__x_isGroup'))return read(chat,'isGroup');
      if(chatGetters===undefined){try{chatGetters=Reflect.apply(loader,window,['WAWebChatGetters']);}catch{chatGetters=null;}}
      const fn=chatGetters&&Object.getOwnPropertyDescriptor(chatGetters,'getIsGroup')?.value;
      if(typeof fn!=='function'){
        if(read(chat,'groupMetadata'))throw new Error('WhatsApp 当前群类型接口尚未就绪，未生成文件');
        return undefined;
      }
      let value;try{value=Reflect.apply(fn,chatGetters,[chat]);}catch{throw new Error('WhatsApp 当前群类型读取失败，未生成文件');}
      if(typeof value!=='boolean')throw new Error('WhatsApp 当前群类型结构尚未确认');
      return value;
    };
    if(chats.length>10000)throw new Error('当前已加载聊天超过10000项，无法一次导出');
    const candidates=[],byId=new Map();
    for(const chat of chats) {
      const metadata=read(chat,'groupMetadata');let kind;
      if(!metadata)kind='contact';
      else if(read(chat,'canSend')&&models(read(metadata,'participants')).length)kind='group';
      if(!kind)continue;
      // Original template interpolation displays undefined/null for an absent
      // title. Do not block unrelated choices or invoke an object's toString.
      const id=sourceId(read(chat,'id')),title=String(text(read(chat,'formattedTitle'))||text(read(chat,'name')));
      if(byId.has(id))throw new Error('WhatsApp 聊天标识重复，未生成导出列表');
      candidates.push({id,kind,title});byId.set(id,{chat,kind});
    }
    const orderedCandidates=[...candidates.filter(item=>item.kind==='contact'),...candidates.filter(item=>item.kind==='group')];
    if(selectedIds===null)return{ok:true,candidates:orderedCandidates};
    if(!Array.isArray(selectedIds)||!selectedIds.length||selectedIds.length>10000||new Set(selectedIds).size!==selectedIds.length)throw new Error('导出选择无效');
    // Keep the selector's frozen DOM order. Native new-message sorting after
    // opening must not invalidate selected IDs that are still available.
    if(selectedIds.some(id=>!byId.has(id)))throw new Error('WhatsApp 联系人列表已变化，请重新打开导出');
    const rows=[];
    const rowOf=(item,id,cName)=>{
      const contact=read(item,'__x_contact')||read(item,'contact');
      if(!contact)throw new Error('WhatsApp 联系人资料尚未加载，未生成文件');
      const row={sourceId:id};
      for(const key of ['formattedName','pushname','formattedPhone']){const value=text(key==='pushname'?read(contact,key):formatted(contact,key));if(value!==undefined&&value!==null)row[key]=value;}
      if(!row.formattedPhone){const value=text(read(read(contact,'id'),'user'));if(value!==undefined&&value!==null)row.user=value;}
      const isGroup=read(item,'isGroup');if(isGroup!==undefined&&isGroup!==null){if(typeof isGroup!=='boolean')throw new Error('WhatsApp 群组标记类型尚未确认');row.isGroup=isGroup;}
      if(cName!==undefined&&cName!==null)row.cName=text(cName);
      const title=text(read(item,'formattedTitle'));if(title!==undefined&&title!==null)row.formattedTitle=title;
      if(typeof (row.formattedName||row.pushname)!=='string'||typeof (row.formattedPhone||row.user)!=='string')throw new Error('WhatsApp 联系人缺少原版导出所需昵称或号码，未生成文件');
      rows.push(row);if(rows.length>100000)throw new Error('所选导出内容超过100000行');
    };
    for(const id of selectedIds) {
      const {chat}=byId.get(id);
      if(chatIsGroup(chat)) {
        const metadata=read(chat,'groupMetadata'),participants=metadata&&read(metadata,'participants');
        if(!participants||!models(participants).length)throw new Error('所选群成员数据已变化，请重新打开导出');
        const cName=text(read(chat,'formattedTitle'))||text(read(chat,'name'));
        for(const participant of models(participants)) {
          // {...participant,cName} copies enumerable OWN properties only. A
          // prototype isGroup or __x_isGroup must not invent a group-name value.
          const copy=Object.create(null);
          for(const key of ['__x_contact','contact','isGroup','formattedTitle']){const item=Object.getOwnPropertyDescriptor(participant,key);if(item?.enumerable)Object.defineProperty(copy,key,{value:valueOf(participant,item),enumerable:true});}
          rowOf(copy,id,cName);
        }
      }else rowOf(chat,id);
    }
    return{ok:true,rows};
  }catch(error){return{ok:false,error:typeof error?.message==='string'?error.message:'WhatsApp 导出数据读取失败'};}
}

let active=false,allowed=false,closed=false,timer=null,ownerId='',revision=0,toolbar=null,menu=null,style=null,dialog=null,talk=null,toolBusy=false,opening=false,dragCleanup=null;
const pageToken=crypto.randomUUID(),namespace='data-free-contact-export';
function node(tag,className,text) {const element=document.createElement(tag);if(className)element.className=className;if(text!==undefined)element.textContent=text;element.setAttribute(namespace,'');return element;}
function isolate(element) {for(const type of ['mousedown','click','pointerdown','keydown','keyup','keypress'])element.addEventListener(type,event=>event.stopPropagation());return element;}
function errorMessage(error) {if(active)window.alert(error?.message||'联系人导出未完成');}
function call(action,payload={},scope={ownerId,revision}) {
  if(!active||!scope.ownerId||scope.ownerId!==ownerId||scope.revision!==revision)return Promise.reject(new Error('登录账号或网页已变化，导出已取消'));
  return ipcRenderer.invoke('free:contact-export:invoke',{pageToken,revision:scope.revision,ownerId:scope.ownerId,action,...payload});
}
function renewScope() {
  // A cancelled navigation can revoke the host registration while this document
  // survives. Only a new user action may renew it; never replay an old operation.
  const scope={ownerId,revision:++revision};
  ipcRenderer.send('free:contact-export:ready',{pageToken});
  ipcRenderer.send('free:contact-export:context',{pageToken,...scope});
  return scope;
}
function closeDialog(cancel=true,force=false) {
  if(!dialog||dialog.saving&&!force)return;
  const old=dialog;dialog=null;document.body.style.overflow=old.overflow;old.overlay.remove();old.node.remove();old.dragCleanup?.();
  if(cancel&&old.intentId)call('cancel',{intentId:old.intentId},old.scope).catch(()=>{});
}
function hideMenu() {if(menu)menu.style.display='none';}
function closeQuickChat(force=false) {if(!talk||talk.busy&&!force)return;talk.node.remove();talk=null;}
function normalizeQuickChat(value) {
  if(typeof value!=='string'||value.length>10000)throw new Error('联系人输入无效');
  const normalized=value.startsWith('@')?value.trim().replace(/\s/g,''):(value.match(/\d+/g)||[]).join('');
  if(!normalized)throw new Error('请填写联系人');
  return normalized;
}
function openQuickChat() {
  syncOwner();if(!active||!ownerId||talk||dialog||toolBusy||opening)return;
  const scope=renewScope(),overlay=isolate(node('div','talk-dialog')),form=node('form','talk-dialog-content'),close=node('span','talk-dialog-close','×'),label=node('label','','请填写联系人：'),input=node('input'),submit=node('button','',guestLabel('确定'));
  overlay.setAttribute('role','dialog');overlay.setAttribute('aria-label','快速对话');overlay.setAttribute('aria-modal','true');close.setAttribute('role','button');close.setAttribute('aria-label','关闭快速对话');close.tabIndex=0;
  input.placeholder='手机号（纯数字）';input.required=true;input.setAttribute('aria-label','手机号（纯数字）');submit.type='submit';label.append(input);form.append(close,label,submit);overlay.append(form);document.body.append(overlay);talk={node:overlay,form,input,submit,close,scope,busy:false};
  close.addEventListener('click',event=>{if(event.isTrusted)closeQuickChat();});close.addEventListener('keydown',event=>{if(event.isTrusted&&['Enter',' '].includes(event.key)){event.preventDefault();closeQuickChat();}});
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(!event.isTrusted||!talk||talk.busy||toolBusy)return;
    const current=talk;let phone;try{phone=normalizeQuickChat(input.value);}catch(error){errorMessage(error);return;}
    current.busy=true;toolBusy=true;input.disabled=submit.disabled=true;
    try{const result=await call('quick-chat',{phone},scope);if(talk!==current)return;if(result?.ok!==true||result.requested!==true)throw new Error('快速对话请求未确认完成，请先检查当前网页，不会自动重试');closeQuickChat(true);}
    catch(error){errorMessage(error);}finally{toolBusy=false;current.busy=false;input.disabled=submit.disabled=false;}
  });input.focus();
}
async function markAllRead() {
  syncOwner();if(!active||!ownerId||toolBusy||talk||dialog||opening)return;const scope=renewScope();toolBusy=true;
  try{const result=await call('mark-all-read',{},scope);if(result?.ok!==true)throw new Error('全部已读未完成（已提交处理 '+(Number.isSafeInteger(result?.processed)?result.processed:0)+' 项）'+(result?.uncertain?'，当前项状态未确认':'')+'，请检查网页后再决定是否操作；不会自动重试');}
  finally{toolBusy=false;}
}
async function openBroadcast() {
  syncOwner();if(!active||!ownerId||toolBusy||talk||dialog||opening)return;const scope=renewScope();toolBusy=true;
  try{const result=await call('open-broadcast',{},scope);if(result?.ok!==true||result.requested!==true)throw new Error('群发界面打开请求未确认，请重试；尚未发送消息');}
  finally{toolBusy=false;}
}
function positionMenu() {
  if(!menu||!toolbar)return;const button=toolbar.getBoundingClientRect(),bounds=menu.getBoundingClientRect();let left=button.left+button.width,top=button.top;
  if(left+bounds.width>window.innerWidth)left=button.left-bounds.width;if(top+button.height+bounds.height>window.innerHeight)top=window.innerHeight-bounds.height;
  menu.style.left=Math.max(0,left)+'px';menu.style.top=Math.max(0,top)+'px';
}
function makeDraggable(element,onEnd,onShort,target=element) {
  let cleanup=null;
  const down=event=>{
    if(!event.isTrusted||event.button!==0)return;event.preventDefault();cleanup?.();
    const began=Date.now(),rect=target.getBoundingClientRect();let x=event.clientX,y=event.clientY,left=rect.left,top=rect.top,moved=false;
    const move=next=>{if(!next.isTrusted)return;next.preventDefault();moved=true;left+=next.clientX-x;top+=next.clientY-y;x=next.clientX;y=next.clientY;target.style.transform='translate(0, 0)';target.style.left=left+'px';target.style.top=top+'px';positionMenu();};
    const up=next=>{if(!next.isTrusted)return;next.preventDefault();cleanup?.();const bounds=target.getBoundingClientRect();target.style.left=Math.max(0,Math.min(window.innerWidth-bounds.width,bounds.left))+'px';target.style.top=Math.max(0,Math.min(window.innerHeight-bounds.height,bounds.top))+'px';if(Date.now()-began<200)onShort?.();if(moved)onEnd?.();};
    cleanup=()=>{document.removeEventListener('mousemove',move,true);document.removeEventListener('mouseup',up,true);cleanup=null;};document.addEventListener('mousemove',move,true);document.addEventListener('mouseup',up,true);
  };
  element.addEventListener('mousedown',down);return()=>{cleanup?.();element.removeEventListener('mousedown',down);};
}
function showToolbar() {
  if(toolbar?.isConnected)return;
  style=node('style');style.textContent=CSS;document.head.append(style);
  toolbar=isolate(node('div','fn-draggable-button'));toolbar.id='_fixed-my-tools';toolbar.tabIndex=0;toolbar.setAttribute('role','button');toolbar.setAttribute('aria-label','聊天工具');toolbar.style.position='fixed';
  let position;try{position=localStorage.getItem('hg-btn-tools')?.split(',').map(Number);}catch{}
  toolbar.style.left=(position?.length===2&&position.every(Number.isFinite)?position[0]:15)+'px';toolbar.style.top=(position?.length===2&&position.every(Number.isFinite)?position[1]:218)+'px';
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');svg.setAttribute('viewBox','0 0 1024 1024');svg.setAttribute('class','icon');path.setAttribute('fill','#fff');path.setAttribute('d',WRENCH);svg.append(path);toolbar.append(svg);
  menu=isolate(node('div','fn-floating-menu'));menu.style.display='none';menu.style.position='fixed';
  for(const [label,operation]of [['群发工具',openBroadcast],['导出联系人',openExport],['快速对话',openQuickChat],['全部已读',markAllRead]]){
    const item=node('div','fn-floating-menu-item',guestLabel(label));item.tabIndex=0;item.setAttribute('role','menuitem');
    const invoke=event=>{if(!event.isTrusted)return;hideMenu();try{Promise.resolve(operation()).catch(errorMessage);}catch(error){errorMessage(error);}};
    item.addEventListener('click',invoke);item.addEventListener('keydown',event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();invoke(event);}});menu.append(item);
  }document.body.append(toolbar,menu);
  const toggle=()=>{menu.style.display=menu.style.display==='none'?'block':'none';positionMenu();};
  dragCleanup=makeDraggable(toolbar,()=>{try{localStorage.setItem('hg-btn-tools',parseFloat(toolbar.style.left)+','+parseFloat(toolbar.style.top));}catch{}},toggle);
  toolbar.addEventListener('keydown',event=>{if(event.isTrusted&&['Enter',' '].includes(event.key)){event.preventDefault();toggle();}});
}
function removeToolbar() {dragCleanup?.();dragCleanup=null;toolbar?.remove();menu?.remove();style?.remove();toolbar=menu=style=null;}
function syncOwner() {
  if(!active||closed||!document.body)return;
  let next='';try{if(document.querySelector('#pane-side')||document.querySelector('#side'))next=contextBridge.executeInMainWorld({func:readExportOwner});}catch{}
  if(typeof next!=='string')next='';
  if(next!==ownerId){closeDialog(true,true);closeQuickChat(true);ownerId=next;revision++;ipcRenderer.send('free:contact-export:context',{pageToken,revision,ownerId});hideMenu();}
  if(ownerId)showToolbar();else{closeDialog(true,true);closeQuickChat(true);removeToolbar();}
}
function snapshot(ids=null) {const result=contextBridge.executeInMainWorld({func:readWhatsAppExportData,args:[ids]});if(!result?.ok)throw new Error(result?.error||'WhatsApp 导出模型尚未就绪');return result;}
async function openExport() {
  if(opening||dialog||talk||toolBusy)return;syncOwner();if(!active||!ownerId)throw new Error('尚未识别当前登录账号');opening=true;
  const scope=renewScope();
  try {
    const data=snapshot(),candidates=data.candidates;if(!Array.isArray(candidates))throw new Error('WhatsApp 导出候选格式无效');
    const intent=await call('begin',{candidates:candidates.map(({id,kind})=>({id,kind}))},scope);syncOwner();
    if(!active||ownerId!==scope.ownerId||revision!==scope.revision)return;
    renderDialog(candidates,intent.intentId,scope);
  }finally{opening=false;}
}
function renderDialog(candidates,intentId,scope) {
  if(typeof intentId!=='string'||!intentId)throw new Error('导出授权未建立，请重新打开');
  const overlay=node('div','app-custom-modal-overlay'),modal=isolate(node('div','app-custom-modal')),header=node('div','app-custom-modal-header'),title=node('h2','app-custom-modal-title draggable',guestLabel('导出')),close=node('button','app-custom-modal-close-btn','×'),content=node('div','app-custom-modal-content'),columns=node('div','download form-group'),footer=node('div','app-custom-modal-footer'),cancel=node('button','app-custom-modal-cancel-btn',guestLabel('取消')),confirm=node('button','app-custom-modal-confirm-btn',guestLabel('确定')),checks=[];
  modal.style.width='600px';modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-label',guestLabel('导出'));close.setAttribute('aria-label','关闭导出');header.append(title,close);
  for(const [kind,label,allClass]of [['contact','联系人列表','alluser'],['group','群组列表','all']]) {
    const column=node('div','form-item-row'+(kind==='contact'?' line':'')),heading=node('div','label',guestLabel(label)+'：'),allLabel=node('label'),all=node('input',allClass),list=node('div','content');all.type='checkbox';allLabel.append(all,node('span','',guestLabel('全选')));heading.append(allLabel);
    const inputs=[];for(const candidate of candidates.filter(item=>item.kind===kind)){const item=node('label','label-item'),input=node('input');input.type='checkbox';input.dataset.value=candidate.id;item.append(input,node('span','',candidate.title));list.append(item);inputs.push(input);checks.push(input);}
    all.addEventListener('change',event=>{if(event.isTrusted)for(const input of inputs)input.checked=all.checked;});column.append(heading,list);columns.append(column);
  }
  content.append(columns);footer.append(cancel,confirm);modal.append(header,content,footer);document.body.append(overlay,modal);
  dialog={node:modal,overlay,scope,intentId,checks,confirm,cancel,close,saving:false,overflow:document.body.style.overflow,dragCleanup:makeDraggable(title,undefined,undefined,modal)};document.body.style.overflow='hidden';
  for(const target of [overlay,close,cancel])target.addEventListener('click',event=>{if(event.isTrusted)closeDialog();});confirm.addEventListener('click',event=>{if(event.isTrusted)saveExport().catch(errorMessage);});confirm.focus();
}
async function saveExport() {
  const current=dialog;if(!current||current.saving)return;syncOwner();if(dialog!==current)return;
  const selectedIds=current.checks.filter(input=>input.checked).map(input=>input.dataset.value);if(!selectedIds.length){window.alert(guestLabel('请选择导出内容！'));return;}
  current.saving=true;current.confirm.disabled=true;current.cancel.disabled=true;current.close.disabled=true;
  try {
    const {rows}=snapshot(selectedIds);syncOwner();if(dialog!==current)return;
    const result=await call('save',{intentId:current.intentId,selectedIds,rows},current.scope);syncOwner();if(dialog!==current)return;
    if(result?.saved===true)closeDialog(false,true);else if(result?.cancelled!==true)throw new Error('未收到文件保存结果，请检查后重试');
  }finally {current.saving=false;current.confirm.disabled=false;current.cancel.disabled=false;current.close.disabled=false;}
}
function stop() {active=false;clearInterval(timer);timer=null;closeDialog(true,true);closeQuickChat(true);removeToolbar();ownerId='';opening=false;}
function start() {
  if(active||!allowed||closed||process.isMainFrame===false||window.top!==window||location.origin!=='https://web.whatsapp.com')return;
  active=true;ipcRenderer.send('free:contact-export:ready',{pageToken});timer=setInterval(syncOwner,1000);syncOwner();
}
ipcRenderer.on('free:chat:config',(_event,payload)=>{allowed=payload?.platform==='whatsapp'&&payload.settings?.readOnlyInspection===false&&['zh-CN','en-US','vi'].includes(payload.settings?.locale);if(allowed){if(guestLabelLocale===null)guestLabelLocale=payload.settings.locale;if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();}else stop();});
document.addEventListener('keydown',event=>{if(active&&event.isTrusted&&event.key==='Escape'){if(dialog){event.stopPropagation();closeDialog();}hideMenu();}},true);
document.addEventListener('click',event=>{if(toolbar&&!toolbar.contains(event.target)&&!menu?.contains(event.target))hideMenu();});
window.addEventListener('resize',()=>{if(toolbar){const bounds=toolbar.getBoundingClientRect();toolbar.style.left=Math.max(0,Math.min(window.innerWidth-bounds.width,bounds.left))+'px';toolbar.style.top=Math.max(0,Math.min(window.innerHeight-bounds.height,bounds.top))+'px';positionMenu();}});
window.addEventListener('pagehide',()=>{closed=true;stop();},{once:true});

// core.bin C96100+ tool styles/SVG; C112300+ dialog; C123121+ selector.
const WRENCH='M984.185991 114.974932L793.793186 305.368737l-77.62192-77.621921L906.076071 37.841011a250.439743 250.439743 0 0 0-374.439616 276.802716L315.369677 531.400505A250.439743 250.439743 0 0 0 38.078961 905.350122l189.904805-189.416806 77.621921 77.62192-190.393805 190.392805a250.439743 250.439743 0 0 0 377.857612-274.849718L709.336273 493.320544a250.439743 250.439743 0 0 0 275.337717-377.369613z';
const CSS=`
[data-free-contact-export].fn-draggable-button{z-index:999;box-shadow:2px 2px 7px 0 rgba(0,0,0,.2);width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;background-color:#0075ff;cursor:pointer}
[data-free-contact-export].fn-draggable-button .icon{width:20px;height:20px}
[data-free-contact-export].fn-floating-menu{z-index:999;box-shadow:2px 2px 5px 1px rgba(0,0,0,.2);line-height:32px;background-color:#fff;border-radius:4px;min-width:100px;color:#333}
[data-free-contact-export].fn-floating-menu *{color:#333}.fn-floating-menu-item[data-free-contact-export]{white-space:nowrap;cursor:pointer;padding:0 8px;font-size:15px}.fn-floating-menu-item[data-free-contact-export]:hover{background-color:#f2f2f2}.fn-floating-menu-item[data-free-contact-export]:active{background-color:#e6e6e6}
.app-custom-modal-overlay[data-free-contact-export]{position:fixed;top:0;left:0;width:100vw;height:100vh;background-color:rgba(0,0,0,.5);z-index:2000}
.app-custom-modal[data-free-contact-export]{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background-color:#fff;border-radius:4px;box-shadow:0 2px 8px rgba(0,0,0,.15);padding:16px;z-index:2001;color:#333;box-sizing:content-box}
.app-custom-modal[data-free-contact-export] *{color:#333;box-sizing:content-box}.app-custom-modal-header[data-free-contact-export]{display:flex;justify-content:space-between;align-items:center;height:24px;margin-bottom:16px}.app-custom-modal-title[data-free-contact-export]{margin:0;flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:18px;user-select:none}.app-custom-modal-title.draggable[data-free-contact-export]{cursor:move}
.app-custom-modal-close-btn[data-free-contact-export]{cursor:pointer;width:24px;height:24px;display:flex;padding:0;justify-content:center;align-items:center;font-size:24px;border-radius:2px;user-select:none;color:#999;background:transparent;border:0}.app-custom-modal-close-btn[data-free-contact-export]:hover{background-color:#f2f2f2;border:1px solid #f2f2f2}
.app-custom-modal-content[data-free-contact-export]{overflow:auto;height:calc(70vh - 120px);margin:0 0 16px}.app-custom-modal-content[data-free-contact-export]::-webkit-scrollbar{width:6px;height:6px}.app-custom-modal-content[data-free-contact-export]::-webkit-scrollbar-thumb{background-color:#e6e6e6;border-radius:6px}.app-custom-modal-content[data-free-contact-export]::-webkit-scrollbar-track{background-color:#f2f2f2;border-radius:6px}
.app-custom-modal-footer[data-free-contact-export]{display:flex;justify-content:center;align-items:center;height:32px}.app-custom-modal-cancel-btn[data-free-contact-export],.app-custom-modal-confirm-btn[data-free-contact-export]{display:flex;justify-content:center;align-items:center;box-sizing:border-box;width:80px;height:32px;border-radius:4px;background-color:#f2f2f2;font-size:14px;color:#666;user-select:none;border:0;cursor:pointer}.app-custom-modal-cancel-btn[data-free-contact-export]:hover{background-color:#e3e3e3}.app-custom-modal-confirm-btn[data-free-contact-export]{margin-left:32px;background-color:#0075ff;border:0;color:#fff}.app-custom-modal-confirm-btn[data-free-contact-export]:disabled{cursor:progress;opacity:.95}
.download[data-free-contact-export]{display:flex;height:100%}.download[data-free-contact-export] .content{padding:5px 0;overflow:auto}.download[data-free-contact-export] .label-item{cursor:pointer;display:flex;align-items:center;padding:5px 0}.download[data-free-contact-export] .label-item span{font-size:14px}.download[data-free-contact-export] input{margin-right:10px;margin:3px 3px 3px 4px;appearance:auto;width:auto;height:auto;position:static}.download[data-free-contact-export] .label{padding:5px 0}.download[data-free-contact-export] .form-item-row{display:flex;height:100%;flex-direction:column;flex:1;width:50%}.download[data-free-contact-export] .line{border-right:1px solid #ccc;margin-right:10px}.download[data-free-contact-export] .line .content{padding-right:5px}
.talk-dialog[data-free-contact-export]{position:fixed;z-index:99999;left:0;top:0;right:0;bottom:0;background-color:rgba(0,0,0,.3)}.talk-dialog[data-free-contact-export] *{font-size:16px;line-height:1;box-sizing:border-box}.talk-dialog-content[data-free-contact-export]{position:absolute;left:50%;top:40%;width:680px;height:168px;display:flex;align-items:center;justify-content:center;background:#fff;transform:translate(-50%,-50%);color:#000}.talk-dialog-content[data-free-contact-export] label{color:#000}.talk-dialog-content[data-free-contact-export] input{border:1px solid rgba(118,118,118,.3);outline:none;padding:4px 10px;width:310px;height:34px;line-height:34px;font-size:14px;background:#fff;color:#000}.talk-dialog-close[data-free-contact-export]{position:absolute;right:15px;top:5px;font-size:26px;font-weight:700;cursor:pointer}.talk-dialog-content[data-free-contact-export] button{margin-left:20px;width:100px;height:34px;line-height:34px;background-color:rgb(0,117,255);color:#fff;outline:none;border:none;cursor:pointer}
`;
