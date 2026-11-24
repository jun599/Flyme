'use strict';

// Local bulk/cron scheduler. Broadcast concurrency follows the user's current
// requirements; it is not a claim of equivalence to Free's original scheduler.
// Native execution is injected; a resolved promise alone is never delivery.
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {performance} = require('node:perf_hooks');
const {AtomicWriter}=require('./atomic-writer.cjs');
const {findMediaSyncMembers,mediaSyncReceipts}=require('./media-sync-scope.cjs');
const PLATFORMS = new Set(['whatsapp', 'telegram-k', 'telegram-z']);
const MEMBER_STATES = new Set(['waiting', 'sending', 'complete', 'fail', 'uncertain']);
const JOB_STATES = new Set(['waiting', 'waitSending', 'paused', 'stopped', 'blocked', 'complete', 'outTime']);
const MAX_BYTES = 64 * 1024 * 1024;
// Supported native adapters cap prepared operations at 20 per
// account. Keep excess recipients waiting before allocating a native operation.
const MAX_ACCOUNT_EXECUTIONS = 20;
const clone = value => structuredClone(value);
// Injected in-memory stores can confirm synchronously; the production file
// writer confirms asynchronously. Both publish only after durable success.
const afterSave=(value,done)=>value&&typeof value.then==='function'?value.then(done):done(value);
const hasDailyWindow=job=>job.sendType==='scheduled'||job.dailySend==='everyDay';
const windowStart=job=>job.execTime+(job.sendType==='scheduled'?1:0);
const scheduledWindowOpen=(job,now)=>!hasDailyWindow(job)||windowStart(job)<=now&&now<job.outTime;
const confirmedMembers=members=>Array.isArray(members)&&members.length>0&&members.every(member=>member?.status==='complete'&&member.submitted===true&&(member.mediaResults===undefined||Array.isArray(member.mediaResults)&&member.mediaResults.every(receipt=>receipt?.status==='submitted'&&!['pending','failed','blocked'].includes(receipt.localUpdateState))));
const submittedMedia=(job,member)=>job.mediaList.length>0&&job.mediaList.every((ref,index)=>member.mediaResults?.some(receipt=>receipt.index===index&&receipt.assetId===ref.assetId&&receipt.status==='submitted'));
const submittedTarget=(job,member)=>job.mediaList.length?submittedMedia(job,member):member.textReceipt!==undefined;
const text = (value, label, max = 200) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\0-\x1f]/.test(value)) throw new Error(`${label}无效`);
  return value;
};
const code = value => typeof value === 'string' && /^[a-z0-9-]{1,80}$/.test(value) ? value : 'execution-unconfirmed';
const number = (value, label, min, max) => {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error(`${label}无效`);
  return value;
};
function normalizeTargets(values) {
  if (!Array.isArray(values) || values.length > 10000) throw new Error('发送对象需为不超过10000项的列表');
  // Free deduplicates before trim, which can send twice for "1" and " 1".
  // Normalize first; a formatting duplicate must not duplicate a real send.
  return [...new Set(values.map(value => text(typeof value === 'string' ? value : value?.uid, '发送对象', 200).trim()))];
}
function targetReferences(value,platform,targets) {
  if(value===undefined)return undefined;
  if(!['whatsapp','telegram-k','telegram-z'].includes(platform)||!value||typeof value!=='object'||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype)throw new Error('目标号码引用无效');
  const allowed=new Set(targets),result={};
  for(const key of Reflect.ownKeys(value)){
    const property=Object.getOwnPropertyDescriptor(value,key),phone=property?.value;
    const validKey=typeof key==='string'&&(platform==='telegram-z'?/^menu_[1-9]\d{0,19}$/.test(key):platform==='telegram-k'?/^menu_[1-9]\d{0,15}$/.test(key)&&Number.isSafeInteger(Number(key.slice(5))):/^\d{1,100}@(c\.us|lid)$/.test(key));
    if(!validKey||!allowed.has(key)||!Object.hasOwn(property,'value')||typeof phone!=='string'||!/^\d{1,100}$/.test(phone))throw new Error('目标号码引用无效');
    result[key]=phone;
  }
  return result;
}
function mediaReceipts(value,mediaList) {
  if(value===undefined)return undefined;
  if(!Array.isArray(value)||value.length>mediaList.length)throw new Error('媒体逐项回执无效');
  const seen=new Set();return value.map(item=>{
    if(!item||typeof item!=='object'||!Number.isSafeInteger(item.index)||item.index<0||item.index>=mediaList.length||seen.has(item.index)||item.assetId!==mediaList[item.index].assetId||!['submitted','uncertain','not-submitted'].includes(item.status)||item.status==='submitted'&&(typeof item.messageId!=='string'||!item.messageId||item.messageId.length>512||/[\0-\x1f]/.test(item.messageId)))throw new Error('媒体逐项回执无效');
    if(item.localUpdateState!==undefined&&!['pending','applied','failed','blocked'].includes(item.localUpdateState)||item.localUpdateId!==undefined&&(typeof item.localUpdateId!=='string'||!/^[-\w]{8,100}:\d{1,2}$/.test(item.localUpdateId))||item.groupedId!==undefined&&(item.status!=='submitted'||typeof item.groupedId!=='string'||!/^[-]?[1-9]\d{0,29}$/.test(item.groupedId)))throw new Error('媒体本地同步回执无效');
    seen.add(item.index);return{index:item.index,assetId:item.assetId,status:item.status,...(item.status==='submitted'?{messageId:item.messageId}:{}),...(item.groupedId?{groupedId:item.groupedId}:{}),...(item.localUpdateState?{localUpdateState:item.localUpdateState,localUpdateId:item.localUpdateId}:{})};
  });
}
function textReceipt(value) {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype||Reflect.ownKeys(value).length!==1||!Object.hasOwn(value,'messageId'))throw new Error('文字提交回执无效');
  return{messageId:text(value.messageId,'文字提交回执',512)};
}
function reconcileMemberResult(job,member,result,scope) {
  // Durable per-item acceptance is already the product's submission boundary.
  // Waiting for native cleanup must not demote that evidence or resend it.
  if(member.status==='complete'&&member.submitted===true&&submittedTarget(job,member))return;
  let invalid=false;
  try{
    const receipts=mediaReceipts(result?.receipts,job.mediaList);
    if(receipts!==undefined){
      const merged=new Map((member.mediaResults||[]).map(item=>[item.index,item]));
      for(const item of receipts){
        const old=merged.get(item.index);
        if(old?.status==='submitted'){
          if(item.status!=='submitted'||item.messageId!==old.messageId)invalid=true;
        }else merged.set(item.index,item);
      }
      if(!invalid)member.mediaResults=[...merged.values()].sort((a,b)=>a.index-b.index);
    }
  }catch{invalid=true;}
  const receipts=member.mediaResults||[],known=receipts.some(item=>item.status==='submitted');
  const declaredState=result?.state==='submitted'?true:result?.state==='not-submitted'?false:undefined;
  const declared=typeof result?.submitted==='boolean'?result.submitted:declaredState;
  const consistent=declaredState===undefined||typeof result?.submitted!=='boolean'||declaredState===result.submitted;
  const allMedia=job.mediaList.length>0&&job.mediaList.every((ref,index)=>receipts.some(item=>item.index===index&&item.assetId===ref.assetId&&item.status==='submitted'));
  const complete=!invalid&&consistent&&declared===true&&result?.uncertain!==true&&(!job.mediaList.length||allMedia);
  const noUnknown=!invalid&&consistent&&result?.uncertain!==true&&declared===false&&!(result?.mediaSubmitted>receipts.filter(item=>item.status==='submitted').length)&&!receipts.some(item=>item.status==='uncertain');
  const cancelled=noUnknown&&(result?.code==='cancelled-before-submit'||scope.cancelledPreparing||scope.called!==true&&['paused','stopped'].includes(job.status));
  member.status=complete?'complete':cancelled?'waiting':noUnknown?'fail':'uncertain';
  member.submitted=complete?true:known||member.status==='uncertain'?null:false;
  member.reasonCode=complete?'platform-submitted':invalid||!consistent?'media-result-unconfirmed':code(result?.code);
  if(scope.executionPhase)member.executionPhase=scope.executionPhase;
}
function distributeTargets({platform, targets, accounts}) {
  if (!PLATFORMS.has(platform) || !Array.isArray(accounts)) throw new Error('群发平台或实例列表无效');
  const remaining = normalizeTargets(targets);
  if (!remaining.length) throw new Error('没有发送对象');
  const eligible = accounts.filter(account => account?.platform === platform && account.batSendStatus === true && account.isOff !== true);
  if (!eligible.length) throw new Error('没有可用的群发实例');
  const seen = new Set();
  for (const account of eligible) {
    text(account.id, '账号ID', 128);text(account.ownerId, '登录账号ID');
    if (seen.has(account.id)) throw new Error('群发实例重复');seen.add(account.id);
  }
  const count = Math.floor(remaining.length / eligible.length) || 1;
  return eligible.map((account, index) => {
    const take = index === eligible.length - 1 ? remaining.length : Math.min(count, remaining.length);
    const selected = take ? remaining.splice(-take) : [];
    return {accountId:account.id, platform, ownerId:account.ownerId, targets:selected};
  });
}
function dateKey(at) {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
function scheduleTime(input, now) {
  if (input.execTime !== undefined) return number(input.execTime, '执行时间', 0, 8640000000000000);
  const day = input.specifiedDate || dateKey(now);
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('执行日期无效');
  const hours = Number(input.hours ?? 0), minutes = Number(input.minutes ?? 0);
  if (!Number.isInteger(hours) || hours < 0 || hours > 23 || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) throw new Error('执行时刻无效');
  const value = new Date(`${day}T${String(hours).padStart(2,'0')}:${String(minutes).padStart(2,'0')}:00`).getTime();
  if (!Number.isFinite(value) || dateKey(value) !== day) throw new Error('执行日期无效');
  return value;
}
function normalizeJob(input, now, random) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('发送任务格式无效');
  const platform = input.platform;
  if (!PLATFORMS.has(platform)) throw new Error('此平台未确认群发/定时能力，纯净版不支持');
  const kind = input.kind ?? (input.sendType === 'scheduled' ? 'cron' : 'broadcast');
  const sendType = input.sendType ?? (kind === 'cron' ? 'scheduled' : 'immediately');
  const dailySend = input.dailySend ?? 'once';
  if (!['broadcast','cron'].includes(kind) || !['immediately','scheduled'].includes(sendType) || !['once','everyDay'].includes(dailySend) || kind === 'broadcast' && (sendType !== 'immediately' || dailySend !== 'once')) throw new Error('发送任务类型无效');
  const candidates = input.targets ?? input.members ?? [...(input.selectedMembers || []), ...String(input.manualInput || '').split('\n').filter(value=>value.trim())];
  const targets = normalizeTargets(candidates);
  if (!targets.length) throw new Error('没有发送对象');
  const references=targetReferences(input.targetReferences,platform,targets);
  const messages = input.messageList ?? input.texts ?? [];
  if (!Array.isArray(messages) || messages.length > 1000 || messages.some(value => typeof value !== 'string' || value.length > 12000)) throw new Error('发送消息列表无效');
  const messageList = messages.map(value=>value.trim()).filter(Boolean);
  const mediaList = clone(input.mediaList ?? []);
  if (!Array.isArray(mediaList) || mediaList.length > 50 || mediaList.some(item=>!item || typeof item !== 'object' || Array.isArray(item))) throw new Error('媒体列表无效');
  if (!messageList.length && !mediaList.length) throw new Error('请输入发送内容');
  const stepMin = number(Number(input.stepMin ?? (kind === 'cron' ? 5 : 10)), '最小间隔', 0, 86400);
  const stepMax = number(Number(input.stepMax ?? (kind === 'cron' ? 15 : 20)), '最大间隔', stepMin, 86400);
  const execTime = sendType === 'immediately' ? now : scheduleTime(input, now);
  const outTime = number(input.outTime ?? execTime + targets.length * stepMax * 1000 + 1800000, '过期时间', execTime + 1, 8640000000000000);
  const pick = () => messageList.length ? messageList[Math.min(messageList.length-1, Math.floor(random()*messageList.length))] : '';
  return {
    id:randomUUID(),accountId:text(input.accountId,'账号ID',128),platform,ownerId:text(input.ownerId,'登录账号ID'),kind,
    title:typeof input.title === 'string' ? input.title.slice(0,200) : '',sendType,dailySend,
    specifiedDate:dateKey(execTime),hours:new Date(execTime).getHours(),minutes:new Date(execTime).getMinutes(),execTime,outTime,
    stepMin,stepMax,messageList,mediaList,...(references===undefined?{}:{targetReferences:references}),members:targets.map(uid=>({uid,status:'waiting',...(kind==='broadcast'?{text:pick()}:{})})),
    // Saving intent is not authorization to send. Only start(id)/resume(id)
    // persists waiting; a crash between save and UI confirmation stays paused.
    progressUids:[...targets],membersRecord:[],status:'paused',running:false,nextRunAt:now,createdAt:now,updatedAt:now,reasonCode:''
  };
}
function fileStorage(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('任务文件需要绝对路径');
  const writer=new AtomicWriter(path.dirname(file));
  return {
    load() {
      if (!fs.existsSync(file)) return {version:1,jobs:[]};
      if (fs.statSync(file).size > MAX_BYTES) throw new Error('任务文件过大，已保留原件');
      try {return JSON.parse(fs.readFileSync(file,'utf8'));} catch {throw new Error('任务文件损坏，已保留原件');}
    },
    prepare:()=>writer.prepare(),
    save:state=>writer.replaceJSON(file,state,{durable:true,backup:true,compact:true}),
    close:()=>writer.close()
  };
}
function validateState(state) {
  if (!state || state.version!==1 || !Array.isArray(state.jobs) || state.jobs.length>1000) throw new Error('任务存储格式无效，已保留原件');
  const ids=new Set(),queueOrders=new Set();
  for(const job of state.jobs) {
    text(job?.id,'任务ID',128);text(job.accountId,'账号ID',128);text(job.ownerId,'登录账号ID');
    if(ids.has(job.id)||!PLATFORMS.has(job.platform)||!JOB_STATES.has(job.status)||!['broadcast','cron'].includes(job.kind)||!['immediately','scheduled'].includes(job.sendType)||!['once','everyDay'].includes(job.dailySend))throw new Error('任务存储格式无效，已保留原件');ids.add(job.id);
    if(job.queueOrder!==undefined){if(!Number.isSafeInteger(job.queueOrder)||job.queueOrder<1||queueOrders.has(job.queueOrder))throw new Error('任务调度顺序无效，已保留原件');queueOrders.add(job.queueOrder);}
    if(!Array.isArray(job.members)||!job.members.length||job.members.length>10000||!Array.isArray(job.messageList)||!Array.isArray(job.mediaList)||!Array.isArray(job.membersRecord))throw new Error('任务存储列表无效，已保留原件');
    const targets=new Set();for(const member of job.members){text(member?.uid,'发送对象');if(targets.has(member.uid)||!MEMBER_STATES.has(member.status)||member.text!==undefined&&(typeof member.text!=='string'||member.text.length>12000))throw new Error('任务成员状态无效，已保留原件');targets.add(member.uid);mediaReceipts(member.mediaResults,job.mediaList);if(member.textReceipt!==undefined){textReceipt(member.textReceipt);if(job.mediaList.length||!['complete','uncertain'].includes(member.status)||typeof member.attemptId!=='string'||!member.attemptId)throw new Error('文字提交回执状态无效');}}
    for(const record of job.membersRecord)for(const member of record?.members||[])if(member.textReceipt!==undefined)textReceipt(member.textReceipt);
    targetReferences(job.targetReferences,job.platform,targets);
    if(job.messageList.some(value=>typeof value!=='string'||value.length>12000)||job.messageList.length>1000||job.mediaList.length>50)throw new Error('任务内容无效，已保留原件');
    number(job.execTime,'执行时间',0,8640000000000000);number(job.outTime,'过期时间',job.execTime+1,8640000000000000);number(job.stepMin,'最小间隔',0,86400);number(job.stepMax,'最大间隔',job.stepMin,86400);number(job.nextRunAt,'下次执行时间',0,8640000000000000);
  }
  return state;
}

class MessageJobs {
  constructor({file,storage,execute,getBinding,supportsMedia=false,readOnly=false,now=Date.now,random=Math.random,setTimer=setTimeout,clearTimer=clearTimeout,onChange=()=>{},onStateChange=null,onTiming=()=>{},timingNow=()=>performance.now(),intervalMs=5000,executionTimeoutMs=60000}={}) {
    this.storage=storage||fileStorage(file);
    if(typeof this.storage.load!=='function'||typeof this.storage.save!=='function')throw new Error('任务存储接口无效');
    for(const fn of [now,random,setTimer,clearTimer,onChange,onTiming,timingNow])if(typeof fn!=='function')throw new Error('任务运行接口无效');
    if(onStateChange!==null&&typeof onStateChange!=='function')throw new Error('任务运行接口无效');
    Object.assign(this,{execute,getBinding,supportsMedia,readOnly:readOnly===true,now,random,setTimer,clearTimer,onChange,onStateChange,onTiming,timingNow,intervalMs,executionTimeoutMs});
    number(intervalMs,'调度间隔',1,60000);number(executionTimeoutMs,'执行超时',1,3600000);
    this.state=clone(validateState(this.storage.load()));this.active=new Map();this.lateExecutions=new Map();this.lastDispatchedByAccount=new Map();this.started=false;this.closed=false;this.timer=null;this.halted=false;this.pendingState=null;this.pendingCommit=null;this.persistenceError=null;this.closeTask=null;this.storageError='';this.observerError='';this.schedulerError='';
    const restored=clone(this.state);let changed=false;
    for(const job of restored.jobs) {
      if(job.running){job.running=false;changed=true;}
      for(const member of job.members)if(member.status==='sending'){member.status='uncertain';member.submitted=null;member.reasonCode='restart-during-submit';job.status='blocked';job.reasonCode='uncertain-submission';changed=true;}
      job.progressUids=job.members.filter(member=>member.status==='waiting').map(member=>member.uid);
      if(job.status==='waitSending'){job.status='waiting';changed=true;}
    }
    // Old files have no authorization sequence. Migrate only already-authorized
    // waiting work in stable creation order; new start/resume persists its order.
    let queueOrder=Math.max(0,...restored.jobs.map(job=>job.queueOrder||0));
    for(const job of [...restored.jobs].reverse().sort((left,right)=>left.createdAt-right.createdAt))if((['waiting','waitSending'].includes(job.status)||job.dailySend==='everyDay'&&['complete','outTime'].includes(job.status))&&job.queueOrder===undefined){
      if(!Number.isSafeInteger(++queueOrder))throw new Error('任务调度顺序已达到上限');job.queueOrder=queueOrder;changed=true;
    }
    if(!this.readOnly){const compacted=this.compactHistory(restored);if(changed||compacted!==restored)this.commit(compacted);}
  }
  *pendingScopes(){yield* this.active.values();for(const {scope} of this.lateExecutions.values())if(!this.active.has(scope.id))yield scope;}
  pendingAccounts(){return new Set([...this.pendingScopes()].map(scope=>scope.accountId));}
  accountBusy(id){return [...this.pendingScopes()].some(scope=>scope.accountId===id);}
  jobBusy(id){return [...this.pendingScopes()].some(scope=>scope.jobId===id);}
  memberBusy(id,uid){return [...this.pendingScopes()].some(scope=>scope.jobId===id&&scope.uid===uid);}
  targetBusy(accountId,uid){return [...this.pendingScopes()].some(scope=>scope.accountId===accountId&&scope.uid===uid);}
  runtime(){const scopes=[...this.pendingScopes()];return{started:this.started,closed:this.closed,halted:this.halted,storageError:this.storageError,observerError:this.observerError,schedulerError:this.schedulerError,activeAccountIds:[...new Set(scopes.map(scope=>scope.accountId))],pendingJobIds:[...new Set(scopes.map(scope=>scope.jobId))],pendingMembers:scopes.map(({jobId,accountId,uid,attemptId})=>({jobId,accountId,uid,attemptId}))};}
  refreshJobState(job){
    job.running=job.members.some(member=>member.status==='sending');
    job.progressUids=job.members.filter(member=>member.status==='waiting').map(member=>member.uid);
    if(['paused','stopped','outTime','complete'].includes(job.status)||job.status==='blocked'&&job.reasonCode!=='uncertain-submission')return;
    job.status=job.running?'waitSending':job.progressUids.length?'waiting':job.members.some(member=>member.status==='uncertain')?'blocked':'waiting';
    job.reasonCode=job.status==='blocked'?'uncertain-submission':'';
  }
  dispatchQueue(now){
    const jobs=new Map(this.state.jobs.map(job=>[job.id,job]));
    const order=this.state.jobs.filter(job=>job.queueOrder!==undefined).sort((left,right)=>left.queueOrder-right.queueOrder).map(job=>job.id);
    const waitingOwners=new Map(),accountOrders=new Map();
    for(const [accountId,id]of this.lastDispatchedByAccount)if(jobs.get(id)?.accountId!==accountId)this.lastDispatchedByAccount.delete(accountId);
    for(const id of order){
      const job=jobs.get(id);let queue=accountOrders.get(job.accountId);if(!queue){queue=[];accountOrders.set(job.accountId,queue);}queue.push(id);
      if(!['waiting','waitSending'].includes(job.status)||!scheduledWindowOpen(job,now))continue;
      let targets=waitingOwners.get(job.accountId);if(!targets){targets=new Map();waitingOwners.set(job.accountId,targets);}
      for(const member of job.members)if(member.status==='waiting'&&!targets.has(member.uid))targets.set(member.uid,id);
    }
    return {jobs,order,accountOrders,waitingOwners};
  }
  dispatchMember(job,waitingOwners){
    if(!['waiting','waitSending'].includes(job.status))return null;
    const scopes=[...this.pendingScopes()];
    // A task reserves one next member until its first identity check and durable
    // start finish. Cron additionally retains its original task-local sequence.
    if(scopes.some(scope=>scope.jobId===job.id&&(!scope.dispatched||job.kind==='cron'))||scopes.filter(scope=>scope.accountId===job.accountId).length>=MAX_ACCOUNT_EXECUTIONS)return null;
    const available=member=>{const first=waitingOwners.get(job.accountId)?.get(member.uid);return(!first||first===job.id)&&!scopes.some(scope=>scope.accountId===job.accountId&&scope.uid===member.uid);};
    const member=job.members.find(member=>member.status==='waiting'&&(job.kind==='cron'||available(member)));
    return member&&available(member)?member:null;
  }
  snapshot(){return {...clone(this.state),runtime:this.runtime()};}
  find(id,state=this.state){const job=state.jobs.find(job=>job.id===id);if(!job)throw new Error('任务不存在');return job;}
  assertWritable(){if(this.readOnly)throw new Error('只读检查期间不改写任务或执行消息');if(this.closed)throw new Error('任务调度器已关闭');if(this.halted)throw new Error('任务持久化失败，已停止执行，请先恢复存储');}
  // Trusted local observers may inspect committed state and request a snapshot
  // only when needed. The original onChange contract remains an isolated copy.
  notify(){try{if(this.onStateChange)this.onStateChange(this);else this.onChange(this.snapshot());}catch{this.observerError='observer-failed';}}
  timing(phase,durationMs){try{this.onTiming({phase,durationMs});}catch{this.observerError='timing-observer-failed';}}
  async prepare(){await this.storage.prepare?.();await this.flush();}
  async flush(){while(this.pendingCommit)await this.pendingCommit;if(this.halted)throw this.persistenceError||new Error('任务持久化失败，已停止执行');}
  compactHistory(state){
    let changed=false;
    const jobs=state.jobs.flatMap(job=>{
      // Only the final, durable confirmation is disposable. A paused/stopped
      // intent, a live executor, and unresolved media display receipts survive.
      if(job.status==='complete'&&!job.running&&!this.jobBusy(job.id)&&job.dailySend!=='everyDay'&&confirmedMembers(job.members)){changed=true;return[];}
      const records=job.membersRecord.filter(record=>!confirmedMembers(record?.members));
      if(records.length===job.membersRecord.length)return[job];
      changed=true;return[{...job,membersRecord:records}];
    });
    return changed?{...state,jobs}:state;
  }
  pruneHistory(){
    if(this.readOnly||this.closed||this.halted)return false;
    if(this.pendingCommit)return this.pendingCommit.then(()=>this.pruneHistory());
    const next=this.compactHistory(this.state);if(next===this.state)return false;
    return afterSave(this.commit(next),()=>true);
  }
  commit(next) {
    if(this.readOnly)throw new Error('只读检查期间不改写任务');
    if(this.pendingCommit)throw new Error('任务持久化尚未结束，不能覆盖未确认状态');
    const startedAt=this.timingNow();next=this.compactHistory(next);
    let pending;
    const settled=()=>{if(pending&&this.pendingCommit===pending)this.pendingCommit=null;this.timing('state-save',this.timingNow()-startedAt);};
    const failed=error=>{settled();this.pendingState=clone(next);this.recoverSending(this.pendingState);this.halted=true;this.persistenceError=error;this.storageError='persistence-failed';this.clearWake();this.notify();throw error;};
    const saved=()=>{settled();this.state=next;this.notify();};
    let result;try{result=this.storage.save(next);}catch(error){return failed(error);}
    if(!result||typeof result.then!=='function'){saved();return;}
    pending=Promise.resolve(result).then(saved,failed);this.pendingCommit=pending;
    // Observe rejection even during startup/exit; flush and the original caller
    // still receive it, and halted/pendingState retain the failed intent.
    pending.catch(()=>{});
    return pending;
  }
  mutate(action){if(this.pendingCommit)return this.pendingCommit.then(()=>this.mutate(action));this.assertWritable();const next=clone(this.state);const value=action(next);return afterSave(this.commit(next),()=>{this.wake();return clone(value);});}
  create(input){return this.mutate(state=>{if(state.jobs.length>=1000)throw new Error('任务数已达到1000');const job=normalizeJob(input,this.now(),()=>this.randomValue());state.jobs.unshift(job);return job;});}
  createMany(inputs){return this.mutate(state=>{if(!Array.isArray(inputs)||!inputs.length||state.jobs.length+inputs.length>1000)throw new Error('任务列表无效或超过1000项');const jobs=inputs.map(input=>normalizeJob(input,this.now(),()=>this.randomValue()));state.jobs.unshift(...jobs);return jobs;});}
  update(id,input){return this.mutate(state=>{const old=this.find(id,state);if(this.jobBusy(id)||old.members.some(member=>['sending','uncertain','complete'].includes(member.status)||member.mediaResults?.some(receipt=>receipt.status==='submitted')))throw new Error('已执行或结果未明的任务不可改写，请复制为新任务');const merged={...old,...input};if(['specifiedDate','hours','minutes','sendType'].some(key=>Object.hasOwn(input,key))&&!Object.hasOwn(input,'execTime')){delete merged.execTime;if(!Object.hasOwn(input,'outTime'))delete merged.outTime;}const job=normalizeJob(merged,this.now(),()=>this.randomValue());Object.assign(job,{id:old.id,createdAt:old.createdAt,membersRecord:clone(old.membersRecord)});state.jobs[state.jobs.indexOf(old)]=job;return job;});}
  pause(id){return afterSave(this.mutate(state=>{const job=this.find(id,state);if(['complete','stopped','outTime'].includes(job.status))throw new Error('当前任务不能暂停');job.status='paused';job.updatedAt=this.now();return job;}),job=>{this.cancelPreparing(job);return job;});}
  async accountUnavailable(accountId){
    const scopes=[...this.pendingScopes()].filter(scope=>scope.accountId===accountId);if(!scopes.length)return false;
    const retained=scope=>this.active.get(scope.id)===scope||this.lateExecutions.get(scope.id)?.scope===scope;
    // Mark every preparation before awaiting disk: one operation may settle
    // while the other recipients are still waiting for durable cancellation.
    for(const scope of scopes)if((scope.nativeCalled??scope.called)!==true)scope.cancelledPreparing=true;
    const savePause=()=>{
      if(this.pendingCommit)return this.pendingCommit.then(savePause);
      if(this.closed||!scopes.some(retained))return false;
      return this.mutate(state=>{
        let changed=false;
        for(const scope of scopes){
          if(!retained(scope))continue;
          const job=state.jobs.find(value=>value.id===scope.jobId&&value.accountId===accountId);if(!job||['complete','outTime'].includes(job.status))continue;
          if(!['stopped','blocked'].includes(job.status)){job.status='paused';job.reasonCode='account-view-unavailable';}
          if(scope.called!==true){const member=job.members.find(value=>value.uid===scope.uid);if(member?.status==='waiting'){member.submitted=false;member.reasonCode='account-view-unavailable';}}
          job.updatedAt=this.now();changed=true;
        }
        return changed;
      });
    };
    try{return await savePause();}
    finally{
      // A failed pause still interrupts these exact captured scopes. It must
      // neither resume a target nor cancel a replacement scope for that target.
      for(const scope of scopes)if(retained(scope)&&!scope.controller.signal.aborted){
        scope.interruptionCode='account-view-unavailable';
        if((scope.nativeCalled??scope.called)!==true){scope.cancelledPreparing=true;if(scope.called!==true)scope.nativeCalled=false;}
        scope.controller.abort(new Error('account-view-unavailable'));
      }
    }
  }
  supportsJobMedia(job){return !job.mediaList.length||this.supportsMedia===true||typeof this.supportsMedia==='function'&&this.supportsMedia(job.platform,clone(job.mediaList))===true;}
  resume(id){return this.mutate(state=>{const job=this.find(id,state);if(['complete','stopped'].includes(job.status))throw new Error('已结束任务不能继续');if(job.members.some(member=>member.status==='uncertain')&&!job.members.some(member=>member.status==='waiting'))throw new Error('有提交结果未明的成员，请先核对结果');if(!job.members.some(member=>member.status==='waiting'))throw new Error('没有待发送成员，无需开始或继续');if(!this.supportsJobMedia(job))throw new Error('任务附件格式暂不支持发送或缺少本地资产，任务和原文件仍保留；请编辑后移除或更换附件。支持 PNG/JPEG/GIF/WebP 图片和 MP4/MOV/WebM 视频');const order=Math.max(0,...state.jobs.map(value=>value.queueOrder||0))+1;if(!Number.isSafeInteger(order))throw new Error('任务调度顺序已达到上限');job.queueOrder=order;job.status='waiting';job.reasonCode='';job.nextRunAt=this.now();job.updatedAt=this.now();this.refreshJobState(job);return job;});}
  stop(id){return afterSave(this.mutate(state=>{const job=this.find(id,state);job.status='stopped';job.updatedAt=this.now();return job;}),job=>{this.cancelPreparing(job);return job;});}
  cancelPreparing(job){for(const scope of this.active.values())if(scope.jobId===job.id&&(scope.called!==true||scope.phase==='preparing'&&scope.nativeCalled===false)){if(scope.called!==true)scope.nativeCalled=false;scope.cancelledPreparing=true;scope.interruptionCode='cancelled-before-submit';scope.controller.abort(new Error('cancelled-before-submit'));}}
  remove(id){return this.mutate(state=>{const job=this.find(id,state);if(this.jobBusy(id))throw new Error('当前提交尚未结束，不能移除结果记录');state.jobs.splice(state.jobs.indexOf(job),1);return {removed:true,id};});}
  resolveUncertain(id,uid,resolution){return this.mutate(state=>{const job=this.find(id,state),member=job.members.find(member=>member.uid===uid);if(!member||member.status!=='uncertain'||this.memberBusy(id,uid))throw new Error('当前成员没有可核对的未明结果');if(!['submitted','not-submitted'].includes(resolution))throw new Error('必须明确选择已提交或未提交');if(resolution==='not-submitted'&&member.mediaResults?.some(item=>item.status==='submitted'))throw new Error('已有媒体明确提交，不能把整批标为未提交后重发；请先按逐项回执核对');if(resolution==='not-submitted'&&member.textReceipt!==undefined)throw new Error('已有文字明确提交，不能标为未提交后重发');member.status=resolution==='submitted'?'complete':'waiting';member.submitted=resolution==='submitted';member.reasonCode='manually-confirmed';job.status='paused';job.reasonCode='';this.refreshJobState(job);return job;});}
  retryFailed(id,uid){return this.mutate(state=>{const job=this.find(id,state),member=job.members.find(member=>member.uid===uid);if(this.jobBusy(id))throw new Error('当前提交尚未结束，不能重试失败成员');const receipts=member?.mediaResults||[],submitted=receipts.filter(item=>item.status==='submitted').length,unknown=receipts.some(item=>item.status==='uncertain'),retryable=!unknown&&(member?.submitted===false&&submitted===0||submitted>0&&submitted<job.mediaList.length);if(!member||member.status!=='fail'||!retryable)throw new Error('只有明确未提交的失败成员或剩余附件可重试');member.status='waiting';member.reasonCode='';job.status='paused';this.refreshJobState(job);return job;});}
  updateMediaLocalState(input){
    if(this.pendingCommit)return this.pendingCommit.then(()=>this.updateMediaLocalState(input));
    this.assertWritable();
    const keys=['jobId','accountId','ownerId','uid','attemptId','index','assetId','localUpdateId','state'];
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.getPrototypeOf(input)!==Object.prototype)throw new Error('媒体本地同步作用域无效');
    const properties=Object.getOwnPropertyDescriptors(input);
    if(Reflect.ownKeys(properties).length!==keys.length||keys.some(key=>!Object.hasOwn(properties,key)||!Object.hasOwn(properties[key],'value')))throw new Error('媒体本地同步作用域无效');
    const value=Object.fromEntries(keys.map(key=>[key,properties[key].value]));
    for(const key of ['jobId','accountId','ownerId','uid','assetId'])text(value[key],'媒体本地同步作用域',key==='jobId'||key==='accountId'?128:200);
    if(typeof value.attemptId!=='string'||!/^[-\w]{8,100}$/.test(value.attemptId)||!Number.isSafeInteger(value.index)||value.index<0||value.index>=50||value.localUpdateId!==value.attemptId+':'+value.index||!['applied','failed'].includes(value.state))throw new Error('媒体本地同步作用域无效');
    const job=this.state.jobs.find(item=>item.id===value.jobId),members=findMediaSyncMembers(job,value.uid,value.attemptId),group=mediaSyncReceipts(members,value.index),receipt=group?.receipt;
    if(!job||job.platform!=='telegram-k'||job.accountId!==value.accountId||job.ownerId!==value.ownerId||receipt?.assetId!==value.assetId||receipt.localUpdateId!==value.localUpdateId)return{updated:false,code:'stale-media-sync'};
    if(group.state!=='pending'&&group.state!==value.state)return{updated:false,code:'terminal-media-sync'};
    if(!group.pending.length)return{updated:false,code:'already-settled'};
    const next=clone(this.state),targets=mediaSyncReceipts(findMediaSyncMembers(next.jobs.find(item=>item.id===value.jobId),value.uid,value.attemptId),value.index);
    for(const target of targets.pending)target.localUpdateState=value.state;
    // This updates a local-rendering observation only: no scheduler wake,
    // member/attempt transition, submission retry or task ordering change.
    return afterSave(this.commit(next),()=>({updated:true,jobId:value.jobId,uid:value.uid,index:value.index,state:value.state}));
  }
  retryPersistence(){
    if(this.pendingCommit)return this.pendingCommit.then(()=>this.retryPersistence());
    if(this.closed)throw new Error('任务调度器已关闭');if(!this.pendingState)return this.snapshot();const next=clone(this.pendingState);
    this.recoverSending(next);
    return afterSave(this.commit(next),()=>{this.pendingState=null;this.halted=false;this.persistenceError=null;this.storageError='';this.notify();this.wake();return this.snapshot();});
  }
  recoverSending(state){
    const scopes=[...this.pendingScopes()];
    for(const job of state.jobs){
      let changed=false;
      const savedJob=this.state.jobs.find(value=>value.id===job.id);
      for(const member of job.members){
        const savedMember=savedJob?.members.find(value=>value.uid===member.uid&&value.attemptId===member.attemptId);
        const unsavedCompletion=member.status==='complete'&&submittedTarget(job,member)&&savedMember?.status==='sending'&&!submittedTarget(savedJob,savedMember);
        if(member.status!=='sending'&&!unsavedCompletion)continue;
        const scope=scopes.find(value=>value.jobId===job.id&&value.uid===member.uid&&value.attemptId===member.attemptId),called=scope?(scope.nativeCalled??scope.called)===true:true;
        member.status=called?'uncertain':'waiting';member.submitted=called?null:false;member.reasonCode=called?'persistence-during-submit':'persistence-before-submit';changed=true;
      }
      if(changed){const uncertain=job.members.some(member=>member.status==='uncertain');this.refreshJobState(job);job.status=uncertain?'blocked':'paused';job.reasonCode=uncertain?'uncertain-submission':'';}
    }
  }
  randomValue(){return number(this.random(),'随机数',0,1-Number.EPSILON);}
  clearWake(){if(this.timer!==null){this.clearTimer(this.timer);this.timer=null;}}
  wake(){
    if(!this.started||this.closed||this.halted)return;this.clearWake();const now=this.now();let delay=this.intervalMs;
    const {waitingOwners}=this.dispatchQueue(now);
    for(const job of this.state.jobs){
      if(!['waiting','waitSending'].includes(job.status))continue;
      if(hasDailyWindow(job)){
        if(now>=job.outTime)continue;
        // Window boundaries change target priority even while today's target
        // or native capacity is occupied. Never miss a short authorized window.
        if(now<windowStart(job)){delay=Math.min(delay,windowStart(job)-now);continue;}
        delay=Math.min(delay,job.outTime-now);
      }
      if(this.dispatchMember(job,waitingOwners))delay=Math.min(delay,Math.max(0,job.nextRunAt-now));
    }
    this.timer=this.setTimer(()=>{this.timer=null;this.tick().catch(()=>{this.schedulerError='scheduler-error';this.notify();}).finally(()=>this.wake());},delay);this.timer?.unref?.();
  }
  start(id){this.assertWritable();return afterSave(id===undefined?null:this.resume(id),job=>{this.started=true;this.wake();return job||this.snapshot();});}
  dailyRollDue(job,now) {
    return job.dailySend==='everyDay'&&now>job.outTime&&!this.jobBusy(job.id)&&!job.members.some(member=>member.status==='uncertain')&&!['paused','stopped','blocked'].includes(job.status);
  }
  rollDaily(job,now) {
    if(!this.dailyRollDue(job,now))return false;
    const start=new Date(job.execTime),end=new Date(job.outTime),days=Math.max(1,Math.floor((now-job.outTime)/86400000));
    start.setDate(start.getDate()+days);end.setDate(end.getDate()+days);
    while(end.getTime()<=now){start.setDate(start.getDate()+1);end.setDate(end.getDate()+1);}
    if(job.status!=='complete')this.archiveMembers(job);
    job.execTime=start.getTime();job.outTime=end.getTime();job.specifiedDate=dateKey(job.execTime);job.members=job.members.map(({uid})=>({uid,status:'waiting'}));job.progressUids=job.members.map(member=>member.uid);job.status='waiting';job.reasonCode='';job.nextRunAt=now;job.running=false;return true;
  }
  async tick() {
    if(this.pendingCommit)await this.pendingCommit;
    if(this.closed||this.halted||this.readOnly)return {started:0,blocked:this.readOnly?'read-only':this.storageError||'closed'};
    const now=this.now(),expired=job=>job.sendType==='scheduled'&&job.dailySend==='once'&&now>=job.outTime&&job.status==='waiting';
    if(this.state.jobs.some(job=>this.dailyRollDue(job,now)||expired(job))){
      const next=clone(this.state);
      for(const job of next.jobs){if(!this.rollDaily(job,now)&&expired(job)){job.status='outTime';job.reasonCode='expired';}}
      await this.commit(next);
    }
    // A crash may leave final member results durable before the task's final
    // status was saved. Finish that bookkeeping without dispatching a member.
    for(const job of [...this.state.jobs])if(['waiting','waitSending'].includes(job.status)&&!job.members.some(member=>['waiting','sending'].includes(member.status)))await this.finishJob(job.id);
    const work=[],{jobs,accountOrders,waitingOwners}=this.dispatchQueue(now),scan=[];
    // Keep target priority in authorization order while rotating each account's
    // scan start, so another account cannot reset its native-slot fairness.
    for(const [accountId,order]of accountOrders){const after=order.indexOf(this.lastDispatchedByAccount.get(accountId))+1;scan.push(...order.slice(after),...order.slice(0,after));}
    for(const id of scan) {
      const job=jobs.get(id);
      if(job.nextRunAt>now||!scheduledWindowOpen(job,now))continue;
      const member=this.dispatchMember(job,waitingOwners);if(!member)continue;
      const scope={id:randomUUID(),jobId:job.id,accountId:job.accountId,uid:member.uid,attemptId:member.mediaResults?.some(receipt=>receipt.status==='submitted')&&member.attemptId||randomUUID(),controller:new AbortController(),called:false,dispatched:false};this.active.set(scope.id,scope);
      // Includes account occupancy and main-loop/storage delays after due time;
      // it is not the configured interval and must not be called network time.
      this.timing('dispatch-overdue',Math.max(0,this.now()-Math.max(job.nextRunAt,job.sendType==='scheduled'?job.execTime+1:0)));
      this.lastDispatchedByAccount.set(job.accountId,job.id);
      work.push(this.run(job.id,scope).finally(async()=>{
        const released=this.active.get(scope.id)===scope;if(released)this.active.delete(scope.id);
        try{const committed=await this.pruneHistory();if(released&&!committed)this.notify();}finally{this.wake();}
      }));
    }
    await Promise.all(work);return {started:work.length,blocked:this.storageError||''};
  }
  async binding(job,signal){
    if(typeof this.getBinding!=='function'||signal?.aborted)return false;let timer,abort;
    const unavailable=new Promise(resolve=>{timer=this.setTimer(()=>resolve(null),this.executionTimeoutMs);timer?.unref?.();abort=()=>resolve(null);signal?.addEventListener('abort',abort,{once:true});});
    try{const value=await Promise.race([Promise.resolve().then(()=>this.getBinding(job.accountId,{signal})),unavailable]);return value?.accountId===job.accountId&&value.platform===job.platform&&value.ownerId===job.ownerId&&value.ready===true;}catch{return false;}
    finally{this.clearTimer(timer);signal?.removeEventListener('abort',abort);}
  }
  async run(id,scope) {
    let executing,prepareFinishedAt,finalizeStartedAt;const cycleStartedAt=this.timingNow();
    try {
      let job=this.find(id),member=job.members.find(member=>member.uid===scope.uid&&member.status==='waiting');
      if(!member)return await this.finishJob(id);
      const block=reason=>this.mutate(state=>{const current=this.find(id,state);current.status='blocked';current.reasonCode=reason;current.running=current.members.some(member=>member.status==='sending');return current;});
      if(typeof this.execute!=='function')return await block('executor-unavailable');
      if(!this.supportsJobMedia(job))return await block('media-unsupported');
      // Broadcast measures from this target's first identity check to the next
      // target's start. Cron intentionally waits its interval after completion.
      const start=this.now();
      const bound=await this.binding(job,scope.controller.signal);
      if(this.pendingCommit)await this.pendingCommit;
      if(this.closed||this.halted)return;
      job=this.find(id);if(!['waiting','waitSending'].includes(job.status)||!scheduledWindowOpen(job,this.now()))return;
      if(!bound)return await block('binding-unavailable');
      const uid=member.uid;
      await this.mutate(state=>{const current=this.find(id,state),target=current.members.find(member=>member.uid===uid);target.status='sending';target.submitted=null;target.attemptId=scope.attemptId;target.startedAt=start;if(target.text===undefined)target.text=current.messageList.length?current.messageList[Math.floor(this.randomValue()*current.messageList.length)]:'';current.status='waitSending';current.running=true;current.progressUids=current.members.filter(member=>member.status==='waiting').map(member=>member.uid);if(current.kind==='broadcast'){const delay=(current.stepMin+this.randomValue()*(current.stepMax-current.stepMin))*1000;this.timing('interval-configured',delay);current.nextRunAt=Math.max(this.now(),start+delay);}});
      scope.dispatched=true;
      const dispatchedJob=this.find(id);
      if(dispatchedJob.kind==='broadcast'&&dispatchedJob.members.some(member=>member.status==='waiting'))this.timing('interval-remaining',Math.max(0,dispatchedJob.nextRunAt-this.now()));
      this.wake();
      job=this.find(id);member=job.members.find(member=>member.uid===uid);
      // Recheck after durable 'sending', before calling the platform executor.
      let result;
      const stillBound=await this.binding(job,scope.controller.signal);
      if(this.pendingCommit)await this.pendingCommit;
      if(!stillBound)result={submitted:false,code:'binding-changed'};
      else if(this.closed||this.halted||!['waitSending'].includes(this.find(id).status)||!scheduledWindowOpen(job,this.now()))result={submitted:false,code:'cancelled-before-submit'};
      else {
        let timeout,abort,expire,markWindow=false,marked=false,deadlineActive=true;
        const notSubmitted=code=>({submitted:false,state:'not-submitted',code});
        const interrupted=code=>(scope.nativeCalled??scope.called)?{uncertain:true,code}:notSubmitted(code);
        const currentAttempt=()=>!this.closed&&!this.halted&&!scope.controller.signal.aborted&&this.active.get(scope.id)===scope&&this.state.jobs.some(current=>current.id===id&&current.status==='waitSending'&&scheduledWindowOpen(current,this.now())&&current.members.some(target=>target.uid===uid&&target.status==='sending'&&target.attemptId===scope.attemptId));
        const renewDeadline=()=>{
          if(!deadlineActive||!currentAttempt())return;
          this.clearTimer(timeout);timeout=this.setTimer(expire,this.executionTimeoutMs);timeout?.unref?.();
        };
        const request={jobId:id,accountId:job.accountId,platform:job.platform,ownerId:job.ownerId,kind:job.kind,uid,text:member.text,mediaList:clone(job.mediaList),mediaResults:clone(member.mediaResults||[]),attemptId:member.attemptId,signal:scope.controller.signal,...(job.targetReferences?.[uid]?{referencePhone:job.targetReferences[uid]}:{})};
        // Trusted executors may opt into preparation synchronously on entry.
        // Legacy executors still become possibly-native as soon as they are called.
        request.markPreparing=()=>{if(!markWindow||marked)return false;marked=true;scope.phase='preparing';scope.nativeCalled=false;return currentAttempt();};
        request.beginSubmit=()=>{if(this.pendingCommit)return this.pendingCommit.then(()=>request.beginSubmit());if(scope.cancelledPreparing||!['preparing','native'].includes(scope.phase)||!currentAttempt())return false;const first=scope.phase==='preparing';scope.phase='native';scope.nativeCalled=true;if(first)renewDeadline();return true;};
        const enteredPhases=new Set();
        request.markMediaPhase=({phase,index}={})=>{
          if(!['read-verify','media-transfer','native-prepare','durable-intent','native-submit','durable-ack'].includes(phase)||!Number.isSafeInteger(index)||index<0||index>=job.mediaList.length)throw new Error('媒体执行阶段无效');
          const key=phase+':'+index;if(enteredPhases.has(key))return;
          enteredPhases.add(key);scope.executionPhase=phase;renewDeadline();
        };
        const completedSubmission=()=>{
          if(deadlineActive){this.clearTimer(timeout);timeout=this.setTimer(expire,this.executionTimeoutMs);timeout?.unref?.();}
          return afterSave(this.finishJob(id),()=>true);
        };
        request.recordTextSubmission=receipt=>{
          if(this.pendingCommit)return this.pendingCommit.then(()=>request.recordTextSubmission(receipt));
          if(this.closed||this.halted||this.readOnly||scope.nativeCalled!==true||scope.settled||this.active.get(scope.id)!==scope&&this.lateExecutions.get(scope.id)?.scope!==scope)return false;
          const latest=this.state.jobs.find(current=>current.id===id),target=latest?.members.find(value=>value.uid===uid);
          if(!latest||latest.accountId!==job.accountId||latest.ownerId!==job.ownerId||target?.attemptId!==scope.attemptId||!['sending','uncertain','complete'].includes(target.status))return false;
          if(latest.mediaList.length||receipt?.submitted!==true||receipt.ownerId!==job.ownerId||receipt.targetUid!==uid||receipt.uncertain===true||receipt.state!==undefined&&receipt.state!=='submitted')throw new Error('文字提交回执作用域无效');
          const clean=textReceipt({messageId:receipt.messageId});
          if(target.textReceipt!==undefined){if(target.textReceipt.messageId!==clean.messageId)throw new Error('文字提交回执冲突');return true;}
          return afterSave(this.mutate(state=>{
            const current=this.find(id,state),member=current.members.find(value=>value.uid===uid);member.textReceipt=clean;member.status='complete';member.submitted=true;member.reasonCode='platform-submitted';member.finishedAt=this.now();this.refreshJobState(current);return member;
          }),completedSubmission);
        };
        request.recordMediaProgress=receipt=>{
          if(this.pendingCommit)return this.pendingCommit.then(()=>request.recordMediaProgress(receipt));
          // Correlated native submission evidence is durable before the next
          // item is handed off. Keep same-attempt late results after timeout
          // or pause; only the settled executor can resume a timed-out member.
          if(this.closed||this.halted||this.readOnly||scope.nativeCalled!==true)return false;
          const latest=this.state.jobs.find(current=>current.id===id),target=latest?.members.find(value=>value.uid===uid);
          if(!latest||latest.accountId!==job.accountId||target?.attemptId!==scope.attemptId||!['sending','uncertain','complete'].includes(target.status))return false;
          const clean=mediaReceipts([receipt],latest.mediaList)[0],old=target.mediaResults?.find(value=>value.index===clean.index);
          if(clean.status==='uncertain'&&(latest.status!=='waitSending'||scope.controller.signal.aborted||this.active.get(scope.id)!==scope))return{code:'cancelled-before-submit'};
          if(old?.status==='submitted')return clean.status==='submitted'&&old.messageId===clean.messageId;
          return afterSave(this.mutate(state=>{
            const current=this.find(id,state),member=current.members.find(value=>value.uid===uid);member.mediaResults=(member.mediaResults||[]).filter(value=>value.index!==clean.index).concat(clean).sort((a,b)=>a.index-b.index);
            if(submittedMedia(current,member)){member.status='complete';member.submitted=true;member.reasonCode='platform-submitted';member.finishedAt=this.now();this.refreshJobState(current);}
            return member;
          }),()=>{
            if(clean.status!=='submitted')return true;
            const current=this.find(id),member=current.members.find(value=>value.uid===uid);
            if(!submittedMedia(current,member)){renewDeadline();return true;}
            return completedSubmission();
          });
        };
        const expired=new Promise(resolve=>{
          expire=()=>{
            if(!deadlineActive)return;deadlineActive=false;
            // Capture the user's continuation intent before aborting. A pause
            // must not become resumable just because timeout later says blocked.
            if(!scope.settled)this.lateExecutions.set(scope.id,{scope,accountId:job.accountId,platform:job.platform,ownerId:job.ownerId,uid,attemptId:scope.attemptId});
            const current=this.state.jobs.find(value=>value.id===id),member=current?.members.find(value=>value.uid===uid&&value.attemptId===scope.attemptId);
            if(member?.status==='complete'&&submittedTarget(current,member)){resolve({submitted:true,state:'submitted',...(member.mediaResults?{receipts:clone(member.mediaResults)}:{})});return;}
            scope.interruptionCode='execution-timeout';scope.controller.abort(new Error('execution-timeout'));resolve(interrupted('execution-timeout'));
          };
          renewDeadline();
        });
        const aborted=new Promise(resolve=>{abort=()=>resolve(interrupted(scope.interruptionCode||'execution-interrupted'));scope.controller.signal.addEventListener('abort',abort,{once:true});});
        executing=Promise.resolve().then(()=>{if(!currentAttempt())return notSubmitted('cancelled-before-submit');prepareFinishedAt=this.timingNow();this.timing('target-prepare',prepareFinishedAt-cycleStartedAt);scope.called=true;scope.phase='legacy';markWindow=true;try{return this.execute(request);}finally{markWindow=false;}}).then(value=>{scope.settled=true;return value;},error=>{scope.settled=true;throw error;});
        try{result=await Promise.race([executing,expired,aborted]);}catch{result=interrupted('execution-threw');}finally{deadlineActive=false;this.clearTimer(timeout);scope.controller.signal.removeEventListener('abort',abort);}
        if(!scope.settled&&!this.lateExecutions.has(scope.id))this.lateExecutions.set(scope.id,{scope,accountId:job.accountId,platform:job.platform,ownerId:job.ownerId,uid,attemptId:scope.attemptId});
        if(scope.nativeCalled===false&&(result?.submitted===true||result?.state==='submitted'))result={uncertain:true,code:'submission-phase-unconfirmed'};
      }
      finalizeStartedAt=this.timingNow();
      if(this.closed||this.halted||this.active.get(scope.id)!==scope||!this.state.jobs.some(current=>current.id===id&&current.members.some(target=>target.uid===uid&&['sending','complete'].includes(target.status)&&target.attemptId===scope.attemptId)))return;
      await this.mutate(state=>{
        const current=this.find(id,state),target=current.members.find(member=>member.uid===uid);
        reconcileMemberResult(current,target,result,scope);
        target.finishedAt=this.now();current.updatedAt=this.now();this.refreshJobState(current);
        if(current.kind==='cron'){
          const delay=(current.stepMin+this.randomValue()*(current.stepMax-current.stepMin))*1000;
          this.timing('interval-configured',delay);current.nextRunAt=this.now()+delay;
        }
        return target;
      });
      await this.finishJob(id);
      const current=this.state.jobs.find(job=>job.id===id);
      if(current?.kind==='cron'&&['waiting','waitSending'].includes(current.status)&&current.members.some(member=>member.status==='waiting'))this.timing('interval-remaining',Math.max(0,current.nextRunAt-this.now()));
    } finally {
      const finishedAt=this.timingNow();
      if(prepareFinishedAt===undefined)this.timing('target-prepare',(finalizeStartedAt??finishedAt)-cycleStartedAt);
      if(finalizeStartedAt!==undefined)this.timing('target-finalize',finishedAt-finalizeStartedAt);
      this.timing('target-cycle',finishedAt-cycleStartedAt);
      // Wait for the original executor, including native-lock cleanup. The
      // race above only released the scheduler's waiting slot, not that work.
      if(executing)executing.then(result=>this.reconcileLateExecution(id,scope,result),()=>this.reconcileLateExecution(id,scope,{uncertain:true,code:'execution-threw'})).finally(async()=>{
        if(this.lateExecutions.get(scope.id)?.scope===scope){
          this.lateExecutions.delete(scope.id);
          try{await this.pruneHistory();}finally{this.notify();this.wake();}
        }
      }).catch(()=>{if(!this.halted){this.schedulerError='late-result-reconciliation-failed';this.notify();}});
    }
  }
  async reconcileLateExecution(id,scope,result){
    if(this.pendingCommit)await this.pendingCommit;
    const execution=this.lateExecutions.get(scope.id);
    if(!execution||execution.scope!==scope||this.closed||this.halted)return false;
    const job=this.state.jobs.find(value=>value.id===id),member=job?.members.find(value=>value.uid===execution.uid);
    if(!job||job.accountId!==execution.accountId||job.platform!==execution.platform||job.ownerId!==execution.ownerId||member?.attemptId!==execution.attemptId||member.status!=='uncertain')return false;
    await this.mutate(state=>{
      const current=this.find(id,state),target=current.members.find(value=>value.uid===execution.uid);
      reconcileMemberResult(current,target,result,scope);
      target.finishedAt=this.now();current.updatedAt=this.now();this.refreshJobState(current);
    });
    await this.finishJob(id);return true;
  }
  archiveMembers(job) {
    if(!confirmedMembers(job.members))job.membersRecord.push({date:dateKey(job.execTime),execTime:job.execTime,members:clone(job.members),mediaList:clone(job.mediaList)});
  }
  finishJob(id) {
    if(this.pendingCommit)return this.pendingCommit.then(()=>this.finishJob(id));
    const job=this.find(id);if(job.members.some(member=>['waiting','sending'].includes(member.status))||['paused','stopped','complete'].includes(job.status)||job.status==='blocked'&&job.reasonCode!=='uncertain-submission')return;
    if(job.members.some(member=>member.status==='uncertain')){
      if(job.status==='blocked'&&job.reasonCode==='uncertain-submission')return;
      return this.mutate(state=>{const current=this.find(id,state);current.status='blocked';current.reasonCode='uncertain-submission';current.running=false;return current;});
    }
    return this.mutate(state=>{const current=this.find(id,state);current.status='complete';current.running=false;current.progressUids=[];this.archiveMembers(current);current.updatedAt=this.now();return current;});
  }
  close() {
    if(this.closed)return this.closeTask;this.started=false;this.clearWake();this.closed=true;
    const scopes=[...this.pendingScopes()];for(const scope of scopes)scope.controller.abort(new Error('scheduler-closed'));
    const finish=()=>{
      const next=clone(this.state);let changed=false;
      const touched=new Set();
      for(const scope of scopes){
        const job=next.jobs.find(job=>job.id===scope.jobId),member=job?.members.find(member=>member.uid===scope.uid&&member.attemptId===scope.attemptId),called=(scope.nativeCalled??scope.called)===true;
        if(job&&job.status!=='complete'){touched.add(job);changed=true;}
        if(member?.status==='sending'){member.status=called?'uncertain':'waiting';member.submitted=called?null:false;member.reasonCode=called?'shutdown-during-submit':'shutdown-before-submit';}
      }
      for(const job of touched){this.refreshJobState(job);if(['paused','stopped','outTime'].includes(job.status))continue;const uncertain=job.members.some(member=>member.status==='uncertain');job.status=uncertain?'blocked':'paused';job.reasonCode=uncertain?'uncertain-submission':'';}
      const closed=()=>{this.active.clear();this.notify();return this.storage.close?.();};
      try{
        const saved=changed&&!this.halted?this.commit(next):undefined;
        return saved&&typeof saved.then==='function'?saved.then(closed,error=>afterSave(closed(),()=>{throw error;})):closed();
      }catch(error){closed();throw error;}
    };
    this.closeTask=this.pendingCommit?this.pendingCommit.then(finish,error=>afterSave(finish(),()=>{throw error;})):finish();return this.closeTask;
  }
}
module.exports={MessageJobs,normalizeTargets,distributeTargets};
