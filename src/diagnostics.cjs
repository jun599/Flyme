'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {renameFileSync}=require('./atomic-file.cjs');
const MAX_LOG_BYTES=5*1024*1024;
const WA_NATIVE=new Set(['CONNECTED','CONFLICT','DEPRECATED_VERSION','OPENING','PAIRING','PROXYBLOCK','SMB_TOS_BLOCK','TIMEOUT','TOS_BLOCK','UNLAUNCHED','UNPAIRED','UNPAIRED_IDLE']);
const ADAPTERS=['','unsupported','whatsapp','whatsapp-pure','telegram-k','telegram-z','demo','custom'];
const KINDS=['ready','config','context','incoming-error','prepare','command','cancel'];
const CODES=['unavailable','invalid-input','cancelled','state-changed','translation-failed','command-failed','other'];
function object(value) {if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('诊断数据格式无效');return value;}
function count(value) {if(!Number.isInteger(value)||value<0||value>100000)throw new Error('诊断计数无效');return value;}
function normalizeGuestDiagnostics(value) {
  const input=object(value),result={};
  if(!ADAPTERS.includes(input.adapter)||!['private','group','channel','unknown'].includes(input.conversationType))throw new Error('诊断适配信息无效');
  result.adapter=input.adapter;result.conversationType=input.conversationType;
  for(const key of ['supported','canRead','canCompose','hasStableConversation']) {if(typeof input[key]!=='boolean')throw new Error('诊断开关无效');result[key]=input[key];}
  for(const key of ['translatedCount','pendingCount'])result[key]=count(input[key]);
  if(!Array.isArray(input.events)||input.events.length>100)throw new Error('诊断事件数量无效');
  result.events=input.events.map(value=>{
    const event=object(value);
    if(!Number.isSafeInteger(event.at)||event.at<0||!KINDS.includes(event.kind)||event.code!==undefined&&!CODES.includes(event.code))throw new Error('诊断事件无效');
    return {at:event.at,kind:event.kind,...(event.code===undefined?{}:{code:event.code})};
  });
  return result;
}
function accountId(value) {if(typeof value!=='string'||!/^[\w-]{1,100}$/.test(value))throw new Error('诊断账号标识无效');return value;}
function errorCode(error) {return typeof error?.code==='string'&&/^[A-Z0-9_]{1,30}$/.test(error.code)?error.code:'UNAVAILABLE';}
class LocalDiagnostics {
  constructor(dataDir) {this.directory=path.join(path.resolve(dataDir),'logs');this.recent=[];this.waEvidence=new WeakMap();this.healthy=true;this.lastErrorCode='';}
  remember(entry) {
    this.recent.push(entry);if(this.recent.length>100)this.recent.shift();
  }
  observeWhatsApp(record) {
    const prior=this.waEvidence.get(record);
    const native=record.waActivity?.connection?.nativeState;
    const nativeState=WA_NATIVE.has(native)?native:'unknown';
    const page=record.pageState;
    let pageState='unknown';
    if(page?.pageReady&&page.pageReadySource==='application-ui')pageState='chat-ui';
    else if(page?.connection?.source==='platform-ui'&&['pairing-observed','login-required'].includes(page.connection.state))pageState=page.connection.state;
    else if(page?.connection?.state==='offline')pageState='offline';
    const navigationRevision=record.navigationRevision??0;
    if(prior?.navigationRevision===navigationRevision&&prior.pageState===pageState&&prior.nativeState===nativeState)return;
    const storagePath=prior?null:record.session?.storagePath;
    const partitionFingerprint=prior?.partitionFingerprint??(storagePath?createHash('sha256').update(path.normalize(storagePath)).digest('hex').slice(0,16):'unavailable');
    const evidence={partitionFingerprint,viewId:record.view.webContents.id,navigationRevision,nativeState,pageState};
    this.waEvidence.set(record,evidence);
    this.remember({at:new Date().toISOString(),level:'info',event:'wa-session-state',...evidence});
  }
  record(level,event,id='',code='',scope) {
    if(!['info','warn','error'].includes(level)||!['page-load-failed','guest-exited','app-operation-failed','app-operation-stale-failure','service-failed','smart-reply-failed','translation-cache-save-failed','translation-cache-save-recovered','translation-cache-writer-start-failed','collection-incomplete','snapshot-saved','directory-opened','ip-opened','background-view-failed','proxy-cleanup-failed','message-jobs-close-failed','voice-cache-save-failed','navigation-save-failed','proxy-inspection-cleanup-failed','navigation-writer-start-failed','media-local-sync-unavailable','task-media-cleanup-failed','task-media-init-failed','signal-close-failed'].includes(event))throw new Error('日志事件无效');
    const validCode=typeof code==='string'&&(/^(?:[A-Z][A-Z0-9_]{0,29}|-?\d{1,6})$/.test(code)||[...CODES,'crashed','oom','killed','clean-exit','abnormal-exit','launch-failed','integrity-failure'].includes(code));
    const entry={at:new Date().toISOString(),level,event,...(id?{accountId:accountId(id)}:{}),...(code?{code:validCode?code:'UNAVAILABLE'}:{})};
    for(const key of ['operationId','viewId']){const value=scope&&Object.getOwnPropertyDescriptor(scope,key)?.value;if(Number.isSafeInteger(value)&&value>0)entry[key]=value;}
    if(event==='guest-exited')Object.assign(entry,this.waEvidence.get(scope));
    this.remember(entry);
    try {
      fs.mkdirSync(this.directory,{recursive:true});const file=path.join(this.directory,'main.log'),line=JSON.stringify(entry)+'\n';
      if(fs.existsSync(file)&&fs.statSync(file).size+Buffer.byteLength(line)>MAX_LOG_BYTES)renameFileSync(file,file+'.1');
      fs.appendFileSync(file,line,'utf8');this.healthy=true;this.lastErrorCode='';return true;
    }catch(error) {this.healthy=false;this.lastErrorCode=errorCode(error);return false;}
  }
  writeSnapshot({account,runtime,guest,collection}) {
    const id=accountId(account.id);
    if(typeof account.platform!=='string'||!/^[a-z][a-z0-9-]{0,40}$/.test(account.platform)||!['complete','partial','not-open'].includes(collection))throw new Error('日志采集目标无效');
    const zoomLevel=account.zoomLevel??100;if(!Number.isInteger(zoomLevel)||zoomLevel<10||zoomLevel>200)throw new Error('诊断缩放无效');
    const snapshot={schemaVersion:1,capturedAt:new Date().toISOString(),account:{id,platform:account.platform,isOff:account.isOff===true,zoomLevel,muted:account.muted===true},runtime:{},collection,guest:guest?normalizeGuestDiagnostics(guest):null,hostEvents:this.recent.map(event=>({...event}))};
    for(const key of ['electron','chrome','node','version'])if(typeof runtime?.[key]==='string'&&runtime[key].length<=60&&/^[\d.]+$/.test(runtime[key]))snapshot.runtime[key]=runtime[key];
    fs.mkdirSync(this.directory,{recursive:true});
    const file=path.join(this.directory,`account-${id}.json`),temporary=file+'.tmp';
    fs.writeFileSync(temporary,JSON.stringify(snapshot,null,2),'utf8');renameFileSync(temporary,file);
    if(!this.record('info','snapshot-saved',id))throw new Error(`日志写入失败（${this.lastErrorCode}）`);
    return {directory:this.directory,snapshotPath:file,collection};
  }
}
module.exports={LocalDiagnostics,normalizeGuestDiagnostics,MAX_LOG_BYTES};
