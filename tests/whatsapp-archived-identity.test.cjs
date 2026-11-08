'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8');
const begin=source.indexOf('function readWhatsAppIdentityInMainWorld()'),end=source.indexOf('\nfunction whatsappModelIdentity()',begin);
assert.ok(begin>=0&&end>begin);
const reader=source.slice(begin,end),plain=value=>JSON.parse(JSON.stringify(value));
const policyBegin=source.indexOf('function whatsappMessageSourceId('),policyEnd=source.indexOf('\nfunction detectContext()',policyBegin),policyReader=source.slice(policyBegin,policyEnd);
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
  return {body,pane,archive,main,header,messages,row,model,document,read:()=>plain(vm.runInNewContext(reader+'\nreadWhatsAppIdentityInMainWorld()',{document}))};
}
function matched(h,id='12345@lid',type='private'){
  const result=h.read();assert.equal(result.state,'matched');assert.equal(result.id,id);assert.equal(result.type,type);
  assert.deepEqual(result.collection,{state:'ready',noEarlier:true,ids:[]});return result;
}
function refused(h){const result=h.read();assert.notEqual(result.state,'matched');assert.equal(result.id,undefined);return result;}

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
test('释放中的header或集合getter只暂停发送与未读，不清空正常原生消息来源',()=>{
  for(const where of ['header','collection']){
    const h=fixture();nativeMessage(h);
    if(where==='header'){
      const disposed={};Object.defineProperty(disposed,'id',{get(){throw Error('public disposed header');}});bind(h.header,disposed);
    }else Object.defineProperty(h.model,'msgs',{get(){throw Error('public disposed collection');}});
    const value=h.read();assert.equal(value.messages.length,1,where);assert.equal(value.messages[0].nativeRemoteId,'12345@lid');
  }
});
