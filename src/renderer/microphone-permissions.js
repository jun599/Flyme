'use strict';
window.FreeMicrophonePermissions=Object.freeze({
  create({invoke,getState,getView}) {
    const $=selector=>document.querySelector(selector),panel=$('#microphone-permissions');
    let snapshot=null,signature='',request=0,activeRequest=0,error='';
    const targetKey=value=>JSON.stringify([value?.accountId,value?.viewId,value?.origin,value?.navigationRevision,value?.revision]);
    function render() {
      const busy=activeRequest!==0;
      const state=getState(),account=state.accounts.find(item=>item.id===state.selectedId);
      $('#microphone-account').textContent=account?account.name+' · '+(snapshot?.origin||'网页尚未就绪'):'请先选择并打开账号';
      $('#microphone-status').textContent=snapshot?.available?(snapshot.automatic?(snapshot.allowed?'已默认允许麦克风，无需单独授权':'本次会话已停用麦克风'):(snapshot.allowed?'已允许本次会话的麦克风申请':'尚未允许此账号网页使用麦克风')):(snapshot?.reason||'请先打开当前账号网页。');
      $('#microphone-allow').textContent=snapshot?.automatic?'恢复麦克风':'允许本次会话';
      $('#microphone-revoke').textContent=snapshot?.automatic?'停用并刷新':'撤销并刷新';
      $('#microphone-note').textContent=snapshot?.automatic?'官方账号默认允许麦克风；重新打开账号或软件仍默认允许。临时停用会刷新网页并停止当前录音，请先保存未发送草稿。':'其他网页按本次会话授权；同源刷新和聊天切换保留，关闭网页或换站点后失效。撤销会刷新网页并停止当前录音。';
      $('#microphone-system').textContent=snapshot?.systemMessage||'允许后由网页申请录音；设备是否可用需以实际录音结果为准。';
      $('#microphone-error').textContent=error;$('#microphone-error').hidden=!error;
      const blocked=busy||!snapshot?.available||state.runtime?.readOnlyInspection;
      $('#microphone-allow').disabled=blocked||snapshot.allowed;
      $('#microphone-revoke').disabled=blocked||!snapshot.allowed;
      $('#microphone-check').disabled=busy||!account;
      panel.setAttribute('aria-busy',String(busy));
    }
    function refresh() {
      const state=getState(),account=state.accounts.find(item=>item.id===state.selectedId),view=getView();
      const live=account&&!account.isOff&&view?.accountId===account.id&&state.runtime?.openAccountIds?.includes(account.id);
      const permission=live?view.microphonePermission:null;
      const next=JSON.stringify([account?.id,account?.name,live?view.viewId:null,live?view.navigationRevision:null,permission,state.runtime?.readOnlyInspection]);
      if(signature===next)return;
      signature=next;request++;activeRequest=0;error='';
      snapshot={...permission,accountId:account?.id,viewId:live?view.viewId:null,navigationRevision:live?view.navigationRevision:null};
      render();
    }
    function begin() {const token=++request;activeRequest=token;error='';render();return token;}
    function finish(token) {if(token===request){activeRequest=0;render();}}
    async function check() {
      const accountId=getState().selectedId;if(!accountId)return;
      const token=begin();
      try {const result=await invoke('getMicrophonePermission',{accountId});if(token===request&&getState().selectedId===accountId)snapshot=result;}
      catch(failure){if(token===request)error=failure.message;}
      finally {finish(token);}
    }
    async function change(allowed) {
      const target={accountId:snapshot.accountId,viewId:snapshot.viewId,origin:snapshot.origin,navigationRevision:snapshot.navigationRevision,revision:snapshot.revision,allowed},key=targetKey(target),token=begin();
      try {const result=await invoke('setMicrophonePermission',target);if(token===request&&targetKey(snapshot)===key&&getState().selectedId===target.accountId)snapshot=result;}
      catch(failure){if(token===request&&targetKey(snapshot)===key)error=failure.message;}
      finally {finish(token);}
    }
    panel.addEventListener('toggle',()=>{if(panel.open)check();else{request++;activeRequest=0;error='';render();}});
    $('#microphone-check').addEventListener('click',check);
    $('#microphone-allow').addEventListener('click',()=>change(true));
    $('#microphone-revoke').addEventListener('click',()=>change(false));
    refresh();
    return Object.freeze({refresh});
  }
});
