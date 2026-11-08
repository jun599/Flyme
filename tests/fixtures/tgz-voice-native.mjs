// Self-authored public contract fixture, not Telegram or Free source.
window.fixtureModuleExecutions=(window.fixtureModuleExecutions||0)+1;
const bytes=Uint8Array.of(79,103,103,83,1),callbacks=new Set(),calls=[],cancellations=[];
let owner={id:'70000001',isSelf:true},list={chatId:'10001',type:'thread',threadId:-1},media={mediaType:'voice',id:'87654321',size:5};
let message={id:42,chatId:'10001',isOutgoing:false,date:Math.floor(Date.now()/1000)-3600,content:{voice:media}},held=null,mode='ok',removedCallbacks=0;
const global={currentUserId:owner.id,auth:{state:'authorizationStateReady'},users:{byId:{[owner.id]:owner,'10001':{id:'10001'}}},chats:{byId:{'10001':{id:'10001',type:'chatTypePrivate'}},lastMessageIds:{all:{'10001':42}}},messages:{byChatId:{'10001':{byId:{42:message}}}}};
for(const key of ['sessionData','authKey','contacts','text'])Object.defineProperty(global,key,{get(){throw Error('Unexpected private-field read');}});
export function Xp(){return global;}
export function Po(value){if(value!==global)throw Error('global singleton differs');return list;}
export function Eo(value,chatId,id){if(value!==global)throw Error('global singleton differs');return chatId==='10001'&&id===42?message:undefined;}
export function Vr(value){return value.content.voice;}
export function wr(value){return value.content.audio;}
export function br(value,target){if(value!==media||target!=='download')throw Error('unbound native media');return 'document'+value.id+'?download';}
function result(){return {dataBlob:new Blob([bytes],{type:mode==='mime'?'text/html':'audio/ogg'}),mimeType:mode==='mime'?'text/html':'audio/ogg',fullSize:mode==='size'?6:5,arrayBuffer:undefined};}
export async function Tu(name,args,progress){
  if(name!=='downloadMedia'||JSON.stringify(args)!==JSON.stringify({url:'document87654321?download',mediaFormat:0,isHtmlAllowed:false})||typeof progress!=='function')throw Error('Unexpected native callee contract');
  const call={name,args,progress};calls.push(call);if(mode==='fail')throw Error('Public native download failure');if(mode==='hold'||mode==='queued')return new Promise(resolve=>{call.resolve=()=>resolve(result());call.queued=mode==='queued';if(mode==='hold')held=call;});return result();
}
export function Du(progress){const call=calls.find(call=>call.progress===progress);if(!call)throw Error('Cancellation callback does not belong to own request');if(call.queued)return;progress.isCanceled=true;cancellations.push(progress);}
export function em(callback){callbacks.add(callback);}
export function tm(callback){if(callbacks.delete(callback))removedCallbacks++;}
const notify=()=>{for(const callback of [...callbacks])callback(global);};
window.fixture={
  nativeGlobal:()=>global,setMode:value=>{mode=value;},resolve(){const call=held;held=null;call?.resolve?.();if(call)delete call.resolve;},
  progressAt(index){calls[index]?.progress(0.5);},
  resolveAt(index){const call=calls[index];if(held===call)held=null;call?.resolve?.();if(call)delete call.resolve;},
  initializeQueuedWorker(){for(const call of calls)if(call.queued){call.queued=false;call.progress(0.5);call.resolve?.();delete call.resolve;}},
  ownerChange(){global.currentUserId='80000001';notify();},restore(){global.currentUserId=owner.id;global.auth.state='authorizationStateReady';notify();},
  listChange(){list={...list};notify();},mediaChange(){media={...media};message={...message,content:{voice:media}};global.messages.byChatId['10001'].byId[42]=message;notify();},
  stats:()=>({downloads:calls.length,cancellations:cancellations.length,ownCallbacks:cancellations.every(callback=>calls.some(call=>call.progress===callback)),subscribers:callbacks.size,removedCallbacks,moduleExecutions:window.fixtureModuleExecutions,pending:!!held,queued:calls.filter(call=>call.queued).length})
};
window.addEventListener('pagehide',()=>sessionStorage.setItem('public-fixture-voice-dispose',JSON.stringify({subscribers:callbacks.size,removedCallbacks})));
