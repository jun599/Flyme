// Authored semantic fixture, not Telegram/Free code. Contract source:
// output/telegram-a-tasks-20261115/src/api/gramjs/methods/messages.ts
// sendMessageLocal(params) => Promise<ApiMessage>; sendMessage(params, progress)
// => Promise<void>. ApiAttachment shape: src/api/types/misc.ts in that snapshot.
// Native global/facade/dispatcher shape is parsed by the production AST reader.
const owner='70000001',groupA='-1009007199254740993',groupB='-1009007199254740995';
const handlers={},callbacks=[],calls=[],locals=[],sent=[],settled=[],incoming=[],gates=[];
let localSequence=0,incomingSequence=100,currentList={chatId:groupA,type:'thread',threadId:-1};
const nativeGlobal={currentUserId:owner,auth:{state:'authorizationStateReady'},isLoggingOut:false,isInited:true,connectionState:'connectionStateReady',users:{byId:{[owner]:{id:owner,isSelf:true,firstName:'Public fixture owner'}}},chats:{byId:{[groupA]:{id:groupA,type:'chatTypeSuperGroup',title:'Public group A',accessHash:'91000001',isNotJoined:false,isForbidden:false,isRestricted:false},[groupB]:{id:groupB,type:'chatTypeSuperGroup',title:'Public group B',accessHash:'91000002',isNotJoined:false,isForbidden:false,isRestricted:false}},listIds:{active:[],archived:[]},isFullyLoaded:{active:false,archived:false},lastMessageIds:{all:{}},notifyExceptionById:{}},chatFolders:{orderedIds:[0]},settings:{notifyDefaults:{groups:{hasSound:true}}},messages:{byChatId:{[groupA]:{byId:{}},[groupB]:{byId:{}}}},byTabId:{public:{messageLists:[currentList]}}};
function requirePublic(value,label){if(!value)throw Error('Public TGA contract: '+label);}
function getGlobal(){return nativeGlobal;}
function getActions(){return actions;}
function addActionHandler(name,listener){(handlers[name]||(handlers[name]=[])),handlers[name].push(listener);}
function unused(){throw Error('Unsupported authored native API');}
function createFacade(){return {getGlobal,setGlobal:unused,getActions,getPromiseActions:getActions,addActionHandler,withGlobal:unused,execAfterActions:unused};}
const facade=createFacade(),publicGlobal=facade.getGlobal,publicActions=facade.getPromiseActions,publicObserver=facade.addActionHandler;
function currentTab(){return 'public';}
function selectTab(value,...[tab=currentTab()]){return value.byTabId[tab];}
function publicList(value,...[tab=currentTab()]){const {messageLists}=selectTab(value,tab);if(messageLists.length)return messageLists[messageLists.length-1];}
let clockOffset=0;
function publicClock(){return Math.floor(Date.now()/1000)+clockOffset;}
function publicSubscribe(callback){callbacks.push(callback);}
function publicUnsubscribe(callback){const index=callbacks.indexOf(callback);index!==-1&&callbacks.splice(index,1);}
function notify(){callbacks.forEach(callback=>callback(nativeGlobal));}
function update(value){for(const callback of handlers.apiUpdate||[])callback(nativeGlobal,actions,value);notify();}
const actions={async loadAllChats({listType}){requirePublic(['active','archived'].includes(listType),'dialog list type');calls.push({method:'loadAllChats',listType});nativeGlobal.chats.listIds[listType]=listType==='active'?[groupA,groupB]:[];nativeGlobal.chats.isFullyLoaded[listType]=true;notify();}};
function gate(stage,chatId){const match=gates.find(value=>!value.entered&&value.stage===stage&&value.chatId===chatId);if(!match)return Promise.resolve();match.entered=true;return new Promise(resolve=>{match.resolve=()=>{match.released=true;resolve();};});}
function attachmentInfo(attachment){if(!attachment)return null;return {name:attachment.filename,type:attachment.mimeType,size:attachment.size,width:attachment.quick?.width,height:attachment.quick?.height};}
async function nativeCall(name,params,progress){
  requirePublic(['sendMessageLocal','sendMessage'].includes(name),'callApi name '+name);
  const chat=params?.chat,chatId=chat?.id;requirePublic(typeof chatId==='string'&&[groupA,groupB].includes(chatId),'exact string chat id');requirePublic(chat===nativeGlobal.chats.byId[chatId],'captured native chat object');
  calls.push({method:name,chatId,text:params.text||'',media:attachmentInfo(params.attachment),owner:nativeGlobal.currentUserId});
  if(name==='sendMessageLocal'){
    await gate('local',chatId);
    const id=1000+(++localSequence)/1000,content={...(params.text?{text:{text:params.text}}:{}),...(params.attachment?{photo:{id:'public-photo-'+localSequence,blobUrl:params.attachment.blobUrl,sizes:[]}}:{})};
    const message={id,chatId,senderId:nativeGlobal.currentUserId,isOutgoing:true,date:publicClock(),content};
    nativeGlobal.messages.byChatId[chatId].byId[id]=message;nativeGlobal.chats.lastMessageIds.all[chatId]=id;
    locals.push({id,chatId,text:params.text||'',media:attachmentInfo(params.attachment),owner:nativeGlobal.currentUserId});update({'@type':'newMessage',id,chatId,message});return message;
  }
  requirePublic(params.localMessage===nativeGlobal.messages.byChatId[chatId].byId[params.localMessage?.id],'captured local message');requirePublic(params.localMessage.senderId===nativeGlobal.currentUserId,'captured sender');requirePublic(typeof progress==='function','progress callback');
  const record={id:params.localMessage.id,chatId,text:params.text||'',media:attachmentInfo(params.attachment),owner:nativeGlobal.currentUserId};
  if(params.attachment){const attachment=params.attachment,blob=attachment.blob||await(await fetch(attachment.blobUrl)).blob();requirePublic(blob instanceof Blob&&blob.size===attachment.size,'real transferred Blob');requirePublic(attachment.mimeType==='image/png'&&attachment.quick?.width===1&&attachment.quick?.height===1,'decoded public PNG');const bytes=new Uint8Array(await blob.arrayBuffer());requirePublic(bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71,'actual PNG content');}
  sent.push(record);progress(0.5);await gate('send',chatId);settled.push({...record});progress(1);
  // Official sendMessage resolves void. A synthetic truthy return would conceal
  // a production assumption about this API and is deliberately not provided.
}
let ready=true,shared=false;
const deferred=[];
function local({name,args}){return nativeCall(name,...args);}
function publicApi(name,...args){if(!ready&&shared){deferred.push({name,args});return;}return shared?unused({type:'callMethod',name,args}):local({name,args});}
function hold(chatId,stage='send'){requirePublic([groupA,groupB].includes(chatId),'gate target');const value={id:'public-gate-'+(gates.length+1),stage,chatId,entered:false,released:false};gates.push(value);return value.id;}
window.fixture={
  hold:chatId=>hold(chatId),holdLocal:chatId=>hold(chatId,'local'),release(id){const value=gates.find(value=>value.id===id);requirePublic(value?.entered&&!value.released,'gate entered once');value.resolve();delete value.resolve;},
  selectChat(chatId){requirePublic([groupA,groupB].includes(chatId),'selected group');currentList={chatId,type:'thread',threadId:-1};nativeGlobal.byTabId.public.messageLists=[currentList];document.querySelector('#current-chat').textContent=nativeGlobal.chats.byId[chatId].title;notify();return chatId;},
  incoming(chatId){requirePublic([groupA,groupB].includes(chatId),'incoming group');const id=++incomingSequence,message={id,chatId,senderId:'70000009',isOutgoing:false,date:publicClock(),content:{text:{text:'Public incoming '+id}}};nativeGlobal.messages.byChatId[chatId].byId[id]=message;incoming.push({chatId,id});update({'@type':'updateMessage',id,chatId,message,isFull:true,isFromNew:true});return id;},
  identity(id){requirePublic(/^[1-9]\d*$/.test(id),'public owner');nativeGlobal.auth.state='authorizationStateWaitPhoneNumber';update({'@type':'updateAuthorizationState',authorizationState:'authorizationStateWaitPhoneNumber'});nativeGlobal.currentUserId=id;nativeGlobal.users.byId[id]={id,isSelf:true};nativeGlobal.auth.state='authorizationStateReady';update({'@type':'updateAuthorizationState',authorizationState:'authorizationStateReady'});},
  // locals = native local acceptance; sent = original sendMessage entered;
  // settled = authored sendMessage promise settled, never a server-delivery ACK.
  snapshot(){return{calls:structuredClone(calls),locals:structuredClone(locals),sent:structuredClone(sent),settled:structuredClone(settled),incoming:structuredClone(incoming),gates:gates.map(({resolve,...value})=>({...value})),currentChatId:currentList.chatId,owner:nativeGlobal.currentUserId,subscribers:callbacks.length};}
};
document.querySelector('#fixture-ready').dataset.loaded='yes';
export {publicGlobal,publicActions,publicObserver,publicList,publicClock,publicSubscribe,publicUnsubscribe,publicApi};
