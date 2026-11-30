'use strict';
const path=require('node:path');
const {Worker}=require('node:worker_threads');

const MAX_SOURCE_BYTES=3*1024*1024;
function moduleURL(value) {
  if(typeof value!=='string'||value.length>300)throw new Error('Telegram module URL is invalid');
  const url=new URL(value);
  if(url.origin!=='https://web.telegram.org'||!/^\/a\/assets\/(?:InputText|animatedAssets|folderManager|Checkbox)-[A-Za-z0-9_-]+\.js$/.test(url.pathname)||url.search||url.hash||url.username||url.password)throw new Error('Telegram module URL is not a declared native module');
  return url.href;
}

async function readSource(response) {
  if(!response.ok)throw new Error(`Telegram module HTTP ${response.status}`);
  if(Number(response.headers.get('content-length'))>MAX_SOURCE_BYTES)throw new Error('Telegram module exceeds source limit');
  if(!response.body)throw new Error('Telegram module body is missing');
  const reader=response.body.getReader(),chunks=[];let size=0;
  try {
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_SOURCE_BYTES)throw new Error('Telegram module exceeds source limit');chunks.push(Buffer.from(value));}
  } finally {await reader.cancel();reader.releaseLock();}
  return Buffer.concat(chunks,size).toString('utf8');
}

class TelegramModuleService {
  constructor(){this.contracts=new Map();this.workers=new Set();this.controllers=new Set();this.closed=false;}
  resolve(value,fetcher) {
    const url=moduleURL(value);
    if(this.closed)return Promise.reject(new Error('Telegram module discovery is closed'));
    const known=this.contracts.get(url);
    if(known)return known;
    const task=this.discover(url,fetcher);
    this.contracts.set(url,task);
    // Failed downloads/contracts are retryable from the existing explicit recheck.
    task.catch(()=>{if(this.contracts.get(url)===task)this.contracts.delete(url);});
    if(this.contracts.size>16)this.contracts.delete(this.contracts.keys().next().value);
    return task;
  }
  async discover(url,fetcher) {
    const controller=new AbortController();this.controllers.add(controller);
    const timeout=setTimeout(()=>controller.abort(),15000);
    let source;
    try {source=await readSource(await fetcher(url,{credentials:'omit',cache:'force-cache',redirect:'error',signal:controller.signal}));}
    finally {clearTimeout(timeout);this.controllers.delete(controller);}
    if(this.closed)throw new Error('Telegram module discovery is closed');
    return new Promise((resolve,reject)=>{
      const kind=/^\/a\/assets\/(?:folderManager|Checkbox)-/.test(new URL(url).pathname)?'unread':'store';
      const worker=new Worker(path.join(__dirname,'telegram-module-worker.cjs'),{workerData:{source,kind}});
      this.workers.add(worker);let finished=false;
      const finish=(error,result)=>{if(finished)return;finished=true;clearTimeout(timer);this.workers.delete(worker);void worker.terminate();if(error)reject(error);else resolve(result);};
      const timer=setTimeout(()=>finish(new Error('Telegram module analysis timed out')),10000);
      worker.once('message',result=>finish(result.ok?null:Object.assign(new Error(result.message),{code:result.code}),result.contract));
      worker.once('error',error=>finish(error));
      worker.once('exit',code=>{if(!finished)finish(new Error(`Telegram module analysis exited (${code})`));});
    });
  }
  close(){this.closed=true;for(const controller of this.controllers)controller.abort();for(const worker of this.workers)void worker.terminate();this.contracts.clear();}
}

function registerTelegramModuleIPC({ipcMain,service,recordFor,getPlatform,isClosing=()=>false}) {
  ipcMain.handle('free:telegram:module-contract',async(event,value)=>{
    const record=recordFor(event),contents=record?.view.webContents,frame=event.senderFrame;
    const denied=()=>({ok:false,code:'native-contract-unavailable',reason:'Telegram account or page changed'});
    const valid=()=>!isClosing()&&recordFor(event)===record&&!!contents&&!contents.isDestroyed()&&event.sender===contents&&frame===contents.mainFrame&&getPlatform(record)==='telegram-z'&&/^https:\/\/web\.telegram\.org\/a\//.test(frame.url);
    if(!valid())return denied();
    const revision=record.navigationRevision??0;
    try {
      const url=moduleURL(value),contract=await service.resolve(url,(target,options)=>contents.session.fetch(target,options));
      if(!valid()||(record.navigationRevision??0)!==revision)return denied();
      return {ok:true,url,...contract};
    } catch(error) {
      return {ok:false,code:error.code==='TELEGRAM_CONTRACT_UNSUPPORTED'?'native-contract-unavailable':'native-module-load-failed',reason:String(error.message).slice(0,200)};
    }
  });
}

module.exports={TelegramModuleService,registerTelegramModuleIPC,moduleURL,readSource,MAX_SOURCE_BYTES};
