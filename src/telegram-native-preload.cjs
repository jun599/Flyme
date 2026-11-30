'use strict';

function installTelegramNativeReader() {
  if(location.origin!=='https://web.telegram.org'||!location.pathname.startsWith('/a/'))return;
  const key=Symbol.for('flyme.telegram.native.v1');
  if(window[key])return;
  let pending=null,api=null,state='waiting',reason='',moduleHref='';
  const failure=(code,message)=>Object.assign(new Error(message||code),{code});
  const storeAssets=['InputText','animatedAssets'],folderAssets=['folderManager','Checkbox'];
  function declaredModule(names=storeAssets) {
    const declarations=new Map();
    for(const node of document.querySelectorAll('link[rel="modulepreload"][href],script[type="module"][src]')) {
      // The entry HTML declares the native modules. Lazy widget preloads may
      // share their names and carry as="script".
      if(node.getAttribute('as')==='script')continue;
      const value=node.getAttribute('href')||node.getAttribute('src');
      let url;try{url=new URL(value,location.href);}catch{continue;}
      if(url.origin!==location.origin||url.search||url.hash||url.username||url.password)continue;
      const name=/^\/a\/assets\/([A-Za-z]+)-[A-Za-z0-9_-]+\.js$/.exec(url.pathname)?.[1];
      if(!names.includes(name))continue;
      if(!declarations.has(name))declarations.set(name,new Set());
      declarations.get(name).add(url.href);
    }
    const hrefs=declarations.get(names.find(name=>declarations.has(name)));
    if(hrefs?.size!==1)throw failure('native-module-not-declared',hrefs?'Telegram native module declaration is ambiguous':'Telegram native module is not declared yet');
    return [...hrefs][0];
  }
  async function resolveModule(pattern) {
    const url=declaredModule(pattern),contract=await window.__flymeTelegramModules.discover(url);
    if(!contract?.ok)throw failure(contract?.code||'native-contract-unavailable',contract?.reason);
    if(url!==declaredModule(pattern))throw failure('native-module-not-declared','Telegram module declaration changed');
    let namespace;try{namespace=await import(url);}catch{throw failure('native-module-load-failed','Telegram native module could not load');}
    if(url!==declaredModule(pattern))throw failure('native-module-not-declared','Telegram module declaration changed');
    return {url,contract,namespace};
  }
  async function discover() {
    const {url,contract,namespace}=await resolveModule(storeAssets);
    const exports=contract.exports,capabilities={context:false,arrivals:false,voice:false,jobs:false},unavailable={...contract.unavailable};
    if(typeof namespace[exports.getGlobal]!=='function')throw failure('native-contract-unavailable','Telegram native export getGlobal is missing');
    const result={getGlobal:namespace[exports.getGlobal].bind(namespace)};
    const groups={jobs:['getActions','addActionHandler','callApi','subscribe','unsubscribe'],context:['getCurrentList'],arrivals:['addActionHandler'],voice:['getMessage','getVoice','getAudio','getMediaHash','callApi','cancelProgress','subscribe','unsubscribe']};
    for(const [capability,names]of Object.entries(groups)){
      if(contract.capabilities[capability]!==true)continue;
      if(capability==='voice'&&!capabilities.context){unavailable.voice='Telegram native context is unavailable';continue;}
      const missing=names.find(name=>typeof namespace[exports[name]]!=='function');
      if(missing){unavailable[capability]=`Telegram native export ${missing} is missing`;continue;}
      for(const name of names)result[name]=namespace[exports[name]].bind(namespace);
      capabilities[capability]=true;
    }
    result.capabilities=Object.freeze(capabilities);result.unavailable=Object.freeze(unavailable);
    moduleHref=url;state='ready';reason='';api=Object.freeze(result);return api;
  }
  const reader=Object.freeze({
    async loadUnread(){
      const {contract,namespace}=await resolveModule(folderAssets);
      const getter=namespace[contract.exports.getUnreadCounters];
      if(typeof getter!=='function')throw failure('native-contract-unavailable','Telegram native folder counters are missing');
      return getter.bind(namespace);
    },
    load(){
      if(api){try{if(declaredModule()===moduleHref)return Promise.resolve(api);}catch(error){return Promise.reject(error);}api=null;}
      if(pending)return pending;
      state='loading';
      pending=discover().catch(error=>{state='unavailable';reason=error.code||'native-contract-unavailable';throw error;}).finally(()=>{pending=null;});
      return pending;
    },
    status:()=>({state,reason})
  });
  Object.defineProperty(window,key,{value:reader});
}

(function startTelegramNativeReader(){
  const {contextBridge,ipcRenderer}=require('electron');
  if(process.isMainFrame===false||window.top!==window||location.origin!=='https://web.telegram.org'||!location.pathname.startsWith('/a/'))return;
  contextBridge.exposeInMainWorld('__flymeTelegramModules',{discover:url=>ipcRenderer.invoke('free:telegram:module-contract',url)});
  contextBridge.executeInMainWorld({func:installTelegramNativeReader});
})();
