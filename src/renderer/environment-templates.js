'use strict';
// Authored desktop UI. The untrusted guest cannot call this module or choose
// filesystem paths. All targets are frozen IDs and revalidated by main.
window.FreeEnvironmentTemplates=Object.freeze({
  async open(context){
    const {account,accounts=[],invoke,showModal,confirmAction,escapeHTML,toast}=context;
    if(!account?.id||![invoke,showModal,confirmAction,escapeHTML,toast].every(value=>typeof value==='function'))throw new Error('本机环境界面上下文无效');
    const target=Object.freeze({id:account.id,name:String(account.name||account.id),platform:account.platform});
    const escape=value=>escapeHTML(String(value??''));
    const title='本机网页环境';
    const shown=await showModal(title,'<div id="environment-templates" class="modal-body"><p>正在读取本机环境模板…</p></div>');
    const root=document.getElementById('environment-templates');if(!shown||!root)return;
    const live=()=>root.isConnected&&document.getElementById('environment-templates')===root;
    const explanation='环境包含账号的网页登录资料和网页本地数据，只限同平台、同运行时版本在本机使用；不恢复本软件配置、API密钥或联系人备注。复制文件完成不代表网站登录已恢复。';
    const warnings='请先保存所有账号的未发送草稿和未保存设置。确认后程序将正常退出并重启，在任何账号网页打开前处理环境文件。';
    const errorCode=error=>String(error?.message||error||'环境操作未完成');
    function renderResult(startupResult){
      const results=Array.isArray(startupResult?.results)?startupResult.results:startupResult?.status?[startupResult]:[];
      if(!results.length)return '';
      return `<section id="environment-startup-result" aria-label="上次启动环境操作"><h4>上次启动环境操作</h4>${results.map(result=>{
        const failed=result.status==='failed',kind=result.kind==='save'?'保存':result.kind==='apply'?'应用':result.kind==='remove'?'删除':'环境';
        const detail=failed?`未完成：${result.code||'未知错误'}。${result.code==='interrupted-rolled-back'?'上次中断的操作已回滚原目标。':'目标处理结果需结合错误核对。'}程序未将此结果计作成功。`:`${kind}文件操作完成。${result.backupRetained?'旧目标备份已保留在本机。':''}${result.kind==='apply'?'网站登录是否可用仍需你自行核对。':''}`;
        return `<p class="${failed?'inline-error':'muted'}" data-environment-result="${failed?'failed':'complete'}">${escape(detail)}</p>`;
      }).join('')}</section>`;
    }
    try{
      const result=await invoke('getEnvironmentTemplates');if(!live())return;
      if(!result||!Array.isArray(result.templates))throw new Error('本机环境模板列表无效');
      root.innerHTML=`<p>${escape(explanation)}</p><p class="muted">${escape(warnings)}</p><p><strong>当前目标：</strong>${escape(target.name)} · ${escape(target.platform)}</p>${renderResult(result.startupResult)}<hr><form id="environment-save-form"><label>环境名称<input id="environment-name" maxlength="100" autocomplete="off" value="${escape((target.name+' 环境').slice(0,100))}"></label><button id="environment-save" type="submit" class="button primary">保存当前网页环境</button></form><p id="environment-error" class="inline-error" hidden></p><h4>本机环境模板</h4><p class="muted">列表显示模板的原平台与运行时版本。使用前主进程会再次核对；不同平台或不同 Electron / Chromium 版本会拒绝应用。</p><div id="environment-list">${result.templates.length?result.templates.map(template=>{
        const source=accounts.find(item=>item.id===template.sourceAccountId),samePlatform=template.platform===target.platform,compatible=samePlatform&&template.compatible!==false;
        return `<article class="environment-template" style="border:1px solid var(--line);padding:12px;margin:8px 0;border-radius:4px"><strong>${escape(template.name)}</strong><p class="muted">平台：${escape(template.platform)}${source?' · 来源：'+escape(source.name):''}<br>Electron ${escape(template.versions?.electron||'未知')} / Chromium ${escape(template.versions?.chrome||'未知')} · ${escape(template.files)} 个文件 · ${escape(template.bytes)} 字节</p>${!samePlatform?'<p class="muted">平台不同，不能应用到当前目标。</p>':template.compatible===false?'<p class="muted">运行时版本不匹配，不能应用。</p>':''}<div style="display:flex;gap:8px"><button type="button" class="button secondary" data-environment-apply="${escape(template.id)}" ${compatible?'':'disabled'}>应用到当前账号</button><button type="button" class="button secondary" data-environment-remove="${escape(template.id)}">删除模板</button></div></article>`;
      }).join(''):'<p class="muted">暂无本机环境模板。</p>'}</div>`;
      const report=error=>{if(!live())return;const element=root.querySelector('#environment-error');element.hidden=false;element.textContent=errorCode(error);};
      async function requestAndRestart(action,payload,confirmation){
        if(!live())return;
        await confirmAction('重启前确认',confirmation,async controls=>{
          if(!controls.isCurrent())return;
          const request=await invoke(action,payload);
          if(!request?.restartRequired||typeof request.operationId!=='string')throw new Error('主进程没有确认环境操作意图，未重启');
          if(!controls.isCurrent()){toast('环境请求已保存在本机，尚未重启；请先保存所有草稿和设置。',true);return;}
          await invoke('window',{command:'restart'});
        },{label:'已保存，重启处理',danger:action==='requestApplyEnvironment'});
      }
      root.querySelector('#environment-save-form').onsubmit=event=>{
        event.preventDefault();if(!live())return;const name=root.querySelector('#environment-name').value.trim();
        if(!name){report(new Error('请输入环境名称'));return;}
        requestAndRestart('requestSaveEnvironment',{accountId:target.id,name},`将保存“${target.name}”的本机网页环境为“${name}”。${warnings}本软件配置、API密钥和联系人备注不在模板中。`).catch(report);
      };
      for(const button of root.querySelectorAll('[data-environment-apply]'))button.onclick=()=>{
        if(!live())return;const template=result.templates.find(item=>item.id===button.dataset.environmentApply);if(!template)return;
        requestAndRestart('requestApplyEnvironment',{accountId:target.id,templateId:template.id},`将模板“${template.name}”应用到“${target.name}”。这会替换目标账号当前的网页环境，旧目标将保留本机备份；不恢复本软件配置。${warnings}模板文件应用完成不代表网站登录已恢复。`).catch(report);
      };
      for(const button of root.querySelectorAll('[data-environment-remove]'))button.onclick=async()=>{
        if(!live())return;const template=result.templates.find(item=>item.id===button.dataset.environmentRemove);if(!template)return;
        try{await confirmAction('删除本机模板',`确定删除模板“${template.name}”？只删除这个模板，不删除任何账号的登录目录，也不删除已保留的目标备份。`,async controls=>{
          if(!controls.isCurrent())return;const removed=await invoke('removeEnvironment',{templateId:template.id});if(removed?.removed!==true||removed.partitionsTouched!==false)throw new Error('主进程没有确认模板删除完成');
          if(controls.closeIfCurrent()){toast('模板已删除，账号登录目录和目标备份保留');await window.FreeEnvironmentTemplates.open(context);}
        },{label:'删除模板',danger:true});}catch(error){report(error);}
      };
    }catch(error){if(live())root.innerHTML=`<p class="inline-error">${escape(errorCode(error))}</p><p class="muted">未提交环境保存或应用请求。</p>`;}
  }
});
