'use strict';
const {mediaSyncMembers,findMediaSyncMembers,mediaSyncReceipts}=require('./media-sync-scope.cjs');
// A server ACK is already durable. These bounded, read-only page probes update
// only the separately reported local display state; they never submit/retry.
class MediaLocalSync {
  constructor({views,getAccount,getSnapshot,getJob,update,binding,query,isClosed=()=>false,onError=()=>{},setTimer=setTimeout,clearTimer=clearTimeout}) {
    Object.assign(this,{views,getAccount,getSnapshot,update,binding,query,isClosed,onError,setTimer,clearTimer});this.getJob=getJob||(id=>getSnapshot().jobs.find(job=>job.id===id));this.entries=new Map();this.closed=false;
  }
  start(snapshot=this.getSnapshot()) {
    if(this.closed||this.isClosed())return;
    for(const job of snapshot.jobs||[]){
      if(job.platform!=='telegram-k')continue;
      const record=this.views.get(job.accountId);if(!record||record.view.webContents.isDestroyed())continue;
      for(const member of mediaSyncMembers(job)){
        if(!member.attemptId||!member.mediaResults?.some(item=>item.status==='submitted'&&item.localUpdateState==='pending'))continue;
        const key=job.id+':'+member.uid+':'+member.attemptId;if(this.entries.has(key)||this.entries.size>=32)continue;
        const entry={key,jobId:job.id,accountId:job.accountId,ownerId:job.ownerId,uid:member.uid,attemptId:member.attemptId,record,revision:record.navigationRevision??0,tries:0,timer:null,stopped:false};
        this.entries.set(key,entry);this.schedule(entry);
      }
    }
  }
  current(entry){
    if(this.closed||this.isClosed()||entry.stopped||this.entries.get(entry.key)!==entry||this.views.get(entry.accountId)!==entry.record||entry.record.view.webContents.isDestroyed()||(entry.record.navigationRevision??0)!==entry.revision)return null;
    const account=this.getAccount(entry.accountId);if(!account||account.isOff||account.platform!=='telegram-k')return null;
    const job=this.getJob(entry.jobId),members=findMediaSyncMembers(job,entry.uid,entry.attemptId);
    return job?.platform==='telegram-k'&&job.accountId===entry.accountId&&job.ownerId===entry.ownerId&&members.length?{job,members}:null;
  }
  schedule(entry){entry.timer=this.setTimer(()=>{entry.timer=null;this.poll(entry);},1000);entry.timer?.unref?.();}
  stop(entry){entry.stopped=true;if(entry.timer)this.clearTimer(entry.timer);if(this.entries.get(entry.key)===entry)this.entries.delete(entry.key);}
  async poll(entry){
    let again=false;
    try{
      if(!this.current(entry))return;
      const bound=await this.binding(entry.accountId);
      if(!this.current(entry)||bound?.ready!==true||bound.ownerId!==entry.ownerId)return;
      // Old snapshots can retain pending beside an already persisted terminal
      // observation for this exact attempt. Reconcile those copies first.
      const pending=new Set(this.current(entry).members.flatMap(member=>(member.mediaResults||[]).filter(receipt=>receipt.localUpdateState==='pending').map(receipt=>receipt.index)));
      const expected=new Map();
      for(const index of pending){
        const current=this.current(entry);if(!current)return;
        const group=mediaSyncReceipts(current.members,index);if(!group)return;
        if(group.state==='pending'){expected.set(index,{assetId:group.receipt.assetId,localUpdateId:group.receipt.localUpdateId,messageId:group.receipt.messageId});continue;}
        const receipt=group.receipt;
        await this.update({jobId:entry.jobId,accountId:entry.accountId,ownerId:entry.ownerId,uid:entry.uid,attemptId:entry.attemptId,index,assetId:receipt.assetId,localUpdateId:receipt.localUpdateId,state:group.state});
      }
      if(!expected.size||!this.current(entry))return;
      const result=await this.query(entry.record,{action:'sync-status',platform:'telegram-k',operationId:entry.attemptId,ownerId:entry.ownerId});
      if(!this.current(entry)||result?.ready!==true||!Array.isArray(result.updates)||result.updates.length>50)return;
      const seen=new Set();
      for(const value of result.updates){
        if(!value||!Number.isSafeInteger(value.index)||value.index<0||value.index>=50||value.id!==entry.attemptId+':'+value.index||seen.has(value.index)||!['pending','applied','failed'].includes(value.state))return;
        seen.add(value.index);
      }
      for(const value of result.updates){
        const observed=expected.get(value.index);if(!observed)continue;
        const current=this.current(entry);if(!current)return;
        const group=mediaSyncReceipts(current.members,value.index);if(!group)return;
        const receipt=group.receipt;
        if(['assetId','localUpdateId','messageId'].some(key=>receipt[key]!==observed[key]))return;
        if(receipt.localUpdateId!==value.id||!group.pending.length)continue;
        if(value.state==='pending'){again=true;continue;}
        if(group.state!=='pending'&&group.state!==value.state)return;
        await this.update({jobId:entry.jobId,accountId:entry.accountId,ownerId:entry.ownerId,uid:entry.uid,attemptId:entry.attemptId,index:value.index,assetId:receipt.assetId,localUpdateId:value.id,state:value.state});
      }
    }catch{try{this.onError();}catch{}}
    finally{if(again&&++entry.tries<30&&this.current(entry))this.schedule(entry);else this.stop(entry);}
  }
  drop(accountId){for(const entry of this.entries.values())if(entry.accountId===accountId)this.stop(entry);}
  close(){this.closed=true;for(const entry of this.entries.values())this.stop(entry);}
}
module.exports={MediaLocalSync};
