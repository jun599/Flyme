'use strict';

// This observer never writes task state. A closed tool needs no snapshot work;
// an open tool receives only the latest changes in each short update window.
class MessageJobProgress {
  constructor({getSnapshot,send,setTimer=setTimeout,clearTimer=clearTimeout}) {
    for(const value of [getSnapshot,send,setTimer,clearTimer])if(typeof value!=='function')throw new TypeError('任务进度接口无效');
    Object.assign(this,{getSnapshot,send,setTimer,clearTimer});
    this.subscriptionId=null;this.revision=0;this.timer=null;this.jobs=new Map();this.runtime='';
  }
  cancelTimer(){if(this.timer!==null){this.clearTimer(this.timer);this.timer=null;}}
  snapshot(){return {...this.getSnapshot(),revision:this.revision};}
  // Publish pending changes before exposing a full read, so a later return to
  // the old state still produces a delta for everything the renderer has seen.
  read(){return this.subscriptionId!==null&&this.timer!==null?this.flush():this.snapshot();}
  subscribe(subscriptionId){
    if(typeof subscriptionId!=='string'||!/^[\w-]{1,100}$/.test(subscriptionId))throw new Error('任务进度订阅无效');
    this.cancelTimer();this.subscriptionId=subscriptionId;
    const snapshot=this.snapshot();
    this.jobs=new Map(snapshot.jobs.map(job=>[job.id,JSON.stringify(job)]));this.runtime=JSON.stringify(snapshot.runtime);
    return {...snapshot,subscriptionId};
  }
  unsubscribe(subscriptionId){
    if(typeof subscriptionId!=='string'||!/^[\w-]{1,100}$/.test(subscriptionId))throw new Error('任务进度订阅无效');
    if(subscriptionId!==this.subscriptionId)return {unsubscribed:false};
    this.cancelTimer();this.subscriptionId=null;this.jobs.clear();this.runtime='';return {unsubscribed:true};
  }
  publish(){
    this.revision++;
    if(this.subscriptionId===null||this.timer!==null)return;
    this.timer=this.setTimer(()=>{this.timer=null;this.flush();},50);this.timer?.unref?.();
  }
  flush(){
    if(this.subscriptionId===null)return;
    this.cancelTimer();
    const snapshot=this.snapshot(),next=new Map(),jobs=[];
    for(const job of snapshot.jobs){const serialized=JSON.stringify(job);next.set(job.id,serialized);if(this.jobs.get(job.id)!==serialized)jobs.push(job);}
    const removed=[...this.jobs.keys()].filter(id=>!next.has(id)),runtime=JSON.stringify(snapshot.runtime);
    if(!jobs.length&&!removed.length&&runtime===this.runtime)return snapshot;
    this.jobs=next;this.runtime=runtime;
    this.send({subscriptionId:this.subscriptionId,revision:snapshot.revision,jobs,removed,runtime:snapshot.runtime});
    return snapshot;
  }
  close(){if(this.subscriptionId!==null)this.unsubscribe(this.subscriptionId);}
}

module.exports={MessageJobProgress};
