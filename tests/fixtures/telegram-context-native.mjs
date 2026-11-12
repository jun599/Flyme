// Self-authored semantic ESM fixture, not Telegram code. No login or RPC API.
window.telegramContextModuleExecutions=(window.telegramContextModuleExecutions||0)+1;
const nativeGlobal=new Proxy({}, {get(_target,key){
  if(key==='byTabId')return {fixture:{messageLists:[window.telegramContextFixture.list]}};
  return window.telegramContextFixture.global[key];
},getOwnPropertyDescriptor(_target,key){const descriptor=Object.getOwnPropertyDescriptor(window.telegramContextFixture.global,key);return descriptor?{...descriptor,configurable:true}:undefined;}});
const actionHandlers={};
function getGlobal(){return nativeGlobal;}
function addActionHandler(name,listener){(actionHandlers[name]||(actionHandlers[name]=[])),actionHandlers[name].push(listener);}
function unused(){throw Error('Context fixture has no writable native store');}
function createFacade(){return {getGlobal,setGlobal:unused,getActions:unused,getPromiseActions:unused,addActionHandler,withGlobal:unused,execAfterActions:unused};}
const facade=createFacade(),Xp=facade.getGlobal,qp=facade.addActionHandler;
function currentTab(){return 'fixture';}
function selectTab(global,...[tab=currentTab()]){return global.byTabId[tab];}
function Po(global,...[tab=currentTab()]){const {messageLists}=selectTab(global,tab);if(messageLists.length)return messageLists[messageLists.length-1];}
let clockOffset=0;
clockOffset={valueOf(){return (window.telegramContextFixture.serverTime?.()??Math.floor(Date.now()/1000))-Math.floor(Date.now()/1000);}};
function wf(){return Math.floor(Date.now()/1000)+clockOffset;}
window.telegramContextFixture.subscribe?.((...args)=>{for(const listener of actionHandlers.apiUpdate||[])listener(...args);});
export {Xp,Po,qp,wf};
