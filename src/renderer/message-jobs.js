'use strict';
window.FreeMessageJobs={async open({account,accounts=[],kind='broadcast',invoke,showModal,escapeHTML,toast}){
  const html=escapeHTML,now=new Date(),date=new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
  const captured={id:account.id,platform:account.platform};
  const shown=await showModal(kind==='cron'?'定时任务':'群发','<div id="message-jobs-loading" class="message-jobs">正在读取账号对象…</div>');
  if(!shown)return;
  const loadingRoot=document.querySelector('#message-jobs-loading');if(!loadingRoot)return;
  window.FreeMessageJobs.unsubscribe?.();
  const modal=document.querySelector('#modal'),ownsLoading=()=>modal.open&&loadingRoot.isConnected&&document.querySelector('#message-jobs-loading')===loadingRoot;
  let targets,snapshot,subscriptionId,stopListener,receiveProgress,progressStopped=false;
  const pendingProgress=[];
  const stopProgress=()=>{if(progressStopped)return;progressStopped=true;stopListener?.();if(subscriptionId)void invoke('unsubscribeMessageJobs',{subscriptionId}).catch(failure=>console.error('任务进度退订失败：',failure.message||failure));};
  let cleanup=stopProgress;
  try{
    try{targets=await invoke('messageTargets',{accountId:captured.id});}
    catch(error){targets={ready:false,targetState:'error',targets:[],loadError:String(error.message||error)};}
    if(!ownsLoading())return;
    subscriptionId=crypto.randomUUID();
    stopListener=window.free.onMessageJobs(value=>{if(progressStopped||value.subscriptionId!==subscriptionId)return;if(!ownsLoading()){cleanup();return;}if(receiveProgress)receiveProgress(value);else pendingProgress.push(value);});
    window.FreeMessageJobs.unsubscribe=()=>cleanup();modal.addEventListener('close',()=>cleanup(),{once:true});
    snapshot=await invoke('getMessageJobs',{subscriptionId});if(!ownsLoading()){cleanup();return;}
  }catch(error){stopProgress();if(ownsLoading())loadingRoot.textContent=String(error.message||error);return;}
  const statusNames={paused:'已暂停',waiting:'等待执行',waitSending:'正在提交',complete:'已完成',stopped:'已停止',outTime:'已过期',blocked:'等待处理',sending:'提交中',fail:'失败，未提交',uncertain:'提交结果未明'};
  const reasonNames={'target-draft-present':'目标会话有未发送草稿，请先保留或处理草稿后再发送','native-jobs-unavailable':'当前 Telegram A 任务接口尚未就绪','chat-collection-incomplete':'原站会话列表尚未完整加载，请稍后刷新','target-type-unavailable':'此类型需单独指定话题或发布入口，当前任务暂不支持','native-text-too-long':'文字超过原站长度限制','native-caption-too-long':'附言超过原站长度限制','native-message-limit-unavailable':'原站消息长度限制尚未确认','binding-changed':'账号或登录身份已变化','binding-unavailable':'请打开原账号并检查登录和发送接口','media-not-supported':'附件格式暂不支持发送或缺少本地资产，请编辑任务移除或更换附件','uncertain-submission':'请先在原站核对提交结果','native-submit-result-uncertain':'原站提交结果未明','native-text-send-unavailable':'当前网站发送接口尚未确认','target-not-in-confirmed-collection':'目标不在已确认的可发送会话中','telegram-owner-contract-unconfirmed':'Telegram K 登录身份接口尚未确认','login-owner-unconfirmed':'尚未确认登录账号，请检查原窗口','login-owner-changed':'原窗口已切换登录账号，请重新核对任务','login-session-changed':'原窗口的登录会话已变化，请重新核对目标','native-contract-unavailable':'当前网站接口未匹配，尚未执行发送','target-send-forbidden':'原站不允许向此目标发送消息','native-text-kind-unconfirmed':'该文字会触发原站特殊消息类型，本任务暂不提交','native-preparation-failed':'发送前核对失败，尚未提交','native-preparation-unconfirmed':'发送前核对未获确认，尚未提交','native-submit-pending':'原网页仍在处理上一次提交，请等待并核对结果','prepared-operation-unavailable':'本次发送准备已失效，请重新核对','cancelled-before-submit':'已取消，尚未提交','target-normalization-required':'旧任务的目标格式需要重新保存核对，尚未提交','media-unsupported':'附件格式暂不支持发送或缺少本地资产，请编辑任务移除或更换附件','target-reference-changed':'原号码对应的账号已变化，未提交','invalid-target-reference':'目标号码来源无效，未提交','native-target-binding-unavailable':'原站未能确认目标身份，未提交','target-requires-payment':'该目标需要额外付费，本任务未提交','target-contact-restricted':'原站限制联系此目标，本任务未提交','native-contact-requirement-unconfirmed':'原站联系条件未能确认，未提交','submission-phase-unconfirmed':'提交阶段未获确认，请核对原站结果'};
  reasonNames['chinese-prohibited']='含汉字，已按禁止发中文设置阻止；修改内容或关闭该开关';
  reasonNames['execution-timeout']='本阶段等待超时；结果未明的消息不会自动重发';
  reasonNames['account-view-unavailable']='原账号页面已关闭或失效，任务已暂停；已提交部分请核对回执';
  Object.assign(reasonNames,{'native-media-contract-unavailable':'当前网站媒体接口未匹配，后续附件已停止','media-format-unavailable':'该附件格式暂不支持原生发送','media-progress-storage-unavailable':'附件回执存储不可用，后续附件已停止，请核对已记录的提交结果','media-progress-storage-failed':'附件回执保存失败，后续附件已停止','media-transfer-failed':'附件传输未完成，请先核对已记录的提交结果','native-media-result-uncertain':'原站附件提交结果未明，请先核对','native-media-result-unconfirmed':'原站附件回执未匹配，请先核对','media-digest-unconfirmed':'附件内容校验失败，后续附件已停止','media-decode-unavailable':'附件无法解码，后续附件已停止，请更换可正常打开的图片或视频','media-metadata-unconfirmed':'附件尺寸或时长未确认，后续附件已停止，请更换附件','native-media-upload-unconfirmed':'原站未确认附件上传类型或数据，后续附件已停止','native-media-preparation-unconfirmed':'原站未确认附件准备结果，后续附件已停止','native-media-preparation-failed':'原站附件准备失败，后续附件已停止','native-target-resolver-unavailable':'当前网站号码解析接口未匹配，未提交'});
  const memberReason=member=>{
    const known=member.mediaResults?.some(value=>value.status==='submitted');
    const reason=known&&member.reasonCode==='cancelled-before-submit'?'后续附件已取消':reasonNames[member.reasonCode]||member.reasonCode||'';
    const phase={ 'read-verify':'读取附件', 'media-transfer':'传入网页', 'native-prepare':'原站准备与上传', 'durable-intent':'保存提交记录', 'native-submit':'等待原站回执', 'durable-ack':'保存原站回执' }[member.executionPhase];
    const detail=phase&&member.reasonCode==='execution-timeout'?phase+'：'+reason:reason;
    return known&&['fail','uncertain'].includes(member.status)?detail+(member.status==='uncertain'?'；已有部分附件提交，请核对逐项回执，勿整批重发':'；已提交附件会保留，不会整批重发'):detail;
  };
  const canRetryMember=(job,member)=>{
    const results=member?.mediaResults||[];
    return member?.status==='fail'&&!results.some(value=>value.status==='uncertain')&&(member.submitted===false||results.some(value=>value.status==='submitted'))&&(!job.mediaList?.length||results.filter(value=>value.status==='submitted').length<job.mediaList.length);
  };
  const jobPending=(job,runtime)=>runtime?.pendingJobIds?.includes(job?.id)===true||!!job&&jobStats(job).sending>0;
  const memberPending=(job,member,runtime)=>member?.status==='sending'||runtime?.pendingMembers?.some(value=>value.jobId===job?.id&&value.uid===member?.uid)===true;
  const importFailureReason=value=>{
    const message=String(value?.message||value),known=['请从文件管理器拖入本地图片或视频','请拖入本地图片或视频文件','该附件格式暂不支持发送；请选择 PNG/JPEG/GIF/WebP 图片或 MP4/MOV/WebM 视频','媒体内容与文件类型不符或格式不受支持','单个媒体文件须为1字节至100MiB','媒体文件超过100MiB','媒体列表不能超过50项（当前本地实现限制）','媒体源文件在读取前发生变化','媒体源文件在导入时发生变化，请重新选择','媒体文件缺失','媒体文件名无效','媒体文件不是安全的自有普通文件','媒体资产不能超过100000项，请先清理无引用资产'];
    return known.find(reason=>message===reason||message.endsWith(': '+reason))||'媒体文件导入失败，请检查格式、大小和读取权限';
  };
  function memberRecord(job,member,runtime){
    const results=Array.isArray(member.mediaResults)?member.mediaResults:[],known=results.some(value=>value.status==='submitted'),textKnown=typeof member.textReceipt?.messageId==='string';
    const receipts=results.map(value=>{
      const name=job.mediaList?.[value.index]?.name||'附件 '+(value.index+1),status=value.status==='submitted'?'原站已确认提交':value.status==='not-submitted'?'明确未提交':'提交结果未明';
      const sync={pending:'；回执时网页显示同步待确认',failed:'；网页显示同步失败，请到原站核对，勿重复发送',blocked:'；网页显示同步未开始，请到原站核对',applied:''}[value.localUpdateState]||'';
      return name+' · '+status+sync;
    }).join('\n');
    const status=member.status==='fail'&&known?'部分附件未提交':statusNames[member.status]||member.status;
    return `<div>${html(member.uid)} · ${html(status)} ${html(memberReason(member))}${canRetryMember(job,member)&&!jobPending(job,runtime)?`<button data-job-retry-failed="${html(job.id)}" data-uid="${html(member.uid)}">${known?'重试剩余附件':'重试（未提交）'}</button>`:''}${member.status==='uncertain'?`<select data-resolve-job="${html(job.id)}" data-uid="${html(member.uid)}"><option value="">请先核对原站结果</option><option value="submitted">已确认提交</option><option value="not-submitted"${known||textKnown?' disabled':''}>已确认未提交</option></select>${textKnown?'<span class="subtle">已有文字确认提交，不能标为未提交重发。</span>':known?'<span class="subtle">已有附件确认提交，不能将整批标为未提交重发。</span>':''}`:''}${receipts?`<pre class="message-job-media-results subtle">${html(receipts)}</pre>`:''}</div>`;
  }
  const targetReasons={'session-not-synchronized':'账号正在同步','target-details-pending':'群资料或发送权限尚未就绪','target-permission-unconfirmed':'发送权限尚未就绪','target-send-forbidden':'当前不可发送','target-read-failed':'部分对象读取失败','target-no-longer-loaded':'原站当前未加载此对象，请刷新核对','native-loader-unavailable':'网页接口尚未加载','chat-collection-unavailable':'无法读取原站会话列表','native-login-generation-unavailable':'登录会话尚未就绪','page-changed':'账号页面已变化，请重新打开工具'};
  const targetState=value=>value.targetState||(value.ready?'ready':'error');
  const targetListUsable=value=>!!value.ownerId&&!value.loadError&&(targetState(value)!=='error'||value.failedCount>0);
  const targetReason=value=>targetReasons[value.reasonCode||value.code]||reasonNames[value.reasonCode||value.code]||value.reasonCode||value.code||'请检查原账号页面';
  const targetStatusCache=new WeakMap();
  const targetStatus=value=>{
    if(targetStatusCache.has(value))return targetStatusCache.get(value);
    let text;
    if(targetState(value)==='loading')text='正在加载群组和联系人：'+targetReason(value);
    else if(targetState(value)==='error')text='对象读取失败：'+(value.loadError||targetReason(value));
    else{let groups=0,contacts=0;for(const item of value.targets||[]){if(item.kind==='group')groups++;else if(item.kind==='contact')contacts++;}text='已读取当前账号的 '+groups+' 个群组、'+contacts+' 个联系人。';}
    targetStatusCache.set(value,text);return text;
  };
  const capability=value=>value.ready?'文本发送接口已匹配；提交只表示网页已受理，不代表送达。':'发送能力尚未就绪；'+targetReason(value);
  const targetList=type=>(targets.targets||[]).filter(value=>value.kind===type).map(value=>`<label title="${html(value.uid)}"><input type="checkbox" data-job-target value="${html(value.uid)}"${value.selectable===false?' disabled':''}> ${html(value.name||value.uid)}${value.selectable===false?` <span class="subtle">（${html(targetReason(value))}）</span>`:''}</label>`).join('')||`<p class="subtle">${targetState(targets)==='loading'?'正在加载，请稍候…':targetState(targets)==='error'?'读取失败，请重新读取对象列表':'当前已加载会话中未发现'+(type==='group'?'群组':'联系人')}</p>`;
  if(!ownsLoading())return;
  loadingRoot.innerHTML=`<section class="message-jobs" data-kind="${kind}"><p>${html(account.name)} · ${kind==='cron'?'定时任务':'群发'}</p><p id="message-jobs-capability" class="subtle">${html(capability(targets))}</p><form id="message-job-form">
    <p id="job-editing-state" class="subtle" hidden></p><button type="button" id="job-cancel-edit" class="button secondary" hidden>取消编辑</button>
    <label>任务名称<input name="title" maxlength="200"></label>
    ${kind==='broadcast'?`<fieldset id="job-account-options"><legend>允许本任务使用的实例（多选时分配对象）</legend>${accounts.filter(value=>value.platform===captured.platform&&!value.isOff).map(value=>`<label><input type="checkbox" data-job-account value="${html(value.id)}" ${value.id===captured.id?'checked':''}>${html(value.name)}</label>`).join('')}</fieldset>`:''}
    <p id="job-target-state" class="subtle" role="status">${html(targetStatus(targets))}</p><button type="button" id="job-target-refresh" class="button secondary">刷新群组和联系人</button>
    <div class="message-job-targets"><fieldset><legend>联系人（已加载） <label><input type="checkbox" data-all-targets="contact"> 全选</label></legend><div data-target-kind="contact">${targetList('contact')}</div></fieldset><fieldset><legend>群组（已加载） <label><input type="checkbox" data-all-targets="group"> 全选</label></legend><div data-target-kind="group">${targetList('group')}</div></fieldset></div>
    <label>手动输入对象（一行一个）<textarea name="manualInput" rows="3" placeholder="国家代码不可省略；未加载对象的发送会明确失败"></textarea></label>
    <div id="job-message-list"><label>消息内容 1<textarea data-job-text rows="3" maxlength="12000"></textarea></label></div><button type="button" id="job-add-text" class="button secondary">添加消息内容</button>
    <fieldset id="job-media-dropzone" class="message-job-media"><legend>消息－媒体（图片或者视频）</legend><p class="message-job-media-drop-hint">把图片或视频拖到这里，也可点击添加；支持一次拖入多项。</p><div id="job-media-list" class="message-job-media-list"></div><button type="button" id="job-add-media" class="button secondary">＋ 添加媒体</button><p id="job-media-state" class="subtle" role="status"></p><p class="subtle">任务附件本地上限：最多 50 项，单项不超过 100MiB；文本和媒体至少填写一项。支持导入 PNG/JPEG/GIF/WebP、MP4（含 M4V）/MOV/WebM；实际发送仍需原站接口与文件解码支持。</p></fieldset>
    <p class="subtle">每个对象随机选择一条消息。WhatsApp 媒体逐项提交，普通群发附言加在首项、定时任务加在末项。Telegram K 普通图片与视频每组最多 10 项；含 GIF 动画时整批逐项发送。Telegram A 媒体逐项发送，GIF/WebP/WebM 按原文件发送。Telegram 附言仅加在首项。保存后须明确开始。原站受理不代表送达，部分已提交时不能整批重发。</p>
    <div class="message-job-fields"><label>最小间隔（秒）<input name="stepMin" type="number" min="0" max="86400" value="${kind==='cron'?5:10}" required></label><label>最大间隔（秒）<input name="stepMax" type="number" min="0" max="86400" value="${kind==='cron'?15:20}" required></label>
    <label data-cron-field>发送方式<select name="sendType"><option value="immediately" ${kind==='broadcast'?'selected':''}>立即</option><option value="scheduled" ${kind==='cron'?'selected':''}>定时</option></select></label><label data-cron-field>周期<select name="dailySend"><option value="once">指定日期</option><option value="everyDay">每日</option></select></label>
    <label data-cron-field>日期<input name="specifiedDate" type="date" value="${date}" required></label><label data-cron-field>时刻<input name="time" type="time" value="${String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0')}" required></label><label data-cron-field>过期时间（可选）<input name="outTime" type="datetime-local" step="0.001"></label></div>
    <p class="subtle">${kind==='broadcast'?'间隔控制不同对象的启动时间；同账号不同群可同时处理，同一群按顺序发送。':'定时任务保持逐个对象处理，完成后等待设定间隔。'}</p>
    <div id="modal-error" class="inline-error" hidden></div><button id="job-save" type="submit" class="button primary">保存任务（暂停）</button></form>
    <p id="job-save-result" class="subtle" role="status" hidden></p><div id="job-refresh-error" class="inline-error" hidden></div><button type="button" id="job-refresh" class="button secondary" hidden>重新读取任务列表</button>
    <hr><div id="message-jobs-storage"></div><div id="message-jobs-list"></div></section>`;
  // The inner section owns the scroll/padding; do not pad the loading wrapper twice.
  if(loadingRoot.classList)loadingRoot.classList.remove('message-jobs');else loadingRoot.className=String(loadingRoot.className||'').split(/\s+/).filter(value=>value&&value!=='message-jobs').join(' ');
  const dialogToken=subscriptionId;modal.dataset.testid='message-jobs-dialog';modal.dataset.jobsToken=dialogToken;
  let disposed=false;
  const active=()=>!disposed&&loadingRoot.isConnected&&ownsLoading()&&modal.open&&modal.dataset.jobsToken===dialogToken&&modal.dataset.testid==='message-jobs-dialog'&&document.querySelector('#message-job-form');
  const error=(value,reveal=true)=>{if(!active())return;const node=loadingRoot.querySelector('#modal-error');if(node){node.hidden=false;node.textContent=String(value?.message||value);node.setAttribute?.('role','alert');if(reveal)node.scrollIntoView?.({block:'nearest'});}};
  const protect=fn=>async event=>{try{await fn(event);}catch(value){error(value);}};
  const form=document.querySelector('#message-job-form'),field=name=>form.elements.namedItem(name);
  const fieldNames=['title','manualInput','stepMin','stepMax','sendType','dailySend','specifiedDate','time','outTime'];
  let latestSnapshot=snapshot,progressFrame=null,editing=null,creationDraft=null,creationTargets=null,editRevision=0,saving=false,loadingEdit=false,savedAwaitingRefresh=false,refreshing=false,refreshError='',refreshResult='任务已保存',saveResult='';
  let targetsRefreshing=false,targetRetryTimer=null,targetRetryCount=0,targetRetryDeferred=false,targetControlSnapshot=null,targetControlsBusy=null;
  const mergeProgress=value=>{
    if(value.revision<=latestSnapshot.revision)return false;
    const changed=new Map(value.jobs.map(job=>[job.id,job])),removed=new Set(value.removed),known=new Set(latestSnapshot.jobs.map(job=>job.id));
    latestSnapshot={...latestSnapshot,revision:value.revision,runtime:value.runtime,jobs:[...value.jobs.filter(job=>!known.has(job.id)),...latestSnapshot.jobs.filter(job=>!removed.has(job.id)).map(job=>changed.get(job.id)||job)]};return true;
  };
  const readJobs=async()=>{const next=await invoke('getMessageJobs');return next.revision<latestSnapshot.revision?latestSnapshot:next;};
  const statistics=new WeakMap(),jobStats=job=>{
    let value=statistics.get(job);if(value)return value;
    value={submitted:0,failed:0,uncertain:0,sending:0,waiting:0,firstIssue:null};
    for(const member of job.members){if(member.status==='complete')value.submitted++;else if(member.status==='fail')value.failed++;else if(member.status==='uncertain')value.uncertain++;else if(member.status==='sending')value.sending++;else if(member.status==='waiting')value.waiting++;if(!value.firstIssue&&['fail','uncertain'].includes(member.status))value.firstIssue=member;}
    statistics.set(job,value);return value;
  };
  const jobActions=new Map();
  let renderedMedia=null,storageRetryPending=false,storageMessage='';
  const jobExecutionPending=id=>jobPending(latestSnapshot.jobs.find(job=>job.id===id),latestSnapshot.runtime);
  const taskButtonDisabled=(command,id)=>{
    return latestSnapshot.runtime?.halted===true||jobActions.get(id)?.pending===true||command==='remove'&&jobExecutionPending(id)||['edit','copy'].includes(command)&&(saving||savedAwaitingRefresh||refreshing||loadingEdit||media.busy);
  };
  const mediaContexts=new Set();
  const newMedia=(accountId,jobId,mediaList=[])=>{const value={accountId,jobId,mediaList:mediaList.map(item=>({...item})),draftId:null,busy:false,closed:false,opening:null};mediaContexts.add(value);return value;};
  let media=newMedia(captured.id);
  const closeMedia=value=>{
    if(!value||value.closed)return;value.closed=true;mediaContexts.delete(value);
    if(value.draftId)void invoke('closeTaskMediaDraft',{draftId:value.draftId}).catch(()=>{});
  };
  const mediaCurrent=value=>active()&&!value.closed&&media===value;
  const ensureMedia=async value=>{
    if(value.draftId)return value;
    if(!value.opening)value.opening=(async()=>{
      const next=await invoke('openTaskMediaDraft',{accountId:value.accountId,...(value.jobId?{jobId:value.jobId}:{})});
      if(!next?.draftId||!Array.isArray(next.mediaList))throw new Error('媒体草稿响应无效');
      if(!mediaCurrent(value)){void invoke('closeTaskMediaDraft',{draftId:next.draftId}).catch(()=>{});return null;}
      value.draftId=next.draftId;value.mediaList=next.mediaList.map(item=>({...item}));return value;
    })();
    try{return await value.opening;}finally{value.opening=null;}
  };
  const renderMedia=()=>{
    if(!active())return;
    const disabled=saving||loadingEdit||media.busy,list=document.querySelector('#job-media-list');
    document.querySelector('#job-add-media').disabled=disabled;
    document.querySelector('#job-media-state').textContent=media.busy?'正在处理媒体，请完成选择后继续。':media.mediaList.length?'已添加 '+media.mediaList.length+' 项媒体。':'';
    if(renderedMedia?.context===media&&renderedMedia.items===media.mediaList){
      if(renderedMedia.disabled!==disabled)for(const button of list.querySelectorAll('.message-job-media-remove'))button.disabled=disabled;
      renderedMedia.disabled=disabled;return;
    }
    renderedMedia={context:media,items:media.mediaList,disabled};list.replaceChildren();
    for(const [index,item]of media.mediaList.entries()){
      const card=document.createElement('article'),name=document.createElement('span'),state=document.createElement('span'),remove=document.createElement('button');
      card.className='message-job-media-card';name.className='message-job-media-name';name.textContent=item.name||'附件 '+(index+1);
      if(media.draftId&&item.assetId&&!item.legacy&&item.available&&item.previewable&&item.previewUrl){
        const preview=document.createElement(String(item.type||'').startsWith('video/')?'video':'img');preview.src=item.previewUrl;preview.className='message-job-media-preview';
        if(preview.tagName==='VIDEO'){preview.controls=true;preview.preload='metadata';}else preview.alt=item.name||'附件预览';
        preview.onerror=()=>{if(mediaCurrent(context)){state.textContent='预览失败，附件仍保留；可删除后重新添加。';state.className='message-job-media-error';}};
        card.append(preview);
      }
      const context=media;
      state.className='message-job-media-note';state.textContent=item.error?String(item.error):item.sendable===false?'此格式暂不支持发送；附件仍保留，请删除或换为 PNG/JPEG/GIF/WebP、MP4/MOV/WebM。':item.legacy||!item.assetId?'旧附件配置，无法预览；可保留或删除。':item.available===false?'附件文件缺失或损坏；配置仍保留。':item.previewable===false?'本地附件已保存；此格式暂不预览。':!item.previewUrl?'正在读取附件预览…':`${(Number(item.size||0)/1048576).toFixed(2)} MiB`;
      if(item.error||item.available===false||item.sendable===false)state.className='message-job-media-error';
      remove.type='button';remove.className='message-job-media-remove';remove.textContent='×';remove.title='删除 '+name.textContent;remove.setAttribute('aria-label',remove.title);remove.disabled=disabled;
      remove.onclick=protect(async()=>{
        if(!mediaCurrent(context)||context.busy||saving||loadingEdit)return;
        const hadDraft=!!context.draftId;context.busy=true;updateEditingUI();clearError();
        try{
          if(!await ensureMedia(context)||!mediaCurrent(context))return;
          const itemId=hadDraft?item.id:context.mediaList[index]?.id;if(!itemId||!context.mediaList.some(value=>value.id===itemId))throw new Error('附件已变化，未删除');
          const next=await invoke('removeTaskMedia',{draftId:context.draftId,itemId});
          if(!mediaCurrent(context))return;
          if(next.draftId!==context.draftId||!Array.isArray(next.mediaList))throw new Error('媒体草稿响应无效');
          context.mediaList=next.mediaList.map(item=>({...item}));
        }finally{context.busy=false;if(mediaCurrent(context))updateEditingUI();}
      });
      card.append(name,state,remove);list.append(card);
    }
  };
  const editable=(job,value=latestSnapshot)=>!!job&&!jobPending(job,value.runtime)&&!(jobStats(job).sending||jobStats(job).uncertain||jobStats(job).submitted);
  const clearError=()=>{const node=loadingRoot.querySelector('#modal-error');if(node){node.hidden=true;node.textContent='';}};
  const wireTargets=()=>{for(const select of document.querySelectorAll('[data-all-targets]'))select.onchange=()=>{for(const input of document.querySelectorAll(`[data-target-kind="${select.dataset.allTargets}"] input`))if(!input.disabled){input.checked=select.checked;input.onchange?.();}};};
  const setMessages=values=>{
    const list=document.querySelector('#job-message-list');list.replaceChildren();
    (values.length?values:['']).forEach((value,index)=>{const label=document.createElement('label'),input=document.createElement('textarea');label.textContent='消息内容 '+(index+1);input.dataset.jobText='';input.rows=3;input.maxLength=12000;input.value=value;label.append(input);list.append(label);});
  };
  const formDraft=()=>({fields:Object.fromEntries(fieldNames.map(name=>[name,field(name).value])),messageList:[...form.querySelectorAll('[data-job-text]')].map(node=>node.value),selected:[...form.querySelectorAll('[data-job-target]:checked')].map(node=>node.value),accountIds:[...form.querySelectorAll('[data-job-account]:checked')].map(node=>node.value),media});
  const setTargets=(value,selected,retainMissing=false)=>{
    if(retainMissing){const known=new Set((value.targets||[]).map(item=>item.uid)),chosen=new Set(selected);value={...value,targets:[...(value.targets||[]),...(targets.targets||[]).filter(item=>chosen.has(item.uid)&&!known.has(item.uid)).map(item=>({...item,selectable:false,reasonCode:'target-no-longer-loaded'}))]};}
    targets=value;
    document.querySelector('#message-jobs-capability').textContent=capability(value);
    for(const type of ['contact','group'])loadingRoot.querySelector(`[data-target-kind="${type}"]`).innerHTML=targetList(type);
    const chosen=new Set(selected);for(const input of form.querySelectorAll('[data-job-target]'))input.checked=chosen.has(input.value);
    for(const input of document.querySelectorAll('[data-all-targets]'))input.checked=false;
    wireTargets();
  };
  const clearTargetRetry=()=>{targetRetryDeferred=false;if(targetRetryTimer!==null){clearTimeout(targetRetryTimer);targetRetryTimer=null;}};
  const updateTargetUI=()=>{
    const busy=targetsRefreshing||saving||loadingEdit;
    const button=document.querySelector('#job-target-refresh'),label=targetsRefreshing?'正在读取…':'刷新群组和联系人';button.disabled=busy;if(button.textContent!==label)button.textContent=label;
    const status=document.querySelector('#job-target-state'),text=targetsRefreshing?'正在重新读取群组和联系人…':targetStatus(targets)+(targetState(targets)==='loading'&&targetRetryCount>=3?'；仍未就绪，可稍后点击刷新。':'');if(status.textContent!==text)status.textContent=text;
    if(targetControlSnapshot!==targets||targetControlsBusy!==busy){
      const byId=new Map((targets.targets||[]).map(item=>[item.uid,item]));
      for(const input of form.querySelectorAll('[data-job-target]')){
        const unavailable=!targetListUsable(targets)||byId.get(input.value)?.selectable===false;
        // A previously selected group may disappear or lose permission. Keep
        // it visible and let the user uncheck it; it cannot then be reselected.
        input.disabled=busy||unavailable&&!input.checked;
        input.onchange=()=>{if(unavailable&&!input.checked)input.disabled=true;};
      }
      for(const input of document.querySelectorAll('[data-all-targets]'))input.disabled=busy||!targetListUsable(targets);
      targetControlSnapshot=targets;targetControlsBusy=busy;
    }
  };
  const scheduleTargetRetry=()=>{
    clearTargetRetry();
    if(!active()||targetState(targets)!=='loading'||targetRetryCount>=3)return;
    const delay=[1000,2000,4000][targetRetryCount++];
    targetRetryTimer=setTimeout(()=>{
      targetRetryTimer=null;
      if(saving||loadingEdit||targetsRefreshing){targetRetryDeferred=true;targetRetryCount--;return;}
      return refreshTargets(true);
    },delay);
  };
  const refreshTargets=async(automatic=false)=>{
    if(!active()||targetsRefreshing||saving||loadingEdit)return;
    clearTargetRetry();if(!automatic)targetRetryCount=0;
    const revision=editRevision,accountId=editing?.accountId||captured.id,ownerId=targets.ownerId;
    const selected=[...form.querySelectorAll('[data-job-target]:checked')].map(input=>input.value);
    targetsRefreshing=true;updateEditingUI();
    try{
      const next=await invoke('messageTargets',{accountId,...(ownerId?{ownerId}:{})});
      if(!active()||revision!==editRevision)return;
      if(ownerId&&next.ownerId&&next.ownerId!==ownerId)throw new Error('对象列表的登录账号已变化，请重新打开群发工具');
      if(targetState(next)==='error')setTargets({...next,ownerId:ownerId||next.ownerId,targets:next.failedCount?next.targets:targets.targets||[]},selected,true);
      else setTargets(next,selected,true);
    }catch(value){if(active()&&revision===editRevision)setTargets({...targets,ready:false,targetState:'error',loadError:String(value.message||value)},selected);}
    finally{targetsRefreshing=false;if(active()){updateEditingUI();if(revision===editRevision)scheduleTargetRetry();}}
  };
  const updateRefreshUI=()=>{
    const result=document.querySelector('#job-save-result'),failure=document.querySelector('#job-refresh-error'),retry=document.querySelector('#job-refresh');
    result.textContent=saveResult;result.hidden=!saveResult;failure.textContent=refreshError;failure.hidden=!refreshError;retry.hidden=!savedAwaitingRefresh;retry.disabled=refreshing;retry.textContent=refreshing?'正在读取任务列表…':'重新读取任务列表';
  };
  const updateEditingUI=()=>{
    const save=document.querySelector('#job-save'),hint=document.querySelector('#job-editing-state'),cancel=document.querySelector('#job-cancel-edit');
    save.textContent=loadingEdit?'正在读取原账号…':editing?'保存修改（暂停）':'保存任务（暂停）';save.disabled=saving||savedAwaitingRefresh||refreshing||loadingEdit||targetsRefreshing||media.busy||!!editing&&!editable(latestSnapshot.jobs.find(job=>job.id===editing.id));
    hint.hidden=cancel.hidden=!editing;
    cancel.disabled=saving||loadingEdit||media.busy;
    if(editing)hint.textContent=`正在编辑${editing.kind==='cron'?'定时任务':'群发'}：${editing.title||'未命名任务'} · 固定原账号 ${accounts.find(value=>value.id===editing.accountId)?.name||'原账号已移除'}；保存后暂停，不重新分配对象。`;
    for(const input of form.querySelectorAll('[data-job-account]')){input.disabled=!!editing;if(editing)input.checked=input.value===editing.accountId;}
    loadingRoot.querySelector('section.message-jobs').dataset.kind=editing?.kind||kind;
    const options=document.querySelector('#job-account-options');if(options)options.hidden=!!editing;
    document.querySelector('#job-add-text').disabled=saving||loadingEdit||media.busy;
    for(const button of document.querySelectorAll('[data-job-command]'))button.disabled=taskButtonDisabled(button.dataset.jobCommand,button.dataset.jobId);
    updateRefreshUI();updateTargetUI();renderMedia();
    if(targetRetryDeferred&&!saving&&!loadingEdit&&!targetsRefreshing)scheduleTargetRetry();
  };
  const cancelEditing=(saved=false)=>{
    if(!active()||!editing||media.busy||loadingEdit||saving&&saved!==true)return;
    clearTargetRetry();targetRetryCount=0;closeMedia(media);media=creationDraft.media;editRevision++;editing=null;loadingEdit=false;setTargets(creationTargets,creationDraft.selected);
    for(const [name,value]of Object.entries(creationDraft.fields))field(name).value=value;
    setMessages(creationDraft.messageList);const ids=new Set(creationDraft.accountIds);for(const input of form.querySelectorAll('[data-job-account]'))input.checked=ids.has(input.value);
    creationDraft=creationTargets=null;clearError();updateEditingUI();scheduleTargetRetry();
  };
  const editJob=async job=>{
    if(saving||savedAwaitingRefresh||refreshing||loadingEdit||targetsRefreshing||media.busy)return;
    if(!editable(job))throw new Error('已执行、正在提交或结果未明的任务不可编辑，请复制为新任务');
    if(!accounts.some(value=>value.id===job.accountId&&value.platform===job.platform))throw new Error('原账号已移除，不能切换账号编辑任务');
    clearTargetRetry();targetRetryCount=0;const revision=++editRevision;loadingEdit=true;updateEditingUI();
    try{
      const nextTargets=await invoke('messageTargets',{accountId:job.accountId,ownerId:job.ownerId});
      if(!active()||revision!==editRevision)return;
      const current=latestSnapshot.jobs.find(value=>value.id===job.id);
      if(!editable(current)||current.accountId!==job.accountId||current.ownerId!==job.ownerId)throw new Error('任务状态或原账号身份已变化，未替换当前表单');
      if(!nextTargets.ownerId||nextTargets.ownerId!==job.ownerId)throw new Error('原账号登录身份已变化，未替换当前表单');
      if(!editing){creationDraft=formDraft();creationTargets=targets;}
      else closeMedia(media);
      media=newMedia(current.accountId,current.id,current.mediaList||[]);
      editing=current;const selected=current.members.map(member=>member.uid),available=new Set((nextTargets.targets||[]).map(value=>value.uid));
      setTargets(nextTargets,selected);
      const at=new Date(current.execTime),expiry=new Date(current.outTime);
      const values={title:current.title||'',manualInput:selected.filter(uid=>!available.has(uid)).join('\n'),stepMin:current.stepMin,stepMax:current.stepMax,sendType:current.sendType,dailySend:current.dailySend,specifiedDate:current.specifiedDate||new Date(at.getTime()-at.getTimezoneOffset()*60000).toISOString().slice(0,10),time:String(current.hours??at.getHours()).padStart(2,'0')+':'+String(current.minutes??at.getMinutes()).padStart(2,'0'),outTime:new Date(expiry.getTime()-expiry.getTimezoneOffset()*60000).toISOString().slice(0,23)};
      for(const [name,value]of Object.entries(values))field(name).value=value;
      setMessages(current.messageList);clearError();updateEditingUI();
      if(media.mediaList.some(item=>item.assetId))await ensureMedia(media);
    }finally{if(active()&&revision===editRevision){loadingEdit=false;updateEditingUI();scheduleTargetRetry();}}
  };
  const jobRows=new Map();
  const actionLabels={edit:'读取编辑内容',copy:'复制任务',start:'开始',resume:'继续',pause:'暂停',stop:'停止',remove:'删除',retryFailed:'重试未提交项',resolveUncertain:'保存核对结果'};
  const actionResult={edit:'编辑内容已载入上方表单',copy:'已复制为新的暂停任务，点击开始后才执行',start:'已开始，等待调度执行',resume:'已继续，等待调度执行',pause:'已暂停后续发送',stop:'已停止后续发送',remove:'任务已删除',retryFailed:'已恢复等待，任务保持暂停；点击开始后才执行',resolveUncertain:'核对结果已保存，任务保持暂停'};
  const taskCommands=job=>{
    const commands=[];
    if(editable(job))commands.push(['edit','编辑']);
    commands.push(['copy','复制']);
    const {uncertain,waiting}=jobStats(job),pending=jobExecutionPending(job.id);
    if(job.status==='paused'&&waiting)commands.push(['start',pending||uncertain?'开始其余对象':'开始']);
    if(job.status==='blocked'&&waiting)commands.push(['resume',pending||uncertain?'继续其余对象':'继续']);
    if(['waiting','waitSending','blocked'].includes(job.status))commands.push(['pause','暂停']);
    if(!['stopped','outTime'].includes(job.status)&&(job.status!=='complete'||job.dailySend==='everyDay'))commands.push(['stop',job.status==='complete'?'停止后续周期':'停止']);
    commands.push(['remove','删除']);return commands;
  };
  let renderedStorage='';
  const render=value=>{
    if(!active())return;
    if(progressFrame!==null){cancelAnimationFrame(progressFrame);progressFrame=null;}
    if(value.revision<latestSnapshot.revision)value=latestSnapshot;
    latestSnapshot=value;updateEditingUI();
    const storage=document.querySelector('#message-jobs-storage'),storageKey=JSON.stringify([value.runtime.halted,storageRetryPending,storageMessage]);
    if(renderedStorage!==storageKey){renderedStorage=storageKey;storage.replaceChildren();
      if(value.runtime.halted){storage.textContent='任务保存失败，已停止所有发送。'+storageMessage;const button=document.createElement('button');button.textContent=storageRetryPending?'正在恢复保存…':'重试保存';button.disabled=storageRetryPending;button.onclick=async()=>{
        if(!active()||storageRetryPending)return;storageRetryPending=true;storageMessage='';render(latestSnapshot);
        try{const restored=await invoke('messageJobAction',{command:'retryPersistence'});if(!active())return;storageMessage='存储已恢复；已授权的等待任务会继续，暂停任务仍需点击开始。';render(restored);}
        catch(failure){if(active()){storageMessage='恢复失败：'+String(failure?.message||failure);error(failure);}}
        finally{storageRetryPending=false;if(active())render(latestSnapshot);}
      };storage.append(button);}else if(storageMessage)storage.textContent=storageMessage;
    }
    const jobs=value.jobs.filter(job=>job.platform===captured.platform),list=document.querySelector('#message-jobs-list'),ids=new Set(jobs.map(job=>job.id));
    for(const [id,row]of jobRows)if(!ids.has(id)){row.node.remove();jobRows.delete(id);if(!jobActions.get(id)?.pending)jobActions.delete(id);}
    if(!jobs.length){list.textContent='暂无任务';}
    else if(!jobRows.size)list.replaceChildren();
    jobs.forEach((job,index)=>{
      let row=jobRows.get(job.id);
      if(!row){
        const node=document.createElement('article'),summary=document.createElement('div'),actions=document.createElement('div'),feedback=document.createElement('p'),details=document.createElement('details'),heading=document.createElement('summary'),members=document.createElement('div');
        node.className='message-job-record';node.dataset.jobRecord=job.id;summary.dataset.jobSummary='';actions.className='message-job-actions';feedback.dataset.jobActionStatus=job.id;feedback.setAttribute('aria-live','polite');details.append(heading,members);node.append(summary,actions,feedback,details);row={node,summary,actions,feedback,details,heading,members,buttons:new Map(),markup:null,membersMarkup:null};jobRows.set(job.id,row);
        details.ontoggle=()=>{if(active()&&jobRows.get(job.id)?.details===details)render(latestSnapshot);};
      }
      const executionPending=jobExecutionPending(job.id),pendingMembersKey=JSON.stringify((value.runtime.pendingMembers||[]).filter(member=>member.jobId===job.id)),action=jobActions.get(job.id),actionKey=JSON.stringify([action?.pending,action?.error,action?.text]);
      if(row.job===job&&row.executionPending===executionPending&&row.pendingMembersKey===pendingMembersKey&&row.halted===value.runtime.halted&&row.open===row.details.open&&row.actionKey===actionKey){if(list.children[index]!==row.node)list.insertBefore(row.node,list.children[index]||null);return;}
      Object.assign(row,{job,executionPending,pendingMembersKey,halted:value.runtime.halted,open:row.details.open,actionKey});
      const {submitted,failed,uncertain,sending,firstIssue}=jobStats(job),issue=firstIssue?(memberReason(firstIssue)||'未记录具体原因，请核对执行记录'):'';
      const interval=Number.isFinite(job.stepMin)&&Number.isFinite(job.stepMax)?` · 间隔 ${job.stepMin===job.stepMax?job.stepMin:job.stepMin+'–'+job.stepMax} 秒`:'';
      const markup=`<strong>${html(job.title||'未命名任务')}</strong> <span>${html(accounts.find(value=>value.id===job.accountId)?.name||'原账号已移除')}</span><span> ${html(job.status==='complete'?'执行结束':statusNames[job.status]||job.status)} · 已提交 ${submitted}/${job.members.length}${sending?' · 处理中 '+sending:''}${failed?' · 失败 '+failed:''}${uncertain?' · 结果未明 '+uncertain:''}</span><p class="subtle">${html(new Date(job.execTime).toLocaleString())} · ${job.dailySend==='everyDay'?'每日':'一次'}${html(interval)} · ${html(reasonNames[job.reasonCode]||job.reasonCode||'')}</p>${issue?`<p class="inline-error" role="status">${html(issue)}</p>`:''}`;
      if(row.markup!==markup){row.summary.innerHTML=markup;row.markup=markup;}
      const commands=taskCommands(job),allowed=new Set(commands.map(([command])=>command));
      for(const [command,button]of row.buttons)if(!allowed.has(command)){button.remove();row.buttons.delete(command);}
      commands.forEach(([command,label],position)=>{
        let button=row.buttons.get(command);
        if(!button){button=document.createElement('button');button.dataset.jobCommand=command;button.dataset.jobId=job.id;row.buttons.set(command,button);}
        if(!button.dataset.confirmed)button.textContent=label;
        if(row.actions.children[position]!==button)row.actions.insertBefore(button,row.actions.children[position]||null);
      });
      row.heading.textContent='执行记录（'+job.members.length+'）';
      const membersMarkup=row.details.open?job.members.map(member=>memberRecord(job,member,value.runtime)).join(''):'';
      if(row.membersMarkup!==membersMarkup){row.members.innerHTML=membersMarkup;row.membersMarkup=membersMarkup;}
      let waitingReason='';
      if(value.runtime.halted)waitingReason='存储尚未恢复，请先点击“重试保存”。';
      else if(executionPending&&['paused','stopped','blocked'].includes(job.status))waitingReason=(['paused','stopped'].includes(job.status)?'后续发送已暂停或停止。':'')+'本任务部分对象原提交尚未结束，请等待结果更新；这些对象不会重复提交。'+(jobStats(job).waiting&&job.status!=='stopped'?'可以继续其余待发送对象。':'');
      else if(uncertain&&['waiting','paused','blocked'].includes(job.status))waitingReason=jobStats(job).waiting?'结果未明的对象会跳过，仅处理其余未提交对象；请展开执行记录核对未明项，不会整批重发。':'有提交结果未明的对象，请展开执行记录核对；没有其余待发送对象，不会自动重发。';
      else if(['waiting','waitSending'].includes(job.status))waitingReason=job.sendType==='scheduled'&&Date.now()<=job.execTime?'尚未到设定发送时间。':job.kind==='broadcast'?'按设定间隔启动下一对象；不同群可同时处理，同一群等待前一次处理结束。':'按任务间隔依次执行。';
      const feedback=action?.pending||action?.error?action.text:[action?.text,waitingReason].filter(Boolean).join(' ');
      row.feedback.textContent=feedback||'';row.feedback.hidden=!feedback;row.feedback.className=action?.error?'inline-error':'subtle';row.feedback.setAttribute('role',action?.error?'alert':'status');
      if(list.children[index]!==row.node)list.insertBefore(row.node,list.children[index]||null);
      for(const button of row.node.querySelectorAll('[data-job-command]')){button.disabled=taskButtonDisabled(button.dataset.jobCommand,button.dataset.jobId);button.onclick=async()=>{
        if(!active()||button.disabled||taskButtonDisabled(button.dataset.jobCommand,button.dataset.jobId))return;
        const command=button.dataset.jobCommand,id=button.dataset.jobId;
        if(command==='remove'&&!button.dataset.confirmed){button.dataset.confirmed='1';button.textContent='再次点击确认删除';jobActions.set(id,{pending:false,text:'再次点击“确认删除”才会删除任务；不会撤回已提交的消息。'});render(latestSnapshot);return;}
        await performTask(id,command,async()=>{
          const current=latestSnapshot.jobs.find(job=>job.id===id);
          if(!current||!taskCommands(current).some(([allowed])=>allowed===command))throw new Error('任务状态已变化，请使用当前可用按钮。');
          if(command==='edit'){await editJob(latestSnapshot.jobs.find(job=>job.id===id));document.querySelector('#job-editing-state')?.scrollIntoView?.({block:'start'});return;}
          if(command==='copy')return copyJob(id);
          return invoke('messageJobAction',{command,id});
        },!['edit','copy'].includes(command));
      };}
      for(const select of row.node.querySelectorAll('[data-resolve-job]')){select.disabled=value.runtime.halted||action?.pending===true||memberPending(job,job.members.find(member=>member.uid===select.dataset.uid),value.runtime);select.onchange=async()=>{if(!select.value||select.disabled)return;const submitted=select.value==='submitted';await performTask(select.dataset.resolveJob,'resolveUncertain',()=>{const current=latestSnapshot.jobs.find(job=>job.id===select.dataset.resolveJob),member=current?.members.find(member=>member.uid===select.dataset.uid);if(!member||memberPending(current,member,latestSnapshot.runtime))throw new Error('此对象原提交尚未结束，请等待结果更新');return invoke('messageJobAction',{command:'resolveUncertain',id:select.dataset.resolveJob,uid:select.dataset.uid,submitted});},true);};}
      for(const button of row.node.querySelectorAll('[data-job-retry-failed]')){button.disabled=value.runtime.halted||action?.pending===true;button.onclick=async()=>{
        if(!active()||button.disabled)return;
        const id=button.dataset.jobRetryFailed,uid=button.dataset.uid,job=latestSnapshot.jobs.find(value=>value.id===id),member=job?.members.find(value=>value.uid===uid);
        await performTask(id,'retryFailed',()=>{if(!canRetryMember(job,member)||jobExecutionPending(id))throw new Error('仅明确未提交且未在执行的部分可重试；已提交附件不会重发');return invoke('messageJobAction',{command:'retryFailed',id,uid});},true);
      };}
    });
  };
  const performTask=async(id,command,operation,refresh)=>{
    if(!active()||jobActions.get(id)?.pending)return;
    const state={command,pending:true,error:false,text:'正在'+actionLabels[command]+'…'};jobActions.set(id,state);clearError();render(latestSnapshot);
    try{
      const result=await operation();if(!active())return;
      state.text=actionResult[command];
      if(refresh){
        if(result?.removed===true)render({...latestSnapshot,jobs:latestSnapshot.jobs.filter(job=>job.id!==id)});
        else if(result?.id===id&&Array.isArray(result.members))render({...latestSnapshot,jobs:latestSnapshot.jobs.map(job=>job.id===id?result:job)});
        try{const next=await readJobs();if(!active())return;render(next);}
        catch(failure){if(!active())return;state.error=state.refreshFailure=true;state.text=actionResult[command]+'；任务列表刷新失败：'+String(failure?.message||failure)+'。请重新读取列表，不要重复提交。';refreshResult=actionResult[command];refreshError=state.text;savedAwaitingRefresh=true;}
      }
      if(command==='copy'&&savedAwaitingRefresh){state.error=state.refreshFailure=true;state.text=refreshError;}
      if(command==='remove'){jobActions.delete(id);toast(actionResult[command]);}
      if(command==='retryFailed')toast(actionResult[command]);
      if(['start','resume'].includes(command)&&!latestSnapshot.jobs.some(job=>job.id===id))toast('开始操作已受理；已确认完成的任务会自动清理。');
    }catch(failure){if(active()){state.error=true;state.text=String(failure?.message||failure);error(failure,false);}}
    finally{state.pending=false;if(active())render(latestSnapshot);}
  };
  const mergeSavedJobs=saved=>{
    const savedJobs=(Array.isArray(saved)?saved:[saved]).filter(value=>value&&typeof value.id==='string'&&Array.isArray(value.members)),ids=new Set(savedJobs.map(value=>value.id));
    render({...latestSnapshot,jobs:[...savedJobs,...latestSnapshot.jobs.filter(value=>!ids.has(value.id))]});
  };
  const refreshJobs=async()=>{
    if(!active()||refreshing)return;
    refreshing=true;refreshError='';updateEditingUI();
    try{const next=await readJobs();if(!active())return;savedAwaitingRefresh=false;for(const state of jobActions.values())if(state.refreshFailure){state.error=state.refreshFailure=false;state.text=actionResult[state.command];}render(next);}
    catch(value){if(active())refreshError=refreshResult+'；任务列表读取失败：'+String(value?.message||value)+'。请重新读取列表，'+(refreshResult==='任务已复制'?'无需再次复制。':'无需再次保存。');}
    finally{refreshing=false;if(active())updateEditingUI();}
  };
  const copyJob=async id=>{
    if(saving||savedAwaitingRefresh||refreshing||loadingEdit||media.busy)return;
    saving=true;saveResult='';clearError();updateEditingUI();
    try{
      const copied=await invoke('copyMessageJob',{id});if(!active())return;
      saveResult='已复制为新的暂停任务：'+(copied?.title||'未命名任务')+'；仍绑定原账号，点击开始后才执行。';refreshResult='任务已复制';savedAwaitingRefresh=true;
      toast('已复制为新的暂停任务，仍绑定原账号；点击开始后才执行');mergeSavedJobs(copied);await refreshJobs();
    }finally{saving=false;if(active())updateEditingUI();}
  };
  document.querySelector('#job-refresh').onclick=refreshJobs;
  document.querySelector('#job-target-refresh').onclick=()=>refreshTargets();
  wireTargets();document.querySelector('#job-cancel-edit').onclick=()=>cancelEditing();
  document.querySelector('#job-add-text').onclick=()=>{if(!active()||saving||loadingEdit||media.busy)return;const list=document.querySelector('#job-message-list'),label=document.createElement('label'),field=document.createElement('textarea');label.textContent='消息内容 '+(list.children.length+1);field.dataset.jobText='';field.rows=3;field.maxLength=12000;label.append(field);list.append(label);field.focus?.();};
  const addMedia=async files=>{
    const context=media;if(!mediaCurrent(context)||context.busy||saving||loadingEdit)return;
    context.busy=true;updateEditingUI();clearError();
    try{
      if(!await ensureMedia(context)||!mediaCurrent(context))return;
      const selected=files||[null],initialCount=context.mediaList.length;
      for(const [index,file]of selected.entries()){
        if(!mediaCurrent(context))return;
        let next;
        try{next=file?await window.free.addDroppedTaskMedia(context.draftId,file):await invoke('addTaskMedia',{draftId:context.draftId});}
        catch(cause){
          const reason=importFailureReason(cause);
          if(!files)throw new Error(reason,{cause});
          throw new Error(`导入第 ${index+1} 项失败：${reason}。本次已导入 ${context.mediaList.length-initialCount} 项，后续 ${selected.length-index-1} 项未导入；原有和已导入的附件保留。`,{cause});
        }
        if(!mediaCurrent(context))return;
        if(next.draftId!==context.draftId||!Array.isArray(next.mediaList))throw new Error('媒体草稿响应无效');
        context.mediaList=next.mediaList.map(item=>({...item}));
      }
    }finally{context.busy=false;if(mediaCurrent(context))updateEditingUI();}
  };
  document.querySelector('#job-add-media').onclick=protect(()=>addMedia());
  const dropzone=document.querySelector('#job-media-dropzone');
  const hasFiles=transfer=>Array.from(transfer?.types||[]).includes('Files')||transfer?.files?.length>0;
  loadingRoot.ondragover=event=>{
    if(!hasFiles(event.dataTransfer)||!active())return;
    event.preventDefault();const allowed=!saving&&!loadingEdit&&!media.busy;
    event.dataTransfer.dropEffect=allowed?'copy':'none';dropzone.classList.toggle('drag-active',allowed);
  };
  loadingRoot.ondragleave=event=>{if(!event.relatedTarget||!loadingRoot.contains(event.relatedTarget))dropzone.classList.remove('drag-active');};
  loadingRoot.ondrop=protect(async event=>{
    if(!hasFiles(event.dataTransfer))return;
    event.preventDefault();dropzone.classList.remove('drag-active');
    if(!active())return;
    if(saving||loadingEdit||media.busy)throw new Error('媒体正在处理，请完成后再拖入文件');
    const files=Array.from(event.dataTransfer.files);
    if(!files.length)throw new Error('请拖入本地图片或视频文件');
    await addMedia(files);
  });
  document.querySelector('#message-job-form').onsubmit=protect(async event=>{
    event.preventDefault();const form=event.currentTarget;if(!active()||saving||savedAwaitingRefresh||refreshing||loadingEdit||targetsRefreshing||media.busy||!form.reportValidity())return;
    const values=new FormData(form),time=String(values.get('time')).split(':').map(Number),selected=[...form.querySelectorAll('[data-job-target]:checked')].map(input=>input.value),manual=String(values.get('manualInput')).split('\n').map(value=>value.trim()).filter(Boolean);
    const accountIds=[...form.querySelectorAll('[data-job-account]:checked')].map(node=>node.value);
    if(selected.length&&!targetListUsable(targets))throw new Error('所选对象尚未核对完成，请先刷新群组和联系人');
    const unavailable=selected.find(uid=>!(targets.targets||[]).some(item=>item.uid===uid&&item.selectable!==false));
    if(unavailable)throw new Error('所选对象当前不可发送，请核对或取消勾选：'+unavailable);
    const original=editing,formKind=original?.kind||kind,revision=editRevision;
    if(original&&!editable(latestSnapshot.jobs.find(job=>job.id===original.id)))throw new Error('任务已执行、正在提交或结果未明，不能覆盖；请复制为新任务');
    if(!original&&formKind==='broadcast'&&!accountIds.length)throw new Error('请选择允许使用的实例');
    const messageList=[...form.querySelectorAll('[data-job-text]')].map(node=>node.value);
    if(!messageList.some(value=>value.trim())&&!media.mediaList.length)throw new Error('请添加消息内容或媒体');
    const submittedMedia=media;
    const input={accountId:original?.accountId||(accountIds.length===1?accountIds[0]:captured.id),...(!original&&accountIds.length>1?{accountIds}:{}),kind:formKind,title:String(values.get('title')),targets:[...new Set([...selected,...manual])],messageList,...(original?{id:original.id}:{}),...(media.draftId?{mediaDraftId:media.draftId}:original?{mediaList:original.mediaList||[]}:{}),stepMin:Number(values.get('stepMin')),stepMax:Number(values.get('stepMax')),sendType:formKind==='broadcast'?'immediately':String(values.get('sendType')),dailySend:formKind==='broadcast'?'once':String(values.get('dailySend')),specifiedDate:String(values.get('specifiedDate')),hours:time[0],minutes:time[1],...(values.get('outTime')?{outTime:new Date(String(values.get('outTime'))).getTime()}:{})};
    if(selected.length)input.targetSource={accountId:original?.accountId||captured.id,ownerId:targets.ownerId};
    saving=true;saveResult='';clearError();updateEditingUI();
    try{
      const saved=await invoke(original?'updateMessageJob':accountIds.length>1?'saveDistributedMessageJobs':'saveMessageJob',input);
      closeMedia(submittedMedia);if(!active())return;
      if(original&&revision===editRevision&&editing?.id===original.id)cancelEditing(true);
      else if(!original&&media===submittedMedia){media=newMedia(captured.id);field('title').value='';field('manualInput').value='';setMessages([]);for(const input of form.querySelectorAll('[data-job-target]'))input.checked=false;for(const input of document.querySelectorAll('[data-all-targets]'))input.checked=false;}
      saveResult=(original?'任务修改已保存为暂停':'任务已保存为暂停')+'：'+(input.title||'未命名任务')+'；点击开始后才执行。';refreshResult='任务已保存';savedAwaitingRefresh=true;toast(original?'任务修改已保存为暂停；点击开始后才执行':'任务已保存为暂停；点击开始后才执行');
      mergeSavedJobs(saved);await refreshJobs();
    }finally{saving=false;if(active())updateEditingUI();}
  });
  for(const value of pendingProgress)mergeProgress(value);pendingProgress.length=0;
  receiveProgress=value=>{if(active()&&mergeProgress(value)&&progressFrame===null)progressFrame=requestAnimationFrame(()=>{progressFrame=null;render(latestSnapshot);});};
  render(latestSnapshot);scheduleTargetRetry();
  cleanup=()=>{if(disposed)return;disposed=true;editRevision++;clearTargetRetry();loadingRoot.ondragover=loadingRoot.ondragleave=loadingRoot.ondrop=null;stopProgress();if(progressFrame!==null){cancelAnimationFrame(progressFrame);progressFrame=null;}observer?.disconnect();for(const context of [...mediaContexts])closeMedia(context);};
  const observer=typeof MutationObserver==='function'?new MutationObserver(()=>{if(!active())cleanup();}):null;
  observer?.observe(modal,{childList:true,subtree:true});
  window.FreeMessageJobs.unsubscribe=cleanup;
}};
