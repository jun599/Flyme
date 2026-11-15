'use strict';
// Local resource policy, not recovered Free limits. Reserve capacity for sends.
const INCOMING_PRIORITY={manual:0,new:1,history:2};
// Eight later eligible incoming jobs may pass an older one before it takes
// the next incoming slot. Running operations and outgoing reservations stay intact.
const MAX_BYPASSES=8;
class TranslationQueue {
  constructor({limit=8,receivingLimit=6,perAccount=2,pendingLimit=256,onChange=()=>{},now=()=>performance.now()}={}) {
    this.limit=limit;this.receivingLimit=receivingLimit;this.perAccount=perAccount;this.pendingLimit=pendingLimit;this.onChange=onChange;
    this.jobs=new Set();this.waiting=[];this.closed=false;this.draining=false;this.now=now;
    this.measurements=Object.fromEntries(['outgoing',...Object.keys(INCOMING_PRIORITY)].map(kind=>[kind,{completed:0,failed:0,cancelled:0,queueMs:0,serviceMs:0,maxQueueMs:0,maxServiceMs:0}]));
  }
  active(owner,kind) {return [...this.jobs].filter(job=>job.started&&(!owner||job.owner===owner)&&(!kind||job.kind===kind)).length;}
  metrics() {return Object.fromEntries(Object.entries(this.measurements).map(([kind,value])=>[kind,{...value}]));}
  run(owner,kind,operation,{signal,priority='history'}={}) {
    if(!['incoming','outgoing'].includes(kind))return Promise.reject(new Error('翻译队列类别无效'));
    if(!Object.hasOwn(INCOMING_PRIORITY,priority))return Promise.reject(new Error('翻译队列优先级无效'));
    if(this.closed)return Promise.reject(new Error('程序已退出，翻译已取消'));
    if(signal?.aborted)return Promise.reject(signal.reason||new Error('翻译已取消'));
    if(this.waiting.length>=this.pendingLimit)return Promise.reject(new Error('翻译等待队列已满，请稍后重试'));
    return new Promise((resolve,reject)=>{
      const controller=new AbortController(),job={owner,kind,priority,operation,controller,resolve,reject,started:false,settled:false,external:signal,queuedAt:this.now(),startedAt:null,bypasses:0};
      job.abort=()=>{controller.abort(signal?.reason||new Error('翻译已取消'));this.finish(job,controller.signal.reason);};
      signal?.addEventListener('abort',job.abort,{once:true});this.jobs.add(job);this.waiting.push(job);this.drain();
    });
  }
  finish(job,error,value) {
    if(job.settled)return;job.settled=true;
    const finishedAt=this.now(),queueMs=(job.started?job.startedAt:finishedAt)-job.queuedAt,serviceMs=job.started?finishedAt-job.startedAt:0;
    const measurement=this.measurements[job.kind==='outgoing'?'outgoing':job.priority];
    measurement[job.controller.signal.aborted?'cancelled':error?'failed':'completed']++;
    measurement.queueMs+=queueMs;measurement.serviceMs+=serviceMs;
    measurement.maxQueueMs=Math.max(measurement.maxQueueMs,queueMs);measurement.maxServiceMs=Math.max(measurement.maxServiceMs,serviceMs);
    this.jobs.delete(job);const at=this.waiting.indexOf(job);if(at>=0)this.waiting.splice(at,1);
    job.external?.removeEventListener('abort',job.abort);this.onChange(job.owner);
    if(error)job.reject(error);else job.resolve(value);this.drain();
  }
  drain() {
    if(this.draining||this.closed)return;this.draining=true;
    try {while(this.active()<this.limit){
      const activeByOwner=new Map(),activeByKind={incoming:0,outgoing:0};
      for(const job of this.jobs){
        if(!job.started)continue;
        const counts=activeByOwner.get(job.owner)||{incoming:0,outgoing:0};
        counts[job.kind]++;activeByKind[job.kind]++;activeByOwner.set(job.owner,counts);
      }
      const eligible=job=>{
        if(job.settled)return false;
        const ownerActive=job.owner?(activeByOwner.get(job.owner)?.[job.kind]||0):activeByKind[job.kind];
        return job.kind==='outgoing'?ownerActive<1:activeByKind.incoming<this.receivingLimit&&ownerActive<this.perAccount;
      };
      let index=this.waiting.findIndex(job=>job.kind==='outgoing'&&eligible(job));
      if(index<0){
        const candidates=[];for(let i=0;i<this.waiting.length;i++)if(eligible(this.waiting[i]))candidates.push(i);
        if(!candidates.length)break;
        const aged=candidates.find(i=>this.waiting[i].bypasses>=MAX_BYPASSES);
        index=aged??candidates.reduce((best,i)=>INCOMING_PRIORITY[this.waiting[i].priority]<INCOMING_PRIORITY[this.waiting[best].priority]?i:best);
        for(const i of candidates){if(i>=index)break;this.waiting[i].bypasses=Math.min(MAX_BYPASSES,this.waiting[i].bypasses+1);}
      }
      const job=this.waiting.splice(index,1)[0];job.started=true;job.startedAt=this.now();this.onChange(job.owner);
      try {Promise.resolve(job.operation(job.controller.signal)).then(value=>this.finish(job,null,value),error=>this.finish(job,error));}
      catch(error){this.finish(job,error);}
    }}finally{this.draining=false;}
  }
  cancel(owner,reason='页面或配置已变化，翻译已取消',kind) {
    const jobs=[...this.jobs].filter(job=>(!owner||job.owner===owner)&&(!kind||job.kind===kind));
    // Remove the complete obsolete cohort before draining; do not start its queued work.
    const wasDraining=this.draining;this.draining=true;
    try{for(const job of jobs){const error=new Error(reason);job.controller.abort(error);this.finish(job,error);}}
    finally{this.draining=wasDraining;if(!wasDraining)this.drain();}
  }
  close() {if(this.closed)return;this.closed=true;this.cancel(null,'程序已退出，翻译已取消');}
}
module.exports={TranslationQueue};
