'use strict';

// Track the actual native call, never its caller's timeout/abort race. A caller
// may stop waiting while the platform still finishes that original submission.
class NativeSubmitGuard {
  #entries=new Map();

  pending(accountId) {return this.#entries.has(accountId);}

  run(accountId,view,invoke) {
    if(typeof accountId!=='string'||!accountId.trim()||!view||!['object','function'].includes(typeof view)||typeof invoke!=='function')throw new TypeError('原生提交守卫参数无效');
    if(this.pending(accountId)) {
      const error=new Error('该账号的原生提交仍未结束，请勿重复提交或解除不确定状态');
      error.code='NATIVE_SUBMIT_PENDING';throw error;
    }
    const entry={view,promise:null};this.#entries.set(accountId,entry);
    const settled=()=>{if(this.#entries.get(accountId)===entry)this.#entries.delete(accountId);};
    try {
      entry.promise=Promise.resolve(invoke());
      // Both handlers consume only the bookkeeping branch; callers retain the
      // original promise, including its rejection and complete native result.
      entry.promise.then(settled,settled);
      return entry.promise;
    }catch(error){settled();throw error;}
  }

  // Only definitive destruction of this exact view permits an early release.
  // A late result from it must not clear a new view's entry for the same account.
  releaseView(accountId,view) {
    const entry=this.#entries.get(accountId);
    if(!entry||entry.view!==view)return false;
    this.#entries.delete(accountId);return true;
  }
}

module.exports={NativeSubmitGuard};
