'use strict';

// Track the actual native call, never its caller's timeout/abort race. A caller
// may stop waiting while the platform still finishes that original submission.
class NativeSubmitGuard {
  #entries=new Map();

  pending(accountId,targetKey) {
    const targets=this.#entries.get(accountId);
    return targetKey===undefined?!!targets?.size:targets?.has(targetKey)===true;
  }

  run(accountId,targetKey,view,invoke) {
    if(typeof accountId!=='string'||!accountId.trim()||typeof targetKey!=='string'||!targetKey.trim()||!view||!['object','function'].includes(typeof view)||typeof invoke!=='function')throw new TypeError('原生提交守卫参数无效');
    let targets=this.#entries.get(accountId);
    if(!targets){targets=new Map();this.#entries.set(accountId,targets);}
    const entry={view,invoke};let queue=targets.get(targetKey);
    if(queue)return new Promise((resolve,reject)=>{Object.assign(entry,{resolve,reject});queue.push(entry);});
    queue=[entry];targets.set(targetKey,queue);
    return this.#start(accountId,targetKey,queue,entry);
  }

  #start(accountId,targetKey,queue,entry) {
    const settled=()=>this.#settled(accountId,targetKey,queue,entry);
    try {
      const promise=Promise.resolve(entry.invoke());
      // Both handlers consume only the bookkeeping branch; callers retain the
      // original promise, including its rejection and complete native result.
      promise.then(settled,settled);
      return promise;
    }catch(error){settled();throw error;}
  }

  #settled(accountId,targetKey,queue,entry) {
    const targets=this.#entries.get(accountId);
    if(targets?.get(targetKey)!==queue||queue[0]!==entry)return;
    queue.shift();
    if(!queue.length){targets.delete(targetKey);if(!targets.size)this.#entries.delete(accountId);return;}
    const next=queue[0];
    try{next.resolve(this.#start(accountId,targetKey,queue,next));}catch(error){next.reject(error);}
  }

  // Only definitive destruction of this exact view permits an early release.
  // Reject its unstarted work before allowing another view to acquire a turn.
  // A late result must not clear a new view's entry for the same target.
  releaseView(accountId,view) {
    const targets=this.#entries.get(accountId);if(!targets)return false;
    let released=false;
    for(const [targetKey,queue]of [...targets]){
      for(let index=queue.length-1;index>0;index--)if(queue[index].view===view){
        const [entry]=queue.splice(index,1),error=new Error('原提交页面已关闭，未开始的提交已取消');
        error.code='NATIVE_SUBMIT_VIEW_DESTROYED';entry.reject(error);released=true;
      }
      if(queue[0]?.view===view){released=true;this.#settled(accountId,targetKey,queue,queue[0]);}
    }
    return released;
  }
}

module.exports={NativeSubmitGuard};
