// Self-authored public contract fixture, not Telegram or Free source.
window.fixtureModuleExecutions=(window.fixtureModuleExecutions||0)+1;
const bytes=Uint8Array.of(79,103,103,83,1),callbacks=[],calls=[],cancellations=[],progressRequests=new Map(),actionHandlers={};
let owner={id:'70000001',isSelf:true},list={chatId:'10001',type:'thread',threadId:-1},media={mediaType:'voice',id:'87654321',size:5};
let message={id:42,chatId:'10001',isOutgoing:false,date:Math.floor(Date.now()/1000)-3600,content:{voice:media}},held=null,mode='ok',removedCallbacks=0;
const global={currentUserId:owner.id,auth:{state:'authorizationStateReady'},users:{byId:{[owner.id]:owner,'10001':{id:'10001'}}},chats:{byId:{'10001':{id:'10001',type:'chatTypePrivate'}},lastMessageIds:{all:{'10001':42}}},messages:{byChatId:{'10001':{byId:{42:message}}}}};
Object.defineProperty(global,'byTabId',{get(){return {fixture:{messageLists:[list]}};}});
for(const key of ['sessionData','authKey','contacts','text'])Object.defineProperty(global,key,{get(){throw Error('Unexpected private-field read');}});
function getGlobal(){return global;}
function addActionHandler(name,listener){(actionHandlers[name]||(actionHandlers[name]=[])),actionHandlers[name].push(listener);}
function unused(){throw Error('No public fixture write API');}
function createFacade(){return {getGlobal,setGlobal:unused,getActions:unused,getPromiseActions:unused,addActionHandler,withGlobal:unused,execAfterActions:unused};}
const facade=createFacade(),Xp=facade.getGlobal,qp=facade.addActionHandler;
function currentTab(){return 'fixture';}
function selectTab(value,...[tab=currentTab()]){return value.byTabId[tab];}
function Po(value,...[tab=currentTab()]){let {messageLists}=selectTab(value,tab);if(messageLists.length)return messageLists[messageLists.length-1];}
let clockOffset=0;
function wf(){return Math.floor(Date.now()/1000)+clockOffset;}
function messages(value,chatId){return value.messages.byChatId[chatId]?.byId;}
export function Eo(value,chatId,id){let records=messages(value,chatId);return records?records[id]:void 0;}
export function Vr(value){return value.content.voice;}
export function wr(value){return value.content.audio;}
function documentHash(value,target){let hash=`document${value.id}`;switch(target){case 'download':return `${hash}?download`;default:return hash;}}
export function br(value,target){switch(value.mediaType){case 'photo':return unused(value,target);case 'video':return unused(value,target);case 'document':return unused(value,target);case 'audio':return documentHash(value,target);case 'voice':return documentHash(value,target);case 'sticker':return unused(value,target);case 'webDocument':return unused(value);default:return;}}
function result(){return {dataBlob:new Blob([bytes],{type:mode==='mime'?'text/html':'audio/ogg'}),mimeType:mode==='mime'?'text/html':'audio/ogg',fullSize:mode==='size'?6:5,arrayBuffer:undefined};}
async function download(name,args,progress){
  if(name!=='downloadMedia'||JSON.stringify(args)!==JSON.stringify({url:'document87654321?download',mediaFormat:0,isHtmlAllowed:false})||typeof progress!=='function')throw Error('Unexpected native callee contract');
  const call={name,args,progress,messageId:calls.length+1};calls.push(call);if(mode!=='queued')progressRequests.set(progress,call);if(mode==='fail')throw Error('Public native download failure');if(mode==='hold'||mode==='queued')return new Promise(resolve=>{call.resolve=()=>resolve(result());call.queued=mode==='queued';if(mode==='hold')held=call;});return result();
}
let ready=true,shared=false;
const deferred=[],worker={postMessage({messageId}){const call=calls.find(call=>call.messageId===messageId);if(!call)throw Error('Unknown progress callback');cancellations.push(call.progress);}};
function local({name,args}){return download(name,...args);}
export function Tu(name,...args){if(!ready&&shared){deferred.push({name,args});return;}return shared?unused({type:'callMethod',name,args}):local({name,args});}
export function Du(progress){progress.isCanceled=true;let {messageId}=progressRequests.get(progress)||{};messageId&&(shared?unused(messageId):worker.postMessage({type:'cancelApiProgress',messageId}));}
export function em(callback){callbacks.push(callback);}
export function tm(callback){let index=callbacks.indexOf(callback);index!==-1&&callbacks.splice(index,1);}
callbacks.splice=function(...args){removedCallbacks++;return Array.prototype.splice.apply(this,args);};
function notify(){callbacks.forEach(callback=>callback(global));}
window.fixture={
  nativeGlobal:()=>global,setMode:value=>{mode=value;},resolve(){const call=held;held=null;call?.resolve?.();if(call)delete call.resolve;},
  progressAt(index){calls[index]?.progress(0.5);},
  resolveAt(index){const call=calls[index];if(held===call)held=null;call?.resolve?.();if(call)delete call.resolve;},
  initializeQueuedWorker(){for(const call of calls)if(call.queued){call.queued=false;progressRequests.set(call.progress,call);call.progress(0.5);call.resolve?.();delete call.resolve;}},
  ownerChange(){global.currentUserId='80000001';notify();},restore(){global.currentUserId=owner.id;global.auth.state='authorizationStateReady';notify();},
  listChange(){list={...list};notify();},mediaChange(){media={...media};message={...message,content:{voice:media}};global.messages.byChatId['10001'].byId[42]=message;notify();},
  stats:()=>({downloads:calls.length,cancellations:cancellations.length,ownCallbacks:cancellations.every(callback=>calls.some(call=>call.progress===callback)),subscribers:callbacks.length,removedCallbacks,moduleExecutions:window.fixtureModuleExecutions,pending:!!held,queued:calls.filter(call=>call.queued).length})
};
window.addEventListener('pagehide',()=>sessionStorage.setItem('public-fixture-voice-dispose',JSON.stringify({subscribers:callbacks.length,removedCallbacks})));
export {Xp,Po,qp,wf};
