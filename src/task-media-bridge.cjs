'use strict';
const {MEDIA_SCHEME}=require('./task-media-protocol.cjs');
const submissionReceiptIdentity=receipts=>JSON.stringify(receipts.map(({index,assetId,status,messageId,groupedId,localUpdateId})=>({index,assetId,status,messageId,groupedId,localUpdateId})));
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Desktop-only local attachments. Web content cannot supply an import path:
// it comes from the native chooser or a disk-backed File verified in preload.
class TaskMediaBridge {
  constructor({store,getAccount,getJobs,selectFile,isReadOnly=()=>false,onCleanupError=()=>{}}) {
    Object.assign(this,{store,getAccount,getJobs,selectFile,isReadOnly,onCleanupError});
    this.contexts=new Map();this.selecting=false;this.closed=false;
  }
  writable(){if(this.closed||this.isReadOnly())throw new Error('检查或退出期间不能修改任务媒体');}
  account(id){const account=this.getAccount(id);if(!account||!['whatsapp','telegram-k','telegram-z'].includes(account.platform))throw new Error('该平台尚未接入本地任务媒体');return account;}
  context(draftId){
    if(typeof draftId!=='string'||!UUID.test(draftId)||!this.contexts.has(draftId))throw new Error('媒体草稿已关闭或失效');
    const context=this.contexts.get(draftId),account=this.account(context.accountId);
    if(account.platform!==context.platform)throw new Error('媒体草稿的来源账号已变化');
    return context;
  }
  snapshot(draftId){
    this.context(draftId);const snapshot=this.store.snapshot(draftId);
    return{...snapshot,mediaList:snapshot.mediaList.map(item=>({...item,...(item.assetId&&item.available&&item.previewable?{previewUrl:`${MEDIA_SCHEME}://preview/${draftId}/${item.assetId}`}:{})}))};
  }
  open({accountId,jobId}={}) {
    this.writable();const account=this.account(accountId);let mediaList=[];
    if(jobId!==undefined){const job=this.getJobs().jobs.find(value=>value.id===jobId);if(!job||job.accountId!==accountId||job.platform!==account.platform)throw new Error('原任务或账号已变化');mediaList=job.mediaList;}
    const snapshot=this.store.beginDraft({accountId,mediaList});
    this.contexts.set(snapshot.draftId,{accountId,platform:account.platform,jobId:jobId??null});
    return this.snapshot(snapshot.draftId);
  }
  add({draftId}={}){return this.addFromNativeFile(draftId,()=>this.selectFile());}
  addDropped({draftId}={},filePath){
    return this.addFromNativeFile(draftId,()=>{
      if(typeof filePath!=='string'||!filePath)throw new Error('请拖入本地图片或视频文件');
      return filePath;
    });
  }
  async addFromNativeFile(draftId,selectFile) {
    this.writable();this.context(draftId);
    if(this.selecting)throw new Error('媒体选择窗口仍在处理，请完成后继续');
    this.selecting=true;
    try{
      const file=await selectFile();
      this.writable();this.context(draftId);
      if(!file)return{...this.snapshot(draftId),cancelled:true};
      await this.store.importFile(draftId,file);
      this.writable();return this.snapshot(draftId);
    }finally{this.selecting=false;}
  }
  remove({draftId,itemId}={}){this.writable();this.context(draftId);this.store.remove(draftId,itemId);this.collect();return this.snapshot(draftId);}
  close({draftId}={}){
    if(typeof draftId!=='string'||!UUID.test(draftId))throw new Error('媒体草稿ID无效');
    this.contexts.delete(draftId);this.store.close(draftId);this.collect();return{closed:true};
  }
  prepare(input,{accountId,jobId=null}={}) {
    this.writable();const {mediaDraftId,...fields}=input,context=this.context(mediaDraftId),account=this.account(accountId);
    if(Object.hasOwn(fields,'mediaList'))throw new Error('媒体草稿与媒体列表不能同时提交');
    if(context.jobId!==jobId||account.platform!==context.platform||jobId!==null&&context.accountId!==accountId)throw new Error('媒体草稿与任务或平台不匹配');
    // A new task may deliberately distribute these user-selected local files to
    // another instance of the same platform. Editing retains its original job.
    return{...fields,mediaList:this.store.references(mediaDraftId)};
  }
  resolvePreview(draftId,assetId) {
    if(this.closed||this.isReadOnly()||typeof assetId!=='string'||!UUID.test(assetId))throw new Error('媒体预览不可用');
    this.context(draftId);const item=this.store.viewDraftAsset(draftId,assetId);
    if(!item.available||!item.previewable)throw new Error('媒体预览不可用');
    return{type:item.type,size:item.size,openStream:options=>this.store.openStream(assetId,options)};
  }
  async *submissionChunks(input) {
    this.writable();const account=this.account(input.accountId),job=this.getJobs().jobs.find(value=>value.id===input.jobId);
    const current=()=>{
      this.writable();const snapshot=this.getJobs(),now=snapshot.jobs.find(value=>value.id===input.jobId),member=now?.members.find(value=>value.uid===input.uid);
      if(snapshot.runtime?.halted||snapshot.runtime?.storageError)throw Object.assign(new Error('媒体任务存储不可用，未开始上传'),{code:'media-progress-storage-unavailable'});
      if(!job||now?.accountId!==account.id||now.platform!==account.platform||now.ownerId!==input.ownerId||member?.attemptId!==input.attemptId||JSON.stringify(now.mediaList)!==JSON.stringify(input.mediaList))throw new Error('媒体任务或发送意图已变化，未开始上传');
      if(now.status!=='waitSending'||member.status!=='sending'||input.signal?.aborted)throw Object.assign(new Error('媒体任务已暂停或停止，未开始上传'),{code:'cancelled-before-submit'});
      return member;
    };
    const member=current(),saved=member.mediaResults||[];
    // Only the durable member record may authorize skipping a local asset.
    // Telegram's display-update result may settle after the request snapshot was
    // taken. It cannot change which native submission the durable receipt proves.
    if(submissionReceiptIdentity(saved)!==submissionReceiptIdentity(input.mediaResults||[]))throw new Error('媒体逐项回执已变化，未开始上传');
    if(saved.some(receipt=>receipt.status==='uncertain'))throw new Error('媒体提交结果尚未确认，未开始上传');
    const skipped=new Set(saved.filter(receipt=>receipt.status==='submitted').map(receipt=>receipt.index));
    for(let index=0;index<input.mediaList.length;index++){
      if(skipped.has(index))continue;
      const ref=input.mediaList[index];current();const identity=this.store.submissionIdentity(ref);
      const reuse=yield{kind:'start',index,ref,identity};
      current();
      if(reuse?.reuse!==true)for await(const chunk of this.store.submissionChunks(ref,{signal:input.signal})){current();yield{kind:'chunk',index,chunk};}
      if(this.store.submissionIdentity(ref)!==identity)throw new Error('媒体文件在准备期间发生变化，未开始上传');
      current();yield{kind:'finish',index,ref};
    }
  }
  collect(){
    if(this.isReadOnly())return;
    // Cleanup must not turn an already durable job save into a failed save.
    try{
      const snapshot=this.getJobs();
      // Pending or failed durable writes retain references outside the public
      // snapshot. Closing a UI draft must not collect those task assets.
      if(snapshot.runtime?.pending||snapshot.runtime?.halted||snapshot.runtime?.storageError)return{skipped:'task-storage-unsettled',errors:[]};
      const report=this.store.collect(snapshot);if(report.errors.length)this.onCleanupError();return report;
    }
    catch{this.onCleanupError();return{errors:[{error:'媒体清理未完成，文件已保留'}]};}
  }
  shutdown(){this.closed=true;for(const draftId of this.contexts.keys())this.store.close(draftId);this.contexts.clear();}
}
module.exports={TaskMediaBridge};
