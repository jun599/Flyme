'use strict';

// Self-contained fixed page-world action. It is serialized by the trusted host;
// the website is never given Node, a path, a module name or arbitrary code.
async function runWhatsAppTool(input) {
  const result=(code,extra={})=>({ok:false,code,processed:0,...extra});
  const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
  if(!object(input)||Object.keys(input).some(key=>!['command','ownerId','phone','targetId'].includes(key))||!['quick-chat','mark-read-plan','mark-read-one'].includes(input.command))return result('invalid-tool');
  const own=(value,key)=>value&&(typeof value==='object'||typeof value==='function')?Object.getOwnPropertyDescriptor(value,key):null;
  const read=(value,key)=>{let at=value;for(let depth=0;at&&depth<8;depth++,at=Object.getPrototypeOf(at)){const descriptor=own(at,key);if(descriptor)return Object.hasOwn(descriptor,'value')?descriptor.value:typeof descriptor.get==='function'?Reflect.apply(descriptor.get,value,[]):undefined;}return undefined;};
  const owner=()=>{try{let raw=Storage.prototype.getItem.call(localStorage,'last-wid-md');try{raw=JSON.parse(raw);}catch{}const match=typeof raw==='string'&&raw.match(/^(\d{1,64})(?::\d{1,6})?@(c\.us|s\.whatsapp\.net|lid)$/);return match?match[1]+'@'+(match[2]==='s.whatsapp.net'?'c.us':match[2]):'';}catch{return '';}};
  const current=()=>location.origin==='https://web.whatsapp.com'&&typeof input.ownerId==='string'&&!!input.ownerId&&owner()===input.ownerId;
  if(!current())return result('scope-changed');
  const loader=own(window,'require')?.value||own(window,'importFn')?.value;
  if(typeof loader!=='function')return result('module-unavailable');
  const load=name=>Reflect.apply(loader,window,[name]);
  let attempted=false;
  try {
    if(input.command==='quick-chat'){
      // The original ordinary-WA callback appends @c.us even to the generic
      // dialog's @username input. Current username resolution is unconfirmed.
      if(typeof input.phone!=='string'||!/^\d{1,64}$/.test(input.phone))return result('phone-unconfirmed');
      const action=load('WAWebPhoneNumberContactAction'),factory=load('WAWebWidFactory'),open=own(action,'handleOpenChat')?.value,create=own(factory,'createWid')?.value;
      if(typeof open!=='function'||typeof create!=='function')return result('module-unavailable');
      const wid=Reflect.apply(create,factory,[input.phone+'@c.us']);
      if(!current())return result('scope-changed');
      attempted=true;await Reflect.apply(open,action,[null,wid,true]);
      return{ok:true,requested:true,processed:1};
    }
    const collection=read(load('WAWebChatCollection'),'ChatCollection'),models=read(collection,'_models');
    if(!Array.isArray(models)||models.length>10000)return result('models-unconfirmed');
    const idOf=chat=>{const id=read(chat,'id')??read(chat,'__x_id');if(typeof id==='string')return id;const user=read(id,'user'),server=read(id,'server'),serialized=read(id,'_serialized');if(typeof user!=='string'||typeof server!=='string'||serialized!==undefined&&serialized!==user+'@'+server)return '';return user+'@'+server;};
    const validId=id=>typeof id==='string'&&id.length<=256&&/^[^@\u0000-\u0020\u007f]+@[^@\u0000-\u0020\u007f]+$/.test(id);
    const unread=chat=>{
      const value=read(chat,'__x_unreadCount')??read(chat,'unreadCount');
      // Match the unread badge's native-model contract. WA's plain sentinel
      // placeholders are not unread chats; do not coerce arbitrary objects.
      if(value&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype&&Reflect.ownKeys(value).length===1&&typeof own(value,'sentinel')?.value==='string')return false;
      if(!Number.isSafeInteger(value)||Math.abs(value)>10000000)throw Error('unread-shape');
      return value!==0;
    };
    if(input.command==='mark-read-plan'){
      const targets=[],seen=new Set();for(const chat of models){if(!unread(chat))continue;const id=idOf(chat);if(!validId(id)||seen.has(id))return result('models-unconfirmed');seen.add(id);targets.push(id);}
      if(!current())return result('scope-changed');
      return{ok:true,targets};
    }
    if(!validId(input.targetId))return result('invalid-target');
    const targets=models.filter(chat=>idOf(chat)===input.targetId);
    if(targets.length>1)return result('models-unconfirmed');
    if(!targets.length||!unread(targets[0]))return{ok:true,processed:0,skipped:true};
    const commands=read(load('WAWebCmd'),'Cmd'),state=load('WAWebStateUtils'),mark=read(commands,'markChatUnread'),unproxy=own(state,'unproxy')?.value;
    if(typeof mark!=='function'||typeof unproxy!=='function')return result('module-unavailable');
    const chat=Reflect.apply(unproxy,state,[targets[0]]);
    if(!current())return result('scope-changed');
    attempted=true;await Reflect.apply(mark,commands,[chat,false]);
    return{ok:true,processed:1,skipped:false};
  }catch{return result('native-action-failed',{uncertain:attempted});}
}
module.exports={runWhatsAppTool};
