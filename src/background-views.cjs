'use strict';

// The directory supplies platform order; recently visited platforms take the
// next slot. Account order stays with the owner, never with an ID-prefix sort.
const MAX_PENDING_VIEWS=200; // Same ceiling as Store; never accumulate unbounded abandoned work.
const creationKey=account=>JSON.stringify({id:account.id,platform:account.platform,url:account.url??'',userAgent:account.userAgent??'',proxy:account.proxy??null,isOff:account.isOff===true});
const validId=(value,label)=>{if(typeof value!=='string'||!value.trim())throw new TypeError(label+'必须为非空字符串');return value;};

class BackgroundViews {
  constructor({getPlatforms,getOrderedAccounts,getView,getExisting,isQuitting=()=>false,onError=()=>{},timeoutMs=30000}={}) {
    for(const [name,value]of Object.entries({getPlatforms,getOrderedAccounts,getView,getExisting,isQuitting,onError}))if(typeof value!=='function')throw new TypeError(name+'必须为函数');
    if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>2147483647)throw new TypeError('后台等待时限必须为有效正整数');
    Object.assign(this,{getPlatforms,getOrderedAccounts,getView,getExisting,isQuitting,onError,timeoutMs});
    this.platforms=new Set();this.attempted=new Set();this.versions=new Map();this.readFailures=new Set();this.pending=new Map();
    this.closed=false;this.dirty=false;this.running=null;this.active=null;this.fault=null;this.catalogFailure=false;
  }
  visit(platform) {
    validId(platform,'平台');if(this.closed||this.isQuitting())return;
    // The latest visited platform gets the next background slot. Explicit
    // foreground getView calls remain outside this queue and never wait here.
    this.platforms.delete(platform);this.platforms.add(platform);this.readFailures.delete(platform);this.catalogFailure=false;this.wake();
  }
  reset(id) {
    validId(id,'账号');if(this.closed)return;
    this.versions.set(id,(this.versions.get(id)??0)+1);this.attempted.delete(id);
    this.pending.get(id)?.controller.abort();this.catalogFailure=false;
    this.wake();
  }
  close() {
    if(this.closed)return;
    this.closed=true;this.dirty=false;for(const task of this.pending.values())task.controller.abort();
    this.platforms.clear();this.attempted.clear();this.versions.clear();this.readFailures.clear();this.pending.clear();
    // The owner destroys native views. This scheduler never destroys a view
    // which an explicit foreground action may now be using.
  }
  async idle() {
    if(this.running&&!this.closed){await this.running;return this.idle();}
    if(this.fault)throw this.fault;
  }
  wake() {
    this.dirty=true;if(this.running||this.closed||this.isQuitting())return;
    this.running=Promise.resolve().then(()=>this.drain()).catch(error=>{this.fault=error;}).finally(()=>{
      this.running=null;if(this.dirty&&!this.closed&&!this.isQuitting()&&!this.fault)this.wake();
    });
  }
  report(error,context) {
    try{this.onError(error,context);}catch(reportError){this.fault=reportError;}
  }
  accounts(platform) {
    const accounts=this.getOrderedAccounts(platform);
    if(!Array.isArray(accounts))throw new TypeError('后台账号列表必须为数组');
    return accounts;
  }
  orderedPlatforms() {
    let directory=[];
    if(!this.catalogFailure)try{
      directory=this.getPlatforms();
      if(!Array.isArray(directory))throw new TypeError('后台平台目录必须为数组');
      directory.forEach(platform=>validId(platform,'平台'));
    }catch(error){directory=[];this.catalogFailure=true;this.report(error,{id:null,platform:null});}
    return [...new Set([...this.platforms].reverse().concat(directory))];
  }
  next() {
    if(this.pending.size>=MAX_PENDING_VIEWS)return null;
    for(const platform of this.orderedPlatforms()){
      if(this.readFailures.has(platform))continue;
      let accounts;
      try{accounts=this.accounts(platform);}catch(error){this.readFailures.add(platform);this.report(error,{id:null,platform});continue;}
      for(const account of accounts){
        if(!account||typeof account.id!=='string'||!account.id.trim()||account.platform!==platform||account.isOff===true||this.attempted.has(account.id)||this.pending.has(account.id))continue;
        if(this.getExisting(account.id)){this.attempted.add(account.id);continue;}
        return {id:account.id,platform,key:creationKey(account),version:this.versions.get(account.id)??0};
      }
    }
    return null;
  }
  current(candidate,signal) {
    if(this.closed||this.isQuitting()||signal.aborted||(this.versions.get(candidate.id)??0)!==candidate.version)return false;
    try{
      const account=this.accounts(candidate.platform).find(account=>account?.id===candidate.id&&account.platform===candidate.platform);
      return !!account&&account.isOff!==true&&creationKey(account)===candidate.key;
    }catch(error){if(!this.readFailures.has(candidate.platform)){this.readFailures.add(candidate.platform);this.report(error,{id:candidate.id,platform:candidate.platform});}return false;}
  }
  async drain() {
    while(!this.closed&&!this.isQuitting()&&!this.fault){
      this.dirty=false;const candidate=this.next();if(!candidate||this.fault)return;
      const controller=new AbortController(),isCurrent=()=>this.current(candidate,controller.signal);
      if(!isCurrent())continue;
      const task={controller};this.attempted.add(candidate.id);this.pending.set(candidate.id,task);this.active={id:candidate.id,controller};
      let onAbort,timer;
      const aborted=new Promise(resolve=>{onAbort=()=>resolve({aborted:true});controller.signal.addEventListener('abort',onAbort,{once:true});});
      const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve({timedOut:true}),this.timeoutMs);});
      try{
        // getView must honor signal/isCurrent before effects and after awaits;
        // its promise must settle only after the first page load has settled.
        const work=Promise.resolve().then(()=>{
          if(!isCurrent()||this.getExisting(candidate.id))return null;
          return this.getView(candidate.id,{signal:controller.signal,isCurrent});
        }).then(value=>({value}),error=>({error})).then(outcome=>{
          if(this.pending.get(candidate.id)===task){this.pending.delete(candidate.id);if(!this.closed)this.wake();}
          return outcome;
        });
        const outcome=await Promise.race([work,aborted,timeout]);
        if(outcome.timedOut){
          const current=isCurrent();controller.abort();
          if(current){const error=new Error('后台网页准备超时');error.code='BACKGROUND_VIEW_TIMEOUT';this.report(error,{id:candidate.id,platform:candidate.platform});}
          continue;
        }
        if(outcome.aborted||!isCurrent())continue;
        if(outcome.error)this.report(outcome.error,{id:candidate.id,platform:candidate.platform});
        else if(outcome.value?.error){
          const error=new Error('后台网页首次加载失败');error.code='BACKGROUND_VIEW_LOAD_FAILED';this.report(error,{id:candidate.id,platform:candidate.platform});
        }
      }finally{
        clearTimeout(timer);controller.signal.removeEventListener('abort',onAbort);
        if(this.active?.controller===controller)this.active=null;
      }
    }
  }
}

module.exports={BackgroundViews};
