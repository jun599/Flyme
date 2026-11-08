'use strict';
// Local resource policy, not recovered Free limits. Reserve capacity for sends.
class TranslationQueue {
  constructor({limit=8,receivingLimit=6,perAccount=2,pendingLimit=256,onChange=()=>{}}={}) {
    this.limit=limit;this.receivingLimit=receivingLimit;this.perAccount=perAccount;this.pendingLimit=pendingLimit;this.onChange=onChange;
    this.jobs=new Set();this.waiting=[];this.closed=false;this.draining=false;
  }
  active(owner,kind) {return [...this.jobs].filter(job=>job.started&&(!owner||job.owner===owner)&&(!kind||job.kind===kind)).length;}
  run(owner,kind,operation,{signal}={}) {
    if(this.closed)return Promise.reject(new Error('程序已退出，翻译已取消'));
    if(signal?.aborted)return Promise.reject(signal.reason||new Error('翻译已取消'));
    if(this.waiting.length>=this.pendingLimit)return Promise.reject(new Error('翻译等待队列已满，请稍后重试'));
    return new Promise((resolve,reject)=>{
      const controller=new AbortController(),job={owner,kind,operation,controller,resolve,reject,started:false,settled:false,external:signal};
      job.abort=()=>{controller.abort(signal?.reason||new Error('翻译已取消'));this.finish(job,controller.signal.reason);};
      signal?.addEventListener('abort',job.abort,{once:true});this.jobs.add(job);this.waiting.push(job);this.drain();
    });
  }
  finish(job,error,value) {
    if(job.settled)return;job.settled=true;
    this.jobs.delete(job);const at=this.waiting.indexOf(job);if(at>=0)this.waiting.splice(at,1);
    job.external?.removeEventListener('abort',job.abort);this.onChange(job.owner);
    if(error)job.reject(error);else job.resolve(value);this.drain();
  }
  drain() {
    if(this.draining||this.closed)return;this.draining=true;
    try {while(this.active()<this.limit){
      const eligible=job=>!job.settled&&(job.kind==='outgoing'?this.active(job.owner,'outgoing')<1:this.active()<this.limit&&this.active(null,'incoming')<this.receivingLimit&&this.active(job.owner,'incoming')<this.perAccount);
      let index=this.waiting.findIndex(job=>job.kind==='outgoing'&&eligible(job));if(index<0)index=this.waiting.findIndex(eligible);if(index<0)break;
      const job=this.waiting.splice(index,1)[0];job.started=true;this.onChange(job.owner);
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
