'use strict';
const {parkTranslation}=require('./translation-queue.cjs');

// One circuit for the anonymous Google transport shared by this Flyme process.
class GoogleCooldown {
  constructor({now=()=>performance.now(),onChange=()=>{}}={}) {
    this.now=now;
    this.onChange=onChange;
    this.phase='open';
    this.until=0;
    this.delay=15000;
    this.generation=0;
    this.active=0;
    this.limit=1;
    this.waiting=new Set();
    this.timer=null;
  }

  async run(operation,{signal,priority,onWait}={}) {
    let refusals=0;
    for(;;){
      signal?.throwIfAborted();
      if(this.phase==='closed')throw new Error('程序已退出，翻译已取消');
      let lease;
      try{
        if(this.phase!=='open'){
          // Waiting for a provider must not consume an account or service slot.
          const resume=parkTranslation(signal);
          const endWait=onWait?.();
          try{
            lease=await this.admit(signal,priority);
            if(resume)await resume();
          }finally{
            endWait?.();
          }
          signal?.throwIfAborted();
          if(this.phase==='closed')throw new Error('程序已退出，翻译已取消');
          if(lease.generation!==this.generation)continue;
        }
        const value=await operation(lease?.probe===true);
        if(lease?.generation===this.generation && this.phase!=='closed'){
          this.phase='recovering';
          this.limit=Math.min(8,this.limit+1);
          this.delay=15000;
        }
        return value;
      }catch(error){
        if(this.phase==='closed')throw error;
        if(error?.status===429){
          this.cool(error.retryAfter,lease);
          if(++refusals<3)continue;
        }else if(lease?.probe && lease.generation===this.generation && !signal?.aborted){
          // An invalid translation or failed transport does not confirm recovery.
          this.cool(null,lease);
        }
        throw error;
      }finally{
        if(lease){
          this.active--;
          this.dispatch();
        }
      }
    }
  }

  cool(header,lease) {
    const wasOpen=this.phase==='open';
    const repeatedProbe=lease?.probe && lease.generation===this.generation;
    if(repeatedProbe)this.delay=Math.min(300000,this.delay*2);
    const value=header?.trim()||'';
    let specified=NaN;
    if(/^\d+$/.test(value))specified=Number(value)*1000;
    else if(/[a-z]/i.test(value))specified=Date.parse(value)-Date.now();
    // A past date or zero supplies no future retry time. Repeated such 429s
    // should still slow the common queue instead of probing in a tight loop.
    const wait=Number.isFinite(specified)&&specified>0?specified:this.delay;
    this.until=Math.max(this.until,this.now()+wait);
    this.phase='cooling';
    this.generation++;
    this.limit=1;
    clearTimeout(this.timer);
    this.timer=null;
    if(wasOpen)this.onChange(true);
    this.dispatch();
  }

  admit(signal,priority) {
    signal?.throwIfAborted();
    if(this.waiting.size>=256)return Promise.reject(new Error('翻译等待队列已满，请稍后重试'));
    return new Promise((resolve,reject)=>{
      const entry={signal,priority,resolve,reject};
      entry.abort=()=>{
        this.waiting.delete(entry);
        reject(signal.reason);
        this.dispatch();
      };
      signal?.addEventListener('abort',entry.abort,{once:true});
      this.waiting.add(entry);
      this.dispatch();
    });
  }

  dispatch() {
    if(this.phase==='closed')return;
    if(!this.waiting.size){
      clearTimeout(this.timer);
      this.timer=null;
      if(this.phase==='recovering' && !this.active){
        this.phase='open';
        this.onChange(false);
      }
      return;
    }
    const remaining=this.until-this.now();
    if(remaining>0){
      if(this.timer===null)this.timer=setTimeout(()=>{
        this.timer=null;
        this.dispatch();
      },Math.min(Math.ceil(remaining),2147483647));
      return;
    }
    while(this.active<this.limit && this.waiting.size){
      let best,rank=Infinity;
      for(const entry of this.waiting){
        const current=entry.priority?.()??1;
        if(current<rank){best=entry;rank=current;}
      }
      this.waiting.delete(best);
      best.signal?.removeEventListener('abort',best.abort);
      this.active++;
      best.resolve({probe:this.phase==='cooling',generation:this.generation});
    }
  }

  close() {
    this.phase='closed';
    clearTimeout(this.timer);
    for(const entry of this.waiting){
      entry.signal?.removeEventListener('abort',entry.abort);
      entry.reject(new Error('程序已退出，翻译已取消'));
    }
    this.waiting.clear();
  }
}
module.exports={GoogleCooldown};
