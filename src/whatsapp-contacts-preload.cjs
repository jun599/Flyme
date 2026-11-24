'use strict';
const {ipcRenderer,contextBridge}=require('electron');

// Fixed existing controls only; Free literal duplicates use the last property.
const GUEST_LABELS = {
  "取消": {
    "en-US": "Cancel",
    "vi": "Hủy"
  },
  "确定": {
    "en-US": "Confirm",
    "vi": "Xác nhận"
  },
  "添加备注": {
    "en-US": "Add a note",
    "vi": "Thêm ghi chú"
  },
  "查看联系人跟进记录": {
    "en-US": "View contact follow-up records",
    "vi": "Xem lịch sử theo dõi liên hệ"
  },
  "联系人基本信息": {
    "en-US": "Contact information",
    "vi": "Thông tin liên hệ"
  },
  "备注": {
    "en-US": "Remark",
    "vi": "Ghi chú"
  },
  "复制": {
    "en-US": "Copy",
    "vi": "Sao chép"
  },
  "复制联系人完整信息": {
    "en-US": "Copy information",
    "vi": "Sao chép thông tin liên hệ"
  },
  "点击复制": {
    "en-US": "Click Copy",
    "vi": "Nhấn để sao chép"
  },
  "跟进记录": {
    "en-US": "Follow-up records",
    "vi": "Lịch sử theo dõi"
  },
  "编辑": {
    "en-US": "Edit",
    "vi": "Sửa"
  },
  "跟进信息，最多200字符": {
    "en-US": "Follow-up information, up to 200 characters",
    "vi": "Thông tin theo dõi, tối đa 200 ký tự"
  },
  "账号": {
    "en-US": "Account",
    "vi": "Tài khoản"
  },
  "号码": {
    "en-US": "Number",
    "vi": "Số điện thoại"
  },
  "昵称": {
    "en-US": "Nickname",
    "vi": "Biệt danh"
  },
  "性别": {
    "en-US": "Gender",
    "vi": "Giới tính"
  },
  "国家": {
    "en-US": "Country",
    "vi": "Quốc gia"
  },
  "邮箱": {
    "en-US": "Mail",
    "vi": "Hộp thư"
  },
  "标签": {
    "en-US": "Tag",
    "vi": "Thẻ"
  },
  "男": {
    "en-US": "Male",
    "vi": "Nam"
  },
  "女": {
    "en-US": "Female",
    "vi": "Nữ"
  },
  "未知": {
    "en-US": "Unknown",
    "vi": "Không xác định"
  },
  "收起": {
    "en-US": "Collapse",
    "vi": "Thu gọn"
  },
  "展开": {
    "en-US": "Expand",
    "vi": "Mở"
  },
  "联系人昵称，最多100字符": {
    "en-US": "nickname, most 100 length",
    "vi": "Biệt danh, tối đa 100 ký tự"
  },
  "备注，最多200字符": {
    "en-US": "Remark, most 200 length",
    "vi": "Ghi chú, tối đa 200 ký tự"
  },
  "联系人国家，最多20字符": {
    "en-US": "Country, most 20 length",
    "vi": "Quốc gia, tối đa 20 ký tự"
  },
  "联系人邮箱，最多100字符": {
    "en-US": "Mail, most 100 length",
    "vi": "Email người liên hệ, tối đa 100 ký tự"
  },
  "支持搜索和新增，最多100字符": {
    "en-US": "Search or add, most 100 length",
    "vi": "Tìm kiếm hoặc thêm, tối đa 100 ký tự"
  },
  "新增": {
    "en-US": "Add",
    "vi": "Thêm"
  },
  "添加跟进记录": {
    "en-US": "Add follow-up record",
    "vi": "Thêm lịch sử theo dõi"
  },
  "移除": {
    "en-US": "Remove",
    "vi": "Xóa"
  },
  "编辑跟进记录:": {
    "en-US": "Edit Follow-up Record:",
    "vi": "Sửa lịch sử theo dõi:"
  },
  "添加跟进信息：": {
    "en-US": "Add follow-up information:",
    "vi": "Thêm thông tin theo dõi:"
  },
  "确定移除该条记录？": {
    "en-US": "Are you sure you want to remove this record?",
    "vi": "Bạn có chắc chắn muốn xóa bản ghi này không?"
  },
  "展开/收起更多表单项": {
    "en-US": "Expand/collapse",
    "vi": "Mở/thu gọn"
  },
  "保存成功": {
    "en-US": "Save successfully",
    "vi": "Lưu thành công"
  },
  "复制成功": {
    "en-US": "Copy Success",
    "vi": "Sao chép thành công"
  }
};
let guestLabelLocale = null;
const guestLabel = key => Object.hasOwn(GUEST_LABELS,key) ? GUEST_LABELS[key][guestLabelLocale] || key : key;



// Reimplementation from core.bin C162218–178000, iTrema ordinary-WA Name
// handlers, and common.css. The original scripts are never loaded/executed.
// The fixed page-world reader returns identity/profile metadata only. It calls
// no website model methods/getters and exposes no Node or IPC capability.
function readContactMetadata() {
  const own=(value,key)=>value&&(typeof value==='object'||typeof value==='function')?Object.getOwnPropertyDescriptor(value,key)?.value:undefined;
  const visible=element=>!!element?.isConnected&&!element.closest('[hidden],[aria-hidden="true"]')&&element.getClientRects().length>0;
  const normalize=value=>typeof value==='string'&&/^\d{1,64}(?:-\d{1,64})?@(?:c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/.test(value)?value.replace(/@s\.whatsapp\.net$/,'@c.us'):'';
  const wid=value=>{const user=own(value,'user'),server=own(value,'server');return own(value,'_serialized')===`${user}@${server}`?normalize(`${user}@${server}`):'';};
  const from=(element,allowContact=false,boundary=null)=>{
    const keys=Object.getOwnPropertyNames(element),read=props=>{
      const values=(allowContact?['chat','contact']:['chat']).map(key=>{const model=own(props,key),id=wid(own(model,'__x_id'));return id?{id,model,contactModel:key==='contact'}:null;}).filter(Boolean);
      // Current GroupName receives a native chatId; ContactName receives contact.
      // Accept chatId only while reading the name component inside its own row.
      const nameId=boundary&&wid(own(props,'chatId'));if(nameId)values.push({id:nameId,model:null});
      if(!values.length)return null;
      const ids=new Set(values.map(value=>value.id));
      if(ids.size===1)return values[0];
      if(ids.size!==2)return{ambiguous:true};
      const lid=values.find(value=>value.id.endsWith('@lid')),phone=values.find(value=>value.id.endsWith('@c.us'));
      const contact=lid&&(own(lid.model,'__x_contact')||own(lid.model,'contact')||lid.model);
      const linkedPhone=wid(own(contact,'__x_phoneNumber'))||wid(own(contact,'phoneNumber'));
      return lid&&phone&&linkedPhone===phone.id?{...values[0],linkedAliases:[lid.id,phone.id]}:{ambiguous:true};
    };
    const checked=result=>result.ambiguous&&!boundary?null:result;
    let result=read(own(element,keys.find(key=>key.startsWith('__reactProps$'))));if(result)return checked(result);
    let fiber=own(element,keys.find(key=>key.startsWith('__reactFiber$')));
    for(let i=0;fiber&&i<12;i++,fiber=own(fiber,'return')){
      const host=own(fiber,'stateNode');
      // Name components sit below several host nodes. Stay inside their row;
      // never borrow another recipient or the surrounding dialog's current chat.
      if(boundary){if(host?.nodeType===1&&!boundary.contains(host))break;}
      else if(allowContact&&host&&host!==element)break;
      result=read(own(fiber,'memoizedProps'));if(result)return checked(result);
      if(boundary&&host===boundary)break;
    }return null;
  };
  const describe=value=>{
    const contact=own(value.model,'__x_contact')||own(value.model,'contact')||(value.contactModel?value.model:null);
    const phone=wid(own(contact,'__x_phoneNumber'))||wid(own(contact,'phoneNumber'));
    const aliases=value.linkedAliases||(value.id.endsWith('@lid')&&phone.endsWith('@c.us')?[value.id,phone]:[value.id]);
    const name=own(contact,'__x_name')||own(contact,'__x_pushname')||own(contact,'__x_shortName');
    return{peerId:value.id,aliases,profile:{phone:'+'+(phone.endsWith('@c.us')?phone:value.id).split('@')[0],nickName:typeof name==='string'?name.slice(0,100):''}};
  };
  try {
    let raw=Storage.prototype.getItem.call(localStorage,'last-wid-md');try{raw=JSON.parse(raw);}catch{}
    const owner=typeof raw==='string'?raw.match(/^(\d{1,64})(?::\d{1,6})?@(c\.us|s\.whatsapp\.net|lid)$/):null;
    const ownerId=owner?normalize(owner[1]+'@'+owner[2]):'';
    const rows=[...document.querySelectorAll('#pane-side [aria-selected]')],items=[];
    for(let index=0;index<rows.length&&items.length<300;index++)if(visible(rows[index])){const value=from(rows[index]);if(value)items.push({index,...describe(value)});}
    // A forwarding picker is a separate native list. Its entries have their
    // own checked model identities; the selected chat/header is not its target.
    const forwardSelector='[role="dialog"] [role="listitem"], [role="dialog"] [role="row"]';
    const forwardRows=[...document.querySelectorAll(forwardSelector)].filter(row=>!row.parentElement?.closest(forwardSelector)),forwardItems=[];
    for(let index=0;index<forwardRows.length&&forwardItems.length<300;index++)if(visible(forwardRows[index])){
      const row=forwardRows[index],name=row.querySelector('[data-testid="cell-frame-title"] span[title], [data-testid="conversation-info-header-chat-title"], span[dir="auto"][title]');
      const value=(name&&from(name,true,row))||from(row,true);
      if(value&&!value.ambiguous){const {peerId,aliases}=describe(value);forwardItems.push({surface:'forward',index,peerId,aliases});}
    }
    // The active picker must not lose its recipients to a full background list.
    if(items.length+forwardItems.length>300)items.length=300-forwardItems.length;
    items.push(...forwardItems);
    const headers=[...document.querySelectorAll('#main > header')].filter(visible),selected=rows.filter(row=>visible(row)&&row.getAttribute('aria-selected')==='true');
    const header=headers.length===1?from(headers[0]):null,active=selected.length===1?from(selected[0]):null;
    const current=header&&active&&header.id===active.id?describe(header):null;
    return{ownerId,current,items};
  }catch{return{ownerId:'',current:null,items:[]};}
}

let active=false,allowed=false,observer=null,timer=null,scanTimer=null,style=null,button=null,panel=null,modal=null,popup=null,tagMenu=null,toast=null;
let presentationActive=true,refreshVisible=false;
let snapshot=null,revision=0,signature='',currentData=null,closed=false,loading=0;
let pageToken=crypto.randomUUID(),resumePageToken='',resumeChallenge='';
const cache=new Map(),bindings=new Map();
const labels={followedMember:'账号',phone:'号码',nickName:'昵称',remarks:'备注',sex:'性别',national:'国家',mail:'邮箱',label:'标签'};
const originalNameSelector='[data-testid="cell-frame-title"] span[title], [data-testid="conversation-info-header-chat-title"], span[dir="auto"][title]';
const namespace='data-free-contacts';
const noteResizeObserver=new ResizeObserver(entries=>{if(!presentationActive)return;for(const {target}of entries){const binding=bindings.get(target);if(binding)layoutBinding(binding);}});
function element(tag,className,text) {const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;}
function owned(node) {node.setAttribute(namespace,'');return node;}
function isolate(node,keyboard=true) {
  for(const type of [...(keyboard?['keydown','keyup','keypress']:[]),'pointerdown','mousedown','click','contextmenu'])node.addEventListener(type,event=>event.stopPropagation());
  return node;
}
function contextKey(value=snapshot) {return value?value.ownerId+'\n'+(value.current?.peerId||''):'';}
function showMessage(message,error=false) {
  toast?.remove();toast=owned(element('div','lw-contact-info-field-copy-success-tip',message));toast.style.display='block';if(error)toast.style.backgroundColor='#d03050';document.body.append(toast);const node=toast;setTimeout(()=>{node.remove();if(toast===node)toast=null;},2500);
}
function invoke(action,payload={},expected=contextKey()) {
  scan();if(!active||!snapshot?.ownerId||contextKey()!==expected) return Promise.reject(new Error('联系人或登录账号已变化，操作已取消'));
  const atRevision=revision,atToken=pageToken,ownerId=snapshot.ownerId,peerId=snapshot.current?.peerId||'';
  return ipcRenderer.invoke('free:contacts:invoke',{pageToken,revision:atRevision,ownerId,peerId,action,...payload}).then(value=>{if(!active||pageToken!==atToken||contextKey()!==expected)throw new Error('联系人或登录账号已变化，界面结果已失效');return value;});
}
function reportError(error) {if(active)showMessage(error?.message||'本地联系人操作未完成',true);}
function receive(value,key=contextKey()) {
  if(key!==contextKey())return;
  currentData=value;cache.set(snapshot.current.peerId,{nickName:value.info.nickName,remarks:value.info.remarks});
  for(const alias of snapshot.current.aliases)cache.set(alias,{nickName:value.info.nickName,remarks:value.info.remarks});
  syncInline();if(panel)fillPanel();
}
function save(field,value,expected=contextKey()) {
  return invoke('save-field',{field,value},expected).then(result=>{receive(result,expected);showMessage(guestLabel('保存成功'));return result;});
}
function resetBindings() {for(const binding of bindings.values())removeBinding(binding);bindings.clear();}
function assertBinding(container,binding) {
  const refreshed=scan(true),{native,anchor,wrapper}=binding;
  if(!refreshed||snapshot?.ownerId!==binding.ownerId||bindings.get(container)!==binding||!container.isConnected||!wrapper.isConnected||wrapper.parentElement!==container||native.parentElement!==anchor||container.querySelector(originalNameSelector)!==native||!container.contains(wrapper))throw new Error('联系人备注行或登录账号已变化，旧编辑已失效，请重新编辑');
}
function restoreInlineStyle(node,name,previous,expected) {
  if(node.style.getPropertyValue(name)!==expected||node.style.getPropertyPriority(name))return;
  if(previous[0])node.style.setProperty(name,...previous);else node.style.removeProperty(name);
}
function removeBinding(binding) {
  const {wrapper,native,anchor}=binding;
  noteResizeObserver.unobserve(binding.container);
  if(binding.masked)restoreInlineStyle(native,'visibility',binding.visibility,'hidden');
  if(binding.padded)restoreInlineStyle(anchor,'padding-bottom',binding.padding,binding.appliedPadding);
  for(const item of binding.layoutStyles)restoreInlineStyle(item.node,item.name,item.previous,item.applied);
  wrapper.remove();
}
function setLayoutStyle(binding,node,name,value) {
  let item=binding.layoutStyles.find(item=>item.node===node&&item.name===name);
  if(item&&(node.style.getPropertyValue(name)!==item.applied||node.style.getPropertyPriority(name)))return;
  if(!item){item={node,name,previous:[node.style.getPropertyValue(name),node.style.getPropertyPriority(name)]};binding.layoutStyles.push(item);}
  if(item.applied!==value)node.style.setProperty(name,value);
  item.applied=value;
}
function layoutBinding(binding) {
  if(!presentationActive)return;
  const {container,wrapper,native,anchor,input,replacement,header}=binding;
  const bounds=native.getBoundingClientRect(),area=container.getBoundingClientRect(),anchorBounds=anchor.getBoundingClientRect(),containerStyle=getComputedStyle(container),nativeStyle=getComputedStyle(native),anchorStyle=getComputedStyle(anchor);
  const noteOffset=Math.max(bounds.bottom,anchorBounds.top+(parseFloat(anchorStyle.paddingTop)||0)+(parseFloat(anchorStyle.lineHeight)||native.offsetHeight))-bounds.top;
  let right=area.right-(parseFloat(containerStyle.paddingRight)||0)-(container.clientLeft||0);
  if(header){
    let column=native;while(column.parentElement&&column.parentElement!==container)column=column.parentElement;
    for(const sibling of container.children){
      if(sibling===column||sibling===wrapper)continue;
      const box=sibling.getBoundingClientRect();
      if(box.width&&box.left>bounds.left)right=Math.min(right,box.left);
    }
  }
  const width=Math.max(0,right-bounds.left)+'px',resized=wrapper.style.width!==width;
  wrapper.style.left=(bounds.left-area.left-(container.clientLeft||0))+'px';wrapper.style.top=(bounds.top-area.top-(container.clientTop||0))+'px';
  wrapper.style.width=width;wrapper.style.font=nativeStyle.font;
  replacement.style.width=Math.max(0,Math.min(right,anchorBounds.right)-bounds.left)+'px';input.style.top=noteOffset+'px';
  if(header&&(resized||binding.measuredValue!==input.value)){
    input.style.height='0px';binding.noteHeight=Math.max(14,input.scrollHeight);input.style.height=binding.noteHeight+'px';binding.measuredValue=input.value;
  }
  const noteHeight=header?binding.noteHeight:14;
  wrapper.style.height=(noteOffset+noteHeight)+'px';
  if(!binding.padded||anchor.style.getPropertyValue('padding-bottom')===binding.appliedPadding&&!anchor.style.getPropertyPriority('padding-bottom')){
    binding.appliedPadding=(binding.basePadding+noteHeight)+'px';anchor.style.setProperty('padding-bottom',binding.appliedPadding);binding.padded=true;
  }
  if(header)setLayoutStyle(binding,container,'min-height',(binding.headerHeight+Math.max(0,noteHeight-14))+'px');
}
function syncInline() {
  if(!presentationActive)return;
  for(const binding of bindings.values()) {
    const value=cache.get(binding.peerId)||{nickName:'',remarks:''};
    if(document.activeElement!==binding.input&&binding.input.value!==value.remarks)binding.input.value=value.remarks;
    if(binding.input.title!==value.remarks)binding.input.title=value.remarks;
    if(binding.replacement.textContent!==value.nickName)binding.replacement.textContent=value.nickName;
    if(binding.replacement.title!==value.nickName)binding.replacement.title=value.nickName;
    binding.replacement.hidden=!value.nickName;
    if(value.nickName&&!binding.masked){binding.native.style.setProperty('visibility','hidden');binding.masked=true;}
    else if(!value.nickName&&binding.masked){restoreInlineStyle(binding.native,'visibility',binding.visibility,'hidden');binding.masked=false;}
    layoutBinding(binding);
  }
}
function bindName(container,peerId) {
  let binding=bindings.get(container);
  const native=container.querySelector(originalNameSelector);
  if(binding&&(!native||!binding.wrapper.isConnected||binding.peerId!==peerId||binding.native!==native||binding.anchor!==native.parentElement)){removeBinding(binding);bindings.delete(container);binding=null;}
  if(!native||native.closest('['+namespace+']'))return;
  if(binding)return;
  const anchor=native.parentElement;if(!anchor)return;
  const header=container===document.querySelector('#main > header');
  const wrapper=owned(element('span','lw-mark-wrap')),input=element(header?'textarea':'input','lw-mark-ipt'),replacement=element('span');
  if(header){input.rows=1;wrapper.classList.add('lw-mark-header');}else input.type='text';
  input.dataset.uid=peerId;input.maxLength=200;input.placeholder=guestLabel('添加备注');input.setAttribute('aria-label',guestLabel('添加备注'));isolate(input,false);
  wrapper.append(input,replacement);container.append(wrapper);
  // React keeps ownership of its native title: do not move it into our node or
  // modify hidden. It must remain replaceable by its original parent.
  binding={container,wrapper,native,anchor,input,replacement,header,noteHeight:14,headerHeight:container.getBoundingClientRect().height,layoutStyles:[],basePadding:parseFloat(getComputedStyle(anchor).paddingBottom)||0,peerId,ownerId:snapshot.ownerId,visibility:[native.style.getPropertyValue('visibility'),native.style.getPropertyPriority('visibility')],padding:[anchor.style.getPropertyValue('padding-bottom'),anchor.style.getPropertyPriority('padding-bottom')],masked:false,padded:false};bindings.set(container,binding);
  if(getComputedStyle(container).position==='static')setLayoutStyle(binding,container,'position','relative');
  if(header)setLayoutStyle(binding,container,'height','auto');
  if(presentationActive)noteResizeObserver.observe(container);
  input.addEventListener('input',event=>{
    if(!event.isTrusted)return;
    try{assertBinding(container,binding);}catch(error){reportError(error);return;}
    const value=input.value.trim(),old=cache.get(peerId)||{nickName:'',remarks:''};cache.set(peerId,{...old,remarks:value});
    for(const other of bindings.values())if(other.peerId===peerId&&other.input!==input){other.input.value=value;other.input.title=value;}
    input.title=value;
    for(const other of bindings.values())if(other.peerId===peerId)layoutBinding(other);
  });
  input.addEventListener('change',event=>{
    if(!event.isTrusted)return;
    const value=input.value.trim();
    try{assertBinding(container,binding);}catch(error){reportError(error);return;}
    const key=contextKey(),currentPeer=snapshot.current?.peerId;
    // List rows may edit their own notes. The separate context action below is
    // still bound to the host-approved visible row and actual owner.
    const request=peerId!==currentPeer?invoke('save-visible-remarks',{targetPeerId:peerId,value},key):invoke('save-field',{field:'remarks',value},key);
    request.then(result=>{
      assertBinding(container,binding);
      if(peerId===currentPeer)receive(result,key);else{cache.set(peerId,result);syncInline();}
      showMessage(guestLabel('保存成功'));
    }).catch(reportError);
  });
}
function refreshNames() {
  const forwardSelector='[role="dialog"] [role="listitem"], [role="dialog"] [role="row"]';
  const rows=[...document.querySelectorAll('#pane-side [aria-selected]')],forwardRows=[...document.querySelectorAll(forwardSelector)].filter(row=>!row.parentElement?.closest(forwardSelector)),wanted=new Map();
  for(const item of snapshot.items){const row=(item.surface==='forward'?forwardRows:rows)[item.index];if(row?.isConnected){wanted.set(row,item.peerId);bindName(row,item.peerId);}}
  const header=document.querySelector('#main > header');if(header&&snapshot.current){wanted.set(header,snapshot.current.peerId);bindName(header,snapshot.current.peerId);}
  for(const [container,binding]of bindings)if(!wanted.has(container)){removeBinding(binding);bindings.delete(container);}
  syncInline();
}
function closePanel() {panel?.remove();panel=null;closeModal();popup?.remove();popup=null;tagMenu?.remove();tagMenu=null;}
function copy(field,event) {if(event?.isTrusted)invoke('copy',{field}).then(()=>showMessage(guestLabel('复制成功'))).catch(reportError);}
function renderPanel() {
  if(!snapshot?.current||!snapshot.ownerId){showMessage('未获取到该联系人信息，请刷新窗口重试',true);return;}
  if(panel){closePanel();return;}
  const panelKey=contextKey();panel=isolate(owned(element('div','lw-contact-info-wrap')));panel.dataset.peerId=snapshot.current.peerId;
  const header=element('div','lw-contact-info-header'),title=element('span','lw-contact-info-header-label',guestLabel('联系人基本信息')),fold=element('span','lw-contact-info-header-button fold',guestLabel('收起')),copyButton=element('span','lw-contact-info-header-button copy',guestLabel('复制'));
  fold.title=guestLabel('展开/收起更多表单项');copyButton.title=guestLabel('复制联系人完整信息');header.append(title,fold,copyButton);panel.append(header);
  const form=element('div','lw-contact-info-form');panel.append(form);
  for(const [field,label]of Object.entries(labels)) {
    const row=element('div','lw-contact-info-form-item'),copyButton=element('span','lw-contact-info-form-item-copy');copyButton.title=guestLabel('点击复制');copyButton.dataset.type=field;copyButton.append(copyIcon());copyButton.addEventListener('click',event=>copy(field,event));
    row.append(copyButton,element('span','lw-contact-info-form-item-label',guestLabel(label)));let input;
    if(field==='sex') {
      input=element('div','lw-contact-info-sex-content');
      for(const [number,label,suffix]of [[1,'男','male'],[2,'女','famale'],[0,'未知','unknown']]){const radio=element('div','lw-contact-info-sex-radio lw-contact-info-sex-'+suffix,guestLabel(label));radio.dataset.val=number;radio.addEventListener('click',event=>{if(event.isTrusted)save('sex',number,panelKey).catch(reportError);});input.append(radio);}
    } else if(field==='followedMember'||field==='phone')input=element('span','lw-contact-info-item-content');
    else {
      input=element(['nickName','remarks'].includes(field)?'textarea':'input','lw-contact-info-item-content');
      input.maxLength={nickName:100,remarks:200,national:20,mail:100,label:10}[field];
      input.placeholder=guestLabel({nickName:'联系人昵称，最多100字符',remarks:'备注，最多200字符',national:'联系人国家，最多20字符',mail:'联系人邮箱，最多100字符',label:'支持搜索和新增，最多100字符'}[field]);
      if(input.tagName==='TEXTAREA')input.rows=1;else input.type='text';
      input.addEventListener('change',event=>{if(event.isTrusted){const raw=input.value;if(field==='nickName')input.value=raw.trim();save(field,raw,panelKey).catch(reportError);}});
      if(field==='label')input.addEventListener('click',event=>openTags(input,event));
    }
    input.dataset.type=field;if(field==='label'){const wrapper=element('div','lw-contact-info-item-content');wrapper.append(input);row.append(wrapper);}else row.append(input);form.append(row);
  }
  const recordHeader=element('div','lw-contact-info-header record'),add=element('span','lw-contact-info-header-button add','➕'+guestLabel('新增'));add.title=guestLabel('添加跟进记录');recordHeader.append(element('span','lw-contact-info-header-label',guestLabel('跟进记录')),add);panel.append(recordHeader,element('div','lw-contact-record-list'));
  add.addEventListener('click',()=>openFollow());copyButton.addEventListener('click',event=>copy('all',event));
  let detailsCollapsed=false;fold.addEventListener('click',()=>{detailsCollapsed=!detailsCollapsed;[...form.children].slice(4).forEach(row=>row.style.display=detailsCollapsed?'none':'flex');fold.textContent=guestLabel(detailsCollapsed?'展开':'收起');fold.setAttribute('aria-expanded',String(!detailsCollapsed));});fold.setAttribute('aria-expanded','true');
  const host=document.querySelector('#main')?.parentElement?.parentElement;if(!host){closePanel();return;}host.append(panel);
  if(currentData)fillPanel();else loadCurrent();
}
function fillPanel() {
  if(!panel||!currentData||panel.dataset.peerId!==snapshot?.current?.peerId)return;
  const info={...currentData.info,followedMember:snapshot.current.aliases.find(id=>id.endsWith('@c.us'))?.split('@')[0]||snapshot.current.peerId.split('@')[0],phone:currentData.profile.phone};
  for(const [field,value]of Object.entries(info)) {
    const node=panel.querySelector('.lw-contact-info-item-content[data-type="'+field+'"], .lw-contact-info-sex-content[data-type="'+field+'"]');if(!node)continue;
    if(field==='sex'){for(const radio of node.children)radio.classList.toggle('checked',Number(radio.dataset.val)===value);}
    else if('value'in node){if(document.activeElement!==node)node.value=value;}
    else node.textContent=value;
  }
  const list=panel.querySelector('.lw-contact-record-list');list.replaceChildren();
  for(const record of currentData.records) {
    const row=element('div','lw-contact-record-item'),time=element('div','lw-contact-record-item-time',new Date(record.createTime).toLocaleString().replace(/\//g,'-')),edit=element('span','lw-contact-record-item-btn',guestLabel('编辑')),remove=element('span','lw-contact-record-item-btn',guestLabel('移除'));
    edit.dataset.type='edit';remove.dataset.type='remove';edit.addEventListener('click',()=>openFollow(record));remove.addEventListener('click',event=>confirmDelete(record,event));time.append(edit,remove);row.append(time,element('div','lw-contact-record-item-content',record.followText));list.append(row);
  }
}
function openTags(input,event) {
  tagMenu?.remove();tagMenu=isolate(owned(element('div','custom-context-menu')));tagMenu.style.left=event.clientX+'px';tagMenu.style.top=event.clientY+'px';tagMenu.style.transform='translate(0, 10)';
  tagMenu.addEventListener('mousedown',event=>event.preventDefault(),true);const list=element('ul');Object.assign(list.style,{listStyle:'none',margin:'0',padding:'0'});tagMenu.append(list);
  const key=contextKey();for(const tag of currentData?.tags||['一般','重要','核心']){const node=element('li','custom-menu-item',tag);node.addEventListener('click',event=>{if(!event.isTrusted)return;tagMenu?.remove();tagMenu=null;input.value=tag;save('label',tag,key).catch(reportError);});list.append(node);}document.body.append(tagMenu);
  const bounds=tagMenu.getBoundingClientRect();if(bounds.bottom>innerHeight)tagMenu.style.top=Math.max(0,innerHeight-bounds.height-5)+'px';if(bounds.right>innerWidth)tagMenu.style.left=Math.max(0,innerWidth-bounds.width-5)+'px';event.preventDefault();event.stopPropagation();
}
function closeModal() {if(modal){document.body.style.overflow=modal.bodyOverflow;modal.overlay.remove();modal.node.remove();modal=null;}}
function confirmFollow(event,record,input,key) {
  if(!event.isTrusted)return;
  const text=input.value;
  if(!text.trim()){closeModal();return;}
  // The original onConfirm does not return its save Promise. The dialog closes
  // immediately; a failed local write still reports its error independently.
  const request=invoke(record?'follow-edit':'follow-add',{...(record?{id:record.id}:{}),text},key);
  closeModal();request.then(value=>receive(value,key)).catch(reportError);
}
function openFollow(record) {
  closeModal();popup?.remove();popup=null;const key=contextKey(),overlay=owned(element('div','app-custom-modal-overlay')),node=isolate(owned(element('div','app-custom-modal')),false),header=element('div','app-custom-modal-header'),close=element('span','app-custom-modal-close-btn','×'),content=element('div','app-custom-modal-content'),input=element('textarea','lw-contact-record-value'),footer=element('div','app-custom-modal-footer'),cancel=element('button','app-custom-modal-cancel-btn',guestLabel('取消')),confirm=element('button','app-custom-modal-confirm-btn',guestLabel('确定'));
  node.style.width='400px';content.style.height='200px';input.maxLength=200;input.placeholder=guestLabel('跟进信息，最多200字符');input.value=record?.followText||'';header.append(element('h2','app-custom-modal-title',guestLabel(record?'编辑跟进记录:':'添加跟进信息：')),close);content.append(input);footer.append(cancel,confirm);node.append(header,content,footer);document.body.append(overlay,node);modal={overlay,node,key,bodyOverflow:document.body.style.overflow};document.body.style.overflow='hidden';input.focus();
  for(const target of [overlay,close,cancel])target.addEventListener('click',()=>closeModal());
  content.addEventListener('keydown',event=>event.stopPropagation());
  confirm.addEventListener('click',event=>confirmFollow(event,record,input,key));
}
function confirmDelete(record,event) {
  popup?.remove();const key=contextKey();popup=isolate(owned(element('div','lw-popup-confirm')));const content=element('div','lw-popup-content'),buttons=element('div','lw-popup-buttons'),cancel=element('button','lw-popup-btn lw-popup-btn-cancel',guestLabel('取消')),confirm=element('button','lw-popup-btn lw-popup-btn-confirm',guestLabel('确定'));
  content.append(element('div','lw-popup-message',guestLabel('确定移除该条记录？')));buttons.append(cancel,confirm);content.append(buttons);popup.append(content);popup.style.left=Math.max(0,Math.min(event.pageX,innerWidth-250))+'px';popup.style.top=Math.max(0,Math.min(event.pageY,innerHeight-150))+'px';document.body.append(popup);
  cancel.addEventListener('click',()=>{popup?.remove();popup=null;});confirm.addEventListener('click',event=>{if(!event.isTrusted)return;const old=popup;confirm.disabled=true;invoke('follow-delete',{id:record.id},key).then(value=>{receive(value,key);old.remove();if(popup===old)popup=null;}).catch(error=>{confirm.disabled=false;reportError(error);});});
}
function loadCurrent() {if(!snapshot?.current||!snapshot.ownerId)return;const key=contextKey(),sequence=++loading;invoke('read-current',{},key).then(value=>{if(sequence===loading)receive(value,key);}).catch(error=>{if(sequence===loading&&panel)reportError(error);});}
function visibleAliasesFor(items) {
  const result={};
  for(const item of items){const aliases=result[item.peerId]??=[item.peerId];for(const alias of item.aliases)if(!aliases.includes(alias))aliases.push(alias);}
  for(const aliases of Object.values(result))if(aliases.length>2||aliases.length===2&&!(aliases.some(id=>id.endsWith('@lid'))&&aliases.some(id=>id.endsWith('@c.us'))))throw Error('联系人号码别名冲突，备注显示与编辑已暂停');
  return result;
}
function scan(validateBindings=false) {
  if(!active||!document.body||closed)return;
  let next;try{next=contextBridge.executeInMainWorld({func:readContactMetadata});}catch{next={ownerId:'',current:null,items:[]};}
  if(!next||typeof next.ownerId!=='string'||!Array.isArray(next.items))return;
  const nextSignature=JSON.stringify(next),oldKey=contextKey(),ownerChanged=snapshot?.ownerId!==next.ownerId,currentChanged=JSON.stringify(snapshot?.current)!==JSON.stringify(next.current);
  let visibleAliases;
  try{visibleAliases=visibleAliasesFor(next.items);}catch(error){
    if(nextSignature!==signature){
      signature=nextSignature;snapshot={ownerId:next.ownerId,current:null,items:[]};revision++;cache.clear();resetBindings();currentData=null;loading++;closePanel();button?.remove();button=null;
      ipcRenderer.send('free:contacts:context',{pageToken,revision,ownerId:next.ownerId,peerId:'',aliases:[],visiblePeerIds:[],visibleAliases:{},profile:{}});reportError(error);
    }
    return;
  }
  const changed=nextSignature!==signature;
  if(changed){
    refreshVisible=true;
    snapshot=next;signature=nextSignature;revision++;
    ipcRenderer.send('free:contacts:context',{pageToken,revision,ownerId:next.ownerId,peerId:next.current?.peerId||'',aliases:next.current?.aliases||[],visiblePeerIds:[...new Set(next.items.map(item=>item.peerId))],visibleAliases,profile:next.current?.profile||{}});
    if(ownerChanged){cache.clear();resetBindings();}
    if(oldKey!==contextKey()){const wasOpen=!!panel;currentData=null;loading++;closePanel();if(wasOpen&&next.current&&next.ownerId)renderPanel();else loadCurrent();}else if(currentChanged)loadCurrent();
  }
  if(!next.ownerId){closePanel();resetBindings();button?.remove();button=null;return;}
  // Direct operations still read fresh identities while hidden. Only periodic
  // decoration work is suspended; no cached context can authorize a save.
  if(!presentationActive&&!validateBindings)return true;
  if(presentationActive&&refreshVisible){refreshVisible=false;const atRevision=revision;invoke('read-visible').then(value=>{if(revision===atRevision){for(const [peer,data]of Object.entries(value))cache.set(peer,data);syncInline();}}).catch(()=>{});}
  const header=document.querySelector('#main > header');
  if(next.current&&header){
    if(!button?.isConnected){button=isolate(owned(element('div','lw-contact-info-open-btn')));button.dataset.type='lw-contact-info-open-btn';button.title=guestLabel('查看联系人跟进记录');button.append(recordIcon());button.addEventListener('click',()=>renderPanel());header.append(button);}
  }else{button?.remove();button=null;}
  refreshNames();
  return true;
}
function contactMutation(record) {
  const target=record.target.nodeType===1?record.target:record.target.parentElement;
  if(target?.closest('['+namespace+']'))return false;
  const changed=record.type==='childList'?[...record.addedNodes,...record.removedNodes]:[];
  if(changed.length&&changed.every(node=>node.nodeType===1&&node.hasAttribute(namespace)))return false;
  if(target?.closest('#pane-side, #main > header, [role="dialog"]'))return true;
  if(record.type!=='childList')return false;
  // Message text/translation updates cannot change the contact whitelist. Root
  // replacement, the native header and forwarding pickers still reconcile.
  return changed.some(node=>node.nodeType===1&&(node.matches('#pane-side, #main, [role="dialog"]')||target?.id==='main'&&node.matches('header')||node.querySelector('#pane-side, #main, [role="dialog"]')));
}
function queueScan(records) {if(!active||!presentationActive||scanTimer||!records.some(contactMutation))return;scanTimer=setTimeout(()=>{scanTimer=null;scan();},120);}
function pauseMaintenance() {
  clearInterval(timer);timer=null;clearTimeout(scanTimer);scanTimer=null;observer?.disconnect();observer=null;
  for(const binding of bindings.values())noteResizeObserver.unobserve(binding.container);
  refreshVisible=true;
}
function resumeMaintenance() {
  if(!active||!presentationActive||closed||timer!==null)return;
  observer=new MutationObserver(queueScan);observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-selected','title']});
  timer=setInterval(scan,1000);
  for(const binding of bindings.values())noteResizeObserver.observe(binding.container);
  scan();
}
function stop() {active=false;pauseMaintenance();resetBindings();closePanel();button?.remove();button=null;style?.remove();style=null;toast?.remove();toast=null;signature='';snapshot=null;currentData=null;cache.clear();loading++;}
function start() {
  if(active||!allowed||window.top!==window||location.origin!=='https://web.whatsapp.com')return;
  active=true;ipcRenderer.send('free:contacts:ready',{pageToken});style=owned(element('style'));style.textContent=CSS;document.head.append(style);if(presentationActive)resumeMaintenance();else scan();
}
ipcRenderer.on('free:contacts:resume',(_event,payload)=>{
  if(closed||!active||!payload||Object.keys(payload).length!==2||(payload.pageToken!==pageToken&&payload.pageToken!==resumePageToken)||payload.challenge===resumeChallenge||typeof payload.challenge!=='string'||!/^[-\w]{8,100}$/.test(payload.challenge))return;
  resumePageToken=payload.pageToken;resumeChallenge=payload.challenge;
  pageToken=crypto.randomUUID();revision++;loading++;signature='';
  ipcRenderer.send('free:contacts:ready',{pageToken,resumeChallenge:payload.challenge});scan();
});
ipcRenderer.on('free:chat:config',(_event,payload)=>{allowed=payload?.platform==='whatsapp'&&payload.settings?.readOnlyInspection===false&&['zh-CN','en-US','vi'].includes(payload.settings?.locale);if(allowed){if(guestLabelLocale===null)guestLabelLocale=payload.settings.locale;if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();}else stop();});
// Host-only presentation state. Switching accounts preserves DOM and drafts;
// returning to this view revalidates identities before restoring decoration.
ipcRenderer.on('free:chat:presentation',(_event,payload)=>{
  if(typeof payload?.active!=='boolean'||closed||presentationActive===payload.active)return;
  presentationActive=payload.active;
  if(presentationActive)resumeMaintenance();else pauseMaintenance();
});
// Own inline editors must reach the browser's text input default action without
// reaching later native capture shortcuts or an implicit forwarding form submit.
for(const type of ['keydown','keyup','keypress'])document.addEventListener(type,event=>{
  if(!active||!event.target?.matches?.('.lw-mark-ipt')||!event.target.closest('['+namespace+']'))return;
  event.stopImmediatePropagation();if(type==='keydown'&&event.key==='Enter')event.preventDefault();
},true);
// core.bin C122296 listens to document keydown in the bubble phase. The
// follow-up content above stops that event before it reaches this listener.
document.addEventListener('keydown',event=>{if(active&&event.key==='Escape'&&modal)closeModal();});
// core.bin C176178 closes the sidebar on keyup, except while an editor exists.
document.addEventListener('keyup',event=>{if(active&&event.key==='Escape'&&!document.contains(document.querySelector('.lw-contact-record-value')))closePanel();},true);
document.addEventListener('pointerdown',event=>{if(tagMenu&&!tagMenu.contains(event.target)){tagMenu.remove();tagMenu=null;}});
window.addEventListener('pagehide',()=>{closed=true;stop();},{once:true});

function copyIcon() {const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 1024 1024');svg.setAttribute('width','16');svg.setAttribute('height','16');const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('fill','#00a884');path.setAttribute('d','M394.666667 106.666667h448a74.666667 74.666667 0 0 1 74.666666 74.666666v448a74.666667 74.666667 0 0 1-74.666666 74.666667H394.666667a74.666667 74.666667 0 0 1-74.666667-74.666667V181.333333a74.666667 74.666667 0 0 1 74.666667-74.666666z m0 64a10.666667 10.666667 0 0 0-10.666667 10.666666v448a10.666667 10.666667 0 0 0 10.666667 10.666667h448a10.666667 10.666667 0 0 0 10.666666-10.666667V181.333333a10.666667 10.666667 0 0 0-10.666666-10.666666H394.666667z m245.333333 597.333333a32 32 0 0 1 64 0v74.666667a74.666667 74.666667 0 0 1-74.666667 74.666666H181.333333a74.666667 74.666667 0 0 1-74.666666-74.666666V394.666667a74.666667 74.666667 0 0 1 74.666666-74.666667h74.666667a32 32 0 0 1 0 64h-74.666667a10.666667 10.666667 0 0 0-10.666666 10.666666v448a10.666667 10.666667 0 0 0 10.666666 10.666667h448a10.666667 10.666667 0 0 0 10.666667-10.666667v-74.666667z');svg.append(path);return svg;}
function recordIcon() {const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 1024 1024');svg.setAttribute('width','22');svg.setAttribute('height','22');svg.style.verticalAlign='middle';const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('fill','#666666');path.setAttribute('d','M872.50975 959.864284 232.703923 959.864284c-23.557532 0-42.653449-19.095917-42.653449-42.653449L190.050474 767.921717l-85.307921 0L104.742553 597.306898l85.307921 0L190.050474 426.692079l-85.307921 0L104.742553 256.07726l85.307921 0L190.050474 106.789165c0-23.557532 19.095917-42.653449 42.653449-42.653449l639.805828 0c23.557532 0 42.653449 19.095917 42.653449 42.653449l0 810.420647C915.163199 940.768367 896.067282 959.864284 872.50975 959.864284zM872.50975 149.442614c0-23.557532-19.095917-42.653449-42.653449-42.653449l-554.49893 0c-23.557532 0-42.653449 19.095917-42.653449 42.653449l0 725.113749c0 23.557532 19.095917 42.653449 42.653449 42.653449l554.49893 0c23.557532 0 42.653449-19.095917 42.653449-42.653449L872.50975 149.442614zM318.011844 703.941544 787.202852 703.941544l0 42.653449L318.011844 746.594993 318.011844 703.941544zM318.011844 490.673276 787.202852 490.673276l0 42.653449L318.011844 533.326724 318.011844 490.673276zM318.011844 277.403984 616.58701 277.403984l0 42.653449L318.011844 320.057433 318.011844 277.403984z');svg.append(path);return svg;}

const CSS=`
[data-free-contacts].lw-contact-info-open-btn{width:40px;height:40px;display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none;font-size:22px}
[data-free-contacts].lw-mark-wrap{position:absolute;white-space:nowrap;display:block;pointer-events:none;box-sizing:border-box}
[data-free-contacts].lw-mark-wrap[hidden]{display:none}
[data-free-contacts].lw-mark-wrap>span{display:block;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-free-contacts].lw-mark-wrap>span[hidden]{display:none}
[data-free-contacts]>.lw-mark-ipt{position:absolute;width:100%;height:14px;border:none;outline:none;padding:0;background:transparent;color:red;font-size:12px;line-height:14px;display:block;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-free-contacts]>.lw-mark-ipt{pointer-events:auto}
[data-free-contacts].lw-mark-header>.lw-mark-ipt{resize:none;font-family:inherit;white-space:pre-wrap;overflow-wrap:anywhere;text-overflow:clip}
[data-free-contacts].lw-contact-info-wrap{display:flex;color:#000!important;flex:none!important;width:300px;height:100%;overflow:auto;position:relative;z-index:200;background-color:#fff;padding:10px;box-sizing:border-box;flex-direction:column}
.lw-contact-info-wrap[data-free-contacts] input{background-color:#fff!important;color:#000!important}
.lw-contact-info-wrap[data-free-contacts] input::selection{background-color:rgb(40,180,149)!important}
.lw-contact-info-wrap[data-free-contacts] textarea::selection{background-color:rgb(51,103,209)!important}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-header{line-height:32px;display:flex;align-items:center}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-header.record{margin:10px 0 5px}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-header-label{flex:1;font-weight:600}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-header-button{font-size:16px;cursor:pointer;user-select:none;display:flex;height:32px;padding:0 5px;align-items:center;justify-content:center}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-header-button:hover,.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-form-item-copy:hover{background-color:rgba(0,0,0,.15)}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-header-button:active,.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-form-item-copy:active{background-color:rgba(0,0,0,.3)}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-form-item{display:flex;align-items:center;margin-bottom:5px;position:relative}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-form-item-copy{user-select:none;cursor:pointer;display:block;padding-top:4px;box-sizing:border-box}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-form-item-label{width:48px;padding-right:10px;text-align:right;color:#666;user-select:text;font-size:14px;flex:none}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-item-content{flex:1;word-break:break-all;min-width:0}
.lw-contact-info-wrap[data-free-contacts] input.lw-contact-info-item-content{border:1px solid rgba(118,118,118,.3);height:28px;width:100%;box-sizing:border-box;font-size:14px}
.lw-contact-info-wrap[data-free-contacts] textarea.lw-contact-info-item-content{border:1px solid rgba(118,118,118,.3);background-color:#fff!important;color:#000!important;width:100%;box-sizing:border-box;font-size:14px;line-height:22px;min-height:28px;max-height:116px;user-select:text}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-sex-content{flex:1;display:flex;align-items:center;justify-content:space-around}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-sex-radio{width:64px;flex:none;text-align:center;user-select:none;cursor:pointer;display:flex;align-items:center;position:relative}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-sex-radio.checked{user-select:text}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-sex-radio::before{content:'';display:inline-block;vertical-align:top;width:14px;height:14px;box-sizing:border-box;border:1px solid #999;margin-right:5px}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-info-sex-radio.checked::before{content:'✅';border:0;top:-3px;left:-3px;position:relative}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-list{flex:1;overflow:auto}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-list::-webkit-scrollbar{width:6px;height:6px}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-list::-webkit-scrollbar-thumb{background-color:rgba(0,168,132,.5);border-radius:6px}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-list::-webkit-scrollbar-track{background-color:rgba(0,168,132,.25);border-radius:6px}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-item{padding-bottom:10px;position:relative}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-item::before{content:'';width:0;position:absolute;border:1px solid #dedede;top:0;bottom:0;left:9px;z-index:10}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-item:first-of-type::before{top:12px}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-item:last-of-type::before{bottom:auto;height:12px}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-item-time{line-height:24px;padding:0 20px;position:relative;font-size:14px;color:#333;user-select:text;z-index:11}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-item-btn{color:#0075ff;cursor:pointer;padding:0 5px}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-item-btn[data-type='remove']{color:rgba(208,48,80,.7)}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-item-btn:first-of-type{margin-right:10px}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-item-btn:hover{background-color:rgba(0,0,0,.1)}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-item-btn:active{background-color:rgba(0,0,0,.2)}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-item-time::before{content:'';display:block;width:10px;height:10px;border-radius:10px;position:absolute;top:7px;left:5px;z-index:11;background-color:rgb(40,180,149)}
.lw-contact-info-wrap[data-free-contacts] .lw-contact-record-item-content{line-height:24px;padding:0 20px;font-size:16px;user-select:text;white-space:pre-wrap;word-break:break-all}
[data-free-contacts].app-custom-modal-overlay{position:fixed;top:0;left:0;width:100vw;height:100vh;background-color:rgba(0,0,0,.5);z-index:2001}
[data-free-contacts].app-custom-modal{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background-color:#fff;border-radius:4px;box-shadow:0 2px 8px rgba(0,0,0,.15);padding:16px;z-index:2002;color:#333}
.app-custom-modal[data-free-contacts] .app-custom-modal-header{display:flex;justify-content:space-between;align-items:center;height:24px;margin-bottom:16px}
.app-custom-modal[data-free-contacts] .app-custom-modal-title{margin:0;flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:18px;user-select:none}
.app-custom-modal[data-free-contacts] .app-custom-modal-close-btn{cursor:pointer;width:24px;height:24px;display:flex;padding:0;justify-content:center;align-items:center;font-size:24px;border-radius:2px;user-select:none;color:#999}
.app-custom-modal[data-free-contacts] .app-custom-modal-close-btn:hover{background-color:#f2f2f2;border:1px solid #f2f2f2}
.app-custom-modal[data-free-contacts] .app-custom-modal-content{overflow:auto;margin:0 0 16px}
.app-custom-modal[data-free-contacts] .app-custom-modal-footer{display:flex;justify-content:center;align-items:center;height:32px}
.app-custom-modal[data-free-contacts] .app-custom-modal-cancel-btn,.app-custom-modal[data-free-contacts] .app-custom-modal-confirm-btn{display:flex;justify-content:center;align-items:center;box-sizing:border-box;width:80px;height:32px;border-radius:4px;background-color:#f2f2f2;font-size:14px;color:#666;user-select:none;cursor:pointer}
.app-custom-modal[data-free-contacts] .app-custom-modal-confirm-btn{margin-left:32px;background-color:#0075ff;border:0;color:#fff}
.app-custom-modal[data-free-contacts] .app-custom-modal-cancel-btn:hover{background-color:#e3e3e3}
.app-custom-modal[data-free-contacts] .app-custom-modal-confirm-btn[disabled]{cursor:progress;opacity:.95}
.app-custom-modal[data-free-contacts] .lw-contact-record-value{background-color:#fff;color:#000;display:block;line-height:24px;width:100%;max-height:286px;min-height:96px;box-sizing:border-box;outline:none;border:1px solid}
[data-free-contacts].lw-popup-confirm{position:fixed;background:white;border-radius:8px;box-shadow:0 5px 20px rgba(0,0,0,.15);padding:0;z-index:1000;overflow:hidden;animation:lw-popup .3s ease-out}
@keyframes lw-popup{from{opacity:0;transform:scale(.8) translateY(-10px)}to{opacity:1;transform:scale(1) translateY(0)}}
.lw-popup-confirm[data-free-contacts] .lw-popup-content{padding:20px}
.lw-popup-confirm[data-free-contacts] .lw-popup-message{margin-bottom:20px;color:#2c3e50}
.lw-popup-confirm[data-free-contacts] .lw-popup-buttons{display:flex;justify-content:flex-end;gap:10px}
.lw-popup-confirm[data-free-contacts] .lw-popup-btn{padding:8px 16px;border:none;border-radius:4px;cursor:pointer;font-weight:500}
.lw-popup-confirm[data-free-contacts] .lw-popup-btn-confirm{background:#3498db;color:white}
.lw-popup-confirm[data-free-contacts] .lw-popup-btn-cancel{background:#e74c3c;color:white}
[data-free-contacts].lw-contact-info-field-copy-success-tip{position:fixed;z-index:2010;top:50px;left:50%;transform:translateX(-50%);padding:5px 10px;color:#fff;font-size:14px;line-height:20px;background-color:#00a884;border-radius:4px}
[data-free-contacts].custom-context-menu{position:absolute;pointer-events:auto;background-color:#fff;border:1px solid #ccc;box-shadow:0 2px 5px rgba(0,0,0,.2);z-index:100000;overflow:hidden;border-radius:8px;padding:8px 0;list-style-type:none;margin:0;font-family:Arial,sans-serif;color:#000}
.custom-context-menu[data-free-contacts] .custom-menu-item{padding:7px 15px;cursor:pointer;font-size:14px;display:flex;justify-content:space-between;align-items:center}.custom-context-menu[data-free-contacts] .custom-menu-item:hover{background:#f0f0f0}
`;
