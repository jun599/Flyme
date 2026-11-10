'use strict';
const fs=require('node:fs'),path=require('node:path');
const {MessageJobs}=require('../../src/message-jobs.cjs');

// Install only in an isolated fixture's Electron main process. UI progress is
// coalesced display state, so it is not an audit stream of every durable state.
function observeCompletedJobs(profile){
  if(!profile||path.resolve(profile)!==path.resolve(process.env.FREE_REBUILD_DATA_DIR||''))throw Error('Wrong isolated completion observer profile');
  const file=path.join(profile,'message-jobs.json'),original=MessageJobs.prototype.notify,observer={completed:new Map(),errors:[]};
  const notify=function(...args){
    try{
      const completed=this.state.jobs.filter(job=>!observer.completed.has(job.id)&&job.status==='complete'&&job.members.every(member=>member.status==='complete'&&member.submitted===true));
      if(completed.length&&!this.pendingCommit){
        const durable=JSON.parse(fs.readFileSync(file,'utf8'));
        for(const job of completed)observer.completed.set(job.id,{job:structuredClone(job),durable:durable.jobs.find(value=>value.id===job.id),pendingCommit:!!this.pendingCommit});
      }
    }catch(error){observer.errors.push(String(error.stack||error));}
    return Reflect.apply(original,this,args);
  };
  MessageJobs.prototype.notify=notify;
  observer.restore=()=>{if(MessageJobs.prototype.notify===notify)MessageJobs.prototype.notify=original;};
  return observer;
}

module.exports={observeCompletedJobs};
