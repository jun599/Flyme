'use strict';
// The separate event-contract scenario leaves the fallback scenario reproducible.
const base=require('./dense-groups-performance.cjs');
function installEvents(account){
  if(!account.platform.startsWith('whatsapp'))return;
  const {groups,collection}=window.__denseGroups,log=window.__smp.dense,handlers=new Map();
  groups[0].id._serialized=String(91000+account.slot)+'@g.us';
  Object.assign(log,{eventCollectionContract:true,activeSubscriptions:0,subscriptionsAdded:0,subscriptionsRemoved:0,emittedChangeEvents:0,modelVisits:0});
  for(const group of groups){let archive=group.archive;Object.defineProperty(group,'archive',{enumerable:true,get(){log.modelVisits++;return archive;},set(value){archive=value;}});}
  collection.on=function(name,callback){const list=handlers.get(name)||[];list.push(callback);handlers.set(name,list);log.activeSubscriptions++;log.subscriptionsAdded++;};
  collection.off=function(name,callback){const list=handlers.get(name)||[],remaining=list.filter(value=>value!==callback),removed=list.length-remaining.length;handlers.set(name,remaining);log.activeSubscriptions-=removed;log.subscriptionsRemoved+=removed;};
  collection.emit=function(name,...args){for(const callback of [...(handlers.get(name)||[])])callback(...args);};
  const load=window.require,getters=load('WAWebFrontendChatGetters');
  window.require=name=>{if(name==='WAWebFrontendChatGetters'){window.__smp.loaderCalls[name]=(window.__smp.loaderCalls[name]||0)+1;return getters;}return load(name);};
  const add=window.smp.add;
  window.smp.add=token=>{const result=add(token);for(let index=0;index<8;index++){collection.emit('change:unreadCount',groups[index]);log.emittedChangeEvents++;}return result;};
  window.denseLifecycle={prepare(){window.addEventListener('pagehide',()=>localStorage.setItem('dense-last-pagehide',JSON.stringify({slot:account.slot,activeSubscriptions:log.activeSubscriptions,subscriptionsAdded:log.subscriptionsAdded,subscriptionsRemoved:log.subscriptionsRemoved,emittedChangeEvents:log.emittedChangeEvents})),{once:true});return{activeSubscriptions:log.activeSubscriptions,subscriptionsAdded:log.subscriptionsAdded,subscriptionsRemoved:log.subscriptionsRemoved};}};
}
module.exports=account=>base(account).replace('</body>','<script>('+installEvents.toString()+')('+JSON.stringify(account)+');</script></body>');
