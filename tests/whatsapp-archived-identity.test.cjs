'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8');
const begin=source.indexOf('function readWhatsAppIdentityInMainWorld('),end=source.indexOf('\nfunction whatsappModelIdentity(',begin);
assert.ok(begin>=0&&end>begin);
const reader=source.slice(begin,end),plain=value=>JSON.parse(JSON.stringify(value));
const policyBegin=source.indexOf('function whatsappMessageSourceId('),policyEnd=source.indexOf('\nfunction detectContext(',policyBegin),policyReader=source.slice(policyBegin,policyEnd);
assert.ok(policyBegin>0&&policyEnd>policyBegin);
const sourceId=(metadata,conversationTypes={},bound)=>vm.runInNewContext(policyReader+'\nwhatsappMessageSourceId(metadata,bound)',{metadata,bound,config:{conversationTypes}});

// A small DOM tree with selector matching, rather than selector-to-answer stubs:
// moving the same row outside pane-side must change which queries can find it.
function matchesPart(node,part){
  const tag=part.match(/^[a-z][\w-]*/i)?.[0];
  if(tag&&node.tagName!==tag.toUpperCase())return false;
  const id=part.match(/#([\w-]+)/)?.[1];
  if(id&&node.getAttribute('id')!==id)return false;
  for(const match of part.matchAll(/\[([^\]=\s]+)(?:\s*=\s*["']?([^\]"']*)["']?)?\]/g)){
    if(!node.hasAttribute(match[1])||match[2]!==undefined&&node.getAttribute(match[1])!==match[2])return false;
  }
  assert.match(part,/^(?:[a-z][\w-]*)?(?:#[\w-]+)?(?:\[[^\]]+\])*$/i,'Unsupported fixture selector part');
  return true;
}
function matches(node,selector){
  return selector.split(',').some(branch=>{
    const parts=branch.trim().replace(/\s*>\s*/g,' > ').split(/\s+/);
    let index=parts.length-1,current=node;
    if(!matchesPart(current,parts[index--]))return false;
    while(index>=0){
      if(parts[index]==='>'){
        index--;current=current.parentElement;
        if(!current||!matchesPart(current,parts[index--]))return false;
      }else{
        const part=parts[index--];current=current.parentElement;
        while(current&&!matchesPart(current,part))current=current.parentElement;
        if(!current)return false;
      }
    }
    return true;
  });
}
function element(tag,attributes={}){
  return {tagName:tag.toUpperCase(),attributes:{...attributes},parentElement:null,children:[],isConnected:true,textContent:'Same public display name',
    append(child){if(child.parentElement)child.parentElement.children=child.parentElement.children.filter(value=>value!==child);child.parentElement=this;this.children.push(child);return child;},
    getAttribute(name){return Object.hasOwn(this.attributes,name)?this.attributes[name]:null;},
    hasAttribute(name){return Object.hasOwn(this.attributes,name);},
    closest(selector){for(let node=this;node;node=node.parentElement)if(matches(node,selector))return node;return null;},
    getClientRects(){return this.isConnected&&!this.closest('[hidden], [aria-hidden="true"]')?[{}]:[];}
  };
}
function chat(user='12345',server='lid'){
  return {__x_id:{user,server,_serialized:`${user}@${server}`},__x_pendingInitialLoading:false,msgs:{_models:[],msgLoadState:{__x_contextLoaded:true,__x_noEarlierMsgs:true,__x_isLoadingEarlierMsgs:false,__x_isLoadingRecentMsgs:false,__x_isLoadingAroundMsgs:false,__x_isRepairingMsgHistory:false}}};
}
function bind(node,model){Object.defineProperty(node,'__reactProps$public',{configurable:true,value:{chat:model}});}
function fixture({archived=false,model=chat(),selected=true}={}){
  const body=element('body'),pane=body.append(element('aside',{id:'pane-side'})),archive=body.append(element('section',{role:'grid'}));
  const main=body.append(element('section',{id:'main'})),header=main.append(element('header')),messages=main.append(element('div',{role:'grid'})),footer=main.append(element('footer'));
  footer.append(element('div',{contenteditable:'true',role:'textbox'}));bind(header,model);
  const row=element('div',{'aria-selected':'true',role:'row'});bind(row,model);
  if(selected)(archived?archive:pane).append(row);
  const all=()=>{const values=[];function walk(node){values.push(node);for(const child of node.children)walk(child);}walk(body);return values;};
  const document={querySelectorAll:selector=>all().filter(node=>matches(node,selector))};
  return {body,pane,archive,main,header,messages,row,model,document,read:(contextOnly=false)=>plain(vm.runInNewContext(reader+'\nreadWhatsAppIdentityInMainWorld(contextOnly)',{document,contextOnly}))};
}
function matched(h,id='12345@lid',type='private'){
  const result=h.read();assert.equal(result.state,'matched');assert.equal(result.id,id);assert.equal(result.type,type);
  assert.deepEqual(result.collection,{state:'ready',noEarlier:true,ids:[]});return result;
}
function refused(h){const result=h.read();assert.notEqual(result.state,'matched');assert.equal(result.id,undefined);return result;}

function bindComposer(h,model=h.model){
  const editor=h.document.querySelectorAll('#main footer [contenteditable="true"]')[0];bind(editor,model);return editor;
}
test('归档侧栏移出grid、卸载或隐藏时，当前标题与编辑器原生身份一致仍可发送',()=>{
  for(const mode of ['outside-grid','unmounted','hidden']){
    const h=fixture({archived:true});bindComposer(h);
    if(mode==='outside-grid')delete h.archive.attributes.role;
    if(mode==='unmounted'){h.archive.children=[];h.row.parentElement=null;}
    if(mode==='hidden')h.archive.attributes.hidden='';
    matched(h);assert.equal(h.read(true).id,'12345@lid',mode);
  }
});
test('编辑器原生对象与标题冲突不能被一致的侧栏掩盖；恢复只使用当前对象',()=>{
  const h=fixture({archived:true});bindComposer(h,chat('99999'));
  assert.equal(h.read(true).state,'conflict');refused(h);
  bindComposer(h);matched(h);
  const next=chat('67890');bind(h.header,next);bind(h.row,next);
  assert.equal(h.read(true).state,'conflict');bindComposer(h,next);matched(h,'67890@lid');
});
test('只有标题或只有编辑器、两个可见编辑器均不能建立发送目标',()=>{
  const h=fixture({selected:false});refused(h);bindComposer(h);matched(h);
  bind(h.header,null);refused(h);
  bind(h.header,h.model);const editor=bindComposer(h),second=editor.parentElement.append(element('div',{contenteditable:'true',role:'textbox'}));bind(second,h.model);refused(h);
});
test('同一原生聊天行嵌套selected归一化，嵌套冲突与独立列表选中仍拒绝',()=>{
  const h=fixture({archived:true}),cell=h.row.append(element('div',{'aria-selected':'true',role:'gridcell'}));bind(cell,h.model);matched(h);
  bind(cell,chat('99999'));assert.equal(h.read(true).state,'conflict');
  bind(cell,h.model);const other=h.pane.append(element('div',{'aria-selected':'true',role:'row'}));bind(other,h.model);refused(h);
});
function committedPair(node,currentModel,oldModel){
  delete node.__reactProps$public;
  const root={tag:3,return:null},oldRoot={tag:3,return:null},state={current:root};
  root.stateNode=oldRoot.stateNode=state;root.alternate=oldRoot;oldRoot.alternate=root;
  const current={tag:5,stateNode:node,memoizedProps:{chat:currentModel},return:root},old={tag:5,stateNode:node,memoizedProps:{chat:oldModel},return:oldRoot};
  current.alternate=old;old.alternate=current;root.child=current;oldRoot.child=old;
  Object.defineProperty(node,'__reactFiber$public',{value:old,configurable:true});return {root,oldRoot,current,old,state};
}
test('DOM fiber指向旧alternate时只读已提交分支，不挑选恰好匹配的对象',()=>{
  const h=fixture({archived:true}),pair=committedPair(h.header,h.model,chat('99999'));
  matched(h);assert.equal(h.read(true).id,'12345@lid');
  pair.state.current=pair.oldRoot;assert.equal(h.read(true).state,'conflict');
  // Root points to neither branch: an unmounted/corrupt tree cannot authorize.
  pair.state.current={};refused(h);
});
test('侧栏缺失时编辑器也必须读取已提交fiber，旧分支相同不构成授权',()=>{
  const h=fixture({selected:false}),editor=bindComposer(h),pair=committedPair(editor,h.model,chat('99999'));
  matched(h);pair.state.current=pair.oldRoot;assert.equal(h.read(true).state,'conflict');
});
test('当前footer可编辑框不依赖role文案；损坏原生编辑器绑定不能退回侧栏授权',()=>{
  const h=fixture({selected:false}),editor=bindComposer(h);delete editor.attributes.role;matched(h);
  const ordinary=fixture(),broken=chat();broken.__x_id._serialized='invalid';bindComposer(ordinary,broken);refused(ordinary);
});
test('归档编辑器最近的显式绑定无效时，匹配标题的已提交祖先不能授权，缺省绑定仍可继承',()=>{
  for(const direct of [true,false])for(const selected of [true,false]){
    const h=fixture({archived:true,selected}),editor=bindComposer(h);
    const root={tag:3};root.stateNode={current:root};
    const parent={return:root,memoizedProps:{chat:h.model}},leaf={return:parent,memoizedProps:{}};
    root.child=parent;parent.child=leaf;
    Object.defineProperty(editor,'__reactFiber$public',{value:leaf});
    const props=direct?editor.__reactProps$public:leaf.memoizedProps;
    if(!direct)delete editor.__reactProps$public;
    const broken=chat();broken.__x_id._serialized='invalid';
    for(const invalid of [broken,null,undefined]){
      props.chat=invalid;
      assert.equal(h.read(true).state,'incomplete');
      assert.equal(h.read().state,'incomplete');
    }
    delete props.chat;
    matched(h);
    props.chat=h.model;matched(h);
  }
});
test('React共享child的return指针在旧父分支时沿已提交成员关系读取',()=>{
  const h=fixture(),node=h.header;delete node.__reactProps$public;
  const root={tag:3,return:null},oldRoot={tag:3,return:null},state={current:root};root.stateNode=oldRoot.stateNode=state;root.alternate=oldRoot;oldRoot.alternate=root;
  const parent={memoizedProps:{chat:h.model},return:root},oldParent={memoizedProps:{chat:chat('99999')},return:oldRoot};parent.alternate=oldParent;oldParent.alternate=parent;root.child=parent;oldRoot.child=oldParent;
  const child={memoizedProps:{},return:oldParent};parent.child=oldParent.child=child;
  Object.defineProperty(node,'__reactFiber$public',{value:child});matched(h);
  state.current=oldRoot;assert.equal(h.read(true).state,'conflict');
});
test('失效或循环的React树不能授权，且有界退出',()=>{
  const h=fixture({selected:false}),editor=bindComposer(h);delete editor.__reactProps$public;
  const leaf={memoizedProps:{chat:h.model}},parent={};leaf.return=parent;parent.child=leaf;parent.return=parent;parent.alternate=parent;
  Object.defineProperty(editor,'__reactFiber$public',{value:leaf});refused(h);
});

test('普通列表与归档外侧grid中的同一会话具有相同稳定身份，空聊天也可识别',()=>{
  const ordinary=fixture(),archived=fixture({archived:true});
  assert.equal(archived.document.querySelectorAll('#pane-side [aria-selected="true"]').length,0);
  assert.equal(archived.document.querySelectorAll('[role="grid"] [aria-selected="true"]').length,1);
  assert.deepEqual(matched(archived),matched(ordinary));
});

test('相同显示名称下切换归档目标使用原生JID，复用header与row节点也更新身份',()=>{
  const h=fixture({archived:true});matched(h);
  const next=chat('67890');bind(h.header,next);bind(h.row,next);
  matched(h,'67890@lid');assert.equal(h.header.textContent,h.row.textContent);
});

test('归档私聊、群与频道由原生JID分类，不因列表位置变为unknown或private',()=>{
  for(const [user,server,type]of [['12345','c.us','private'],['12345','s.whatsapp.net','private'],['12345','lid','private'],['123-456','g.us','group'],['34567','newsletter','channel']]){
    matched(fixture({archived:true,model:chat(user,server)}),`${user}@${server}`,type);
  }
});

test('隐藏旧列表选中项不影响当前归档身份，hidden与aria-hidden祖先均排除',()=>{
  for(const attributes of [{hidden:''},{'aria-hidden':'true'}]){
    const h=fixture({archived:true}),hidden=h.pane.append(element('div',attributes)),old=hidden.append(element('div',{'aria-selected':'true'}));bind(old,chat('99999'));
    matched(h);
  }
});

test('main中的消息选择grid不能冒充会话侧栏，也不干扰可靠侧栏',()=>{
  for(const selected of [true,false]){
    const h=fixture({selected}),message=h.messages.append(element('div',{'aria-selected':'true',role:'row'}));bind(message,chat('99999'));
    if(selected)matched(h);else refused(h);
  }
});

test('两个可见列表同时选中拒绝识别，不只挑与header同名或同ID的一项',()=>{
  for(const same of [true,false]){
    const h=fixture(),other=h.archive.append(element('div',{'aria-selected':'true',role:'row'}));bind(other,same?h.model:chat('99999'));
    refused(h);
  }
});

test('header与当前归档目标冲突时拒绝，两个更新方向均不会用单header放行',()=>{
  for(const changeHeader of [true,false]){
    const h=fixture({archived:true});bind(changeHeader?h.header:h.row,chat('67890'));refused(h);
  }
});

test('无可靠selected以及缺失header的页面继续拒绝，显示名称或陈旧DOM JID不补身份',()=>{
  const absent=fixture({selected:false});absent.main.attributes['data-id']='12345@lid';refused(absent);
  const missing=fixture({archived:true});bind(missing.header,null);refused(missing);
  const unrelated=fixture({selected:false}),row=unrelated.body.append(element('div',{'aria-selected':'true'}));bind(row,unrelated.model);refused(unrelated);
});

test('无效原生JID与getter身份不放行且不会执行getter',()=>{
  const invalid=chat();invalid.__x_id._serialized='different@lid';refused(fixture({model:invalid}));refused(fixture({archived:true,model:invalid}));
  let reads=0;const accessor={};Object.defineProperty(accessor,'__x_id',{get(){reads++;return chat().__x_id;}});
  refused(fixture({model:accessor}));refused(fixture({archived:true,model:accessor}));assert.equal(reads,0);
});

function nativeMessage(h,{id='PUBLIC-MESSAGE',domId=id,peer=h.model.__x_id,property='msg',publicFields=false,timestamp=Date.now()/1000}={}){
  const key={id,fromMe:false,remote:peer,_serialized:`false_${peer._serialized}_${id}`};
  const model=publicFields?{id:key,t:timestamp,star:false}:{__x_id:key,__x_t:timestamp,__x_star:false};
  const row=h.messages.append(element('div',{'data-id':domId,'data-testid':'msg-container'}));
  Object.defineProperty(row,'__reactProps$public',{configurable:true,value:{[property]:model}});
  return {row,model,key};
}

test('归档无侧栏时标题和编辑器的已证PN/LID别名都保留消息来源与集合',()=>{
  for(const headerPhone of [true,false]){
    const pn=chat('15550000000','c.us'),lid=chat('12345','lid');lid.__x_contact={phoneNumber:pn.__x_id};
    const h=fixture({selected:false,model:headerPhone?pn:lid});bindComposer(h,headerPhone?lid:pn);
    const incoming=nativeMessage(h,{peer:headerPhone?lid.__x_id:pn.__x_id});h.model.msgs._models.push(incoming.model);
    const value=h.read();assert.equal(value.state,'matched');assert.equal(value.messages.length,1);assert.equal(value.messages[0].nativeRemoteId,incoming.key.remote._serialized);assert.equal(value.collection.state,'ready');
  }
});

test('侧栏选中项尚未挂载不拖住已知原生来信，发送身份仍未确认',()=>{
  const h=fixture({selected:false});nativeMessage(h);const value=refused(h);
  assert.equal(value.messages.length,1);assert.equal(value.messages[0].remoteId,'12345@lid');
});

test('没有header或selected时消息自己的native remote仍可提供只读来源',()=>{
  const h=fixture({selected:false});bind(h.header,null);nativeMessage(h);const value=refused(h);
  assert.equal(value.messages.length,1);assert.equal(value.messages[0].remoteId,'12345@lid');
});

test('原生msgKey/public字段及序列化DOM标识与opaque短ID使用同一消息来源',()=>{
  for(const serialized of [true,false]){
    const h=fixture(),id='PUBLIC-MESSAGE',peer=h.model.__x_id;
    nativeMessage(h,{id,domId:serialized?`false_${peer._serialized}_${id}`:id,property:'msgKey',publicFields:true});
    const value=h.read();assert.equal(value.messages.length,1);assert.equal(value.messages[0].remoteId,peer._serialized);assert.equal(value.messages[0].nativeMessageId,id);
  }
});

test('PN/LID仅按同一原生contact.phoneNumber绑定，不按显示名称或数字推断',()=>{
  const h=fixture(),phone=chat('15550000000','c.us').__x_id;
  h.model.__x_contact={phoneNumber:phone};const selected=chat('15550000000','c.us');selected.__x_contact={phoneNumber:phone};bind(h.row,selected);
  nativeMessage(h,{peer:phone});const value=h.read();assert.equal(value.state,'matched');assert.equal(value.messages.length,1);assert.equal(value.messages[0].remoteId,value.id);
  delete h.model.__x_contact;const noAlias=h.read();assert.notEqual(noAlias.state,'matched');assert.equal(noAlias.messages.length,0);
});
test('已证PN/LID按已有对象配置稳定选展示来源，header双向变化不丢PN或LID设置',()=>{
  const phone=chat('15550000000','c.us').__x_id,lid=chat().__x_id;
  for(const [keys,expected]of [[{},phone._serialized],[{[phone._serialized]:'unknown'},phone._serialized],[{[lid._serialized]:'unknown'},lid._serialized],[{[phone._serialized]:'private',[lid._serialized]:'private'},phone._serialized]]){
    for(const headerPhone of [false,true,false]){
      const h=fixture(),model=headerPhone?chat('15550000000','c.us'):chat();
      model.__x_contact={phoneNumber:phone};const other=headerPhone?chat():chat('15550000000','c.us');other.__x_contact={phoneNumber:phone};bind(h.header,model);bind(h.row,other);
      nativeMessage(h,{peer:phone});const value=h.read();assert.equal(value.state,'matched');assert.equal(sourceId(value.messages[0],keys),expected);
      assert.equal(value.id,headerPhone?phone._serialized:lid._serialized,'UI/send identity retains the raw header id');
    }
  }
});
test('header迟到才确认配置alias时新事实覆盖旧默认来源，未配置alias不重定已处理消息',()=>{
  const lid='12345@lid',pn='15550000000@c.us';
  assert.equal(sourceId({aliases:[lid]}, {[pn]:'unknown'}),lid,'without native alias evidence the stored phone key must not be guessed');
  assert.equal(sourceId({aliases:[lid,pn]}, {[pn]:'unknown'},lid),pn,'a newly confirmed explicit phone policy supersedes the earlier default route');
  assert.equal(sourceId({aliases:[lid,pn]}, {[lid]:'unknown'},pn),lid,'the reverse shape also respects an existing LID policy');
  assert.equal(sourceId({aliases:[lid,pn]}, {},lid),lid,'an equivalent account-default alias change must not repeat an existing request');
});

test('全集合中一个系统占位或缺加载标记仅影响未读前沿，不移除有效逐条元数据',()=>{
  const h=fixture();h.model.msgs._models.push({type:'public-system-placeholder'});delete h.model.msgs.msgLoadState.__x_contextLoaded;
  nativeMessage(h);const value=h.read();assert.equal(value.collection.state,'unavailable');assert.equal(value.messages.length,1);
});

test('确实不同peer的行和损坏的一行不冒充header，也不会清空其它正常来信',()=>{
  const h=fixture();nativeMessage(h,{id:'PUBLIC-GOOD'});nativeMessage(h,{id:'PUBLIC-FOREIGN',peer:chat('99999').__x_id});
  const broken=nativeMessage(h,{id:'PUBLIC-BROKEN',publicFields:true});Object.defineProperty(broken.model,'t',{get(){throw Error('public disposed model');}});
  const value=h.read();assert.equal(value.messages.length,1);assert.equal(value.messages[0].messageId,'PUBLIC-GOOD');
});

test('原生组件只有MsgKey时复用本次集合中的完整消息，坏system项不拖住它',()=>{
  const h=fixture(),message=nativeMessage(h,{property:'msgKey'});
  h.model.msgs._models.push({type:'public-system-placeholder'},message.model);
  Object.defineProperty(message.row,'__reactProps$public',{value:{msgKey:message.key}});
  const result=h.read();assert.equal(result.collection.state,'unavailable');assert.equal(result.messages.length,1);assert.equal(result.messages[0].timestamp,message.model.__x_t);assert.equal(result.messages[0].nativeMessageId,message.key.id);
});

test('原生MsgKey没有完整model时保留稳定来源，时间未知交给展示侧手译策略',()=>{
  const h=fixture({selected:false}),message=nativeMessage(h,{property:'msgKey'});
  Object.defineProperty(message.row,'__reactProps$public',{value:{msgKey:message.key}});
  const result=h.read();assert.equal(result.messages.length,1);assert.equal(result.messages[0].timestamp,null);assert.equal(result.messages[0].star,false);assert.equal(result.messages[0].nativeRemoteId,'12345@lid');
});

test('群限时逐条读取当前消息期限，不以群开关推断现有消息',()=>{
  const h=fixture({model:chat('12345','g.us')});
  const timer=nativeMessage(h,{id:'TIMER',timestamp:1000}),normal=nativeMessage(h,{id:'NORMAL',timestamp:1000}),unknown=nativeMessage(h,{id:'KEY',property:'msgKey'});
  Object.assign(timer.model,{__x_type:'chat',__x_ephemeralDuration:60,__x_expiredTimestamp:1080});
  Object.assign(normal.model,{__x_type:'chat',__x_ephemeralSettingTimestamp:1000});
  Object.defineProperty(unknown.row,'__reactProps$public',{value:{msgKey:unknown.key}});
  const groupMessages=h.read().messages;
  const start=source.indexOf('function whatsappGroupLifetime('),end=source.indexOf('\nfunction messagePolicy(',start);
  const lifetime=metadata=>plain(vm.runInNewContext(source.slice(start,end)+'\nwhatsappGroupLifetime(metadata)',{metadata}));
  assert.deepEqual(lifetime(groupMessages.find(m=>m.messageId==='TIMER')),{ephemeral:true,expiresAt:1080000});
  assert.deepEqual(lifetime(groupMessages.find(m=>m.messageId==='NORMAL')),{});
  assert.deepEqual(lifetime(groupMessages.find(m=>m.messageId==='KEY')),{ephemeral:true});
  delete timer.model.__x_expiredTimestamp;
  assert.equal(lifetime(h.read().messages.find(m=>m.messageId==='TIMER')).expiresAt,1060000);
  timer.model.__x_kicState='KEPT';
  assert.deepEqual(lifetime(h.read().messages.find(m=>m.messageId==='TIMER')),{ephemeral:true});
  timer.model.__x_type='image';
  assert.deepEqual(lifetime(h.read().messages.find(m=>m.messageId==='TIMER')),{ephemeral:true,unsupportedEphemeral:true});
});

test('草稿只在同一群的原生 groupMetadata 明确关闭两个计时器时允许缓存',()=>{
  const h=fixture({model:chat('12345','g.us')});
  h.model.__x_ephemeralDuration=0;
  assert.equal(h.read(true).groupExpiryDisabled,undefined);
  const group=h.model.__x_groupMetadata={__x_id:h.model.__x_id,__x_ephemeralDuration:0};
  assert.equal(h.read(true).groupExpiryDisabled,true);
  group.__x_afterReadDuration=15;
  assert.equal(h.read(true).groupExpiryDisabled,undefined);
  delete group.__x_afterReadDuration;group.__x_id=chat('23456','g.us').__x_id;
  assert.equal(h.read(true).groupExpiryDisabled,undefined);
});
test('释放中的header或集合getter只暂停发送与未读，不清空正常原生消息来源',()=>{
  for(const where of ['header','collection']){
    const h=fixture();nativeMessage(h);
    if(where==='header'){
      const disposed={};Object.defineProperty(disposed,'id',{get(){throw Error('public disposed header');}});bind(h.header,disposed);
    }else Object.defineProperty(h.model,'msgs',{get(){throw Error('public disposed collection');}});
    const value=h.read();assert.equal(value.messages.length,1,where);assert.equal(value.messages[0].nativeRemoteId,'12345@lid');
  }
});

test('发送身份轻读每次核对原生header及selected，重复边界不枚举完整消息集合',()=>{
  const h=fixture();let reads=0;
  for(let index=0;index<1000;index++){
    const key={id:'PUBLIC-'+index,fromMe:false,remote:h.model.__x_id};
    h.model.msgs._models.push({get id(){reads++;return key;}});
  }
  for(let index=0;index<8;index++)assert.deepEqual(h.read(true),{state:'matched',id:'12345@lid',type:'private'});
  assert.equal(reads,0,'draft/prepare/commit identity checks must not traverse historical models');
  const complete=h.read();assert.equal(complete.collection.state,'ready');assert.equal(complete.collection.ids.length,1000);assert.equal(reads,1000,'the message scan still verifies every collection entry');
  const other=chat('99999');bind(h.header,other);assert.equal(h.read(true).state,'conflict');
  bind(h.row,other);assert.equal(h.read(true).id,'99999@lid');assert.equal(reads,1000,'fresh peer changes do not need a historical rescan');
});

test('身份轻读保留alias冲突和现代消息检查，不从陈旧DOM回退授权',()=>{
  const h=fixture(),phone=chat('15550000000','c.us').__x_id,selected=chat('15550000000','c.us');
  h.model.__x_contact={phoneNumber:phone};bind(h.row,selected);assert.equal(h.read(true).state,'matched');
  delete h.model.__x_contact;assert.equal(h.read(true).state,'conflict','native alias removal is observed on the next boundary');
  const absent=fixture({selected:false});bind(absent.header,null);nativeMessage(absent);absent.main.attributes['data-id']='false_12345@lid_PUBLIC-MESSAGE';
  assert.equal(absent.read(true).state,'incomplete','native row evidence cannot be mistaken for an absent modern adapter');
});

test('完整消息扫描发现等长度中间替换、归属冲突及加载状态变化，不依赖首尾或数量缓存',()=>{
  const h=fixture(),entries=['FIRST','MIDDLE','LAST'].map(id=>nativeMessage(h,{id}));
  h.model.msgs._models.push(...entries.map(value=>value.model));assert.deepEqual(h.read().collection.ids.map(value=>value.id),['FIRST','MIDDLE','LAST']);
  const replacement=nativeMessage(h,{id:'REPLACED',timestamp:12345});h.model.msgs._models[1]=replacement.model;
  Object.defineProperty(replacement.row,'__reactProps$public',{value:{msgKey:replacement.key}});
  let result=h.read();assert.deepEqual(result.collection.ids.map(value=>value.id),['FIRST','REPLACED','LAST']);assert.equal(result.messages.find(value=>value.nativeMessageId==='REPLACED').timestamp,12345);
  replacement.key.remote=chat('99999').__x_id;result=h.read();assert.equal(result.collection.state,'unavailable');assert.ok(!result.messages.some(value=>value.nativeMessageId==='REPLACED'));
  replacement.key.remote=h.model.__x_id;h.model.msgs.msgLoadState.__x_isLoadingRecentMsgs=true;assert.equal(h.read().collection.state,'loading');
  h.model.msgs.msgLoadState.__x_isLoadingRecentMsgs=false;assert.equal(h.read().collection.state,'ready');
});
